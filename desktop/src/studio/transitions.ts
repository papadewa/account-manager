import type { ClipTransition, ClipTransitionType } from "./types.js";

/**
 * Single source of truth for V1 clip transitions.
 *
 * Every transition keeps the canonical cut timing untouched (no overlap), so
 * the timeline, preview and FFmpeg export can never drift apart. The transition
 * is expressed as a frame-window at the start (`in`) or end (`out`) of a clip:
 *   - `fade`       : black veil
 *   - `slide-*`    : the clip slides in/out along one axis over a black frame
 *
 * The same `progress` -> offset mapping feeds the preview (CSS translate) and the
 * export (pad/crop expression), which keeps both pictures identical.
 */

export const TRANSITION_DEFAULT_SECONDS = 0.4;
export const TRANSITION_MIN_SECONDS = 0.1;
export const TRANSITION_MAX_SECONDS = 2;

export interface TransitionOption {
  type: ClipTransitionType;
  label: string;
  hint: string;
  glyph: string;
}

export const TRANSITION_OPTIONS: TransitionOption[] = [
  { type: "cut", label: "Potong", hint: "Tanpa transisi (hard cut)", glyph: "✂" },
  { type: "fade", label: "Fade Hitam", hint: "Klip memudar dari/menuju hitam", glyph: "◐" },
  { type: "slide-right", label: "Geser Kanan", hint: "Klip bergerak ke kanan (masuk dari kiri)", glyph: "→" },
  { type: "slide-left", label: "Geser Kiri", hint: "Klip bergerak ke kiri (masuk dari kanan)", glyph: "←" },
  { type: "slide-down", label: "Geser Bawah", hint: "Klip bergerak ke bawah (masuk dari atas)", glyph: "↓" },
  { type: "slide-up", label: "Geser Atas", hint: "Klip bergerak ke atas (masuk dari bawah)", glyph: "↑" },
  {
    type: "crossfade",
    label: "Crossfade",
    hint: "Silang-pudar dengan klip sebelumnya (klip benar-benar overlap, durasi timeline memendek)",
    glyph: "✕",
  },
];

export const TRANSITION_TYPES: ClipTransitionType[] = TRANSITION_OPTIONS.map((option) => option.type);

/**
 * A boundary between two V1 clips has exactly one owner. The incoming clip's
 * `transitionIn` wins; the outgoing clip's `transitionOut` only applies when
 * the next clip enters with a hard cut (or is the last clip). Without this rule
 * a fade-out followed by a fade-in applied both windows and looked like a
 * different transition than the inspector reported.
 */
export interface ClipTransitionPair {
  transitionIn?: Partial<ClipTransition> | null;
  transitionOut?: Partial<ClipTransition> | null;
}

export function resolveBoundaryTransitions(
  shots: ClipTransitionPair[]
): Array<{ in: ClipTransition; out: ClipTransition; outOwner: "self" | "next" | "none" }> {
  const normalizedIn = shots.map((shot) => normalizeTransition(shot.transitionIn));
  return shots.map((shot, index) => {
    const incoming = normalizedIn[index];
    const next = index + 1 < shots.length ? normalizedIn[index + 1] : null;
    const outgoing = normalizeTransition(shot.transitionOut);
    if (next && next.type !== "cut") {
      return { in: incoming, out: { type: "cut", durationSeconds: 0 }, outOwner: "next" };
    }
    // `crossfade` is an incoming-only effect: it blends with the previous clip.
    // As a leaving transition it would have nothing to blend with, so it reads
    // as a fade to black instead of silently doing nothing.
    const safeOut =
      outgoing.type === "crossfade"
        ? { type: "fade" as const, durationSeconds: outgoing.durationSeconds }
        : outgoing;
    return {
      in: incoming,
      out: safeOut,
      outOwner: safeOut.type === "cut" ? "none" : "self",
    };
  });
}

export function isClipTransitionType(value: unknown): value is ClipTransitionType {
  return typeof value === "string" && (TRANSITION_TYPES as string[]).includes(value);
}

export function transitionOption(type: ClipTransitionType): TransitionOption {
  return TRANSITION_OPTIONS.find((option) => option.type === type) || TRANSITION_OPTIONS[0];
}

export function transitionLabel(type: ClipTransitionType): string {
  return transitionOption(type).label;
}

export function transitionGlyph(type: ClipTransitionType): string {
  return transitionOption(type).glyph;
}

export function clampTransitionSeconds(value: unknown): number {
  const n = Number(value);
  const safe = Number.isFinite(n) ? n : TRANSITION_DEFAULT_SECONDS;
  return Math.max(TRANSITION_MIN_SECONDS, Math.min(TRANSITION_MAX_SECONDS, Math.round(safe * 100) / 100));
}

/**
 * Clip transitions default to a hard cut so legacy projects keep their exact
 * timing; fade lengths are clamped to a usable, frame-roundable range.
 */
export function normalizeTransition(value?: Partial<ClipTransition> | null): ClipTransition {
  if (!value || !isClipTransitionType(value.type) || value.type === "cut") {
    return { type: "cut", durationSeconds: 0 };
  }
  return { type: value.type, durationSeconds: clampTransitionSeconds(value.durationSeconds) };
}

