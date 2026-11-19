export type FlowAspectRatio = "16:9" | "9:16" | "1:1";

/**
 * Google Flow only exposes landscape, portrait and square video settings.
 * 2.39:1 and any unknown value are landscape projects, so they map to 16:9.
 */
export function normalizeFlowAspectRatio(aspectRatio?: string): FlowAspectRatio {
  if (aspectRatio === "9:16") return "9:16";
  if (aspectRatio === "1:1") return "1:1";
  return "16:9";
}

/**
 * Flow renders at discrete durations. Pick the smallest available option that
 * covers the shot, never the provider default, so a requested 8s shot is not
 * silently generated as 4s.
 */
export function resolveFlowDuration(requestedSeconds?: number): number {
  const requested = Number.isFinite(requestedSeconds) && requestedSeconds ? requestedSeconds : 8;
  // Current Google Flow video models expose 8s clips. Keep this list in sync
  // with the provider settings sheet so a 4s shot request is promoted to the
  // smallest duration Flow can actually render instead of failing after submit.
  const supported = [8];
  return supported.find((value) => value >= requested) ?? supported[supported.length - 1];
}
