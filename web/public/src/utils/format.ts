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

/**
 * Canonical decimal MB formatter. Bytes are authoritative integer; UI derives
 * display text. Uses decimal megabytes (1 MB = 1,000,000 bytes) to match
 * familiar user expectations for download sizes.
 */
export function formatBytesDecimalMB(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes === 0) return decimals === 1 ? "0 MB" : `0.${"0".repeat(decimals)} MB`;
  const mb = bytes / 1_000_000;
  return `${mb.toFixed(decimals)} MB`;
}

export function formatBytes(bytes: number) {
  // Backwards-compatible: release sizes now use decimal MB with 1 decimal.
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  return formatBytesDecimalMB(bytes, 1);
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
