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
import type { UnlockTier } from "../theme/unlockLadder";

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
 * Unlock tier from the locally cached entitlement, so a LIFETIME license keeps
 * every cosmetic open even when the quota server cannot be reached.
 */
export function unlockTierFromEntitlement(entitlement: unknown): UnlockTier {
  const license = (entitlement as { license?: Record<string, unknown> } | null)?.license || {};
  const plan = String(license.plan ?? "").trim().toUpperCase();
  const type = String(license.licenseType ?? "").trim().toUpperCase();
  if (type === "LIFETIME" || plan === "LIFETIME") return "LIFETIME";
  if (plan && plan !== "FREE") return "PRO";
  return "FREE";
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
