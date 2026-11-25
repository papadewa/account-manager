import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import {
  BACKGROUNDS,
  DEFAULT_THEME_ID,
  OVERLAYS,
  THEMES,
  THEME_IDS,
  VISUAL_STYLE_IDS,
  findTheme,
} from "../desktop/src/theme/themes";
import { APPEARANCE_DEFAULTS, normalizeAppearance } from "../desktop/src/theme/themeEngine";

const group = (triplet: string): [number, number, number] =>
  triplet.split(" ").map(Number) as [number, number, number];

function luminance([r, g, b]: [number, number, number]): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: string, b: string): number {
  const l1 = luminance(group(a));
  const l2 = luminance(group(b));
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("Theme Engine V2", () => {
  it("1. ships ten distinct theme identities with the default included", () => {
    expect(THEMES).toHaveLength(10);
    expect(new Set(THEME_IDS).size).toBe(10);
    expect(THEME_IDS).toContain(DEFAULT_THEME_ID);
    expect(THEMES.every((theme) => theme.name.length > 0)).toBe(true);
  });

  it("2. every theme has a dark and a light palette", () => {
    for (const theme of THEMES) {
      for (const mode of ["dark", "light"] as const) {
        const palette = theme.palettes[mode];
        for (const value of Object.values(palette)) {
          expect(value).toMatch(/^\d{1,3} \d{1,3} \d{1,3}$/);
        }
      }
    }
  });

  it("3. every palette meets contrast targets for text and accent", () => {
    for (const theme of THEMES) {
      for (const mode of ["dark", "light"] as const) {
        const p = theme.palettes[mode];
        const label = `${theme.id}/${mode}`;
        expect(contrast(p.textPrimary, p.bg), `${label} text-primary`).toBeGreaterThanOrEqual(7);
        expect(contrast(p.textSecondary, p.surface), `${label} text-secondary`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.textMuted, p.surface), `${label} text-muted`).toBeGreaterThanOrEqual(4);
        expect(contrast(p.accent, p.surface), `${label} accent`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.danger, p.surface), `${label} danger`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(p.success, p.surface), `${label} success`).toBeGreaterThanOrEqual(3.5);
        expect(contrast(p.accentInk, p.accent), `${label} accent ink`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("4. every background and overlay asset is present and local", () => {
    expect(BACKGROUNDS).toHaveLength(10);
    expect(VISUAL_STYLE_IDS).toEqual(["minimal", "soft", "glass", "immersive"]);
    for (const background of BACKGROUNDS) {
      expect(fs.existsSync(path.join("desktop/public/assets/themes/backgrounds", background.file))).toBe(true);
    }
    for (const overlay of OVERLAYS) {
      expect(fs.existsSync(path.join("desktop/public/assets/themes/overlays", overlay.file))).toBe(true);
    }
  });

  it("5. appearance settings fall back safely on missing or invalid values", () => {
    const fallback = normalizeAppearance(null);
    expect(fallback).toEqual(APPEARANCE_DEFAULTS);
    const sanitized = normalizeAppearance({
      themeId: "not-a-theme",
      visualStyle: "neon" as any,
      backgroundId: "nope",
      overlayId: "nope",
      backgroundIntensity: 999,
      glowIntensity: -20,
      blurIntensity: 900,
      mode: "light",
    });
    expect(sanitized.themeId).toBe(DEFAULT_THEME_ID);
    expect(sanitized.visualStyle).toBe("minimal");
    expect(sanitized.backgroundId).toBe("");
    expect(sanitized.overlayId).toBe("");
    expect(sanitized.backgroundIntensity).toBe(100);
    expect(sanitized.glowIntensity).toBe(0);
    expect(sanitized.blurIntensity).toBe(24);
    expect(sanitized.mode).toBe("light");
    expect(findTheme("midnight-sapphire").name).toBe("Midnight Sapphire");
  });

  it("6. appearance preferences are persisted through the existing settings file", () => {
    const settings = fs.readFileSync("desktop/electron/settings/index.ts", "utf8");
    for (const key of [
      "themeId",
      "visualStyle",
      "backgroundEnabled",
      "backgroundId",
      "overlayId",
      "backgroundIntensity",
      "glowIntensity",
      "blurIntensity",
    ]) {
      expect(settings).toContain(key);
    }
    const app = fs.readFileSync("desktop/src/App.tsx", "utf8");
    expect(app).toContain("applyAppearance(themeAppearance)");
    expect(app).toContain("storeAppearance");
  });
});
