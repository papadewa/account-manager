import React from "react";
import { Image as ImageIcon, RotateCcw } from "lucide-react";
import { BACKGROUNDS, OVERLAYS, VISUAL_STYLES, type VisualStyleId } from "./themes";
import type { AppearanceSettings } from "./themeEngine";

const STYLE_LABELS: Record<VisualStyleId, string> = {
  minimal: "styleMinimal",
  soft: "styleSoft",
  glass: "styleGlass",
  immersive: "styleImmersive",
};

const artworkStyle = (style: VisualStyleId) => style === "glass" || style === "immersive";

const Section: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({
  title,
  hint,
  children,
}) => (
  <div className="rounded-card bg-bg border border-border p-4">
    <div className="font-medium text-text-primary text-sm">{title}</div>
    {hint && <div className="text-xs text-text-muted mt-1">{hint}</div>}
    <div className="mt-3">{children}</div>
  </div>
);

/**
 * Appearance → visual style and background controls. Applies live.
 *
 * Theme identities live on the winstreak ladder and are picked inside the
 * Skin Winstreak card, so this panel only owns the style/background options.
 */
export const ThemeGallery: React.FC<{
  appearance: AppearanceSettings;
  onChange: (patch: Partial<AppearanceSettings>) => void;
  onReset: () => void;
  t: any;
}> = ({ appearance, onChange, onReset, t }) => {
  const showArtwork = artworkStyle(appearance.visualStyle);

  return (
    <div className="space-y-4">
      <Section title={t.appearanceStyle} hint={t.appearanceStyleHint}>
        <div className="grid grid-cols-2 gap-2">
          {VISUAL_STYLES.map((style) => {
            const active = appearance.visualStyle === style.id;
            return (
              <button
                key={style.id}
                type="button"
                onClick={() => onChange({ visualStyle: style.id })}
                aria-pressed={active}
                className={`h-9 rounded-input border text-xs font-medium transition-colors ${
                  active
                    ? "bg-accent text-accent-ink border-accent font-semibold shadow-gold-glow"
                    : "bg-surface border-border text-text-secondary hover:border-accent/30"
                }`}
              >
                {t[STYLE_LABELS[style.id]]}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title={t.appearanceBackground} hint={t.appearanceBackgroundHint}>
        <label className="flex items-center justify-between gap-3 text-xs text-text-secondary">
          <span className="flex items-center gap-2">
            <ImageIcon size={13} className="text-accent" />
            {t.backgroundEnable}
          </span>
          <input
            type="checkbox"
            checked={appearance.backgroundEnabled}
            onChange={(event) => onChange({ backgroundEnabled: event.target.checked })}
            className="h-4 w-4 accent-current"
          />
        </label>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <label className="text-[10px] text-text-muted">
            {t.backgroundImage}
            <select
              value={appearance.backgroundId}
              onChange={(event) => onChange({ backgroundId: event.target.value })}
              className="mt-1 w-full rounded-input border border-border bg-surface px-2 py-1.5 text-[11px] text-text-primary focus:outline-none focus:border-accent"
            >
              <option value="">{t.backgroundFollowTheme}</option>
              {BACKGROUNDS.map((background) => (
                <option key={background.id} value={background.id}>
                  {background.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-[10px] text-text-muted">
            {t.backgroundOverlay}
            <select
              value={appearance.overlayId}
              onChange={(event) => onChange({ overlayId: event.target.value })}
              className="mt-1 w-full rounded-input border border-border bg-surface px-2 py-1.5 text-[11px] text-text-primary focus:outline-none focus:border-accent"
            >
              <option value="">{t.overlayNone}</option>
              {OVERLAYS.map((overlay) => (
                <option key={overlay.id} value={overlay.id}>
                  {overlay.id}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-3 space-y-2">
          <label className="block text-[10px] text-text-muted">
            <span className="flex items-center justify-between">
              {t.backgroundIntensity}
              <span className="font-mono text-text-secondary">{appearance.backgroundIntensity}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={appearance.backgroundIntensity}
              onChange={(event) => onChange({ backgroundIntensity: Number(event.target.value) })}
              className="mt-1 w-full accent-current"
            />
          </label>
          <label className="block text-[10px] text-text-muted">
            <span className="flex items-center justify-between">
              {t.appearanceGlow}
              <span className="font-mono text-text-secondary">{appearance.glowIntensity}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={appearance.glowIntensity}
              onChange={(event) => onChange({ glowIntensity: Number(event.target.value) })}
              className="mt-1 w-full accent-current"
            />
          </label>
          {appearance.visualStyle === "glass" && (
            <label className="block text-[10px] text-text-muted">
              <span className="flex items-center justify-between">
                {t.appearanceBlur}
                <span className="font-mono text-text-secondary">{appearance.blurIntensity}px</span>
              </span>
              <input
                type="range"
                min={0}
                max={24}
                step={2}
                value={appearance.blurIntensity}
                onChange={(event) => onChange({ blurIntensity: Number(event.target.value) })}
                className="mt-1 w-full accent-current"
              />
            </label>
          )}
        </div>

        {!showArtwork && (
          <p className="mt-2 text-[10px] leading-snug text-text-muted">{t.backgroundArtworkHint}</p>
        )}
      </Section>

      <button
        type="button"
        onClick={onReset}
        className="flex h-9 w-full items-center justify-center gap-1.5 rounded-input border border-border bg-surface text-xs font-medium text-text-secondary transition-colors hover:border-accent/30 hover:text-text-primary"
      >
        <RotateCcw size={13} /> {t.appearanceReset}
      </button>
    </div>
  );
};
