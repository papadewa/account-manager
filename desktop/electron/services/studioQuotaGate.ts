import { apiClient } from "./apiClient.js";

let cachedSessionExpiresAt = 0;

export interface StudioSessionGateResult {
  allowed: boolean;
  sessionExpiresAt: number | null;
  error?: string;
}

/**
 * Server-authoritative session gate.
 *
 * A session that was already granted keeps working offline until it expires;
 * starting a NEW session requires the server, so an offline client fails closed.
 */
export async function ensureStudioSession(): Promise<StudioSessionGateResult> {
  const now = Date.now();
  if (cachedSessionExpiresAt > now) {
    return { allowed: true, sessionExpiresAt: cachedSessionExpiresAt };
  }

  try {
    const result = await apiClient.startStudioSession();
    const expiresAt = Number(result?.sessionExpiresAt || 0);
    cachedSessionExpiresAt = Number.isFinite(expiresAt) ? expiresAt : 0;
    return { allowed: true, sessionExpiresAt: cachedSessionExpiresAt || null };
  } catch (err: any) {
    // A transport failure must not interrupt a session that is still valid.
    if (cachedSessionExpiresAt > Date.now()) {
      return { allowed: true, sessionExpiresAt: cachedSessionExpiresAt };
    }
    const quotaExceeded = err?.code === "STUDIO_QUOTA_EXCEEDED";
    return {
      allowed: false,
      sessionExpiresAt: null,
      error: quotaExceeded
        ? `Kuota Creative Studio harian habis. ${err?.message || ""}`.trim()
        : (err?.message || "Gagal memulai sesi Creative Studio (fail-closed)."),
    };
  }
}

export function getCachedStudioSessionExpiresAt(): number {
  return cachedSessionExpiresAt;
}
