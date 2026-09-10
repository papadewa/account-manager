/**
 * Desktop bug-report diagnostics (Phase J) — main process side.
 *
 * - Bounded memory-only ring buffer: max 50 sanitized events, never persisted.
 * - Snapshot assembly from safe sources only (counts, OS buckets, last error).
 * - No web content, no paths, no secrets ever enter these structures.
 */
import os from "os";
import {
  DIAGNOSTIC_MAX_BYTES,
  isDiagnosticErrorCode,
  sanitizeStack,
  toMemoryBucket,
  utf8Length,
  type BugDiagnostics,
  type DiagnosticErrorCode,
  type DiagnosticFeatureContext,
  type DiagnosticProcessContext,
  type SanitizedDiagnosticEvent,
} from "../../shared/bugDiagnostics.js";

export const MAIN_DIAGNOSTIC_BUFFER_MAX = 50;

export type { BugDiagnostics, SanitizedDiagnosticEvent };

const ring: SanitizedDiagnosticEvent[] = [];

function nowIso(): string {
  return new Date().toISOString();
}

function normalizeContext(value: unknown, allowed: readonly string[], fallback: string): string {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? value : fallback;
}

/**
 * Record a sanitized diagnostic error event. Sanitization happens HERE at
 * capture time; raw Error objects/stacks are never stored.
 */
export function recordMainDiagnosticError(input: {
  code?: unknown;
  processContext?: unknown;
  featureContext?: unknown;
  error?: unknown;
  timestamp?: string;
}): SanitizedDiagnosticEvent {
  const event: SanitizedDiagnosticEvent = {
    timestamp: typeof input.timestamp === "string" ? input.timestamp : nowIso(),
    lastErrorCode: isDiagnosticErrorCode(input.code) ? input.code : "UNKNOWN",
    processContext: normalizeContext(input.processContext, ["main", "renderer", "startup"], "main") as DiagnosticProcessContext,
    featureContext: normalizeContext(
      input.featureContext,
      ["startup", "auth", "browser", "groups", "accounts", "presets", "extensions", "updates", "other"],
      "other",
    ) as DiagnosticFeatureContext,
  };
  const stack = sanitizeStack(input.error);
  if (stack) event.sanitizedStack = stack;
  ring.push(event);
  while (ring.length > MAIN_DIAGNOSTIC_BUFFER_MAX) ring.shift();
  return event;
}

export function getMainDiagnosticCount(): number {
  return ring.length;
}

/** Newest sanitized event, if any. */
export function getLastMainDiagnostic(): SanitizedDiagnosticEvent | null {
  return ring.length > 0 ? ring[ring.length - 1] : null;
}

/** Test/shutdown helper: drop buffered events (memory-only by design). */
export function clearMainDiagnostics(): void {
  ring.length = 0;
}

function mapArchitecture(nodeArch: string): "x64" | "arm64" | "ia32" {
  if (nodeArch === "arm64") return "arm64";
  if (nodeArch === "ia32" || nodeArch === "x32") return "ia32";
  return "x64";
}

function mapPlatform(nodePlatform: string): "win32" | "darwin" | "linux" {
  if (nodePlatform === "darwin") return "darwin";
  if (nodePlatform === "linux") return "linux";
  return "win32";
}

/** Coarse OS release string without hostname, username or paths. */
function safeOsInfo(): string {
  const release = String(os.release() || "").replace(/[^a-zA-Z0-9 ._()+-]/g, "_").slice(0, 60) || "unknown";
  const plat = mapPlatform(os.platform());
  const label = plat === "win32" ? "Windows" : plat === "darwin" ? "macOS" : "Linux";
  return `${label} ${release}`.slice(0, 200);
}

export interface DiagnosticsCounts {
  tabCount: number;
  groupCount: number;
  accountCount: number;
  presetCount: number;
}

function clampCount(value: unknown): number {
  const n = typeof value === "number" ? Math.floor(value) : 0;
  if (!Number.isSafeInteger(n) || n < 0) return 0;
  return Math.min(n, 1_000_000);
}

/**
 * Assemble the backend-compatible diagnostics object from safe sources.
 * Latest ring event supplies error context; counts come from the caller
 * (main passes live store counts); memory is bucketed coarsely.
 */
