/**
 * Creative Studio winstreak skins.
 *
 * A skin is purely cosmetic: it swaps the application accent palette (the
 * `--t-accent` tokens that drive highlights, active nav items and buttons).
 * Every skin starts locked. One unlocks each time the winstreak reaches another
 * multiple of {@link STUDIO_SKIN_UNLOCK_STEP_DAYS} days, so the first skin needs
 * a 7-day streak and the last one needs 49 days. The lock rule itself lives with
 * the rest of the winstreak ladder (`desktop/src/theme/unlockLadder.ts`); this
 * module is pure catalog data and is safe to import from any process.
 */

export type StudioSkinId =
  | "tembaga"
  | "safir"
  | "zamrud"
  | "rubi"
  | "ametis"
  | "pirus"
  | "mawar";

export interface StudioSkinPalette {
  /** "r g b" triplet, consumed by `--t-accent`. */
  accent: string;
  accentHover: string;
  accent2: string;
}

export interface StudioSkin {
  id: StudioSkinId;
  /** Translation key for the skin name, resolved by the UI. */
  labelKey: string;
  /** Winstreak (in days) required before the skin can be equipped. */
  unlockStreakDays: number;
  dark: StudioSkinPalette;
  light: StudioSkinPalette;
}

/** Winstreak days between two consecutive skin unlocks. */
export const STUDIO_SKIN_UNLOCK_STEP_DAYS = 7;

const SKIN_DEFINITIONS: Array<Omit<StudioSkin, "unlockStreakDays">> = [
  {
    id: "tembaga",
    labelKey: "skinTembagaName",
    dark: { accent: "217 138 74", accentHover: "236 163 104", accent2: "166 92 60" },
    light: { accent: "166 92 40", accentHover: "140 76 32", accent2: "176 108 64" },
  },
  {
    id: "safir",
    labelKey: "skinSafirName",
    dark: { accent: "96 165 250", accentHover: "134 188 255", accent2: "59 130 246" },
    light: { accent: "37 99 235", accentHover: "29 78 216", accent2: "59 130 246" },
  },
  {
    id: "zamrud",
    labelKey: "skinZamrudName",
    dark: { accent: "52 211 153", accentHover: "110 231 183", accent2: "16 185 129" },
    light: { accent: "5 150 105", accentHover: "4 120 87", accent2: "16 185 129" },
  },
  {
    id: "rubi",
    labelKey: "skinRubiName",
    dark: { accent: "248 113 113", accentHover: "252 165 165", accent2: "220 38 38" },
    light: { accent: "185 28 28", accentHover: "153 27 27", accent2: "220 38 38" },
  },
  {
    id: "ametis",
    labelKey: "skinAmetisName",
    dark: { accent: "167 139 250", accentHover: "196 181 253", accent2: "139 92 246" },
    light: { accent: "109 40 217", accentHover: "91 33 182", accent2: "139 92 246" },
  },
  {
    id: "pirus",
    labelKey: "skinPirusName",
    dark: { accent: "45 212 191", accentHover: "94 234 212", accent2: "13 148 136" },
    light: { accent: "13 148 136", accentHover: "15 118 110", accent2: "45 212 191" },
  },
  {
    id: "mawar",
    labelKey: "skinMawarName",
    dark: { accent: "244 114 182", accentHover: "249 168 212", accent2: "219 39 119" },
    light: { accent: "190 24 93", accentHover: "157 23 77", accent2: "219 39 119" },
  },
];

/** Ordered by unlock threshold: 7, 14, 21, 28, 35, 42, 49 days. */
export const STUDIO_SKINS: StudioSkin[] = SKIN_DEFINITIONS.map((skin, index) => ({
  ...skin,
  unlockStreakDays: STUDIO_SKIN_UNLOCK_STEP_DAYS * (index + 1),
}));

/** Catalog lookup by id; says nothing about whether the skin is unlocked. */
export function findStudioSkin(id: unknown): StudioSkin | null {
  const wanted = String(id ?? "").trim().toLowerCase();
  return STUDIO_SKINS.find((skin) => skin.id === wanted) || null;
}

/** Streak days that count for unlocking; unlocks are permanent, so the best streak ever counts. */
export function streakUnlockDays(streak?: { current?: number; longest?: number } | null): number {
  return Math.max(0, Number(streak?.current) || 0, Number(streak?.longest) || 0);
}
