import { type Database } from "bun:sqlite";

import { redactSensitive, safeErrorMessage } from "../commands/error-utils";
import { BOARD_USER, listConversation, postConversation } from "../domain/conversation";
import { archiveIdea, createIdea, getIdea, listIdeas, postIdeaComment, readIdeaThread, updateIdea, type ArchiveTask, type IdeaRecord } from "../domain/ideas";
import { MutationService, PreconditionFailedError } from "../domain/mutation-service";
import { TrackerDomain } from "../domain/tracker-domain";
import { DomainError } from "../domain/types";
import { PilotConflict, steerPilot } from "../pilot/messages";
import { changePilot } from "../pilot/record";
import { setManualPilotStatus } from "../pilot/review";
import { readConversationActivity } from "./conversation-activity";
import { type BoardEventBus } from "./event-bus";
import { publicBoardField, publicBoardText } from "./public-text";
import { readReviewEvidence } from "./review-evidence";
import { buildBoardSnapshot, buildBoardSnapshotDelta, ideaPreview, ideaSummary, readRecordId, type SnapshotDeltaSelection } from "./snapshot";

interface BoardRouteContext {
  readonly db: Database;
  readonly cwd: string;
  readonly token: string;
  readonly eventBus?: BoardEventBus;
}

interface BoardRouteError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly details?: Record<string, unknown>;
}

function buildCreateSubtaskFingerprint(body: Record<string, unknown>): string {
  return JSON.stringify({
    taskId: readRequiredString(body, "taskId"),
    title: readRequiredString(body, "title"),
    description: readOptionalString(body, "description") ?? null,
    status: readOptionalString(body, "status") ?? null,
  });
}

function buildDependencyFingerprint(sourceId: string, dependsOnId: string): string {
  return JSON.stringify({ sourceId, dependsOnId });
}

function buildDeleteSubtaskFingerprint(subtaskId: string): string {
  return JSON.stringify({ subtaskId });
}

function compactIds(ids: readonly string[]): string[] {
  return ids.filter((id) => id.length > 0);
}

// Cover mutation echoes and conversation text as well as snapshot and stream frames.
function boardJson(data: unknown): string {
  return JSON.stringify(data, publicBoardField);
}

function jsonResponse(status: number, data: unknown): Response {
  return new Response(boardJson(data), {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=utf-8",
    },
  });
}

// Browsers share cookies across ports, even when each board serves a different repository.
export function boardSessionCookieName(url: URL): string {
  return `trekoon_board_session_${url.port}`;
}

export function readBoardSessionCookie(request: Request, url: URL): string | null {
  const rawCookie = request.headers.get("cookie");
  if (!rawCookie) {
    return null;
  }

  const scopedName = boardSessionCookieName(url);
  let legacyValue: string | undefined;
  for (const part of rawCookie.split(";")) {
    const [name, ...valueParts] = part.split("=");
    if (name?.trim() === scopedName) return decodeURIComponent(valueParts.join("=").trim());
    if (name?.trim() === "trekoon_board_session") legacyValue = valueParts.join("=").trim();
  }

  return legacyValue ? decodeURIComponent(legacyValue) : null;
}

function extractHeaderOrCookieToken(request: Request, url: URL): string | null {
  const authorization: string | null = request.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    return authorization.slice("Bearer ".length).trim();
  }

  const headerToken: string | null = request.headers.get("x-trekoon-token");
  if (headerToken && headerToken.trim().length > 0) {
    return headerToken.trim();
  }

  return readBoardSessionCookie(request, url);
}

function isSqliteBusyMessage(message: string): boolean {
  const normalized = message.toLowerCase();
  return normalized.includes("database is locked") || normalized.includes("database schema is locked");
}

const REDACT_DETAILS_MAX_DEPTH = 16;

export function redactDetailLeaves(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
  depth = 0,
): unknown {
  if (typeof value === "string") {
    return redactSensitive(value);
  }
  if (depth >= REDACT_DETAILS_MAX_DEPTH) {
    return "[MaxDepth]";
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactDetailLeaves(item, seen, depth + 1));
  }
  if (value !== null && typeof value === "object") {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out[redactSensitive(key)] = redactDetailLeaves(child, seen, depth + 1);
    }
    return out;
  }
  return value;
}

function toBoardRouteError(error: unknown, requestLabel: string): BoardRouteError {
  if (error instanceof DomainError) {
    const status =
      error.code === "not_found"
        ? 404
        : error.code === "permission_denied"
          ? 403
          : error.code === "invalid_dependency" || error.code === "dependency_blocked" || error.code === "precondition_failed"
            ? 409
          : 400;
    // Secrets occasionally ride DomainError when an upstream layer interpolates
    // a request body or header into the message/details (P1 finding 10).
    // Run the canonical redactor over the message and recursively over every
    // string-valued leaf of `details` before serialising to the wire so we
    // never leak Bearer/Basic credentials, JWTs, or keyed `token=...` shapes.
    const redactedMessage = redactSensitive(error.message);
    const redactedDetails = error.details === undefined
      ? undefined
      : (redactDetailLeaves(error.details) as Record<string, unknown>);
    return {
      status,
      code: error.code,
      message: redactedMessage,
      ...(redactedDetails === undefined ? {} : { details: redactedDetails }),
    };
  }

  const message = safeErrorMessage(error, "Unexpected board API failure");
  if (isSqliteBusyMessage(message)) {
    return {
      status: 503,
      code: "database_busy",
      message: `${requestLabel} failed because the Trekoon database is busy`,
      details: {
        databaseMessage: message,
      },
    };
  }

  return {
    status: 500,
    code: "internal_error",
    message: `${requestLabel} failed unexpectedly`,
    details: {
      cause: message,
    },
  };
}

