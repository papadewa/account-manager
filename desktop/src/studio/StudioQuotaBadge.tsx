import React, { useEffect, useState } from "react";

function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/**
 * Compact Creative Studio quota timer for the sidebar.
 * Shows the live session countdown while a 1-hour session is active, and the
 * remaining/limit hours when idle. The value is always server-authoritative.
 */
export const StudioQuotaBadge: React.FC = () => {
  const [status, setStatus] = useState<any>(null);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const api = (window as any).api;
    if (!api?.studioGetQuotaStatus) {
      setError(true);
      return;
    }
    let mounted = true;
    const load = async () => {
      try {
        const next = await api.studioGetQuotaStatus();
        if (!mounted) return;
        if (next) {
          setStatus(next);
          setError(false);
        } else {
          setError(true);
        }
      } catch {
        if (mounted) setError(true);
      }
    };
    load();
    const timer = setInterval(load, 60000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  if (!status) {
    return (
      <span
        className="text-[10px] bg-accent/15 border border-accent/30 px-1.5 py-0.5 rounded-full font-mono text-accent font-bold"
        title={error ? "Status kuota tidak tersedia (server offline)" : "Memuat kuota Creative Studio"}
      >
        {error ? "—" : "…"}
      </span>
    );
  }

  const remainingMs = status.activeSessionExpiresAt
    ? Math.max(0, status.activeSessionExpiresAt - now)
    : 0;
  const resetLabel = new Date(status.resetAt).toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const bonusUnits = Math.max(0, Number(status.bonusUnits) || 0);
  const label = status.isUnlimited
    ? "∞"
    : remainingMs > 0
      ? formatCountdown(remainingMs)
      : `${status.remaining ?? 0}/${status.limit ?? 0}j${bonusUnits > 0 ? `+${bonusUnits}j` : ""}`;
  const detail = status.isUnlimited
    ? "LIFETIME — unlimited"
    : `Kuota: ${status.remaining ?? 0}/${status.limit ?? 0} jam${
        bonusUnits > 0 ? ` (termasuk bonus winstreak +${bonusUnits} jam hari ini)` : ""
      } • Reset ${resetLabel} WIB`;

  return (
    <span
      className="text-[10px] bg-accent/15 border border-accent/30 px-1.5 py-0.5 rounded-full font-mono text-accent font-bold"
      title={`${detail}${status.streak?.current ? ` • Streak ${status.streak.current} hari` : ""}`}
    >
      {label}
    </span>
  );
};
