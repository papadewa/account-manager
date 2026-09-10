/**
 * Preset color contract (Phase H) — single source of truth.
 *
 * Used by BOTH the Electron main process (validation, deterministic default)
 * and the Desktop renderer (palette UI, tab accent). Both toolchains already
 * include `shared/`, so this file avoids duplicate independent definitions.
 * Web/admin and web/server never import it (desktop-only feature).
 */

export type PresetColorToken =
  | "violet"
  | "emerald"
  | "cyan"
  | "amber"
  | "rose"
  | "blue"
  | "pink"
  | "gold";

export const PRESET_COLOR_TOKENS: readonly PresetColorToken[] = [
  "violet",
  "emerald",
  "cyan",
  "amber",
  "rose",
  "blue",
  "pink",
  "gold",
] as const;

const PRESET_COLOR_SET: ReadonlySet<string> = new Set(PRESET_COLOR_TOKENS);

export function isPresetColorToken(value: unknown): value is PresetColorToken {
  return typeof value === "string" && PRESET_COLOR_SET.has(value);
}

/**
 * Deterministic default color (Phase H5).
 *
 * Stable FNV-1a hash of the preset id mapped into the palette. Same id
 * always yields the same token, no randomness, no I/O, palette-bounded.
 * Used when a preset has no stored color (legacy records) without
 * persisting anything (no write-on-read).
 */
export function defaultPresetColorFor(presetId: string): PresetColorToken {
  let hash = 0x811c9dc5;
  const input = typeof presetId === "string" ? presetId : "";
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const index = Math.abs(hash) % PRESET_COLOR_TOKENS.length;
  return PRESET_COLOR_TOKENS[index];
}

/**
 * Effective color: stored token wins when valid, otherwise the deterministic
 * default. Never throws; never returns an arbitrary CSS value.
 */
export function resolvePresetColor(
  stored: unknown,
  presetId: string,
): PresetColorToken {
  if (isPresetColorToken(stored)) return stored;
  return defaultPresetColorFor(presetId);
}

export interface PresetColorStyle {
  /** Small dot / indicator fill. */
  dot: string;
  /** Thin accent stripe. */
  stripe: string;
  /** Soft translucent background tint. */
  soft: string;
  /** Accessible label. */
  label: string;
}

/**
 * Single canonical token → visual mapping (Phase H3).
 * Muted jewel tones compatible with the dark-gold Desktop theme.
 * Renderers must use this map — never interpolate raw tokens into CSS.
 */
export const PRESET_COLOR_STYLES: Record<PresetColorToken, PresetColorStyle> = {
  violet: { dot: "#A78BFA", stripe: "#8B5CF6", soft: "rgba(139,92,246,0.14)", label: "Violet" },
  emerald: { dot: "#34D399", stripe: "#10B981", soft: "rgba(16,185,129,0.14)", label: "Emerald" },
  cyan: { dot: "#22D3EE", stripe: "#06B6D4", soft: "rgba(6,182,212,0.14)", label: "Cyan" },
  amber: { dot: "#FBBF24", stripe: "#F59E0B", soft: "rgba(245,158,11,0.14)", label: "Amber" },
  rose: { dot: "#FB7185", stripe: "#F43F5E", soft: "rgba(244,63,94,0.14)", label: "Rose" },
  blue: { dot: "#60A5FA", stripe: "#3B82F6", soft: "rgba(59,130,246,0.14)", label: "Blue" },
  pink: { dot: "#F472B6", stripe: "#EC4899", soft: "rgba(236,72,153,0.14)", label: "Pink" },
  gold: { dot: "#D4AF37", stripe: "#B8941F", soft: "rgba(212,175,55,0.14)", label: "Gold" },
};

export function presetColorStyle(token: unknown, presetId = ""): PresetColorStyle {
  return PRESET_COLOR_STYLES[resolvePresetColor(token, presetId)];
}
