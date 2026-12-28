import { Buffer } from "node:buffer";

import { DomainError } from "../domain/types";
import { failResult } from "../io/output";
import { type CliResult } from "../runtime/command-types";
import { suggestOptions } from "./arg-parser";

interface UnexpectedFailureOptions {
  readonly command: string;
  readonly human: string;
  readonly data?: Record<string, unknown>;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

function readErrorMessage(error: unknown): string | null {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  if (typeof error === "object" && error !== null && "message" in error) {
    const candidate = (error as { message?: unknown }).message;
    if (typeof candidate === "string") {
      return candidate;
    }
  }

  return null;
}

// Keys whose values must never appear in surfaced error output.
// Handles formats: key=val, key: val, key="val", 'key':'val', "key":"val",
// Authorization: Bearer val, Authorization: Basic val.
const SENSITIVE_KEY_PATTERN =
  /(["']?)(token|secret|password|bearer|authorization|api[_-]?key|client[_-]?secret|private[_-]?key|cookie|session[_-]?id|trekoon_board_session(?:_\d+)?)(["']?\s*[:=]\s*(?:Bearer\s+|Basic\s+)?["']?)([^\s"',;&\]}{)<>]+)/giu;

// Tag-style sensitive values: <key>value</key>.
const SENSITIVE_TAG_PATTERN =
  /(<\s*(token|secret|password|bearer|authorization|api[_-]?key|client[_-]?secret|private[_-]?key|cookie|session[_-]?id|trekoon_board_session(?:_\d+)?)\s*>)([^<]+)/giu;

// Standalone "Bearer xyz" / "Basic xyz" anywhere in the message.
// SENSITIVE_KEY_PATTERN runs first and consumes Authorization: Bearer/Basic forms; this
// catches bare occurrences that remain (e.g. "got Bearer eyJ..." or "auth: Basic dXNl...").
const STANDALONE_AUTH_SCHEME_PATTERN = /\b(Bearer|Basic)\s+([A-Za-z0-9._\-+/=]+)/giu;

// JWT shape heuristic: three base64url segments separated by dots, each starting
// with a base64url-encoded JSON header/payload/signature. The first two segments
// of any JWT begin with "eyJ" because they encode JSON objects (`{"...`).
// Catches bare JWTs that slip past the keyed and Bearer/Basic patterns above
// (e.g. raw token pasted into an error message without an "Authorization:" prefix).
const JWT_PATTERN = /\beyJ[A-Za-z0-9_\-]+\.eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/gu;

export function redactSensitive(input: string, context: "error" | "prose" = "error"): string {
  const keyRedacted = input.replace(
    SENSITIVE_KEY_PATTERN,
    (_match, open, key, sep) => `${open}${key}${sep}REDACTED`,
  );
  const tagRedacted = keyRedacted.replace(
    SENSITIVE_TAG_PATTERN,
    (_match, openTag) => `${openTag}REDACTED`,
  );
  const authRedacted = tagRedacted.replace(
    STANDALONE_AUTH_SCHEME_PATTERN,
    (match, scheme: string, value: string) => {
      // "Basic exercises" is ordinary prose. A standalone Basic credential encodes user:password.
      // Authorization headers have already been masked, including malformed ones.
      if (context === "prose" && scheme.toLowerCase() === "basic" && !Buffer.from(value, "base64").includes(":")) return match;
      return `${scheme} REDACTED`;
    },
  );
  return authRedacted.replace(JWT_PATTERN, "REDACTED");
}

function sanitizeErrorMessage(message: string): string {
  const normalized = redactSensitive(message.replace(/\s+/gu, " ").trim());
  if (normalized.length <= 240) {
    return normalized;
  }

  return `${normalized.slice(0, 237)}...`;
}

function isSqliteBusyMessage(message: string): boolean {
  const normalized = sanitizeErrorMessage(message).toLowerCase();
  const hasDatabaseContext = normalized.includes("sqlite") || normalized.includes("database");
  const hasBusySignal =
    normalized.includes("sqlite_busy") ||
    normalized.includes("database is locked") ||
    normalized.includes("database schema is locked") ||
    normalized.includes("database table is locked") ||
    normalized.includes("busy");

  return hasDatabaseContext && hasBusySignal;
}

export function sqliteBusyFailure(command: string, error: unknown): CliResult | null {
  const message = readErrorMessage(error);
  if (message === null || !isSqliteBusyMessage(message)) {
    return null;
  }

  const safeMessage = sanitizeErrorMessage(message);
  return failResult({
    command,
    human: `Trekoon database is busy. ${safeMessage}`,
    data: {
      code: "database_busy",
      reason: "database_busy",
      databaseMessage: safeMessage,
    },
    error: {
      code: "database_busy",
      message: `Trekoon database is busy: ${safeMessage}`,
    },
  });
}

export function unexpectedFailureResult(error: unknown, options: UnexpectedFailureOptions): CliResult {
  if (error instanceof DomainError) {
    return failResult({
      command: options.command,
      human: error.message,
      data: {
        code: error.code,
        ...(error.details ?? {}),
      },
      error: {
        code: error.code,
        message: error.message,
      },
    });
  }

  const busyFailure = sqliteBusyFailure(options.command, error);
  if (busyFailure !== null) {
    return busyFailure;
  }

  return failResult({
    command: options.command,
    human: options.human,
    data: options.data ?? {},
    error: {
      code: options.errorCode ?? "internal_error",
      message: options.errorMessage ?? options.human,
    },
  });
}

export function safeErrorMessage(error: unknown, fallback: string): string {
  const message = readErrorMessage(error);
  return message === null ? fallback : sanitizeErrorMessage(message);
}

export function optionLabel(option: string): string {
  const [name = "", inlineValue] = option.split("=", 2);
  return `--${redactSensitive(name)}${inlineValue === undefined ? "" : "=REDACTED"}`;
}

export function commandLabel(command: string): string {
  return command.startsWith("--") ? optionLabel(command.slice(2)) : redactSensitive(command);
}

export function unknownOption(command: string, option: string, allowedOptions: readonly string[]): CliResult {
  const label = optionLabel(option);
  const [name = ""] = option.split("=", 1);
  const suggestions = suggestOptions(name, allowedOptions).map((suggestion) => `--${suggestion}`);
  const suggestionMessage = suggestions.length > 0 ? ` Did you mean ${suggestions.join(" or ")}?` : "";
  return failResult({
    command,
    human: `Unknown option ${label}.${suggestionMessage}`,
    data: {
      option: label,
      allowedOptions: allowedOptions.map((option) => `--${option}`),
      suggestions,
    },
    error: {
      code: "unknown_option",
      message: `Unknown option ${label}`,
    },
  });
}

export function failMissingOptionValue(command: string, option: string): CliResult {
  return failResult({
    command,
    human: `Option --${option} requires a value.`,
    data: {
      code: "invalid_input",
      option,
    },
    error: {
      code: "invalid_input",
      message: `Option --${option} requires a value`,
    },
  });
}

export function failUnexpectedPositionals(command: string, unexpected: readonly string[]): CliResult {
  const message = `Unexpected positional arguments: ${unexpected.join(", ")}.`;
  return failResult({
    command,
    human: message,
    data: { unexpectedPositionals: unexpected },
    error: { code: "invalid_input", message },
  });
}
