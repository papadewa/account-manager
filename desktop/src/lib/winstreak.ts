/**
 * Renderer bridge for the server-authoritative winstreak.
 *
 * The streak now grows from ordinary app usage: the renderer asks the main
 * process to credit today's win (idempotent per WIB day) whenever the app
 * starts, regains focus or has been open for another hour. No Creative Studio
 * session is involved.
 */
import type { StudioQuotaStatus } from "../../../shared/api-types";
import { streakUnlockDays } from "../../../shared/studioSkins";

type WinstreakBridge = {
  studioStreakTouch?: () => Promise<StudioQuotaStatus | null>;
  studioGetQuotaStatus?: () => Promise<StudioQuotaStatus | null>;
};

function bridge(): WinstreakBridge | null {
  const api = (window as any)?.api as WinstreakBridge | undefined;
  return api && (api.studioStreakTouch || api.studioGetQuotaStatus) ? api : null;
}

/** Days that count for unlocks: the best streak ever reached. */
export function winstreakDaysFrom(status: StudioQuotaStatus | null | undefined): number {
  return streakUnlockDays(status?.streak);
}

/**
 * Credits today's winstreak and returns the fresh status. Older preload builds
 * without the touch channel fall back to a read-only status fetch.
 */
export async function touchWinstreak(): Promise<StudioQuotaStatus | null> {
  const api = bridge();
  if (!api) return null;
  try {
    if (typeof api.studioStreakTouch === "function") {
      return (await api.studioStreakTouch()) || null;
    }
    if (typeof api.studioGetQuotaStatus === "function") {
      return (await api.studioGetQuotaStatus()) || null;
    }
  } catch {}
  return null;
}
