import React, { useEffect, useState } from "react";
import { Check, Flame, Lock } from "lucide-react";
import { findStudioSkin } from "../../../shared/studioSkins";
import { findTheme } from "../theme/themes";
import {
  UNLOCKABLES,
  UNLOCK_CHANGE_EVENT,
  isUnlockableUnlocked,
  rememberUnlocked,
  unlockDaysOf,
  unlockedCount,
  type Unlockable,
  type UnlockTier,
} from "../theme/unlockLadder";
import {
  STUDIO_SKIN_CHANGE_EVENT,
  equipStudioSkin,
  readEquippedStudioSkinId,
  syncStudioSkinWithStreak,
} from "./studioSkinTheme";

const backgroundPreview = (file: string) => `assets/themes/thumbnails/${file}`;

/**
 * Winstreak unlocks for Settings → Appearance.
 *
 * Accent skins and theme identities are one ranked list with one lock rule, so
 * theme and skin always agree. The tier only prices a rank: FREE pays 7 streak
 * days per rank, PRO pays 3, LIFETIME pays none. An unreadable streak counts as
 * 0; a LIFETIME license still shows everything open.
 */
export const StudioSkinPicker: React.FC<{
  t: any;
  /** Best winstreak reached, or null while the server status is unavailable. */
  streakDays: number | null;
  /** Tier from the locally cached entitlement. */
  tier: UnlockTier;
  /** Identity currently rendered by the theme engine. */
  appliedThemeId: string;
  onThemeChange: (themeId: string) => void;
}> = ({ t, streakDays, tier, appliedThemeId, onThemeChange }) => {
  const [equippedId, setEquippedId] = useState<string>(readEquippedStudioSkinId);
  const [, setUnlockRevision] = useState(0);
  const unlockDays = Math.max(0, Number(streakDays) || 0);
  const appliedTheme = findTheme(appliedThemeId);
  const equipped = findStudioSkin(equippedId);
  const unlockLabel = (days: number) => String(t.skinUnlockAt).replace("{n}", String(days));
  const isLocked = (item: Unlockable) => !isUnlockableUnlocked(item, tier, unlockDays);

  const isActive = (item: Unlockable) =>
    item.kind === "skin"
      ? equipped?.id === item.skin.id
      : !isLocked(item) && item.theme.id === appliedTheme.id;

  const nameOf = (item: Unlockable) =>
    item.kind === "skin" ? t[item.skin.labelKey] : item.theme.name;

  const accentDot = (item: Unlockable) =>
    item.kind === "skin" ? `rgb(${item.skin.dark.accent})` : `rgb(${item.theme.palettes.dark.accent})`;

  const nextLocked = UNLOCKABLES.find(isLocked);
  const dayWord = unlockDays === 1 ? t.skinDay : t.skinDays;

  useEffect(() => {
    rememberUnlocked(tier, unlockDays);
    syncStudioSkinWithStreak(unlockDays, tier);
  }, [tier, unlockDays]);

  useEffect(() => {
    const onSkinChange = () => setEquippedId(readEquippedStudioSkinId());
    const onUnlocksChange = () => setUnlockRevision((value) => value + 1);
    window.addEventListener(STUDIO_SKIN_CHANGE_EVENT, onSkinChange);
    window.addEventListener(UNLOCK_CHANGE_EVENT, onUnlocksChange);
    return () => {
      window.removeEventListener(STUDIO_SKIN_CHANGE_EVENT, onSkinChange);
      window.removeEventListener(UNLOCK_CHANGE_EVENT, onUnlocksChange);
    };
  }, []);

  const select = (item: Unlockable) => {
    if (isLocked(item)) return;
    if (item.kind === "theme") onThemeChange(item.theme.id);
    else equipStudioSkin(item.skin.id, unlockDays, tier);
  };

  return (
    <div className="rounded-card bg-bg border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="font-medium text-text-primary text-sm flex items-center gap-2">
          <Flame size={14} className="text-accent" /> {t.skinTitle}
        </div>
        <span className="text-[10px] font-mono text-accent">
          {unlockedCount(tier, unlockDays)}/{UNLOCKABLES.length}
        </span>
      </div>
      <div className="text-xs text-text-muted mt-1">{t.skinDesc}</div>

      {streakDays === null && <div className="mt-2 text-[11px] text-warning">{t.skinOffline}</div>}

      <div className="mt-2 text-[10px] text-text-muted">
        {t.skinStreakNow}: <span className="font-mono text-accent">{unlockDays}</span> {dayWord}
        {nextLocked
          ? ` • ${nameOf(nextLocked)} — ${unlockLabel(unlockDaysOf(nextLocked, tier))}`
          : ` • ${t.skinAllUnlocked}`}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        {UNLOCKABLES.map((item) => {
          const locked = isLocked(item);
          const active = isActive(item);
          return (
            <button
              key={item.kind === "skin" ? `skin:${item.skin.id}` : `theme:${item.theme.id}`}
              type="button"
              disabled={locked}
              aria-pressed={active}
              onClick={() => select(item)}
              title={locked ? unlockLabel(unlockDaysOf(item, tier)) : nameOf(item)}
              className={`group overflow-hidden rounded-xl border text-left transition-colors ${
                active
                  ? "border-accent ring-1 ring-accent/40"
                  : locked
                    ? "border-border opacity-70 cursor-not-allowed"
                    : "border-border hover:border-accent/40"
              }`}
            >
              {item.kind === "theme" ? (
                <img
                  src={backgroundPreview(item.theme.background)}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className={`h-12 w-full object-cover ${
                    locked ? "opacity-45 grayscale" : "opacity-90 group-hover:opacity-100"
                  }`}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className={`block h-12 w-full ${locked ? "opacity-40" : "opacity-90 group-hover:opacity-100"}`}
                  style={{
                    background: `linear-gradient(135deg, rgb(${item.skin.dark.accent}), rgb(${item.skin.light.accent}))`,
                  }}
                />
              )}
              <div className="flex items-center gap-1.5 bg-surface px-2 py-1">
                <span
                  className="h-3 w-3 shrink-0 rounded-full border border-black/20"
                  style={{ backgroundColor: accentDot(item) }}
                />
                <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-text-primary">
                  {nameOf(item)}
                </span>
                {locked ? (
                  <span className="flex shrink-0 items-center gap-0.5 font-mono text-[9px] text-text-muted">
                    <Lock size={11} /> {unlockDaysOf(item, tier)}
                  </span>
                ) : active ? (
                  <Check size={12} className="shrink-0 text-accent" />
                ) : item.kind === "theme" ? (
                  <span className="shrink-0 text-[9px] uppercase tracking-wide text-text-muted">
                    {item.theme.mode === "light" ? t.themeLightBadge : t.themeDarkBadge}
                  </span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>

      {equipped && (
        <button
          type="button"
          onClick={() => equipStudioSkin(null, unlockDays, tier)}
          className="mt-2 text-[10px] text-text-muted hover:text-accent transition-colors"
        >
          {t.skinResetAccent}
        </button>
      )}
    </div>
  );
};