function describeBoardError(mutations: MutationService, error: unknown, requestLabel: string): BoardRouteError {
  const routeError = toBoardRouteError(error, requestLabel);
  const readableMessage = mutations.describeError(error);
  if (readableMessage === undefined) {
    return routeError;
  }

  // describeError can echo user-supplied values straight from a DomainError
  // (status_transition_invalid returns error.message verbatim, dependency
  // descriptions interpolate ids). Run the same redact pass over the
  // friendlier message so secrets don't slip past the wire-level sanitiser.
  return {
    ...routeError,
    message: redactSensitive(readableMessage),
  };
}

function publishSnapshotDeltaIfPresent(
  eventBus: BoardEventBus | undefined,
  data: Record<string, unknown>,
): void {
  if (!eventBus) {
    return;
  }

  const delta = readSnapshotDelta(data);
  if (delta) {
    eventBus.publishSnapshotDelta(delta);
    eventBus.markInProcessWrite(Date.now(), delta);
  }
}

function formatSseEvent(eventName: string, data: unknown, id?: number): string {
  const idLine = id === undefined ? "" : `id: ${id}\n`;
  return `${idLine}event: ${eventName}\ndata: ${boardJson(data)}\n\n`;
}

// SSE backpressure thresholds (P1 finding 5).
// A client that connects but never reads can otherwise grow the per-stream
// queue without bound. The stream controller already exposes queue pressure
// through `desiredSize`; once it goes negative we stop enqueueing sparse
// deltas and retain one pending full-snapshot frame for the next drain.
const SSE_STALL_MS = 30_000; // 30 s without consumption under pressure → drop.
const SSE_BACKPRESSURE_CHECK_MS = 1_000;

function openSnapshotStream(
  request: Request,
  domain: TrackerDomain,
  eventBus: BoardEventBus | undefined,
): Response {
  if (!eventBus) {
    return jsonResponse(503, {
      ok: false,
      error: {
        code: "stream_unavailable",
        message: "Snapshot stream is not available on this server",
      },
    });
  }

  const encoder = new TextEncoder();
  const initialSnapshot = buildBoardSnapshot(domain);
  let unsubscribe: (() => void) | null = null;
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  let backpressureTimer: ReturnType<typeof setInterval> | null = null;

  let lastConsumeAt = Date.now();
  let closed = false;
  let pendingFrame: string | null = null;
  let onAbort: (() => void) | null = null;

  const cleanupTimers = (): void => {
    if (onAbort) {
      request.signal.removeEventListener("abort", onAbort);
      onAbort = null;
    }
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (backpressureTimer) {
      clearInterval(backpressureTimer);
      backpressureTimer = null;
    }
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller): void {
      const enqueueRaw = (chunk: string): void => {
        if (closed) {
          return;
        }
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // Controller closed; cleanup happens via cancel.
        }
      };

      const isBackpressured = (): boolean => (controller.desiredSize ?? 1) < 0;

      const queueFullSnapshot = (id: number): void => {
        // Sparse per-mutation deltas are not cumulative, so merging them can
        // silently drop changes. Under backpressure, retain a fresh full
        // snapshot frame instead; EventSource clients can converge from it
        // without relying on every skipped delta.
        pendingFrame = formatSseEvent("snapshot", { snapshot: buildBoardSnapshot(domain) }, id);
      };

      const flushPendingFrame = (): void => {
        if (!pendingFrame || closed || isBackpressured()) {
          return;
        }
        const frame = pendingFrame;
        pendingFrame = null;
        enqueueRaw(frame);
      };

      const closeWithError = (reason: string): void => {
        if (closed) {
          return;
        }
        closed = true;
        try {
          const errorFrame = formatSseEvent("stream_error", { code: "backpressure", reason });
          controller.enqueue(encoder.encode(errorFrame));
        } catch {
          // Already closed.
        }
        cleanupTimers();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };

      const handleSnapshotDelta = (id: number, snapshotDelta: Record<string, unknown>): void => {
        if (closed) {
          return;
        }
        if (isBackpressured()) {
          queueFullSnapshot(id);
          return;
        }
        flushPendingFrame();
        if (isBackpressured()) {
          queueFullSnapshot(id);
          return;
        }
        enqueueRaw(formatSseEvent("snapshotDelta", { snapshotDelta }, id));
      };

      // Initial snapshot so late-joining tabs converge immediately.
      enqueueRaw(formatSseEvent("snapshot", { snapshot: initialSnapshot }));

      unsubscribe = eventBus.subscribe((event) => {
        if (event.type === "snapshotDelta") {
          handleSnapshotDelta(event.id, event.snapshotDelta);
        }
      });

      // Heartbeats keep proxies and stale-connection detectors happy.
      heartbeatTimer = setInterval(() => {
        if ((controller.desiredSize ?? 1) < 0) {
          return;
        }
        enqueueRaw(": heartbeat\n\n");
      }, 15000);

      // Backpressure watchdog: if the consumer has not pulled within
      // SSE_STALL_MS while the stream is under pressure, close with an
      // error frame so EventSource reconnects and receives a fresh snapshot.
      backpressureTimer = setInterval(() => {
        if (closed) {
          return;
        }
        const stalled = (controller.desiredSize ?? 1) < 0 && Date.now() - lastConsumeAt > SSE_STALL_MS;
        if (stalled) {
          closeWithError(`no consumer pull within ${SSE_STALL_MS}ms`);
        }
      }, SSE_BACKPRESSURE_CHECK_MS);

      onAbort = (): void => {
        if (closed) {
          return;
        }
        closed = true;
        cleanupTimers();
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };

      if (request.signal.aborted) {
        onAbort();
        return;
      }
      request.signal.addEventListener("abort", onAbort);
    },
    pull(controller): void {
      lastConsumeAt = Date.now();
      if (pendingFrame && !closed && (controller.desiredSize ?? 1) >= 0) {
        const frame = pendingFrame;
        pendingFrame = null;
        try {
          controller.enqueue(encoder.encode(frame));
        } catch {
          // Controller closed.
        }
      }
    },
    cancel(): void {
      closed = true;
      cleanupTimers();
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "cache-control": "no-store",
      "content-type": "text/event-stream; charset=utf-8",
      "x-accel-buffering": "no",
    },
  });
}

