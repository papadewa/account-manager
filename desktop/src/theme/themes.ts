/**
 * Theme Engine V2 — theme identities.
 *
 * Each identity ships a dark and a light palette so the existing Dark/Light
 * switch keeps working, and every palette is derived from a small spec so the
 * ten themes share one contrast-safe surface scale instead of ten hand-tuned
 * palettes drifting apart.
 */

export type ThemeMode = "dark" | "light";
export type VisualStyleId = "minimal" | "soft" | "glass" | "immersive";

export type RGB = [number, number, number];

export interface ThemePalette {
  bg: string;
  bg2: string;
  surface: string;
  surface2: string;
  surface3: string;
  chrome: string;
  accent: string;
  accentHover: string;
  accent2: string;
  /** Ink that stays readable on top of the accent (primary buttons, tabs). */
  accentInk: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  success: string;
  warning: string;
  danger: string;
  glow: string;
}

export interface ThemeDefinition {
  id: string;
  /** Proper-noun identity, identical in every interface language. */
  name: string;
  /** Mode the identity is designed around; shown as a badge on the card. */
  mode: ThemeMode;
  /** Background file inside theme-assets/backgrounds. */
  background: string;
  /** Texture this identity suggests for the Immersive style. */
  suggestedOverlay: string;
  palettes: Record<ThemeMode, ThemePalette>;
}

const rgb = (hex: string): RGB => {
  const value = hex.replace("#", "");
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16),
  ];
};

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const triplet = (color: RGB): string =>
  color.map((channel) => Math.max(0, Math.min(255, Math.round(channel)))).join(" ");

const channelLuminance = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
};

const luminance = (color: RGB): number =>
  0.2126 * channelLuminance(color[0]) +
  0.7152 * channelLuminance(color[1]) +
  0.0722 * channelLuminance(color[2]);

const contrast = (a: RGB, b: RGB): number => {
  const first = luminance(a);
  const second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
};

const INK_DARK = rgb("#14100A");

/**
 * Picks the ink with the higher contrast on a filled accent surface. Deep
 * accents (light themes, ruby, sapphire) need light ink; bright accents keep
 * the original dark ink so the gold buttons look unchanged.
 */
const readableInk = (background: RGB): RGB =>
  contrast(background, INK_DARK) >= contrast(background, WHITE) ? INK_DARK : WHITE;

const DARK_TEXT = rgb("#F7F5F2");
const DARK_TEXT_SECONDARY = rgb("#C9C4BC");
const DARK_TEXT_MUTED = rgb("#948F88");
const LIGHT_TEXT = rgb("#1C1917");
const LIGHT_TEXT_SECONDARY = rgb("#585047");
/* Dark enough to clear 4.5:1 on every light surface, including bg-2 and the
   translucent artwork surfaces. */
const LIGHT_TEXT_MUTED = rgb("#6B635A");

const WHITE = rgb("#FFFFFF");
const BLACK = rgb("#08080A");

const SUCCESS = { dark: rgb("#3FB950"), light: rgb("#237A35") };
const WARNING = { dark: rgb("#E3B341"), light: rgb("#8F6A12") };
const DANGER = { dark: rgb("#FF7B72"), light: rgb("#C62F2B") };

interface ThemeSpec {
  id: string;
  name: string;
  mode: ThemeMode;
  /** Accent for dark mode (bright) and light mode (deep, for white surfaces). */
  accent: string;
  accentLight: string;
  accent2: string;
  /** Hue the surfaces are tinted with. */
  tint: string;
  background: string;
  suggestedOverlay: string;
}

function buildPalette(spec: ThemeSpec, mode: ThemeMode): ThemePalette {
  const tint = rgb(spec.tint);
  if (mode === "dark") {
    const surface = mix(rgb("#1A191D"), tint, 0.18);
    const accent = rgb(spec.accent);
    return {
      bg: triplet(mix(rgb("#0A0A0C"), tint, 0.12)),
      bg2: triplet(mix(rgb("#111013"), tint, 0.16)),
      surface: triplet(surface),
      surface2: triplet(mix(rgb("#222126"), tint, 0.2)),
      surface3: triplet(mix(rgb("#2C2A30"), tint, 0.22)),
      chrome: triplet(mix(rgb("#0D0C0F"), tint, 0.14)),
      accent: triplet(accent),
      accentHover: triplet(mix(accent, WHITE, 0.16)),
      accent2: triplet(rgb(spec.accent2)),
      accentInk: triplet(readableInk(accent)),
      border: triplet(mix(surface, accent, 0.28)),
      borderStrong: triplet(mix(surface, accent, 0.45)),
      textPrimary: triplet(mix(DARK_TEXT, tint, 0.04)),
      textSecondary: triplet(mix(DARK_TEXT_SECONDARY, tint, 0.06)),
      textMuted: triplet(mix(DARK_TEXT_MUTED, tint, 0.06)),
      success: triplet(SUCCESS.dark),
      warning: triplet(WARNING.dark),
      danger: triplet(DANGER.dark),
      glow: triplet(accent),
    };
  }

  const surface = mix(WHITE, tint, 0.02);
  const accent = rgb(spec.accentLight);
  return {
    bg: triplet(mix(rgb("#FBF9F5"), tint, 0.05)),
    bg2: triplet(mix(rgb("#F4F0E9"), tint, 0.07)),
    surface: triplet(surface),
    surface2: triplet(mix(rgb("#F6F2EC"), tint, 0.06)),
    surface3: triplet(mix(rgb("#EDE7DE"), tint, 0.08)),
    chrome: triplet(mix(rgb("#F7F4EE"), tint, 0.06)),
    accent: triplet(accent),
    accentHover: triplet(mix(accent, BLACK, 0.14)),
    accent2: triplet(mix(rgb(spec.accent2), BLACK, 0.12)),
    accentInk: triplet(readableInk(accent)),
    border: triplet(mix(surface, accent, 0.22)),
    borderStrong: triplet(mix(surface, accent, 0.38)),
    textPrimary: triplet(mix(LIGHT_TEXT, tint, 0.1)),
    textSecondary: triplet(mix(LIGHT_TEXT_SECONDARY, tint, 0.1)),
    textMuted: triplet(mix(LIGHT_TEXT_MUTED, tint, 0.08)),
    success: triplet(SUCCESS.light),
    warning: triplet(WARNING.light),
    danger: triplet(DANGER.light),
    glow: triplet(accent),
  };
}

