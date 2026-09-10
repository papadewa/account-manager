/**
 * Bug-report diagnostics contract (Phase J) — single implementation shared by
 * Electron main and the Desktop renderer (both toolchains include `shared/`).
 *
 * Whitelist-based: only the keys below may ever enter a diagnostic payload.
 * Sanitization happens at CAPTURE TIME, never just before submission.
 */

export const DIAGNOSTIC_MAX_BYTES = 8192;
export const SANITIZED_STACK_MAX_BYTES = 4096;
export const SANITIZED_STACK_MAX_FRAMES = 40;

export const MEMORY_BUCKETS = [0, 1, 2, 4, 8, 16, 32, 64, 128] as const;
export type MemoryBucket = typeof MEMORY_BUCKETS[number];

/** Deterministic GB → bucket mapping (largest bucket <= GB). */
export function toMemoryBucket(gigabytes: number): MemoryBucket {
  if (!Number.isFinite(gigabytes) || gigabytes <= 0) return 0;
  let bucket: MemoryBucket = 0;
  for (const b of MEMORY_BUCKETS) {
    if (gigabytes >= b) bucket = b;
    else break;
  }
  return bucket;
}

export const DIAGNOSTIC_ERROR_CODES = [
  "UNKNOWN",
  "NETWORK_UNAVAILABLE",
  "AUTH_FAILED",
  "OAUTH_FAILED",
  "TOKEN_EXPIRED",
  "STARTUP_FAILED",
  "CRASH",
  "TIMEOUT",
  "INTERNAL_SERVER_ERROR",
] as const;
export type DiagnosticErrorCode = typeof DIAGNOSTIC_ERROR_CODES[number];

export function isDiagnosticErrorCode(value: unknown): value is DiagnosticErrorCode {
  return typeof value === "string" && (DIAGNOSTIC_ERROR_CODES as readonly string[]).includes(value);
}

export const DIAGNOSTIC_PROCESS_CONTEXTS = ["main", "renderer", "startup"] as const;
export type DiagnosticProcessContext = typeof DIAGNOSTIC_PROCESS_CONTEXTS[number];

export const DIAGNOSTIC_FEATURE_CONTEXTS = [
  "startup", "auth", "browser", "groups", "accounts", "presets", "extensions", "updates", "other",
] as const;
export type DiagnosticFeatureContext = typeof DIAGNOSTIC_FEATURE_CONTEXTS[number];

export interface SanitizedDiagnosticEvent {
  timestamp: string;
  lastErrorCode: DiagnosticErrorCode;
  processContext: DiagnosticProcessContext;
  featureContext: DiagnosticFeatureContext;
  sanitizedStack?: string;
}

/** UTF-8 byte length without Node Buffer (works in main and browser). */
export function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

export interface BugDiagnostics {
  tabCount?: number;
  groupCount?: number;
  accountCount?: number;
  presetCount?: number;
  architecture?: "x64" | "arm64" | "ia32";
  memoryTotalGB?: number;
  memoryFreeGB?: number;
  lastErrorCode?: DiagnosticErrorCode;
  sanitizedStack?: string;
  processContext?: DiagnosticProcessContext;
  timestamp?: string;
  featureContext?: DiagnosticFeatureContext;
}

