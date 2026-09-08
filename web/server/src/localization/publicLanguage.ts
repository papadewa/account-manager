import type { Request } from "express";

export type PublicLanguage = "id" | "en";

const CLOUDFLARE_RAY = /^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/i;

export function resolvePublicLanguage(manualPreference: unknown, trustedCountry: unknown): PublicLanguage {
  if (manualPreference === "id" || manualPreference === "en") return manualPreference;
  return typeof trustedCountry === "string" && trustedCountry.trim().toUpperCase() === "ID" ? "id" : "en";
}

function immediatePeerIsTrusted(req: Request): boolean {
  const trustProxy = req.app.get("trust proxy fn") as ((address: string, index: number) => boolean) | undefined;
  const address = req.socket.remoteAddress;
  return Boolean(address && typeof trustProxy === "function" && trustProxy(address, 0));
}

/**
 * CF-IPCountry is accepted only at the configured reverse-proxy boundary and
 * only alongside Cloudflare's request identifier. It remains presentation-only.
 */
export function trustedCountryFromRequest(req: Request): string | null {
  if (!immediatePeerIsTrusted(req)) return null;
  const ray = req.get("cf-ray")?.trim() || "";
  if (!CLOUDFLARE_RAY.test(ray)) return null;
  const country = req.get("cf-ipcountry")?.trim().toUpperCase() || "";
  return /^[A-Z]{2}$/.test(country) && country !== "XX" && country !== "T1" ? country : null;
}
