import { encode } from "@toon-format/toon";
import {
  type CliResult,
  type ContractMetadata,
  type OutputMode,
  type ToonEnvelope,
  type ToonError,
} from "../runtime/command-types";

const CONTRACT_VERSION = "1.0.0";

export interface RenderOptions {
  readonly verbose?: boolean;
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }

  return (hash >>> 0).toString(16).padStart(8, "0");
}

function createContractMetadata(result: CliResult): ContractMetadata {
  const requestSignature = JSON.stringify({
    ok: result.ok,
    command: result.command,
    data: result.data,
    error: result.error ?? null,
    meta: result.meta ?? null,
  });

  return {
    contractVersion: CONTRACT_VERSION,
    requestId: `req-${hashString(requestSignature)}`,
  };
}

export interface ResultInput {
  readonly command: string;
  readonly data: unknown;
  readonly human: string;
  readonly meta?: Record<string, unknown>;
}

export function okResult(input: ResultInput): CliResult {
  const base: CliResult = {
    ok: true,
    command: input.command,
    data: input.data,
    human: input.human,
  };

  if (!input.meta) {
    return base;
  }

  return {
    ...base,
    meta: input.meta,
  };
}

export function failResult(input: ResultInput & { readonly error: ToonError }): CliResult {
  const base: CliResult = {
    ok: false,
    command: input.command,
    data: input.data,
    human: input.human,
    error: input.error,
  };

  if (!input.meta) {
    return base;
  }

  return {
    ...base,
    meta: input.meta,
  };
}

export function toToonEnvelope(result: CliResult, options: RenderOptions = {}): ToonEnvelope {
  // Contract metadata (contractVersion/requestId) is opt-in via --verbose;
  // default machine output stays slim.
  const verbose: boolean = options.verbose ?? false;

  return {
    ok: result.ok,
    command: result.command,
    data: result.data,
    ...(verbose ? { metadata: createContractMetadata(result) } : {}),
    ...(result.error ? { error: result.error } : {}),
    ...(result.meta ? { meta: result.meta } : {}),
  };
}

export function renderResult(result: CliResult, mode: OutputMode, options: RenderOptions = {}): string {
  const envelope: ToonEnvelope = toToonEnvelope(result, options);

  if (mode === "json") {
    return JSON.stringify(envelope);
  }

  if (mode === "toon") {
    return encode(envelope);
  }

  return result.human;
}
