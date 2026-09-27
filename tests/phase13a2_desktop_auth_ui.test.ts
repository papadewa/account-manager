import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const root = process.cwd();
const read = (relativePath: string) => fs.readFileSync(path.join(root, relativePath), "utf8");

describe("Phase 13A.2 — desktop authentication and license UI gate", () => {
  it("gates license IPC in the Electron main process", () => {
    const main = read("desktop/electron/main.ts");
    expect(main).toContain("function requirePlatformAuthentication()");
    for (const channel of [
      "platform:verifyLicense",
      "platform:activateLicense",
      "platform:deactivateDevice",
    ]) {
      const handler = main.slice(main.indexOf(`ipcMain.handle(\"${channel}\"`));
      expect(handler.slice(0, 260)).toContain("requirePlatformAuthentication();");
    }
    // Guest FREE is allowed; the service must not return another user's cache.
    const cachedHandler = main.slice(main.indexOf('ipcMain.handle("platform:getCachedEntitlement"'));
    expect(cachedHandler.slice(0, 180)).toContain("apiClient.getEffectiveEntitlement()");
    const client = read("desktop/electron/services/apiClient.ts");
    expect(client).toContain("if (!this.authenticatedUserId) return null;");
    // Authoritative chain intact: cached HMAC record else FREE fallback,
    // with the DEV-ONLY overlay applied strictly at return. The unpackaged
    // flag is supplied once by the main process (no dynamic Electron
    // require inside the loader); the per-launch opt-in is env-based.
    expect(client).toContain("const authoritative = cached ?? this.getDefaultFallbackEntitlement();");
    expect(client).toContain("readLocalDevEntitlementOverride({");
    expect(client).toContain("setLocalDevUnpackaged(value: boolean)");
    expect(main).toContain("apiClient.setLocalDevUnpackaged(isDev)");
  });

  it("hides activation behind sign-in and refreshes entitlement after login/restore", () => {
    const app = read("desktop/src/App.tsx");
    expect(app).toContain("{!currentUser ? (");
    expect(app).toContain("Masuk untuk mengelola lisensi");
    expect(app).toContain("await loadLicenseInfo(user)");
    expect(app).toContain("loadLicenseInfo(u)");
    expect(app).toContain("setEntitlement(DEFAULT_FREE_ENTITLEMENT)");
    expect(app).not.toContain("const cached = await (window as any).api.platformGetCachedEntitlement()");
  });

  it("offers the account portal when the authoritative device limit is reached", () => {
    const app = read("desktop/src/App.tsx");
    const preload = read("desktop/electron/preload.cjs");
    expect(app).toContain("ACTIVATION_LIMIT_REACHED");
    expect(app).toContain("Buka Portal Akun & Kelola Perangkat");
    expect(preload).toContain("platformOpenAccountPortal");
  });
});
