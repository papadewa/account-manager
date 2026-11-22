/**
 * Distinguishes automated downloads (Creative Studio / Flow automation) from
 * ordinary user downloads in the browser tabs.
 *
 * The global `will-download` handler in main.ts used to guess by file type and
 * URL, which also swallowed manual downloads made by a user browsing Flow
 * directly. Automation paths now mark their session right before triggering the
 * page's own download menu, so the global handler can step aside and the native
 * "Save As" dialog stays available for everyone else.
 */
const pendingBySession = new WeakMap<object, number>();

/** Marks a session as running an automated download. Call the returned release once it settles. */
export function beginAutomationDownload(session: object | undefined | null): () => void {
  if (!session) return () => {};
  pendingBySession.set(session, (pendingBySession.get(session) || 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const next = (pendingBySession.get(session) || 1) - 1;
    if (next <= 0) pendingBySession.delete(session);
    else pendingBySession.set(session, next);
  };
}

/** True while an automation flow owns the session's next download. */
export function isAutomationDownloadPending(session: object | undefined | null): boolean {
  if (!session) return false;
  return (pendingBySession.get(session) || 0) > 0;
}