// Credential/secret/path/URL patterns — anything matching is dropped, never sent.
const SECRET_PATTERN = /bearer\s|eyJ[A-Za-z0-9_-]+\.|AM-[A-Z]+(?:-[A-Z0-9]+)+|(?:password|passwd|token|cookie|secret|authorization|license.?key|oauth.?code|pkce|session|private.?key|api.?key)\s*[=:]/i;
const PATH_PATTERN = /[A-Z]:[\\/]|\\\\|\/Users\/|\/home\/|\/tmp\/|\/var\//;
const URL_PATTERN = /[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const QUERY_PATTERN = /[?#]/;

// Accepted sanitized frame: `at name (base.ext:line:col)` or `at base.ext:line:col`.
const FRAME_PATTERN = /^at (?:[A-Za-z_$][\w.$<>-]{0,80} )?\(?[A-Za-z0-9_-]{1,80}\.(?:js|cjs|mjs|ts|tsx):[1-9]\d{0,6}:[1-9]\d{0,6}\)?$/;

function basenameOf(file: string): string | null {
  const base = file.split(/[\\/]/).pop() || "";
  if (!/^[A-Za-z0-9_-]{1,80}\.(?:js|cjs|mjs|ts|tsx)$/.test(base)) return null;
  return base;
}

function sanitizeFrameLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  if (SECRET_PATTERN.test(trimmed) || URL_PATTERN.test(trimmed) || QUERY_PATTERN.test(trimmed) || PATH_PATTERN.test(trimmed)) return null;
  // Strip V8 extras: "at fn (args) ..." → keep `at fn (file:line:col)` shape only.
  const m = trimmed.match(/^at\s+(.*?)\s*(\(?)([^\s()]*\.(?:js|cjs|mjs|ts|tsx)):([1-9]\d{0,6}):([1-9]\d{0,6})\)?\s*$/);
  if (!m) return null;
  const [, rawName, paren, rawFile, lineNo, colNo] = m;
  const base = basenameOf(rawFile);
  if (!base) return null;
  let name = (rawName || "").trim();
  // Reject argument lists and exotic constructs.
  if (/[("',;=]/.test(name)) return null;
  if (name && !/^[A-Za-z_$][\w.$<>-]{0,80}$/.test(name)) return null;
  const frame = name ? `at ${name} (${base}:${lineNo}:${colNo})` : `at ${base}:${lineNo}:${colNo}`;
  if (!FRAME_PATTERN.test(frame)) return null;
  return frame;
}

/**
 * Strict stack sanitizer. Input: Error instance, stack string, or anything.
 * Output: newline-joined safe frames, or null when nothing survives.
 * Never returns raw headers, messages, paths, URLs, or arguments.
 */
export function sanitizeStack(input: unknown): string | null {
  let text = "";
  if (typeof input === "string") text = input;
  else if (input && typeof (input as Error).stack === "string") text = (input as Error).stack as string;
  else return null;
  const frames: string[] = [];
  for (const line of text.split("\n")) {
    if (frames.length >= SANITIZED_STACK_MAX_FRAMES) break;
    // Skip the error header line ("Error: ..." / "TypeError: ...").
    if (frames.length === 0 && /^(?:[A-Za-z_$][\w$]*Error|Error)\s*:/.test(line.trim())) continue;
    const frame = sanitizeFrameLine(line);
    if (frame) frames.push(frame);
  }
  if (frames.length === 0) return null;
  let out = frames.join("\n");
  if (utf8Length(out) > SANITIZED_STACK_MAX_BYTES) {
    // Truncate whole frames from the tail to fit.
    while (frames.length > 0 && utf8Length(frames.join("\n")) > SANITIZED_STACK_MAX_BYTES) frames.pop();
    if (frames.length === 0) return null;
    out = frames.join("\n");
  }
  return out;
}

/** Validate a fully-assembled diagnostics object against the backend contract shape. */
export function isSafeDiagnostics(value: unknown): value is BugDiagnostics {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const allowed = new Set([
    "tabCount", "groupCount", "accountCount", "presetCount", "architecture",
    "memoryTotalGB", "memoryFreeGB", "lastErrorCode", "sanitizedStack",
    "processContext", "timestamp", "featureContext",
  ]);
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!allowed.has(key)) return false;
    if (["tabCount", "groupCount", "accountCount", "presetCount"].includes(key)) {
      if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0 || item > 1_000_000) return false;
    } else if (key === "memoryTotalGB" || key === "memoryFreeGB") {
      if (typeof item !== "number" || !(MEMORY_BUCKETS as readonly number[]).includes(item)) return false;
    } else if (key === "architecture") {
      if (item !== "x64" && item !== "arm64" && item !== "ia32") return false;
    } else if (key === "lastErrorCode") {
      if (!isDiagnosticErrorCode(item)) return false;
    } else if (key === "processContext") {
      if (!(DIAGNOSTIC_PROCESS_CONTEXTS as readonly string[]).includes(item as string)) return false;
    } else if (key === "featureContext") {
      if (!(DIAGNOSTIC_FEATURE_CONTEXTS as readonly string[]).includes(item as string)) return false;
    } else if (key === "timestamp") {
      if (typeof item !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item)) return false;
    } else if (key === "sanitizedStack") {
      if (typeof item !== "string" || utf8Length(item) > SANITIZED_STACK_MAX_BYTES) return false;
    }
  }
  return true;
}
