export function safeReleaseDownloadUrl(value: string): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return null;
    const configured = process.env.RELEASE_DOWNLOAD_ORIGIN?.trim();
    if (configured) {
      const allowed = new URL(configured);
      if (allowed.protocol !== "https:" || allowed.pathname !== "/" || allowed.search || allowed.hash || parsed.origin !== allowed.origin) return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
