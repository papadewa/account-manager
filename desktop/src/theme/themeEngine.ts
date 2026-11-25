/**
 * Theme Engine V2 — the single place that turns appearance preferences into
 * CSS custom properties. Components only read tokens (through Tailwind), so
 * adding a theme or a style never touches component code.
 */
import {
  BACKGROUNDS,
  findBackground,
  findOverlay,
  findTheme,
  VISUAL_STYLE_IDS,
  type ThemeMode,
  type VisualStyleId,
} from "./themes";

export interface AppearanceSettings {
  themeId: string;
  visualStyle: VisualStyleId;
  /** Master switch for artwork backgrounds (Glass and Immersive only). */
  backgroundEnabled: boolean;
  /** "" follows the selected theme's own background. */
  backgroundId: string;
  /** "" disables the texture overlay. */
  overlayId: string;
  backgroundIntensity: number; // 0..100
  glowIntensity: number; // 0..100
  blurIntensity: number; // 0..24 px
  mode: ThemeMode;
}

export const APPEARANCE_DEFAULTS: AppearanceSettings = {
  themeId: "champagne-bronze",
  visualStyle: "minimal",
  backgroundEnabled: false,
  backgroundId: "",
  overlayId: "",
  backgroundIntensity: 60,
  glowIntensity: 35,
  blurIntensity: 14,
  mode: "dark",
};

export const APPEARANCE_STORAGE_KEY = "appearance_v2";
export const APPEARANCE_EVENT = "appearance:changed";

const clamp = (value: unknown, min: number, max: number, fallback: number): number => {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.max(min, Math.min(max, Math.round(number)));
};

const string = (value: unknown): string => (typeof value === "string" ? value.trim().slice(0, 40) : "");

const bool = (value: unknown, fallback: boolean): boolean =>
  typeof value === "boolean" ? value : fallback;

/** Accepts anything (stored JSON, renderer settings) and returns safe values. */
export function normalizeAppearance(input: Partial<AppearanceSettings> | null | undefined): AppearanceSettings {
  const source = input ?? {};
  const style = VISUAL_STYLE_IDS.includes(source.visualStyle as VisualStyleId)
    ? (source.visualStyle as VisualStyleId)
    : APPEARANCE_DEFAULTS.visualStyle;
  return {
    themeId: findTheme(string(source.themeId)).id,
    visualStyle: style,
    backgroundEnabled: bool(source.backgroundEnabled, APPEARANCE_DEFAULTS.backgroundEnabled),
    backgroundId: BACKGROUNDS.some((background) => background.id === string(source.backgroundId))
      ? string(source.backgroundId)
      : "",
    overlayId: findOverlay(string(source.overlayId))?.id ?? "",
    backgroundIntensity: clamp(source.backgroundIntensity, 0, 100, APPEARANCE_DEFAULTS.backgroundIntensity),
    glowIntensity: clamp(source.glowIntensity, 0, 100, APPEARANCE_DEFAULTS.glowIntensity),
    blurIntensity: clamp(source.blurIntensity, 0, 24, APPEARANCE_DEFAULTS.blurIntensity),
    mode: source.mode === "light" ? "light" : "dark",
  };
}

const themedBackgroundUrl = (file: string): string =>
  `url("assets/themes/backgrounds/${file}")`;

const overlayUrl = (file: string): string => `url("assets/themes/overlays/${file}")`;

/** Styles that are allowed to show the artwork background. */
const ARTWORK_STYLES: VisualStyleId[] = ["glass", "immersive"];

/** Ambient illumination: a pair of soft accent glows behind the interface. */
function ambientGradient(accent: string, accent2: string, intensity: number): string {
  if (intensity <= 0) return "";
  const strength = intensity / 100;
  return [
    `radial-gradient(ellipse at 18% -10%, rgb(${accent} / ${(0.3 * strength).toFixed(3)}) 0%, transparent 58%)`,
    `radial-gradient(ellipse at 88% 112%, rgb(${accent2} / ${(0.24 * strength).toFixed(3)}) 0%, transparent 55%)`,
  ].join(", ");
}

