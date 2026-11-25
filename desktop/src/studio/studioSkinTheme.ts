import {
  findStudioSkin,
  streakUnlockDays,
  type StudioSkin,
} from "../../../shared/studioSkins";
import { findTheme } from "../theme/themes";
import { isUnlockableUnlocked } from "../theme/unlockLadder";

export const STUDIO_SKIN_STORAGE_KEY = "studio_skin";
export const STUDIO_SKIN_CHANGE_EVENT = "studio:skin-changed";

const ACCENT_VARIABLES = ["--t-accent", "--t-accent-hover", "--t-accent-2"] as const;

function canUseDom(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

/** Skin currently applied to the document, kept for theme switches and re-syncs. */
let activeSkin: StudioSkin | null = null;

/** Skin id saved on this device, or "" when the base palette is used. */
export function readEquippedStudioSkinId(): string {
  if (!canUseDom()) return "";
  try {
    return localStorage.getItem(STUDIO_SKIN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function saveEquippedStudioSkinId(id: string | null): void {
  try {
    if (id) localStorage.setItem(STUDIO_SKIN_STORAGE_KEY, id);
    else localStorage.removeItem(STUDIO_SKIN_STORAGE_KEY);
  } catch {}
}

/** The saved skin when the streak has unlocked it, otherwise null. */
function resolveEquippedStudioSkin(id: string, streakDays: number): StudioSkin | null {
  const skin = findStudioSkin(id);
  return skin && isUnlockableUnlocked({ kind: "skin", skin }, streakDays) ? skin : null;
}

/** Applies a skin's accent palette, or restores the theme's base palette. */
function applyStudioSkin(skin: StudioSkin | null): void {
  if (!canUseDom()) return;
  const root = document.documentElement;
  if (!skin) {
    // Restore the theme's own accent palette from the currently applied theme.
    const themeId = root.dataset.themeId || "champagne-bronze";
    const mode = root.dataset.theme === "light" ? "light" : "dark";
    const palette = findTheme(themeId).palettes[mode as "dark" | "light"];
    root.style.setProperty("--t-accent", palette.accent);
    root.style.setProperty("--t-accent-hover", palette.accentHover);
    root.style.setProperty("--t-accent-2", palette.accent2);
    return;
  }
  const palette = root.dataset.theme === "light" ? skin.light : skin.dark;
  root.style.setProperty("--t-accent", palette.accent);
  root.style.setProperty("--t-accent-hover", palette.accentHover);
  root.style.setProperty("--t-accent-2", palette.accent2);
}

/** Persists, applies and broadcasts the equipped skin (null clears it). */
export function equipStudioSkin(id: string | null, streakDays: number): void {
  if (!canUseDom()) return;
  const skin = id ? resolveEquippedStudioSkin(id, streakDays) : null;
  // Ignore skins that are still locked for the known streak.
  if (id && !skin) return;
  activeSkin = skin;
  saveEquippedStudioSkinId(skin?.id ?? null);
  applyStudioSkin(skin);
  window.dispatchEvent(new CustomEvent(STUDIO_SKIN_CHANGE_EVENT));
}

/** Drops a saved skin the streak no longer unlocks, then re-applies it. */
export function syncStudioSkinWithStreak(streakDays: number): void {
  if (!canUseDom()) return;
  const savedId = readEquippedStudioSkinId();
  const skin = savedId ? resolveEquippedStudioSkin(savedId, streakDays) : null;
  if (savedId && !skin) saveEquippedStudioSkinId(null);
  activeSkin = skin;
  applyStudioSkin(skin);
  window.dispatchEvent(new CustomEvent(STUDIO_SKIN_CHANGE_EVENT));
}

let initialized = false;

/**
 * Applies the saved skin at startup and re-applies it whenever the theme
 * switches, so the stored skin always has a palette for the active mode.
 */
export function initializeStudioSkinTheme(): void {
  if (initialized || !canUseDom()) return;
  initialized = true;

  // Start with no skin so a saved-but-locked accent never shows as applied
  // before the status is read; the status fetch below applies it only when the
  // streak really unlocks it.
  activeSkin = null;
  applyStudioSkin(activeSkin);
  new MutationObserver(() => applyStudioSkin(activeSkin)).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  // Theme Engine V2 rewrites the base accent palette; re-apply the equipped
  // skin afterwards so its accent keeps winning. A null skin must not clobber
  // the theme accent, so only re-apply when one is actually equipped.
  window.addEventListener("appearance:changed", () => {
    if (activeSkin) {
      applyStudioSkin(activeSkin);
      return;
    }
    // No equipped skin: keep the freshly applied theme's accent in place.
    const themeId = document.documentElement.dataset.themeId || "champagne-bronze";
    const mode = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    const palette = findTheme(themeId).palettes[mode as "dark" | "light"];
    document.documentElement.style.setProperty("--t-accent", palette.accent);
    document.documentElement.style.setProperty("--t-accent-hover", palette.accentHover);
    document.documentElement.style.setProperty("--t-accent-2", palette.accent2);
  });

  const api = (window as any).api;
  if (api?.studioGetQuotaStatus) {
    api
      .studioGetQuotaStatus()
      .then((status: any) => syncStudioSkinWithStreak(streakUnlockDays(status?.streak)))
      .catch(() => {});
  }
}
