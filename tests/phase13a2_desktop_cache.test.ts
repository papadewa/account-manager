import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { ApiClient, ApiClientError } from "../desktop/electron/services/apiClient.js";
import type { EntitlementPayload } from "../shared/api-types.js";

const tempDirs: string[] = [];

function makeClient(userId = "user-A") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-13a2-"));
  tempDirs.push(dir);
  const client = new ApiClient("http://platform.invalid/api/v1", dir);
  client.setAuthenticatedSession(`token-${userId}`, userId);
  return client;
}

function proEntitlement(userId = "user-A"): EntitlementPayload {
  return {
    user: { id: userId, email: `${userId}@example.com`, display_name: userId, role: "USER" },
    license: { plan: "PRO", licenseType: "LIFETIME", status: "ACTIVE", activatedAt: Date.now(), expiresAt: null },
    device: { device_id: "dev_cache_test", status: "ACTIVE", registered: true },
    limits: { accounts: null, groups: null, presets: null, devices: 2 },
    features: {
      unlimited_groups: true,
      unlimited_accounts: true,
      unlimited_presets: true,
      unlimited_devices: false,
      max_groups: 999999,
      max_accounts: 999999,
      max_presets: 999999,
      max_devices: 2,
    },
    verified_at: Date.now(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("Phase 13A.2 — desktop entitlement cache hardening", () => {
  it("uses the same-user PRO cache only for a genuine transport failure within 14 days", async () => {
    const client = makeClient();
    const cached = proEntitlement();
    client.saveCachedEntitlement(cached);
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("network unavailable")));

    const result = await client.verifyLicense();
    expect(result.license.plan).toBe("PRO");
    expect(result.user.id).toBe("user-A");
    expect(client.gracePeriodMs).toBe(14 * 24 * 60 * 60 * 1000);
  });

  it.each([
    [401, "UNAUTHORIZED"],
    [403, "ACTIVATION_LIMIT_REACHED"],
    [403, "LICENSE_REVOKED"],
    [403, "LICENSE_SUSPENDED"],
    [403, "LICENSE_EXPIRED"],
    [403, "LICENSE_ALREADY_ASSIGNED"],
    [503, "SERVICE_UNAVAILABLE"],
  ])("never falls back to cached PRO after authoritative HTTP %i", async (status, code) => {
    const client = makeClient();
    client.saveCachedEntitlement(proEntitlement());
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      success: false,
      error: { code, message: "authoritative denial" },
    }), { status, headers: { "Content-Type": "application/json" } })));

    await expect(client.verifyLicense()).rejects.toMatchObject<ApiClientError>({ kind: "http", status, code });
    expect(client.getCachedEntitlement()).toBeNull();
  });

  it("replaces cached PRO when the reachable server authoritatively returns FREE", async () => {
    const client = makeClient();
    client.saveCachedEntitlement(proEntitlement());
    const free = proEntitlement();
    free.license = { plan: "FREE", licenseType: "FREE", status: "ACTIVE", activatedAt: null, expiresAt: null };
    free.limits = { accounts: 10, groups: 5, presets: 1, devices: 1 };
    free.features = {
      unlimited_groups: false,
      unlimited_accounts: false,
      unlimited_presets: false,
      unlimited_devices: false,
      max_groups: 5,
      max_accounts: 10,
      max_presets: 1,
      max_devices: 1,
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: true, data: free }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })));

    expect((await client.verifyLicense()).license.plan).toBe("FREE");
    expect(client.getCachedEntitlement()?.license.plan).toBe("FREE");
  });

  it("binds cache to the authenticated user and clears it on account switch or logout", () => {
    const client = makeClient("user-A");
    client.saveCachedEntitlement(proEntitlement("user-A"));
    expect(client.getCachedEntitlement()?.user.id).toBe("user-A");

    client.setAuthenticatedSession("token-user-B", "user-B");
    expect(client.getCachedEntitlement()).toBeNull();
    client.saveCachedEntitlement(proEntitlement("user-B"));
    expect(client.getCachedEntitlement()?.user.id).toBe("user-B");

    client.clearAuthenticatedSession();
    expect(client.getCachedEntitlement()).toBeNull();
    expect(fs.existsSync(client.getEntitlementCachePath())).toBe(false);
  });

  it("rejects unauthenticated verify and activation before any network request", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "account-manager-13a2-"));
    tempDirs.push(dir);
    const client = new ApiClient("http://platform.invalid/api/v1", dir);
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(client.verifyLicense()).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    await expect(client.activateLicense("AM-PRO-TEST")).rejects.toMatchObject({ code: "AUTH_REQUIRED" });
    expect(fetchMock).not.toHaveBeenCalled();
    const fallback = client.getEffectiveEntitlement();
    expect(fallback.license.plan).toBe("FREE");
    expect(fallback.verified_at).toBe(0);
  });
});