/** Writes every appearance token onto the document root. */
export function applyAppearance(input: Partial<AppearanceSettings>): AppearanceSettings {
  const appearance = normalizeAppearance(input);
  if (typeof document === "undefined") return appearance;

  const root = document.documentElement;
  const theme = findTheme(appearance.themeId);
  const palette = theme.palettes[appearance.mode];
  const background = findBackground(appearance.backgroundId || theme.id);
  const overlay = findOverlay(appearance.overlayId);
  const artwork = appearance.backgroundEnabled && ARTWORK_STYLES.includes(appearance.visualStyle);

  root.dataset.theme = appearance.mode;
  root.dataset.style = appearance.visualStyle;
  root.dataset.themeId = theme.id;
  root.dataset.artwork = artwork ? "on" : "off";

  const tokens: Record<string, string> = {
    "--t-bg": palette.bg,
    "--t-bg-2": palette.bg2,
    "--t-surface": palette.surface,
    "--t-surface-2": palette.surface2,
    "--t-surface-3": palette.surface3,
    "--t-chrome": palette.chrome,
    "--t-accent": palette.accent,
    "--t-accent-hover": palette.accentHover,
    "--t-accent-2": palette.accent2,
    "--t-accent-ink": palette.accentInk,
    "--t-border": palette.border,
    "--t-border-strong": palette.borderStrong,
    "--t-text-primary": palette.textPrimary,
    "--t-text-secondary": palette.textSecondary,
    "--t-text-muted": palette.textMuted,
    "--t-success": palette.success,
    "--t-warning": palette.warning,
    "--t-danger": palette.danger,
    "--t-glow-rgb": palette.glow,
    "--t-blur": `${appearance.blurIntensity}px`,
    "--shadow-color":
      appearance.mode === "dark" ? "rgba(0,0,0,0.5)" : "rgba(93,64,28,0.18)",
    "--t-app-bg": "none",
    "--t-app-bg-opacity": "1",
    "--t-overlay-image": "none",
    "--t-overlay-opacity": "0",
  };

  const ambient = ambientGradient(palette.accent, palette.accent2, appearance.glowIntensity);
  /* A tint of the theme background painted over the artwork: it keeps the
     artwork visible while every text token keeps its contrast. Higher artwork
     intensity lightens the scrim. */
  const scrimAlpha = Math.max(0.32, 0.62 - (appearance.backgroundIntensity / 100) * 0.3);
  const scrim = artwork
    ? `linear-gradient(rgb(${palette.bg} / ${scrimAlpha.toFixed(3)}), rgb(${palette.bg} / ${scrimAlpha.toFixed(3)}))`
    : "";
  const layers = [scrim, ambient, artwork ? themedBackgroundUrl(background.file) : ""].filter(Boolean);
  tokens["--t-app-bg"] = layers.length ? layers.join(", ") : "none";
  tokens["--t-app-bg-opacity"] = "1";

  if (overlay && appearance.visualStyle === "immersive") {
    tokens["--t-overlay-image"] = overlayUrl(overlay.file);
    tokens["--t-overlay-opacity"] = (0.05 + (appearance.backgroundIntensity / 100) * 0.16).toFixed(2);
  }

  for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);

  window.dispatchEvent(new CustomEvent(APPEARANCE_EVENT, { detail: appearance }));
  return appearance;
}

/** Appearance mirrored in localStorage so the first paint is already themed. */
export function readStoredAppearance(): AppearanceSettings {
  if (typeof window === "undefined") return { ...APPEARANCE_DEFAULTS };
  try {
    const raw = window.localStorage.getItem(APPEARANCE_STORAGE_KEY);
    return raw ? normalizeAppearance(JSON.parse(raw)) : { ...APPEARANCE_DEFAULTS };
  } catch {
    return { ...APPEARANCE_DEFAULTS };
  }
}

export function storeAppearance(appearance: AppearanceSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
  } catch {}
}