function withFreshReplaySnapshotDelta(
  domain: TrackerDomain,
  responseData: Record<string, unknown>,
  selection: SnapshotDeltaSelection,
): Record<string, unknown> {
  return {
    ...responseData,
    snapshotDelta: buildBoardSnapshotDelta(domain, selection),
  };
}

function readSnapshotDelta(responseData: Record<string, unknown>): Record<string, unknown> | null {
  const snapshotDelta = responseData.snapshotDelta;
  return snapshotDelta && typeof snapshotDelta === "object" ? snapshotDelta as Record<string, unknown> : null;
}

function readRecordIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.map((item) => readRecordId(item)).filter((id): id is string => id !== null);
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  const contentType: string = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    throw new DomainError({
      code: "invalid_input",
      message: "Expected application/json request body",
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new DomainError({
      code: "invalid_input",
      message: "Malformed JSON request body",
    });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new DomainError({
      code: "invalid_input",
      message: "Expected JSON object request body",
    });
  }

  return body as Record<string, unknown>;
}

function readOptionalString(body: Record<string, unknown>, field: string): string | undefined {
  const value = body[field];
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "string") {
    throw new DomainError({
      code: "invalid_input",
      message: `${field} must be a string`,
      details: { field },
    });
  }

  return value;
}

function readRequiredString(body: Record<string, unknown>, field: string): string {
  const value = readOptionalString(body, field);
  if (value === undefined) {
    throw new DomainError({
      code: "invalid_input",
      message: `${field} is required`,
      details: { field },
    });
  }

  return value;
}

function readOptionalNullableString(body: Record<string, unknown>, field: string): string | null | undefined {
  const value = body[field];
  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  if (typeof value !== "string") {
    throw new DomainError({
      code: "invalid_input",
      message: `${field} must be a string or null`,
      details: { field },
    });
  }

  return value;
}

function readExpectedRecipient(body: Record<string, unknown>): { kind: "lead" | "owner"; name: string } | undefined {
  const value = body.expectedRecipient;
  if (value === undefined) return undefined;
  if (value && typeof value === "object" && "kind" in value && "name" in value &&
      (value.kind === "lead" || value.kind === "owner") && typeof value.name === "string" && value.name.trim()) {
    return { kind: value.kind, name: value.name };
  }
  throw new DomainError({ code: "invalid_input", message: "Supply the displayed question recipient." });
}

