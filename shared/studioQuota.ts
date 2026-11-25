const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

function envNumber(name: string, fallback: number): number {
  const raw = process.env?.[name];
  const parsed = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

export const STUDIO_DAILY_LIMIT_FREE = envNumber("STUDIO_DAILY_LIMIT_FREE", 3);
export const STUDIO_DAILY_LIMIT_PRO = envNumber("STUDIO_DAILY_LIMIT_PRO", 8);
export const STUDIO_DAILY_LIMIT_LIFETIME = envNumber("STUDIO_DAILY_LIMIT_LIFETIME", 0);
export const STUDIO_SESSION_DURATION_MS = envNumber("STUDIO_SESSION_DURATION_MS", 3600000);
export const STUDIO_STREAK_TARGET_DAYS = envNumber("STUDIO_STREAK_TARGET_DAYS", 7);
export const STUDIO_STREAK_BONUS_UNITS = envNumber("STUDIO_STREAK_BONUS_UNITS", 3);

export function getWibDayBucket(now = Date.now()): string {
  return new Date(now + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

export function previousWibDayBucket(dayBucket: string): string {
  const day = new Date(`${dayBucket}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

export function nextWibMidnight(now = Date.now()): number {
  const d = new Date(now + WIB_OFFSET_MS);
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.getTime() - WIB_OFFSET_MS;
}

export function isLifetimePlan(planCode: string): boolean {
  return String(planCode).toUpperCase() === "LIFETIME";
}
