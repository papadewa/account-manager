import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { ExtensionRegistry, ExtensionRegistryRecord } from "../desktop/electron/extensions/registry.js";
import { getExtensionsDir } from "../desktop/electron/portable.js";
import { computeExtensionTreeHash } from "../desktop/electron/security/extensionImport.js";

describe("Phase 12.2 — Extension Registry & Resilience", () => {
  let registry: ExtensionRegistry;
  let extDir: string;
  let regPath: string;
  let backupPath: string;

  beforeEach(() => {
    extDir = getExtensionsDir();
    fs.mkdirSync(extDir, { recursive: true });
    regPath = path.join(extDir, "registry.json");
    backupPath = path.join(extDir, "registry.backup.json");

    if (fs.existsSync(regPath)) fs.unlinkSync(regPath);
    if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);

    registry = new ExtensionRegistry();
  });

  afterEach(() => {
    try {
      if (fs.existsSync(regPath)) fs.unlinkSync(regPath);
      if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
    } catch {}
  });

  it("initializes empty registry with schema version 1", () => {
    const data = registry.load();
    expect(data.schemaVersion).toBe(1);
    expect(data.extensions).toEqual([]);
    expect(fs.existsSync(regPath)).toBe(true);
  });

  it("persists and reloads extension records atomically", () => {
    const record: ExtensionRegistryRecord = {
      installId: "ext_test123",
      extensionId: null, // pending initial load
      name: "Sample Extension",
      version: "1.0.0",
      manifestVersion: 2,
      description: "Test description",
      relativeManagedPath: "installed/ext_test123",
      enabled: true,
      installTimestamp: Date.now(),
      updateTimestamp: Date.now(),
      sourceType: "unpacked",
      treeHash: "abcdef123456",
      permissions: ["storage"],
      hostPermissions: ["https://example.com/*"],
      compatibilityStatus: "COMPATIBLE",
      compatibilityWarnings: [],
      lastLoadError: null,
      hasStableKey: true,
      idStabilityRisk: false,
      tamperState: "CLEAN",
      action: { title: "Sample Action", defaultPopup: "popup.html" },
    };

    registry.add(record);
    expect(registry.list().length).toBe(1);
    expect(registry.get("ext_test123")?.name).toBe("Sample Extension");

    // Fresh instance loads persisted record
    const reloadedRegistry = new ExtensionRegistry();
    expect(reloadedRegistry.list().length).toBe(1);
    const loaded = reloadedRegistry.get("ext_test123");
    expect(loaded?.name).toBe("Sample Extension");
    expect(loaded?.extensionId).toBeNull();
    expect(loaded?.enabled).toBe(true);
  });

  it("recovers safely from backup if registry.json is corrupt", () => {
    const record: ExtensionRegistryRecord = {
      installId: "ext_backup_test",
      extensionId: "elec_id_999",
      name: "Backup Test Extension",
      version: "2.1.0",
      manifestVersion: 2,
      description: "Testing backup recovery",
      relativeManagedPath: "installed/ext_backup_test",
      enabled: true,
      installTimestamp: Date.now(),
      updateTimestamp: Date.now(),
      sourceType: "unpacked",
      treeHash: "tree_hash_xyz",
      permissions: [],
      hostPermissions: [],
      compatibilityStatus: "COMPATIBLE",
      compatibilityWarnings: [],
      lastLoadError: null,
      hasStableKey: true,
      idStabilityRisk: false,
      tamperState: "CLEAN",
      action: null,
    };

    registry.add(record);
    expect(fs.existsSync(backupPath)).toBe(true);

    // Corrupt primary registry file
    fs.writeFileSync(regPath, "{ INVALID JSON DATA !!!", "utf8");

    // Reload triggers backup recovery
    const recoveryRegistry = new ExtensionRegistry();
    const list = recoveryRegistry.list();
    expect(list.length).toBe(1);
    expect(list[0].installId).toBe("ext_backup_test");
    expect(list[0].name).toBe("Backup Test Extension");
  });

  it("rejects path traversal escaping managed extensions directory", () => {
    const record: ExtensionRegistryRecord = {
      installId: "ext_traversal",
      extensionId: null,
      name: "Malicious Traversal Extension",
      version: "1.0.0",
      manifestVersion: 2,
      description: "Path traversal attempt",
      relativeManagedPath: "../../../Windows/System32",
      enabled: true,
      installTimestamp: Date.now(),
      updateTimestamp: Date.now(),
      sourceType: "unpacked",
      treeHash: "dummy",
      permissions: [],
      hostPermissions: [],
      compatibilityStatus: "COMPATIBLE",
      compatibilityWarnings: [],
      lastLoadError: null,
      hasStableKey: false,
      idStabilityRisk: true,
      tamperState: "CLEAN",
      action: null,
    };

    expect(() => registry.resolveAbsolutePath(record)).toThrow(/escapes extensions directory/);
  });

  it("updates and removes extension records correctly", () => {
    const record: ExtensionRegistryRecord = {
      installId: "ext_to_remove",
      extensionId: null,
      name: "Temporary Extension",
      version: "1.0.0",
      manifestVersion: 2,
      description: "Temporary",
      relativeManagedPath: "installed/ext_to_remove",
      enabled: true,
      installTimestamp: Date.now(),
      updateTimestamp: Date.now(),
      sourceType: "unpacked",
      treeHash: "hash123",
      permissions: [],
      hostPermissions: [],
      compatibilityStatus: "COMPATIBLE",
      compatibilityWarnings: [],
      lastLoadError: null,
      hasStableKey: true,
      idStabilityRisk: false,
      tamperState: "CLEAN",
      action: null,
    };

    registry.add(record);
    expect(registry.list().length).toBe(1);

    // Update
    registry.update("ext_to_remove", { enabled: false, lastLoadError: "Simulated load failure" });
    expect(registry.get("ext_to_remove")?.enabled).toBe(false);
    expect(registry.get("ext_to_remove")?.lastLoadError).toBe("Simulated load failure");

    // Remove
    const removed = registry.remove("ext_to_remove");
    expect(removed).toBe(true);
    expect(registry.list().length).toBe(0);
  });
});