export function isAnimatedTransition(value?: Partial<ClipTransition> | null): boolean {
  return normalizeTransition(value).type !== "cut";
}

/**
 * How much of an incoming crossfade has elapsed at `frame` (0..1). Clips with
 * any other entrance transition are fully opaque, since their effect is drawn
 * with a veil/translate instead of a second layer.
 */
export function crossfadeProgress(
  clip: { startFrame: number; transitionInType?: ClipTransitionType; transitionInFrames?: number },
  frame: number
): number {
  if (clip.transitionInType !== "crossfade" || !clip.transitionInFrames) return 1;
  const p = (frame - clip.startFrame) / clip.transitionInFrames;
  return Math.max(0, Math.min(1, Number.isFinite(p) ? p : 1));
}

export interface TransitionOffset {
  /** Black veil opacity 0..1. */
  veil: number;
  /** Horizontal offset in percent of the frame width. */
  translateX: number;
  /** Vertical offset in percent of the frame height. */
  translateY: number;
}

const NEUTRAL_OFFSET: TransitionOffset = { veil: 0, translateX: 0, translateY: 0 };

/** Crossfade is composited by blending two V1 layers, so it has no per-clip offset. */
export function isCrossfade(value?: Partial<ClipTransition> | null): boolean {
  return normalizeTransition(value).type === "crossfade";
}

export function transitionInOffset(type: ClipTransitionType | undefined, progress: number): TransitionOffset {
  if (!type || type === "cut" || type === "crossfade") return NEUTRAL_OFFSET;
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
  const remaining = 1 - p;
  if (type === "fade") return { veil: remaining, translateX: 0, translateY: 0 };
  // `+ 0` normalises -0 to 0 so offsets compare cleanly across renders.
  if (type === "slide-right") return { veil: 0, translateX: -remaining * 100 + 0, translateY: 0 };
  if (type === "slide-left") return { veil: 0, translateX: remaining * 100, translateY: 0 };
  if (type === "slide-down") return { veil: 0, translateX: 0, translateY: -remaining * 100 + 0 };
  return { veil: 0, translateX: 0, translateY: remaining * 100 };
}

export function transitionOutOffset(type: ClipTransitionType | undefined, progress: number): TransitionOffset {
  if (!type || type === "cut" || type === "crossfade") return NEUTRAL_OFFSET;
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  if (type === "fade") return { veil: p, translateX: 0, translateY: 0 };
  if (type === "slide-right") return { veil: 0, translateX: p * 100, translateY: 0 };
  if (type === "slide-left") return { veil: 0, translateX: -p * 100 + 0, translateY: 0 };
  if (type === "slide-down") return { veil: 0, translateX: 0, translateY: p * 100 };
  return { veil: 0, translateX: 0, translateY: -p * 100 + 0 };
}

/**
 * FFmpeg filter chain fragment for a slide transition (empty for cut/fade).
 * `pad` widens the frame on the side the clip leaves or arrives from, then the
 * moving `crop` window produces exactly the offset the preview CSS applies.
 */
export function slideFilterChain(
  edge: "in" | "out",
  type: ClipTransitionType,
  durationSeconds: number,
  clipDurationSeconds: number,
  width: number,
  height: number
): string[] {
  if (type !== "slide-right" && type !== "slide-left" && type !== "slide-up" && type !== "slide-down") {
    return [];
  }
  const w = Math.max(2, Math.round(width / 2) * 2);
  const h = Math.max(2, Math.round(height / 2) * 2);
  const duration = Math.max(0.01, durationSeconds);
  const start = edge === "in" ? 0 : Math.max(0, clipDurationSeconds - duration);
  // Progress 0..1 of the transition window, expressed without commas so the
  // filter string survives every FFmpeg option parser.
  const progress =
    edge === "in"
      ? `min(t/${duration.toFixed(3)}\\,1)`
      : `min(max((t-${start.toFixed(3)})/${duration.toFixed(3)}\\,0)\\,1)`;
  const inverse = `(1-${progress})`;

  const horizontal = type === "slide-right" || type === "slide-left";
  const padX = horizontal ? (type === "slide-right" ? (edge === "in" ? 0 : w) : edge === "in" ? w : 0) : 0;
  const padY = horizontal ? 0 : type === "slide-down" ? (edge === "in" ? 0 : h) : edge === "in" ? h : 0;
  const growsRight = type === "slide-right" ? edge === "in" : type === "slide-left" ? edge === "out" : false;

  if (horizontal) {
    const x = growsRight ? `${w}*${inverse}` : `${w}*${progress}`;
    return [`pad=${w * 2}:${h}:${padX}:0:black`, `crop=${w}:${h}:x='${x}':y=0`];
  }
  const y = growsRight ? `${h}*${inverse}` : `${h}*${progress}`;
  return [`pad=${w}:${h * 2}:0:${padY}:black`, `crop=${w}:${h}:x=0:y='${y}'`];
}
