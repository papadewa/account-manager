const SECRET_KEY = /password|passwd|secret|token|authorization|cookie|license.?key|database.?url|client.?secret|raw.?key|\bjwt\b/i;

export function redactSensitiveMetadata(meta: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!meta || typeof meta !== "object") return null;
  const seen = new WeakSet<object>();
  const clean = (value: unknown, depth: number): unknown => {
    if (value === null || typeof value !== "object") return value;
    if (depth >= 6 || seen.has(value as object)) return "[REDACTED]";
    seen.add(value as object);
    if (Array.isArray(value)) return value.slice(0, 100).map(item => clean(item, depth + 1));
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      result[key] = SECRET_KEY.test(key) ? "[REDACTED]" : clean(item, depth + 1);
    }
    return result;
  };
  return clean(meta, 0) as Record<string, unknown>;
}