function parseIfMatchHeader(request: Request): number | null {
  const raw = request.headers.get("if-match");
  if (raw === null) {
    return null;
  }

  // RFC 7232 §3.1 allows a strong ETag (`"<value>"`) or a weak ETag
  // (`W/"<value>"`). Trekoon does not differentiate strong from weak
  // semantics — the entity version token is exact either way — so we
  // accept both shapes. The wildcard `*` is intentionally NOT supported:
  // it would mean "any current representation matches" and would defeat
  // the whole purpose of the optimistic-concurrency check, so we surface
  // it as 400 invalid_input below rather than treating it as a no-op.
  const stripped = raw.trim().replace(/^W\//iu, "");
  const trimmed = stripped.replace(/^"+|"+$/g, "");
  if (!/^(0|[1-9]\d*)$/u.test(trimmed)) {
    throw new DomainError({
      code: "invalid_input",
      message:
        "If-Match header must be a non-negative integer version token (RFC 7232 strong or W/-prefixed weak ETag); the `*` wildcard is not supported",
      details: { header: "If-Match", value: raw },
    });
  }

  return Number(trimmed);
}

interface PreconditionFailedDetails {
  readonly entityKind: "epic" | "task" | "subtask";
  readonly entityId: string;
  readonly currentVersion: number;
  readonly providedVersion: number;
}

function preconditionFailedResponse(details: PreconditionFailedDetails): Response {
  return jsonResponse(409, {
    ok: false,
    error: {
      code: "precondition_failed",
      message: "If-Match version does not match current version",
      details: {
        entityKind: details.entityKind,
        entityId: details.entityId,
        currentVersion: details.currentVersion,
        providedVersion: details.providedVersion,
      },
    },
  });
}

function preconditionRequiredResponse(): Response {
  return jsonResponse(428, {
    ok: false,
    error: {
      code: "precondition_required",
      message: "If-Match header is required for PATCH requests",
    },
  });
}

function readIdempotencyKey(request: Request, body: Record<string, unknown>): string | null {
  const headerKey = request.headers.get("x-trekoon-idempotency-key");
  if (typeof headerKey === "string" && headerKey.trim().length > 0) {
    return headerKey.trim();
  }

  const bodyKey = body.clientRequestId;
  if (typeof bodyKey === "string" && bodyKey.trim().length > 0) {
    return bodyKey.trim();
  }

  return null;
}

function requireRequestId(request: Request, body: Record<string, unknown>): string {
  const requestId = readIdempotencyKey(request, body);
  if (!requestId) throw new DomainError({ code: "invalid_input", message: "Supply an idempotency key." });
  return requestId;
}

function maskedIdeaFields(idea: IdeaRecord): string[] {
  return (["title", "description"] as const).filter(field => publicBoardText(idea[field]) !== idea[field]);
}

export function createBoardApiHandler(context: BoardRouteContext): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const requestLabel = `${request.method} ${url.pathname}`;
    if (url.searchParams.has("token")) {
      return jsonResponse(401, {
        ok: false,
        error: {
          code: "unauthorized",
          message: "Board API requests must authenticate with the session cookie or authorization header",
        },
      });
    }
    const requestToken = url.pathname === "/api/snapshot/stream"
      ? readBoardSessionCookie(request, url)
      : extractHeaderOrCookieToken(request, url);
    // Plain `!==` instead of a constant-time compare is a deliberate choice
    // (System Hardening 0.4.2, finding 32). The board server only binds to
    // 127.0.0.1, the session token is a 256-bit cryptographically-random
    // value rotated per board-server lifetime, and the comparison happens
    // against an in-memory string — there is no remote-timing side-channel
    // realistic enough to attack. Adopting `crypto.timingSafeEqual` would
    // also require handling length-mismatch as a separate non-leaking case.
    // Re-evaluate this decision if the board server ever listens on a
    // non-loopback interface or uses a low-entropy / static token.
    if (requestToken !== context.token) {
      return jsonResponse(401, {
        ok: false,
        error: {
          code: "unauthorized",
          message: "Missing or invalid board session token",
        },
      });
    }

    const domain = new TrackerDomain(context.db);
    const mutations = new MutationService(context.db, context.cwd);
    const eventBus = context.eventBus;

    const respondWithMutation = (
      data: Record<string, unknown>,
      status = 200,
    ): Response => {
      publishSnapshotDeltaIfPresent(eventBus, data);
      return jsonResponse(status, { ok: true, data });
    };

    const respondWithMutationDelta = (
      data: Record<string, unknown>,
      selection: SnapshotDeltaSelection,
      status = 200,
    ): Response => {
      return respondWithMutation({ ...data, snapshotDelta: buildBoardSnapshotDelta(domain, selection) }, status);
    };

    try {
      // Another authenticated project may have reused this tab's local port.
      const expectedRepository = request.headers.get("x-trekoon-repository-id");
      if (expectedRepository !== null && expectedRepository !== domain.repositoryId()) {
        return jsonResponse(409, { ok: false, error: {
          code: "repository_mismatch", message: "This tab belongs to another repository. Reopen the board in the original project.",
        } });
      }

      if (request.method === "GET" && url.pathname === "/api/snapshot") {
        return jsonResponse(200, {
          ok: true,
          data: {
            snapshot: buildBoardSnapshot(domain),
          },
        });
      }

      if (request.method === "GET" && url.pathname === "/api/snapshot/stream") {
        return openSnapshotStream(request, domain, eventBus);
      }

      if (url.pathname === "/api/ideas") {
        if (request.method === "GET") {
          return jsonResponse(200, { ok: true, data: { repositoryId: domain.repositoryId(), ideas: domain.listIdeas().map(ideaSummary) } });
        }
        if (request.method === "POST") {
          const body = await parseJsonBody(request);
          const idea = createIdea(context.db, context.cwd, {
            ...body, title: readRequiredString(body, "title"), requestId: requireRequestId(request, body),
          });
          return respondWithMutationDelta({ idea }, { ideaIds: [idea.id] }, 201);
        }
      }

      const ideaMatch = url.pathname.match(/^\/api\/ideas\/([^/]+)$/u);
      if (ideaMatch) {
        const ideaId = ideaMatch[1]!;
        if (request.method === "GET") {
          const idea = readIdeaThread(context.db, ideaId);
          const maskedFields = maskedIdeaFields(idea);
          // A discussion can arrive before its summary on the live stream.
          return jsonResponse(200, { ok: true, data: { repositoryId: domain.repositoryId(),
            idea: maskedFields.length ? { ...idea, maskedFields } : idea,
            descriptionPreview: ideaPreview(idea.description) || undefined } });
        }
        if (request.method === "PATCH") {
          const revision = parseIfMatchHeader(request);
          if (revision === null) return preconditionRequiredResponse();
          const body = await parseJsonBody(request);
          const selection = { ideaIds: [ideaId] };
          // A board editor cannot reconstruct hidden text. A concurrent edit
          // after this read still fails the revision check inside updateIdea.
          if ("title" in body || "description" in body) {
            const current = getIdea(context.db, ideaId);
            if (current.revision === revision && maskedIdeaFields(current).some(field => field in body)) {
              throw new DomainError({ code: "invalid_input", message: "Only the CLI can replace a field containing hidden text." });
            }
          }
          try {
            const idea = body.status === "archived" && Object.keys(body).length === 1
              ? archiveIdea(context.db, context.cwd, ideaId, revision)
              : updateIdea(context.db, context.cwd, ideaId, body, revision);
            return respondWithMutationDelta({ idea }, selection);
          } catch (error) {
            // Planning or archiving also advances the revision. The domain
            // reports a closed idea first, even if this draft is stale too.
            if (!(error instanceof DomainError) || !["precondition_failed", "invalid_state"].includes(error.code)) throw error;
            const snapshotDelta = buildBoardSnapshotDelta(domain, selection);
            const currentVersion = snapshotDelta.ideas[0]?.revision;
            if (currentVersion === undefined || currentVersion === revision) throw error;
            return jsonResponse(409, { ok: false, error: {
              code: "precondition_failed", message: error.message,
              details: { entityKind: "idea", entityId: ideaId, currentVersion, providedVersion: revision, snapshotDelta },
            } });
          }
        }
      }

      const commentMatch = request.method === "POST" && url.pathname.match(/^\/api\/ideas\/([^/]+)\/comments$/u);
      if (commentMatch) {
        const ideaId = commentMatch[1]!;
        const body = await parseJsonBody(request);
        const selection = { ideaIds: [ideaId] };
        try {
          const comment = postIdeaComment(context.db, context.cwd, {
            ideaId, text: readRequiredString(body, "text"), requestId: requireRequestId(request, body),
          }, "board user");
          return respondWithMutationDelta({ comment }, selection, 201);
        } catch (error) {
          if (!(error instanceof DomainError) || error.code !== "invalid_state") throw error;
          return jsonResponse(400, { ok: false, error: {
            code: error.code, message: error.message,
            details: { ...error.details, snapshotDelta: buildBoardSnapshotDelta(domain, selection) },
          } });
        }
      }

      if (request.method === "GET") {
        const result = readReviewEvidence(context.db, context.cwd, url);
        if (result instanceof Response) return result;
        if (result) return jsonResponse(200, { ok: true, data: result });
      }

      const conversationMatch = url.pathname.match(/^\/api\/epics\/([^/]+)\/conversation$/u);
      if (conversationMatch) {
        const epicId = conversationMatch[1]!;
        if (request.method === "GET") {
          const messages = listConversation(context.db, epicId);
          const activity = readConversationActivity(context.db, epicId);
          return jsonResponse(200, { ok: true, data: { messages, activity } });
        }
        if (request.method === "POST") {
          const body = await parseJsonBody(request);
          const kind = readRequiredString(body, "kind");
          const requestId = readIdempotencyKey(request, body);
          if ((kind !== "comment" && kind !== "question") || !requestId) {
            throw new DomainError({ code: "invalid_input", message: "Choose comment or question and supply an idempotency key." });
          }
          const expectedRecipient = readExpectedRecipient(body);
          const message = postConversation(context.db, context.cwd, {
            epicId, taskId: readOptionalNullableString(body, "taskId") ?? null,
            kind, text: readRequiredString(body, "text"), requestId,
            ...(expectedRecipient && { expectedRecipient }),
          });
          return respondWithMutationDelta({ message }, { epicIds: [epicId] });
        }
      }

      const statusMatch = request.method === "PATCH" && url.pathname.match(/^\/api\/tasks\/([^/]+)\/status$/u);
      if (statusMatch) {
        const id = statusMatch[1]!;
        const revision = parseIfMatchHeader(request);
        if (revision === null) return preconditionRequiredResponse();
        const body = await parseJsonBody(request);
        const status = readRequiredString(body, "status");
        const selection = { taskIds: [id] };
        try {
          const result = mutations.setManualTaskStatus(id, status, revision, BOARD_USER, requireRequestId(request, body),
            (epicId, previous) => changePilot(context.db, context.cwd, epicId, (p, writer) =>
              setManualPilotStatus(p, writer, id, BOARD_USER, previous, status)));
          const data = { snapshotDelta: buildBoardSnapshotDelta(domain, selection) };
          return result.state === "replay" ? jsonResponse(200, { ok: true, data }) : respondWithMutation(data);
        } catch (error) {
          if (!(error instanceof PreconditionFailedError)) throw error;
          return jsonResponse(409, { ok: false, error: {
            code: "precondition_failed", message: "The task changed. Review its latest revision.",
            details: { entityKind: "task", entityId: id, providedVersion: revision,
              currentVersion: error.currentVersion, snapshotDelta: buildBoardSnapshotDelta(domain, selection) },
          } });
        }
      }

      const steerMatch = request.method === "PATCH" && url.pathname.match(/^\/api\/epics\/([^/]+)\/tasks\/([^/]+)\/steer$/u);
      if (steerMatch) {
        const epicId = steerMatch[1]!;
        const taskId = steerMatch[2]!;
        const revision = parseIfMatchHeader(request);
        if (revision === null) return preconditionRequiredResponse();
        const body = await parseJsonBody(request);
        const instruction = readRequiredString(body, "instruction").trim();
        const requestId = readIdempotencyKey(request, body);
        if (!instruction || !requestId) {
          throw new DomainError({ code: "invalid_input", message: "Supply an instruction and an idempotency key." });
        }
        try {
          steerPilot(context.db, epicId, taskId, revision, instruction, requestId, context.cwd);
        } catch (error) {
          if (error instanceof PilotConflict) {
            return jsonResponse(409, { ok: false, error: {
              code: "precondition_failed", message: "The task changed. Review its latest revision.",
              details: { entityKind: "task", entityId: taskId, providedVersion: error.providedVersion,
                currentVersion: error.currentVersion, snapshotDelta: buildBoardSnapshotDelta(domain, { epicIds: [epicId], taskIds: [taskId] }) },
            } });
          }
          throw error;
        }
        return respondWithMutationDelta({}, { epicIds: [epicId], taskIds: [taskId] });
      }

      const archive = url.pathname.match(/^\/api\/epics\/([^/]+)\/archive$/u);
      if (archive && request.method === "GET") {
        const { epicId, version, fingerprint, finishedIdeas, unfinishedIdeas, tasks, unlinkedTasks } =
          mutations.previewEpicArchive(archive[1]!);
        const summary = ({ id, title, status, revision }: ArchiveTask) => ({ id, title: publicBoardText(title), status, revision });
        return jsonResponse(200, { ok: true, data: {
          epicId, version, fingerprint, tasks: tasks.map(summary), unlinkedTasks: unlinkedTasks.map(summary),
          finishedIdeas: finishedIdeas.map(ideaSummary),
          unfinishedIdeas: unfinishedIdeas.map(idea => ({ ...ideaSummary(idea), unfinishedTaskIds: idea.unfinishedTaskIds })),
        } });
      }
      if (archive && request.method === "PATCH") {
        const epicId = archive[1]!;
        const version = parseIfMatchHeader(request);
        if (version === null) return preconditionRequiredResponse();
        const body = await parseJsonBody(request);
        const { releaseIdeaIds = [] } = body;
        if (!Array.isArray(releaseIdeaIds) || !releaseIdeaIds.every(id => typeof id === "string" && id.length)) {
          throw new DomainError({ code: "invalid_input", message: "Supply a list of unfinished idea IDs." });
        }
        const result = mutations.archiveEpic(epicId, version, readRequiredString(body, "fingerprint"), releaseIdeaIds,
          requireRequestId(request, body));
        const data = { snapshotDelta: buildBoardSnapshotDelta(domain, {
          epicIds: [epicId], ideaIds: readStringArray(result.responseData.ideaIds),
        }) };
        return result.state === "replay" || !result.responseData.changed ? jsonResponse(200, { ok: true, data }) : respondWithMutation(data);
      }

      const archivedIdeaIds = (epicId: string, status?: string) => status === "done"
        ? listIdeas(context.db, { epicId, status: "archived" }).map(idea => idea.id) : [];

        const epicCascadeMatch = request.method === "PATCH" ? url.pathname.match(/^\/api\/epics\/([^/]+)\/cascade$/u) : null;
        if (epicCascadeMatch) {
          const epicId = epicCascadeMatch[1] ?? "";
          const body = await parseJsonBody(request);
          const status = readRequiredString(body, "status");
          const ifMatch = parseIfMatchHeader(request);
          if (ifMatch === null) {
            return preconditionRequiredResponse();
          }
          // CAS path: precondition is enforced inside the write transaction
          // (see PreconditionFailedError catch below).
          const plan = mutations.updateEpicStatusCascadeWithIfMatch(epicId, ifMatch, status);
          return respondWithMutationDelta({
            plan,
          }, {
            epicIds: [epicId],
            ideaIds: archivedIdeaIds(epicId, status),
            taskIds: plan.orderedChanges.filter((change) => change.kind === "task").map((change) => change.id),
            subtaskIds: plan.orderedChanges.filter((change) => change.kind === "subtask").map((change) => change.id),
          });
        }

      const epicMatch = request.method === "PATCH" ? url.pathname.match(/^\/api\/epics\/([^/]+)$/u) : null;
        if (epicMatch) {
        const epicId = epicMatch[1] ?? "";
        const body = await parseJsonBody(request);
        const ifMatch = parseIfMatchHeader(request);
        if (ifMatch === null) {
          return preconditionRequiredResponse();
        }
        const epicInput = {
          title: readOptionalString(body, "title"),
          description: readOptionalString(body, "description"),
          status: readOptionalString(body, "status"),
        };
        const epic = mutations.updateEpicWithIfMatch(epicId, ifMatch, epicInput);
          return respondWithMutationDelta({ epic }, { epicIds: [epic.id], ideaIds: archivedIdeaIds(epicId, epicInput.status) });
        }

      const taskMatch = request.method === "PATCH" ? url.pathname.match(/^\/api\/tasks\/([^/]+)$/u) : null;
      if (taskMatch) {
        const taskId = taskMatch[1] ?? "";
        const body = await parseJsonBody(request);
        const ifMatch = parseIfMatchHeader(request);
        if (ifMatch === null) {
          return preconditionRequiredResponse();
        }
        const taskInput = {
          title: readOptionalString(body, "title"),
          description: readOptionalString(body, "description"),
          status: readOptionalString(body, "status"),
          owner: readOptionalNullableString(body, "owner"),
        };
        const task = mutations.updateTaskWithIfMatch(taskId, ifMatch, taskInput);
          return respondWithMutationDelta({ task }, { epicIds: [task.epicId], taskIds: [task.id] });
        }

      const subtaskMatch = request.method === "PATCH" ? url.pathname.match(/^\/api\/subtasks\/([^/]+)$/u) : null;
      if (subtaskMatch) {
        const subtaskId = subtaskMatch[1] ?? "";
        const body = await parseJsonBody(request);
        const ifMatch = parseIfMatchHeader(request);
        if (ifMatch === null) {
          return preconditionRequiredResponse();
        }
        const subtaskInput = {
          title: readOptionalString(body, "title"),
          description: readOptionalString(body, "description"),
          status: readOptionalString(body, "status"),
          owner: readOptionalNullableString(body, "owner"),
        };
        const subtask = mutations.updateSubtaskWithIfMatch(subtaskId, ifMatch, subtaskInput);
          const task = domain.getTaskOrThrow(subtask.taskId);
          return respondWithMutationDelta({ subtask }, { epicIds: [task.epicId], taskIds: [task.id], subtaskIds: [subtask.id] });
        }

      if (request.method === "POST" && url.pathname === "/api/subtasks") {
        const body = await parseJsonBody(request);
        const idempotencyKey = readIdempotencyKey(request, body);
        const requestFingerprint = buildCreateSubtaskFingerprint(body);
        if (!idempotencyKey) {
          const subtask = mutations.createSubtask({
            taskId: readRequiredString(body, "taskId"),
            title: readRequiredString(body, "title"),
            description: readOptionalString(body, "description"),
            status: readOptionalString(body, "status"),
          });
          const task = domain.getTaskOrThrow(subtask.taskId);
          const responseData = {
            subtask,
            snapshotDelta: buildBoardSnapshotDelta(domain, {
              epicIds: [task.epicId],
              taskIds: [task.id],
              subtaskIds: [subtask.id],
            }),
          };
          return respondWithMutation(responseData, 201);
        }

        const result = mutations.createSubtaskAtomicallyWithIdempotency({
          taskId: readRequiredString(body, "taskId"),
          title: readRequiredString(body, "title"),
          description: readOptionalString(body, "description"),
          status: readOptionalString(body, "status"),
          claim: {
            scope: "subtask",
            idempotencyKey,
            requestFingerprint,
            conflictMessage: "Idempotency key cannot be reused for a different subtask request",
          },
          buildResponseData: ({ subtask, domain: transactionDomain }) => {
            const task = transactionDomain.getTaskOrThrow(subtask.taskId);
            return {
              subtask,
              snapshotDelta: buildBoardSnapshotDelta(transactionDomain, {
                epicIds: [task.epicId],
                taskIds: [task.id],
                subtaskIds: [subtask.id],
              }),
            };
          },
        });
        const replaySubtaskId = readRecordId(result.responseData.subtask);
        const replayTaskId = replaySubtaskId ? domain.getSubtask(replaySubtaskId)?.taskId ?? null : null;
        const replayEpicId = replayTaskId ? domain.getTask(replayTaskId)?.epicId ?? null : null;
        return respondWithMutation(result.state === "replay"
          ? withFreshReplaySnapshotDelta(domain, result.responseData, {
            epicIds: replayEpicId ? [replayEpicId] : [],
            taskIds: replayTaskId ? [replayTaskId] : [],
            subtaskIds: replaySubtaskId ? [replaySubtaskId] : [],
          })
          : result.responseData, result.status);
      }

        const deleteSubtaskMatch = request.method === "DELETE" ? url.pathname.match(/^\/api\/subtasks\/([^/]+)$/u) : null;
        if (deleteSubtaskMatch) {
          const subtaskId = deleteSubtaskMatch[1] ?? "";
          const idempotencyKey = request.headers.get("x-trekoon-idempotency-key")?.trim() || null;
          const requestFingerprint = buildDeleteSubtaskFingerprint(subtaskId);
          if (!idempotencyKey) {
            const existingSubtask = domain.getSubtaskOrThrow(subtaskId);
            const task = domain.getTaskOrThrow(existingSubtask.taskId);
            const { deletedDependencyIds } = mutations.deleteSubtask(subtaskId);
            const responseData = {
              subtaskId,
              deleted: true,
              snapshotDelta: buildBoardSnapshotDelta(domain, {
                epicIds: [task.epicId],
                taskIds: [task.id],
                deletedSubtaskIds: [subtaskId],
                deletedDependencyIds,
              }),
            };
            return respondWithMutation(responseData, 200);
          }

          const result = mutations.deleteSubtaskAtomicallyWithIdempotency({
            id: subtaskId,
            claim: {
              scope: "deleted_subtask",
              idempotencyKey,
              requestFingerprint,
              conflictMessage: "Idempotency key cannot be reused for a different subtask delete request",
            },
            buildResponseData: ({ subtaskId: deletedSubtaskId, deletedDependencyIds, domain: transactionDomain, taskId, epicId }) => ({
              subtaskId: deletedSubtaskId,
              deleted: true,
              snapshotDelta: buildBoardSnapshotDelta(transactionDomain, {
                epicIds: [epicId],
                taskIds: [taskId],
                deletedSubtaskIds: [deletedSubtaskId],
                deletedDependencyIds,
              }),
            }),
          });
          const replaySnapshotDelta = readSnapshotDelta(result.responseData);
          return respondWithMutation(result.state === "replay"
            ? withFreshReplaySnapshotDelta(domain, result.responseData, {
              epicIds: readRecordIds(replaySnapshotDelta?.epics),
              taskIds: readRecordIds(replaySnapshotDelta?.tasks),
              deletedSubtaskIds: readStringArray(replaySnapshotDelta?.deletedSubtaskIds),
              deletedDependencyIds: readStringArray(replaySnapshotDelta?.deletedDependencyIds),
            })
            : result.responseData, result.status);
        }

      if (request.method === "POST" && url.pathname === "/api/dependencies") {
        const body = await parseJsonBody(request);
        const sourceId = readRequiredString(body, "sourceId");
        const dependsOnId = readRequiredString(body, "dependsOnId");
        const idempotencyKey = readIdempotencyKey(request, body);
        const requestFingerprint = buildDependencyFingerprint(sourceId, dependsOnId);
        if (!idempotencyKey) {
          const dependency = mutations.addDependency(sourceId, dependsOnId);
          const responseData = {
            dependency,
            snapshotDelta: buildBoardSnapshotDelta(domain, {
              taskIds: compactIds([dependency.sourceKind === "task" ? dependency.sourceId : "", dependency.dependsOnKind === "task" ? dependency.dependsOnId : ""]),
              subtaskIds: compactIds([dependency.sourceKind === "subtask" ? dependency.sourceId : "", dependency.dependsOnKind === "subtask" ? dependency.dependsOnId : ""]),
              dependencyIds: [dependency.id],
            }),
          };
          return respondWithMutation(responseData, 201);
        }

        const result = mutations.addDependencyAtomicallyWithIdempotency({
          sourceId,
          dependsOnId,
          claim: {
            scope: "dependency",
            idempotencyKey,
            requestFingerprint,
            conflictMessage: "Idempotency key cannot be reused for a different dependency request",
          },
          buildResponseData: ({ dependency, domain: transactionDomain }) => ({
            dependency,
            snapshotDelta: buildBoardSnapshotDelta(transactionDomain, {
              taskIds: compactIds([dependency.sourceKind === "task" ? dependency.sourceId : "", dependency.dependsOnKind === "task" ? dependency.dependsOnId : ""]),
              subtaskIds: compactIds([dependency.sourceKind === "subtask" ? dependency.sourceId : "", dependency.dependsOnKind === "subtask" ? dependency.dependsOnId : ""]),
              dependencyIds: [dependency.id],
            }),
            }),
        });
        const replayDependency = result.responseData.dependency;
        const replayDependencyId = readRecordId(replayDependency);
        const replaySelection = replayDependency && typeof replayDependency === "object"
          ? {
            taskIds: compactIds([
              (replayDependency as { sourceKind?: unknown; sourceId?: unknown }).sourceKind === "task"
                ? ((replayDependency as { sourceId?: unknown }).sourceId as string ?? "")
                : "",
              (replayDependency as { dependsOnKind?: unknown; dependsOnId?: unknown }).dependsOnKind === "task"
                ? ((replayDependency as { dependsOnId?: unknown }).dependsOnId as string ?? "")
                : "",
            ]),
            subtaskIds: compactIds([
              (replayDependency as { sourceKind?: unknown; sourceId?: unknown }).sourceKind === "subtask"
                ? ((replayDependency as { sourceId?: unknown }).sourceId as string ?? "")
                : "",
              (replayDependency as { dependsOnKind?: unknown; dependsOnId?: unknown }).dependsOnKind === "subtask"
                ? ((replayDependency as { dependsOnId?: unknown }).dependsOnId as string ?? "")
                : "",
            ]),
            dependencyIds: replayDependencyId ? [replayDependencyId] : [],
          }
          : { dependencyIds: [] };
        return respondWithMutation(result.state === "replay"
          ? withFreshReplaySnapshotDelta(domain, result.responseData, replaySelection)
          : result.responseData, result.status);
      }

      if (request.method === "DELETE" && url.pathname === "/api/dependencies") {
        const sourceId = url.searchParams.get("sourceId") ?? "";
        const dependsOnId = url.searchParams.get("dependsOnId") ?? "";
        const idempotencyKey = request.headers.get("x-trekoon-idempotency-key")?.trim() || null;
        const requestFingerprint = buildDependencyFingerprint(sourceId, dependsOnId);
        if (!idempotencyKey) {
          const existingDependencyIds = domain.listDependencies(sourceId)
            .filter((dependency) => dependency.dependsOnId === dependsOnId)
            .map((dependency) => dependency.id);
          const removed = mutations.removeDependency(sourceId, dependsOnId);
          if (removed === 0) {
            throw new DomainError({
              code: "not_found",
              message: "Dependency edge not found",
              details: {
                sourceId,
                dependsOnId,
              },
            });
          }
          const responseData = {
            sourceId,
            dependsOnId,
            removed,
            snapshotDelta: buildBoardSnapshotDelta(domain, {
              taskIds: compactIds([domain.getTask(sourceId)?.id ?? "", domain.getTask(dependsOnId)?.id ?? ""]),
              subtaskIds: compactIds([domain.getSubtask(sourceId)?.id ?? "", domain.getSubtask(dependsOnId)?.id ?? ""]),
              deletedDependencyIds: existingDependencyIds,
            }),
          };
          return respondWithMutation(responseData, 200);
        }

        const result = mutations.removeDependencyAtomicallyWithIdempotency({
          sourceId,
          dependsOnId,
          claim: {
            scope: "deleted_dependency",
            idempotencyKey,
            requestFingerprint,
            conflictMessage: "Idempotency key cannot be reused for a different dependency delete request",
          },
          buildResponseData: ({ sourceId: deletedSourceId, dependsOnId: deletedDependsOnId, removed, existingDependencyIds, domain: transactionDomain }) => ({
            sourceId: deletedSourceId,
            dependsOnId: deletedDependsOnId,
            removed,
            snapshotDelta: buildBoardSnapshotDelta(transactionDomain, {
              taskIds: compactIds([transactionDomain.getTask(deletedSourceId)?.id ?? "", transactionDomain.getTask(deletedDependsOnId)?.id ?? ""]),
              subtaskIds: compactIds([transactionDomain.getSubtask(deletedSourceId)?.id ?? "", transactionDomain.getSubtask(deletedDependsOnId)?.id ?? ""]),
              deletedDependencyIds: existingDependencyIds,
            }),
          }),
        });
        const replaySnapshotDelta = readSnapshotDelta(result.responseData);
        return respondWithMutation(result.state === "replay"
          ? withFreshReplaySnapshotDelta(domain, result.responseData, {
            taskIds: compactIds([domain.getTask(sourceId)?.id ?? "", domain.getTask(dependsOnId)?.id ?? ""]),
            subtaskIds: compactIds([domain.getSubtask(sourceId)?.id ?? "", domain.getSubtask(dependsOnId)?.id ?? ""]),
            deletedDependencyIds: readStringArray(replaySnapshotDelta?.deletedDependencyIds),
          })
          : result.responseData, result.status);
      }

      return jsonResponse(404, {
        ok: false,
        error: {
          code: "not_found",
          message: "Unknown board route.",
        },
      });
    } catch (error: unknown) {
      // PreconditionFailedError is a typed signal from the *WithIfMatch
      // CAS variants. It carries the freshly-fetched currentVersion so
      // the 409 payload is always consistent with the post-rollback state.
      if (error instanceof PreconditionFailedError) {
        return preconditionFailedResponse({
          entityKind: error.entityKind,
          entityId: error.entityId,
          currentVersion: error.currentVersion,
          providedVersion: error.providedVersion,
        });
      }

      const routeError = describeBoardError(mutations, error, requestLabel);
      return jsonResponse(routeError.status, {
        ok: false,
        error: {
          code: routeError.code,
          message: routeError.message,
          ...(routeError.details === undefined ? {} : { details: routeError.details }),
        },
      });
    }
  };
}
