/**
 * Renderer-side diagnostic error buffer (Phase J).
 *
 * Bounded (30), memory-only, sanitized structured events only.
 * No DOM contents, no form values, no page content, no URLs with secrets.
 * Sanitization happens at CAPTURE TIME via the shared strict parser.
 */
import {
  isDiagnosticErrorCode,
  sanitizeStack,
  type DiagnosticErrorCode,
  type DiagnosticFeatureContext,
  type SanitizedDiagnosticEvent,
} from "../../../shared/bugDiagnostics";

export const RENDERER_DIAGNOSTIC_BUFFER_MAX = 30;

const ring: SanitizedDiagnosticEvent[] = [];
let hooksInstalled = false;

const FEATURE_CONTEXTS: DiagnosticFeatureContext[] = [
  "startup", "auth", "browser", "groups", "accounts", "presets", "extensions", "updates", "other",
];

export function recordRendererError(input: {
  code?: unknown;
  featureContext?: unknown;
  error?: unknown;
}): SanitizedDiagnosticEvent | null {
  const feature: DiagnosticFeatureContext =
    typeof input.featureContext === "string" &&
    (FEATURE_CONTEXTS as readonly string[]).includes(input.featureContext)
      ? (input.featureContext as DiagnosticFeatureContext)
      : "other";
  const event: SanitizedDiagnosticEvent = {
    timestamp: new Date().toISOString(),
    lastErrorCode: isDiagnosticErrorCode(input.code) ? input.code : "UNKNOWN",
    processContext: "renderer",
    featureContext: feature,
  };
  const stack = sanitizeStack(input.error);
  if (stack) event.sanitizedStack = stack;
  ring.push(event);
  while (ring.length > RENDERER_DIAGNOSTIC_BUFFER_MAX) ring.shift();
  return event;
}

export function getRendererDiagnosticCount(): number {
  return ring.length;
}

export function getLastRendererDiagnostic(): SanitizedDiagnosticEvent | null {
  return ring.length > 0 ? ring[ring.length - 1] : null;
}

export function clearRendererDiagnostics(): void {
  ring.length = 0;
}

function eventFromDomError(message: unknown): string | null {
  // DOM ErrorEvent carries message + filename/lineno, never the page DOM.
  if (typeof message === "string" && message) return message.slice(0, 500);
  return null;
}

/**
 * Narrow global hooks: application script errors only. Deliberately NOT
 * console.log/error instrumentation and NOT DOM scraping.
 */
export function installRendererErrorHooks(): void {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;
  try {
    window.addEventListener("error", (e: ErrorEvent) => {
      try {
        const msg = eventFromDomError((e as any)?.message);
        if (!msg) return;
        // Skip resource-load noise (scripts/images failing to load).
        const target = (e as any)?.target as HTMLElement | null;
        if (target && target !== (window as any)) return;
        recordRendererError({ code: "UNKNOWN", featureContext: "other", error: msg });
      } catch {}
    });
    window.addEventListener("unhandledrejection", (e: PromiseRejectionEvent) => {
      try {
        recordRendererError({ code: "UNKNOWN", featureContext: "other", error: (e as any)?.reason });
      } catch {}
    });
  } catch {}
}

export type { DiagnosticErrorCode, DiagnosticFeatureContext, SanitizedDiagnosticEvent };