export function buildDiagnosticsSnapshot(counts: Partial<DiagnosticsCounts>): BugDiagnostics {
  const last = getLastMainDiagnostic();
  const totalGb = os.totalmem() / 1024 ** 3;
  const freeGb = os.freemem() / 1024 ** 3;
  const snapshot: BugDiagnostics = {
    tabCount: clampCount(counts.tabCount),
    groupCount: clampCount(counts.groupCount),
    accountCount: clampCount(counts.accountCount),
    presetCount: clampCount(counts.presetCount),
    architecture: mapArchitecture(os.arch()),
    memoryTotalGB: toMemoryBucket(totalGb),
    memoryFreeGB: toMemoryBucket(freeGb),
    lastErrorCode: (last?.lastErrorCode ?? "UNKNOWN") as DiagnosticErrorCode,
    processContext: (last?.processContext ?? "main") as DiagnosticProcessContext,
    timestamp: nowIso(),
    featureContext: (last?.featureContext ?? "other") as DiagnosticFeatureContext,
  };
  if (last?.sanitizedStack) snapshot.sanitizedStack = last.sanitizedStack;
  return snapshot;
}

/** Canonical serialized size guard (backend allows 8192 bytes). */
export function serializedDiagnosticsSize(snapshot: BugDiagnostics): number {
  return utf8Length(JSON.stringify(snapshot));
}

export function diagnosticsWithinLimit(snapshot: BugDiagnostics): boolean {
  return serializedDiagnosticsSize(snapshot) <= DIAGNOSTIC_MAX_BYTES;
}

export { safeOsInfo, mapArchitecture, mapPlatform };

// ---------------------------------------------------------------------------
// Renderer submit-field validation (pure, unit-tested).
// Mirrors the backend contract; the server remains authoritative.
// ---------------------------------------------------------------------------

export type BugSubmitCategory = "BUG" | "CRASH" | "AUTH" | "PERFORMANCE" | "OTHER";
export type BugAnonymousReason = "LOGIN_FAILURE" | "OAUTH_FAILURE" | "STARTUP_FAILURE" | "CRASH_BEFORE_AUTH";

const SUBMIT_CATEGORIES: readonly string[] = ["BUG", "CRASH", "AUTH", "PERFORMANCE", "OTHER"];
const SUBMIT_ANON_REASONS: readonly string[] = ["LOGIN_FAILURE", "OAUTH_FAILURE", "STARTUP_FAILURE", "CRASH_BEFORE_AUTH"];
const SUBMIT_ANON_CATEGORY: Record<string, readonly string[]> = {
  LOGIN_FAILURE: ["AUTH"],
  OAUTH_FAILURE: ["AUTH"],
  STARTUP_FAILURE: ["BUG", "CRASH"],
  CRASH_BEFORE_AUTH: ["CRASH"],
};
const SUBMIT_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface ValidatedBugSubmit {
  category: BugSubmitCategory;
  title: string;
  description: string;
  contact_email?: string;
  anonymous_reason?: BugAnonymousReason;
  includeDiagnostics: boolean;
  anonymous: boolean;
}

/**
 * Validate renderer-supplied submit fields.
 * `authed` reflects whether the API client currently holds a session.
 * Throws on any contract violation; never emits user_id/status/admin_notes.
 */
export function validateBugSubmitFields(fields: any, authed: boolean): ValidatedBugSubmit {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) throw new Error("Invalid bug report");
  const category = fields.category;
  if (typeof category !== "string" || !SUBMIT_CATEGORIES.includes(category)) throw new Error("Invalid category");
  const title = typeof fields.title === "string" ? fields.title.trim() : "";
  if (!title || title.length > 200 || title.includes("\0")) throw new Error("Invalid title");
  const description = typeof fields.description === "string" ? fields.description.trim() : "";
  if (!description || description.length > 3000 || description.includes("\0")) throw new Error("Invalid description");
  let contact_email: string | undefined;
  if (fields.contact_email !== undefined && fields.contact_email !== null && String(fields.contact_email).trim() !== "") {
    const email = String(fields.contact_email).trim();
    if (email.length > 254 || !SUBMIT_EMAIL_RE.test(email)) throw new Error("Invalid contact email");
    contact_email = email;
  }
  const includeDiagnostics = fields.includeDiagnostics !== false;
  const reason = fields.anonymous_reason;
  if (authed && reason !== undefined) throw new Error("Authenticated reports must not carry anonymous_reason");
  let anonymous_reason: BugAnonymousReason | undefined;
  if (!authed) {
    if (typeof reason !== "string" || !SUBMIT_ANON_REASONS.includes(reason)) {
      throw new Error("Anonymous reports require a valid anonymous_reason");
    }
    if (!SUBMIT_ANON_CATEGORY[reason].includes(category)) {
      throw new Error("Anonymous category does not match the failure context");
    }
    anonymous_reason = reason as BugAnonymousReason;
  }
  return {
    category: category as BugSubmitCategory,
    title,
    description,
    ...(contact_email ? { contact_email } : {}),
    ...(anonymous_reason ? { anonymous_reason } : {}),
    includeDiagnostics,
    anonymous: !authed,
  };
}
