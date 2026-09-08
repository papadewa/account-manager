import { PUBLIC_LANGUAGE_STORAGE_KEY, resolvePublicLanguage, validPublicLanguage, type PublicLanguage } from "./PublicLanguage";

type LanguageResponse = { success?: boolean; data?: { language?: unknown } };

export async function bootstrapPublicLanguage(storage: Pick<Storage, "getItem"> = localStorage, fetcher: typeof fetch = fetch): Promise<PublicLanguage> {
  let saved: string | null = null;
  try { saved = storage.getItem(PUBLIC_LANGUAGE_STORAGE_KEY); } catch { /* Continue with trusted country or English. */ }
  if (validPublicLanguage(saved)) return saved;
  try {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 1800);
    try {
      const response = await fetcher("/api/v1/public/language", { headers: { Accept: "application/json" }, credentials: "same-origin", cache: "no-store", signal: controller.signal });
      const body = await response.json() as LanguageResponse;
      return validPublicLanguage(body?.data?.language) ? body.data.language : "en";
    } finally {
      window.clearTimeout(timeout);
    }
  } catch {
    return resolvePublicLanguage(saved, null);
  }
}