const SPECS: ThemeSpec[] = [
  {
    id: "obsidian-ruby",
    name: "Obsidian Ruby",
    mode: "dark",
    accent: "#FF6B74",
    accentLight: "#B0172C",
    accent2: "#7F1D2D",
    tint: "#4A1D26",
    background: "obsidian-ruby.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "arctic-aurora",
    name: "Arctic Aurora",
    mode: "dark",
    accent: "#5CE1F5",
    accentLight: "#0B6E86",
    accent2: "#3B82F6",
    tint: "#143A52",
    background: "arctic-aurora.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "emerald-sanctuary",
    name: "Emerald Sanctuary",
    mode: "dark",
    accent: "#4ADE9B",
    accentLight: "#0B6B4A",
    accent2: "#1F7A5C",
    tint: "#123A2C",
    background: "emerald-sanctuary.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "cosmic-nebula",
    name: "Cosmic Nebula",
    mode: "dark",
    accent: "#B79CFF",
    accentLight: "#5B2FB0",
    accent2: "#7C3AED",
    tint: "#2E1B4D",
    background: "cosmic-nebula.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "champagne-bronze",
    name: "Champagne Bronze",
    mode: "dark",
    accent: "#E7BE77",
    accentLight: "#7E5A16",
    accent2: "#8A5A2B",
    tint: "#4A3520",
    background: "champagne-bronze.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "frosted-pearl",
    name: "Frosted Pearl",
    mode: "light",
    accent: "#E9E4EC",
    accentLight: "#5D5866",
    accent2: "#A9A2B4",
    tint: "#6E6875",
    background: "frosted-pearl.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "cyber-matrix",
    name: "Cyber Matrix",
    mode: "dark",
    accent: "#3AE6D6",
    accentLight: "#056B6B",
    accent2: "#0EA5A5",
    tint: "#103234",
    background: "cyber-matrix.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "sakura-mist",
    name: "Sakura Mist",
    mode: "dark",
    accent: "#F7A8C4",
    accentLight: "#A63A63",
    accent2: "#C86B8E",
    tint: "#4A2A38",
    background: "sakura-mist.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "titanium-studio",
    name: "Titanium Studio",
    mode: "dark",
    accent: "#D3D7DE",
    accentLight: "#4B5563",
    accent2: "#8A9099",
    tint: "#3A3D42",
    background: "titanium-studio.webp",
    suggestedOverlay: "grain-subtle",
  },
  {
    id: "midnight-sapphire",
    name: "Midnight Sapphire",
    mode: "dark",
    accent: "#8AA6FF",
    accentLight: "#2C46B8",
    accent2: "#4F46E5",
    tint: "#1B2A56",
    background: "midnight-sapphire.webp",
    suggestedOverlay: "grain-subtle",
  },
];

export const THEMES: ThemeDefinition[] = SPECS.map((spec) => ({
  id: spec.id,
  name: spec.name,
  mode: spec.mode,
  background: spec.background,
  suggestedOverlay: spec.suggestedOverlay,
  palettes: {
    dark: buildPalette(spec, "dark"),
    light: buildPalette(spec, "light"),
  },
}));

export const THEME_IDS = THEMES.map((theme) => theme.id);

export const DEFAULT_THEME_ID = "champagne-bronze";

export function findTheme(id: string | undefined | null): ThemeDefinition {
  return THEMES.find((theme) => theme.id === id) ?? THEMES.find((theme) => theme.id === DEFAULT_THEME_ID)!;
}

export const BACKGROUNDS = THEMES.map((theme) => ({ id: theme.id, file: theme.background, name: theme.name }));

export interface OverlayDefinition {
  id: string;
  file: string;
}

export const OVERLAYS: OverlayDefinition[] = [
  { id: "grain-subtle", file: "grain-subtle.webp" },
  { id: "noise-film", file: "noise-film.webp" },
  { id: "dots-grid", file: "dots-grid.webp" },
  { id: "grid-hud", file: "grid-hud.webp" },
  { id: "hex-pattern", file: "hex-pattern.webp" },
  { id: "lines-flow", file: "lines-flow.webp" },
  { id: "particles-spark", file: "particles-spark.webp" },
  { id: "vignette-soft", file: "vignette-soft.webp" },
];

export const OVERLAY_IDS = OVERLAYS.map((overlay) => overlay.id);

export function findOverlay(id: string | undefined | null): OverlayDefinition | null {
  return OVERLAYS.find((overlay) => overlay.id === id) ?? null;
}

export function findBackground(id: string | undefined | null): { id: string; file: string; name: string } {
  return BACKGROUNDS.find((background) => background.id === id) ?? BACKGROUNDS.find((background) => background.id === DEFAULT_THEME_ID)!;
}

export const VISUAL_STYLES: { id: VisualStyleId }[] = [
  { id: "minimal" },
  { id: "soft" },
  { id: "glass" },
  { id: "immersive" },
];

export const VISUAL_STYLE_IDS: VisualStyleId[] = VISUAL_STYLES.map((style) => style.id);
