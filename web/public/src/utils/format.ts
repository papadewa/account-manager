const rupiah = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 });
export function formatRupiah(value: number) {
  return Number.isSafeInteger(value) && value >= 0 ? rupiah.format(value).replace(/\s/g, "") : "—";
}

export function safeExternalPurchaseUrl(value: unknown): string | null {
  if (typeof value !== "string" || /[\u0000-\u0020\u007f\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

export function formatDate(value: string | null, fallback = "—", locale?: string) {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(date);
}

export function formatDateTime(value: string | null, fallback = "—") {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: unit ? 1 : 0 }).format(bytes / (1024 ** unit))} ${units[unit]}`;
}

export function titleCase(value: string | null | undefined) {
  if (!value) return "—";
  return value.toLowerCase().replace(/(^|_)(\w)/g, (_, prefix, letter) => `${prefix ? " " : ""}${letter.toUpperCase()}`);
}

export function licenseLabel(type: string, cycle: string | null) {
  if (type === "LIFETIME") return "Lifetime";
  if (type === "SUBSCRIPTION") return cycle === "YEARLY" ? "Subscription · Yearly" : "Subscription · Monthly";
  return "Free";
}
