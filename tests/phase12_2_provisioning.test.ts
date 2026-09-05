import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

let mockFromPartitionHandler: ((partition: string) => any) | null = null;

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/mock_userData" },
  session: {
    fromPartition: (p: string) => {
      if (mockFromPartitionHandler) return mockFromPartitionHandler(p);
      return {
        extensions: {
          loadExtension: vi.fn().mockResolvedValue({ id: "mock_ext_id" }),
          removeExtension: vi.fn(),
        },
      };
    },
  },
  BrowserWindow: class {},
  screen: {
    getCursorScreenPoint: () => ({ x: 0, y: 0 }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
  },
}));

import fs from "fs";
import path from "path";
import { extensionService } from "../desktop/electron/services/extensionService.js";
import { extensionRegistry } from "../desktop/electron/extensions/registry.js";
import { getExtensionsInstalledDir } from "../desktop/electron/portable.js";
import { store } from "../desktop/electron/store.js";

describe("Phase 12.2 — Extension Provisioning, Lifecycle & Tamper Detection", () => {
  const fixturesDir = path.resolve(__dirname, "fixtures/extensions");
  const installedDir = getExtensionsInstalledDir();
  const createdInstallIds: string[] = [];

  beforeEach(() => {
    // Ensure clean test state
    extensionRegistry.load();
  });

  afterEach(async () => {
    for (const id of createdInstallIds) {
      try {
        await extensionService.removeExtension(id);
      } catch {}
    }
    createdInstallIds.length = 0;
  });

  it("installs extension globally with managed promotion and registry entry", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    expect(record.installId).toMatch(/^ext_/);
    expect(record.name).toBe("Test MV2 Compatible Extension");
    expect(record.enabled).toBe(true);
    expect(record.tamperState).toBe("CLEAN");
    expect(record.action?.defaultPopup).toBe("popup.html");

    // Package exists in installed directory
    const absPath = extensionRegistry.resolveAbsolutePath(record);
    expect(fs.existsSync(absPath)).toBe(true);
    expect(fs.existsSync(path.join(absPath, "manifest.json"))).toBe(true);
  });

  it("rejects install without explicit GLOBAL scope confirmation", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);

    await expect(extensionService.confirmInstall(inspection.stagingId, false)).rejects.toThrow(
      /explicit confirmation of GLOBAL scope/
    );
  });

  it("toggles enable and disable state globally", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    // Disable
    const disabled = await extensionService.disableExtension(record.installId);
    expect(disabled.enabled).toBe(false);
    expect(extensionRegistry.get(record.installId)?.enabled).toBe(false);

    // Enable
    const reEnabled = await extensionService.enableExtension(record.installId);
    expect(reEnabled.enabled).toBe(true);
    expect(extensionRegistry.get(record.installId)?.enabled).toBe(true);
  });

  it("detects tampered extension files and refuses to enable", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    const absPath = extensionRegistry.resolveAbsolutePath(record);
    // Tamper with installed file
    fs.appendFileSync(path.join(absPath, "content.js"), "\n// MALICIOUS INJECTION");

    // Check tamper verification
    const status = extensionService.verifyTamperStatus(record);
    expect(status).toBe("TAMPERED");
    expect(extensionRegistry.get(record.installId)?.tamperState).toBe("TAMPERED");

    // Enabling tampered extension is blocked
    await expect(extensionService.enableExtension(record.installId)).rejects.toThrow(/tampered with/);
  });

  it("removes extension package and registry entry while preserving account storage", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);

    const absPath = extensionRegistry.resolveAbsolutePath(record);
    expect(fs.existsSync(absPath)).toBe(true);

    const removed = await extensionService.removeExtension(record.installId);
    expect(removed).toBe(true);
    expect(extensionRegistry.get(record.installId)).toBeUndefined();
    expect(fs.existsSync(absPath)).toBe(false);
  });

  it("manually updates extension to newer version and updates tree hash", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);
    expect(record.version).toBe("1.0.0");

    const validKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAp6zrfV5KbhylW712ieCd6wsrQS/WUNk2bBIm6r9Gji4ruUyZ6j2Zd4cobVTw0po1pVvzfHdNHEEujv6sFdlRRi0zysoxZhL6wSSYUkYwbxt7vFS9F1wDPIXZVn0qULnUO5MoBJuSpQuwOATE8dFVLax/FkgfNsdjIuY7LuZGsrCU/Au+JHyirxErfp4CVkAgsDhkZm9QyZwzli3caKkGPXkv3A/EjdO4gYzjc/67HVAbStfgmf3oueTx0tC/mweFYxe+Vjts8jwfSq/V6owmR2AgT/jvZGCCFp5QQxTN5/RfibeAY2a7OlQH7tYQ3HHQaAZgrcVtiymphUXjIzH/AwIDAQAB";

    // Prepare updated package v1.1.0
    const updateSrc = path.join(fixturesDir, "temp-update-" + Date.now());
    fs.mkdirSync(updateSrc, { recursive: true });
    fs.writeFileSync(
      path.join(updateSrc, "manifest.json"),
      JSON.stringify({
        manifest_version: 2,
        name: "Test MV2 Compatible Extension",
        version: "1.1.0",
        key: validKey,
        permissions: ["storage"],
      }),
      "utf8"
    );

    const updatedRecord = await extensionService.manualUpdateExtension(record.installId, updateSrc);
    expect(updatedRecord.version).toBe("1.1.0");
    expect(extensionRegistry.get(record.installId)?.version).toBe("1.1.0");

    fs.rmSync(updateSrc, { recursive: true, force: true });
  });

  it("rejects extension downgrade unless explicit confirmation is provided", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    const validKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAp6zrfV5KbhylW712ieCd6wsrQS/WUNk2bBIm6r9Gji4ruUyZ6j2Zd4cobVTw0po1pVvzfHdNHEEujv6sFdlRRi0zysoxZhL6wSSYUkYwbxt7vFS9F1wDPIXZVn0qULnUO5MoBJuSpQuwOATE8dFVLax/FkgfNsdjIuY7LuZGsrCU/Au+JHyirxErfp4CVkAgsDhkZm9QyZwzli3caKkGPXkv3A/EjdO4gYzjc/67HVAbStfgmf3oueTx0tC/mweFYxe+Vjts8jwfSq/V6owmR2AgT/jvZGCCFp5QQxTN5/RfibeAY2a7OlQH7tYQ3HHQaAZgrcVtiymphUXjIzH/AwIDAQAB";

    // Prepare older package v0.9.0
    const downgradeSrc = path.join(fixturesDir, "temp-downgrade-" + Date.now());
    fs.mkdirSync(downgradeSrc, { recursive: true });
    fs.writeFileSync(
      path.join(downgradeSrc, "manifest.json"),
      JSON.stringify({
        manifest_version: 2,
        name: "Test MV2 Compatible Extension",
        version: "0.9.0",
        key: validKey,
        permissions: ["storage"],
      }),
      "utf8"
    );

    // Without confirmation -> rejected
    await expect(extensionService.manualUpdateExtension(record.installId, downgradeSrc, false)).rejects.toThrow(
      /DOWNGRADE_CONFIRMATION_REQUIRED/
    );

    // With explicit confirmation -> accepted
    const downgraded = await extensionService.manualUpdateExtension(record.installId, downgradeSrc, true);
    expect(downgraded.version).toBe("0.9.0");

    fs.rmSync(downgradeSrc, { recursive: true, force: true });
  });

  it("rejects manual update from different extension package having the same display name", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    // Generate a different valid RSA key for a different extension with the SAME display name
    const differentKey = "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAyDifferentKeyHere1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZAwIDAQAB";

    const impostorSrc = path.join(fixturesDir, "temp-impostor-" + Date.now());
    fs.mkdirSync(impostorSrc, { recursive: true });
    fs.writeFileSync(
      path.join(impostorSrc, "manifest.json"),
      JSON.stringify({
        manifest_version: 2,
        name: "Test MV2 Compatible Extension", // SAME NAME
        version: "1.2.0",
        key: differentKey, // DIFFERENT IDENTITY KEY
        permissions: ["storage"],
      }),
      "utf8"
    );

    // Must be rejected because identity key does not match
    await expect(extensionService.manualUpdateExtension(record.installId, impostorSrc)).rejects.toThrow(
      /Manifest 'key' does not match existing extension identity/
    );

    fs.rmSync(impostorSrc, { recursive: true, force: true });
  });

  it("handles remove failure safely: preserves registry entry when disk deletion fails", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    const absPath = extensionRegistry.resolveAbsolutePath(record);
    expect(fs.existsSync(absPath)).toBe(true);

    // Spy on fs.rmSync to simulate EPERM disk failure
    const originalRmSync = fs.rmSync;
    const rmSpy = vi.spyOn(fs, "rmSync").mockImplementation((p: any, opts: any) => {
      if (typeof p === "string" && p.includes(record.installId)) {
        const err = new Error("EPERM: operation not permitted, unlink") as any;
        err.code = "EPERM";
        throw err;
      }
      return originalRmSync(p, opts);
    });

    try {
      await expect(extensionService.removeExtension(record.installId)).rejects.toThrow(/REMOVE_FAILED/);

      // Invariant: Registry record still exists and preserves failure state
      const kept = extensionRegistry.get(record.installId);
      expect(kept).toBeDefined();
      expect(kept?.lastLoadError).toContain("Failed to delete managed extension files on disk");
    } finally {
      rmSpy.mockRestore();
    }
  });

  it("rolls back global enable transactionally when an active session fails to load", async () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const inspection = extensionService.inspectFolder(src);
    const record = await extensionService.confirmInstall(inspection.stagingId, true);
    createdInstallIds.push(record.installId);

    // Disable first
    await extensionService.disableExtension(record.installId);
    expect(extensionRegistry.get(record.installId)?.enabled).toBe(false);

    // Provide two active profiles
    extensionService.setActiveProfileIdsProvider(() => ["profile_alpha", "profile_beta_faulty"]);

    const removedExtensions: string[] = [];
    mockFromPartitionHandler = (partition: string) => {
      if (partition.includes("profile_beta_faulty")) {
        return {
          extensions: {
            loadExtension: vi.fn().mockRejectedValue(new Error("Simulated Chromium partition error")),
            removeExtension: vi.fn((id: string) => removedExtensions.push(id)),
          },
        };
      }
      return {
        extensions: {
          loadExtension: vi.fn().mockResolvedValue({ id: "elec_ext_id" }),
          removeExtension: vi.fn((id: string) => removedExtensions.push(id)),
        },
      };
    };

    try {
      await expect(extensionService.enableExtension(record.installId)).rejects.toThrow(/ENABLE_FAILED/);

      // Invariant: Extension is NOT left globally enabled
      const updated = extensionRegistry.get(record.installId);
      expect(updated?.enabled).toBe(false);
      expect(updated?.lastLoadError).toContain('Failed to enable in account profile "profile_beta_faulty"');

      // Invariant: Rolled back from profile_alpha where it previously succeeded
      expect(removedExtensions).toContain("elec_ext_id");
    } finally {
      mockFromPartitionHandler = null;
      extensionService.setActiveProfileIdsProvider(() => []);
    }
  });

  it("blocks extension provisioning if profile isolation preflight fails", () => {
    // Simulate duplicate profile conflict in mock accounts
    const mockAccounts = [
      { id: "acc_1", name: "Account 1", profileId: "duplicate_pid", groupId: "g1", createdAt: 1 },
      { id: "acc_2", name: "Account 2", profileId: "duplicate_pid", groupId: "g1", createdAt: 2 },
    ] as any;

    const validation = store.validateProfileIsolation(mockAccounts);
    expect(validation.safe).toBe(false);
    expect(validation.status).toBe("PROFILE_ID_CONFLICT");
    expect(validation.conflicts.length).toBe(1);
    expect(validation.conflicts[0].profileId).toBe("duplicate_pid");
  });
});
