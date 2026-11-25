import React, { useEffect, useId, useState } from "react";
import { streakUnlockDays } from "../../../shared/studioSkins";
import type { StudioQuotaStatus } from "../../../shared/api-types";
import { syncStudioSkinWithStreak } from "./studioSkinTheme";
import { UNLOCKABLES, unlockedCount, type UnlockTier } from "../theme/unlockLadder";

const FLAME_PATH =
  "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z";

/** Gradient flame; it flickers once the streak passes a single day. */
const StreakFlame: React.FC<{ active: boolean }> = ({ active }) => {
  const gradientId = `flame-${useId().replace(/:/g, "")}`;
  return (
    <span className={`streak-flame shrink-0${active ? " streak-flame-live" : ""}`} aria-hidden="true">
      <svg width={16} height={16} viewBox="0 0 24 24">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#C2410C" />
            <stop offset="45%" stopColor="#F59E0B" />
            <stop offset="100%" stopColor="#FDE68A" />
          </linearGradient>
        </defs>
        <path d={FLAME_PATH} fill={`url(#${gradientId})`} stroke="#FDE68A" strokeWidth={0.8} />
      </svg>
    </span>
  );
};

const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce(
    (text, [key, value]) => text.replace(`{${key}}`, String(value)),
    String(template)
  );

/**
 * Winstreak indicator for the sidebar header strip: the current streak as text
 * plus one square per day of the streak target. Skins and themes are equipped
 * in Settings → Appearance; this badge only reports how many are unlocked.
 */
export const StudioStreakBadge: React.FC<{ t: any; tier: UnlockTier }> = ({ t, tier }) => {
  const [status, setStatus] = useState<StudioQuotaStatus | null>(null);
  const [offline, setOffline] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.studioGetQuotaStatus) {
      setOffline(true);
      return;
    }
    let mounted = true;
    const load = async () => {
      try {
        const next = await api.studioGetQuotaStatus();
        if (!mounted) return;
        if (next) {
          setStatus(next);
          setOffline(false);
          syncStudioSkinWithStreak(streakUnlockDays(next.streak), tier);
        } else {
          setOffline(true);
        }
      } catch {
        if (mounted) setOffline(true);
      }
    };
    load();
    const timer = setInterval(load, 60000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [tier]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const streak = status?.streak;
  const target = Number(status?.streakTargetDays) > 0 ? Number(status?.streakTargetDays) : 7;
  const todaysStreak = Math.max(0, Number(streak?.current) || 0);
  const filledDays = Math.min(todaysStreak, target);
  const longest = Math.max(0, Number(streak?.longest) || 0);
  const bonusUnits = Math.max(0, Number(status?.bonusUnits) || 0);
  const bonusPerTarget = Math.max(0, Number(status?.streakBonusUnits) || 0);
  const unlocked = unlockedCount(tier, streakUnlockDays(streak));
  const dayWord = (days: number) => (days === 1 ? t.skinDay : t.skinDays);

  // A failed poll keeps the last known streak, so say so instead of showing
  // stale numbers as if they were current.
  const tooltip = status
    ? `${t.streakTitle} ${todaysStreak}/${target} ${dayWord(target)} • ${t.streakBest}: ${longest} ${dayWord(longest)}` +
      (bonusUnits > 0 ? fill(t.streakTooltipBonus, { n: bonusUnits }) : "") +
      (offline ? t.streakTooltipStale : "")
    : offline
      ? t.streakUnavailable
      : t.streakLoading;

  return (
    <div className="relative min-w-0 flex-1">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={tooltip}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t.streakBadgeAria}
        className="flex w-full items-center gap-2 px-2 py-1 rounded-lg border border-accent/30 bg-accent/10 hover:bg-accent/20 text-accent transition-colors min-w-0"
      >
        <StreakFlame active={todaysStreak > 1} />
        <span className="flex-1 min-w-0 text-left text-[11px] font-semibold text-text-primary truncate">
          {status ? fill(t.streakDaysLabel, { n: todaysStreak }) : offline ? "offline" : "…"}
        </span>
        {status && (
          <span className="flex items-center gap-[3px] shrink-0" aria-hidden="true">
            {Array.from({ length: target }).map((_, index) => (
              <span
                key={index}
                className={`w-[9px] h-[9px] rounded-[3px] ${
                  index < filledDays ? "bg-accent" : "bg-accent/15 border border-white/10"
                }`}
              />
            ))}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden="true" />
          <div
            role="dialog"
            aria-label={t.streakBadgeAria}
            className="absolute left-0 top-full mt-1 z-50 w-[244px] rounded-xl border border-border bg-surface shadow-card p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-semibold text-text-primary">
                <StreakFlame active={todaysStreak > 1} /> {t.streakTitle}
              </span>
              <span className="text-[10px] font-mono text-accent">
                {todaysStreak}/{target} {dayWord(target)}
              </span>
            </div>
            <p className="text-[10px] text-text-muted mt-1 leading-snug">
              {fill(t.streakExplain, { target })}
              {bonusPerTarget > 0 ? ` ${fill(t.streakExplainBonus, { bonus: bonusPerTarget })}` : ""}
            </p>

            <div
              className={`mt-2 flex items-center justify-between rounded-lg border px-2 py-1 text-[10px] ${
                bonusUnits > 0
                  ? "border-success/40 bg-success/10 text-success"
                  : "border-border bg-bg/40 text-text-muted"
              }`}
            >
              <span>{t.streakBonusLabel}</span>
              <span className="font-mono font-bold">
                {bonusUnits > 0
                  ? fill(t.streakBonusActive, { n: bonusUnits })
                  : bonusPerTarget > 0
                    ? fill(t.streakBonusPending, { n: bonusPerTarget, target })
                    : "—"}
              </span>
            </div>
            <div className="flex items-center justify-between mt-1 text-[9px] text-text-muted">
              <span>
                {t.streakBest}: {longest} {dayWord(longest)}
              </span>
              <span>{t.streakReset}</span>
            </div>

            {/* Skins and themes share one ladder, so they share one count. */}
            <div className="mt-2 flex items-center justify-between rounded-lg border border-border bg-bg/40 px-2 py-1 text-[10px] text-text-muted">
              <span>{t.streakSkinsLabel}</span>
              <span className="font-mono font-bold text-text-secondary">
                {unlocked}/{UNLOCKABLES.length}
              </span>
            </div>
            <p className="text-[9px] text-text-muted mt-1.5 leading-snug">{t.streakSkinsHint}</p>
          </div>
        </>
      )}
    </div>
  );
};
