/**
 * Preset-tab runtime helpers (Phase H) — pure functions, no Electron imports.
 *
 * Main process uses these for snapshot creation, presetId validation and
 * close-by-preset matching; unit tests exercise the same code paths.
 */
import {
  isPresetColorToken,
  resolvePresetColor,
  type PresetColorToken,
} from "../../shared/presetColor.js";

export interface PresetSnapshot {
  presetId: string;
  presetName: string;
  presetColor: PresetColorToken;
}

export interface PresetLike {
  id: string;
  name: string;
  color?: unknown;
}

/**
 * Validate a preset id from untrusted renderer IPC input.
 * Actual format (store.ts): `pst_${uid()}` (alphanumeric + underscore).
 */
export function assertPresetId(presetId: unknown): string {
  if (typeof presetId !== "string" || presetId.length === 0) {
    throw new Error("Invalid preset id");
  }
  const id = presetId.trim();
  if (!/^pst_[a-zA-Z0-9_]{1,64}$/.test(id)) {
    throw new Error("Invalid preset id");
  }
  return id;
}

export function assertPresetColor(color: unknown): PresetColorToken {
  if (!isPresetColorToken(color)) throw new Error("Invalid preset color");
  return color;
}

/**
 * Build the runtime snapshot copied into each tab created by preset:open.
 * Snapshot semantics: the tab keeps these values even if the preset is
 * later renamed, recolored or deleted.
 */
export function buildPresetSnapshot(preset: PresetLike): PresetSnapshot {
  if (!preset || typeof preset.id !== "string" || !preset.id) {
    throw new Error("Invalid preset");
  }
  return {
    presetId: preset.id,
    presetName: String(preset.name ?? ""),
    presetColor: resolvePresetColor(preset.color, preset.id),
  };
}

export interface TabStateLike {
  id: string;
  presetId?: string;
}

/**
 * Identity for "close all tabs from this preset": presetId equality only.
 * Never name, color, URL, account or group.
 */
export function matchPresetTabIds(
  tabs: Iterable<TabStateLike>,
  presetId: string,
): string[] {
  const id = assertPresetId(presetId);
  const matched: string[] = [];
  for (const t of tabs) {
    if (t && typeof t.id === "string" && t.presetId === id) matched.push(t.id);
  }
  return matched;
}
