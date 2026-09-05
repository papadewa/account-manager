import { app } from "electron";

/**
 * Phase 14C — Canonical Desktop Origin Resolver (Amendment 1, 2, 3)
 *
 * Single authoritative origin resolver for the Desktop application.
 * Normal packaged public releases (app.isPackaged === true) must not be
 * redirectable to arbitrary remote API/Portal endpoints via ordinary
 * environment variables.
 */

export const CANONICAL_DESKTOP_ORIGIN = {
  WEB: "https://accountmanager.my.id",
  API: "https://accountmanager.my.id/api/v1",
  PORTAL: "https://accountmanager.my.id/account",
  RELEASE: "https://downloads.accountmanager.my.id",
} as const;

export const DEVELOPMENT_DESKTOP_ORIGIN = {
  WEB: "http://localhost:4000",
  API: "http://localhost:4000/api/v1",
  PORTAL: "http://localhost:4000/account",
  RELEASE: "http://localhost:4000",
} as const;

export function isPackagedApp(): boolean {
  try {
    return Boolean(app?.isPackaged);
  } catch {
    return false;
  }
}

export interface DesktopEndpoints {
  WEB: string;
  API: string;
  PORTAL: string;
  RELEASE: string;
}

/**
 * Resolves the authoritative Desktop endpoints.
 * When packaged (app.isPackaged === true), canonical production endpoints
 * are strictly authoritative and ordinary environment variable redirection
 * is disallowed.
 * In development (!app.isPackaged), environment overrides are permitted.
 */
export function getDesktopEndpoints(): DesktopEndpoints {
  const packaged = isPackagedApp();
  if (packaged) {
    return { ...CANONICAL_DESKTOP_ORIGIN };
  }

  // Development overrides allowed only when not packaged
  const apiOverride = process.env.ONLINE_API_URL?.trim();
  const portalOverride = process.env.ACCOUNT_PORTAL_URL?.trim();
  const releaseOverride = process.env.RELEASE_DOWNLOAD_ORIGIN?.trim();

  return {
    WEB: apiOverride ? new URL(apiOverride).origin : DEVELOPMENT_DESKTOP_ORIGIN.WEB,
    API: apiOverride || DEVELOPMENT_DESKTOP_ORIGIN.API,
    PORTAL: portalOverride || DEVELOPMENT_DESKTOP_ORIGIN.PORTAL,
    RELEASE: releaseOverride || DEVELOPMENT_DESKTOP_ORIGIN.RELEASE,
  };
}
