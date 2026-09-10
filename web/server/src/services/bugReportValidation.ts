import { AppError } from "../middleware/errorHandler.js";

export const BUG_CATEGORIES = ["BUG", "CRASH", "AUTH", "PERFORMANCE", "OTHER"] as const;
export const BUG_STATUSES = ["NEW", "IN_PROGRESS", "RESOLVED", "CLOSED"] as const;
export type BugStatus = typeof BUG_STATUSES[number];
export type BugCategory = typeof BUG_CATEGORIES[number];
export function invalid(message = "Invalid bug report fields."): never { throw new AppError(400, "INVALID_BUG_REPORT", message); }
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) invalid();
  return value as Record<string, unknown>;
}
function onlyKeys(value: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(value).some(key => !keys.includes(key))) invalid("Unknown or protected bug report field.");
}
function text(value: unknown, max: number, required = false): string | null {
  if (value === undefined && !required) return null;
  if (typeof value !== "string" || value.length > max || value.includes("\0")) invalid();
  const clean = value.trim();
  if (required && !clean) invalid();
  return clean || null;
}
function choice<T extends string>(value: unknown, values: readonly T[]): T {
  if (typeof value !== "string" || !values.includes(value as T)) invalid();
  return value as T;
}
// Defense in depth, not a claim of perfect secret detection in user-authored text.
const secretPattern = /bearer\s|eyJ[A-Za-z0-9_-]+\.|AM-[A-Z]+(?:-[A-Z0-9]+)+|(?:password|token|cookie|secret|authorization|license.?key|oauth.?code|pkce|session)\s*[=:]|:\/\/|[A-Z]:[\\/]|\\\\|\/Users\/|\/home\//i;
function safeMetadata(value: unknown, max: number): string | null {
  const clean = text(value, max);
  if (clean && (secretPattern.test(clean) || !/^[a-zA-Z0-9 ._()+-]+$/.test(clean))) invalid("Unsafe diagnostic metadata.");
  return clean;
}
export function serializeDiagnostics(value: unknown): string | null {
  if (value === undefined) return null;
  const data = object(value);
  const counts = ["tabCount", "groupCount", "accountCount", "presetCount"];
  const keys = [...counts, "architecture", "memoryTotalGB", "memoryFreeGB", "lastErrorCode", "sanitizedStack", "processContext", "timestamp", "featureContext"];
  onlyKeys(data, keys);
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(data).sort()) {
    const item = data[key];
    if (counts.includes(key)) {
      if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0 || item > 1_000_000) invalid();
      result[key] = item;
    } else if (key === "memoryTotalGB" || key === "memoryFreeGB") {
      if (typeof item !== "number" || ![0, 1, 2, 4, 8, 16, 32, 64, 128].includes(item)) invalid();
      result[key] = item;
    } else if (key === "architecture") result[key] = choice(item, ["x64", "arm64", "ia32"]);
    else if (key === "processContext") result[key] = choice(item, ["main", "renderer", "startup"]);
    else if (key === "featureContext") result[key] = choice(item, ["startup", "auth", "browser", "groups", "accounts", "presets", "extensions", "updates", "other"]);
    else if (key === "lastErrorCode") result[key] = choice(item, ["UNKNOWN", "NETWORK_UNAVAILABLE", "AUTH_FAILED", "OAUTH_FAILED", "TOKEN_EXPIRED", "STARTUP_FAILED", "CRASH", "TIMEOUT", "INTERNAL_SERVER_ERROR"]);
    else if (key === "timestamp") {
      if (typeof item !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(item) || !Number.isFinite(Date.parse(item)) || new Date(item).toISOString() !== item) invalid();
      result[key] = item;
    } else if (key === "sanitizedStack") {
      if (typeof item !== "string" || Buffer.byteLength(item, "utf8") > 4096 || secretPattern.test(item)) invalid("Only bounded sanitized frames are accepted.");
      const frames = item ? item.split("\n") : [];
      // Basenames only: no error message, absolute paths, URLs, arguments or arbitrary log lines.
      if (frames.length > 40 || frames.some(frame => !/^at (?:[A-Za-z_$][\w.$<>-]{0,80} )?\(?[A-Za-z0-9_-]{1,80}\.(?:js|cjs|mjs|ts|tsx):[1-9]\d{0,6}:[1-9]\d{0,6}\)?$/.test(frame))) invalid("Only bounded sanitized frames are accepted.");
      result[key] = item;
    }
  }
  const serialized = JSON.stringify(result);
  if (Buffer.byteLength(serialized, "utf8") > 8192) throw new AppError(400, "DIAGNOSTICS_TOO_LARGE", "Diagnostics must not exceed 8 KB.");
  return serialized;
}
export function validateBugCreate(value: unknown, authenticated: boolean, headerVersion?: string) {
  const data = object(value);
  onlyKeys(data, ["category", "title", "description", "contact_email", "app_version", "platform", "os_info", "diagnostics", "anonymous_reason"]);
  const category = choice(data.category, BUG_CATEGORIES);
  if (!authenticated || data.anonymous_reason !== undefined) {
    const reason = choice(data.anonymous_reason, ["LOGIN_FAILURE", "OAUTH_FAILURE", "STARTUP_FAILURE", "CRASH_BEFORE_AUTH"]);
    if ((["LOGIN_FAILURE", "OAUTH_FAILURE"].includes(reason) && category !== "AUTH") || (reason === "CRASH_BEFORE_AUTH" && category !== "CRASH") || (reason === "STARTUP_FAILURE" && !["BUG", "CRASH"].includes(category))) invalid("Anonymous category does not match the failure context.");
  }
  const contact_email = text(data.contact_email, 254);
  if (contact_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact_email)) invalid("Invalid contact email.");
  const app_version = text(data.app_version ?? headerVersion, 50);
  if (app_version && !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/.test(app_version)) invalid("Invalid app version.");
  const platform = data.platform === undefined ? null : choice(data.platform, ["win32", "darwin", "linux"]);
  return { category, title: text(data.title, 200, true)!, description: text(data.description, 3000, true)!, contact_email,
    app_version, platform, os_info: safeMetadata(data.os_info, 200), diagnostic_data: serializeDiagnostics(data.diagnostics) };
}
export function validateBugPatch(value: unknown): { status?: BugStatus; admin_notes?: string | null } {
  const data = object(value); onlyKeys(data, ["status", "admin_notes"]);
  if (!Object.keys(data).length) invalid();
  return { ...(data.status !== undefined ? { status: choice(data.status, BUG_STATUSES) } : {}),
    ...(data.admin_notes !== undefined ? { admin_notes: text(data.admin_notes, 2000) } : {}) };
}
export function validateBugList(value: unknown) {
  const query = object(value); onlyKeys(query, ["status", "limit", "offset"]);
  const integer = (item: unknown, fallback: number, max: number, min: number) => {
    if (item === undefined) return fallback;
    if (typeof item !== "string" || !/^\d{1,7}$/.test(item) || Number(item) < min || Number(item) > max) invalid("Invalid pagination.");
    return Number(item);
  };
  return { status: query.status === undefined ? undefined : choice(query.status, BUG_STATUSES), limit: integer(query.limit, 25, 100, 1), offset: integer(query.offset, 0, 1_000_000, 0) };
}
