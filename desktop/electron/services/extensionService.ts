import fs from "fs";
import path from "path";
import { session } from "electron";
import { extensionRegistry, ExtensionRegistryRecord } from "../extensions/registry.js";
import {
  stageAndValidateExtensionFolder,
  promoteStagedExtension,
  cleanupStagingFolder,
  computeExtensionTreeHash,
  ExtensionInspectionResult,
} from "../security/extensionImport.js";
import { extensionPopupHost } from "../extensions/popupHost.js";
import { store } from "../store.js";
import { partitionFor } from "../browser/profileManager.js";
import { getExtensionsInstalledDir } from "../portable.js";

export interface ExtensionProvisionResult {
  installId: string;
  name: string;
  success: boolean;
  error?: string;
}

export class ExtensionService {
  // Tracks partitions currently provisioned to prevent concurrent/duplicate loading
  private provisionedPartitions = new Set<string>();
  private inFlightProvisioning = new Map<string, Promise<ExtensionProvisionResult[]>>();
  // Callback to obtain currently active profile IDs from main process
  private activeProfileIdsProvider: () => string[] = () => [];

  public setActiveProfileIdsProvider(provider: () => string[]) {
    this.activeProfileIdsProvider = provider;
  }

  /**
   * Authoritative preflight profile isolation check.
   */
  public checkProfileIsolationPreflight(): { safe: boolean; reason?: string } {
    try {
      const validation = store.validateProfileIsolation();
      if (!validation.safe || validation.status === "PROFILE_ID_CONFLICT") {
        return {
          safe: false,
          reason: `PROFILE_ID_CONFLICT: Duplicate profileId detected for accounts [${validation.conflictingAccountIds.join(", ")}]. Extension provisioning is blocked until profile uniqueness is resolved.`,
        };
      }
      return { safe: true };
    } catch (err: any) {
      return { safe: false, reason: `Preflight check failed: ${err.message}` };
    }
  }

  /**
   * Verifies the integrity of an extension against its recorded tree hash.
   */
  public verifyTamperStatus(record: ExtensionRegistryRecord): "CLEAN" | "TAMPERED" {
    try {
      const absPath = extensionRegistry.resolveAbsolutePath(record);
      if (!fs.existsSync(absPath)) return "TAMPERED";

      const { treeHash } = computeExtensionTreeHash(absPath);
      if (treeHash !== record.treeHash) {
        if (record.tamperState !== "TAMPERED") {
          extensionRegistry.update(record.installId, { tamperState: "TAMPERED" });
        }
        return "TAMPERED";
      }

      if (record.tamperState !== "CLEAN") {
        extensionRegistry.update(record.installId, { tamperState: "CLEAN" });
      }
      return "CLEAN";
    } catch (e) {
      return "TAMPERED";
    }
  }

  /**
   * Canonical Session Provisioning Hook.
   * Loads all enabled, verified extensions into a given Account Session.
   * Idempotent per Account Session.
   */
  public async provisionSession(ses: Electron.Session, profileId: string): Promise<ExtensionProvisionResult[]> {
    const partition = partitionFor(profileId);

    // Run preflight check
    const preflight = this.checkProfileIsolationPreflight();
    if (!preflight.safe) {
      console.warn(`[ExtensionService] Session provisioning blocked for profileId "${profileId}": ${preflight.reason}`);
      return [];
    }

    // Deduplicate concurrent calls for this partition
    if (this.inFlightProvisioning.has(partition)) {
      return this.inFlightProvisioning.get(partition)!;
    }

    const promise = (async () => {
      const results: ExtensionProvisionResult[] = [];
      const records = extensionRegistry.list().filter((e) => e.enabled);

      for (const record of records) {
        // Verify tamper status before loading
        const tamperStatus = this.verifyTamperStatus(record);
        if (tamperStatus === "TAMPERED") {
          console.warn(`[ExtensionService] Refusing to load tampered extension "${record.name}" (${record.installId})`);
          results.push({
            installId: record.installId,
            name: record.name,
            success: false,
            error: "Extension package hash mismatch (TAMPERED).",
          });
          continue;
        }

        try {
          const absPath = extensionRegistry.resolveAbsolutePath(record);
          // Load extension into this session
          const loaded = await ses.extensions.loadExtension(absPath, { allowFileAccess: true });

          // Authoritatively capture extension.id if pending
          if (loaded?.id && record.extensionId !== loaded.id) {
            record.extensionId = loaded.id;
            extensionRegistry.update(record.installId, {
              extensionId: loaded.id,
              lastLoadError: null,
            });
          }

          results.push({ installId: record.installId, name: record.name, success: true });
        } catch (err: any) {
          console.error(`[ExtensionService] Failed to load extension "${record.name}" into partition "${partition}":`, err?.message);
          extensionRegistry.update(record.installId, { lastLoadError: err?.message || "Load failed" });
          results.push({
            installId: record.installId,
            name: record.name,
            success: false,
            error: err?.message || "Load failed",
          });
        }
      }

      this.provisionedPartitions.add(partition);
      return results;
    })();

    this.inFlightProvisioning.set(partition, promise);
    try {
      return await promise;
    } finally {
      this.inFlightProvisioning.delete(partition);
    }
  }

  /**
   * Inspects and stages an unpacked extension folder before confirmation.
   */
  public inspectFolder(sourceFolderPath: string): ExtensionInspectionResult {
    return stageAndValidateExtensionFolder(sourceFolderPath);
  }

  /**
   * Confirms installation of a previously inspected and staged extension.
   * Promotes staged folder, adds to registry, and provisions into active sessions.
   */
  public async confirmInstall(stagingId: string, globalConfirmed: boolean): Promise<ExtensionRegistryRecord> {
    if (!globalConfirmed) {
      throw new Error("Installation requires explicit confirmation of GLOBAL scope across all Accounts.");
    }

    const preflight = this.checkProfileIsolationPreflight();
    if (!preflight.safe) {
      throw new Error(preflight.reason);
    }

    const stagingRoot = path.join(getExtensionsInstalledDir(), "..", "staging", stagingId);
    const manifestPath = path.join(stagingRoot, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      throw new Error(`Staged extension manifest not found for "${stagingId}".`);
    }

    const rawManifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    const { treeHash } = computeExtensionTreeHash(stagingRoot);

    const installId = "ext_" + Math.random().toString(36).substring(2, 10);
    const finalDir = promoteStagedExtension(stagingId, installId);

    // Create registry record
    const relativeManagedPath = path.join("installed", installId).replace(/\\/g, "/");
    const record: ExtensionRegistryRecord = {
      installId,
      extensionId: null, // Captured authoritatively upon first successful Electron load
      name: String(rawManifest.name || "Unnamed Extension"),
      version: String(rawManifest.version || "1.0.0"),
      manifestVersion: rawManifest.manifest_version === 3 ? 3 : 2,
      description: String(rawManifest.description || ""),
      relativeManagedPath,
      enabled: true,
      installTimestamp: Date.now(),
      updateTimestamp: Date.now(),
      sourceType: "unpacked",
      treeHash,
      permissions: Array.isArray(rawManifest.permissions) ? rawManifest.permissions.map(String) : [],
      hostPermissions: Array.isArray(rawManifest.host_permissions) ? rawManifest.host_permissions.map(String) : [],
      compatibilityStatus: rawManifest.manifest_version === 3 ? "PARTIAL" : "COMPATIBLE",
      compatibilityWarnings: [],
      lastLoadError: null,
      hasStableKey: Boolean(rawManifest.key),
      idStabilityRisk: !Boolean(rawManifest.key),
      tamperState: "CLEAN",
      action: null,
    };

    // Parse action metadata
    const actionRaw = rawManifest.action || rawManifest.browser_action;
    if (actionRaw && typeof actionRaw === "object") {
      record.action = {
        title: actionRaw.default_title ? String(actionRaw.default_title) : undefined,
        defaultPopup: actionRaw.default_popup ? String(actionRaw.default_popup).replace(/^\/+/, "") : undefined,
        icon: typeof actionRaw.default_icon === "string" ? actionRaw.default_icon.replace(/^\/+/, "") : undefined,
      };
    }

    extensionRegistry.add(record);

    // Immediately provision into active Account Sessions
    await this.provisionIntoActiveSessions(record);

    return record;
  }

  /**
   * Enables an extension globally with transactional rollback on critical failure.
   */
  public async enableExtension(installId: string): Promise<ExtensionRegistryRecord> {
    const record = extensionRegistry.get(installId);
    if (!record) throw new Error(`Extension "${installId}" not found.`);

    // Verify tamper
    if (this.verifyTamperStatus(record) === "TAMPERED") {
      throw new Error(`Extension "${record.name}" has been tampered with and cannot be enabled.`);
    }

    const loadedProfileIds: string[] = [];
    const activeProfiles = this.activeProfileIdsProvider();
    const absPath = extensionRegistry.resolveAbsolutePath(record);

    for (const pid of activeProfiles) {
      try {
        const ses = session.fromPartition(partitionFor(pid));
        const loaded = await ses.extensions.loadExtension(absPath, { allowFileAccess: true });
        if (loaded?.id && record.extensionId !== loaded.id) {
          record.extensionId = loaded.id;
        }
        loadedProfileIds.push(pid);
      } catch (err: any) {
        console.warn(`[ExtensionService] Failed provisioning into active profile "${pid}":`, err?.message);
        // Transactional Rollback: unload from any sessions that succeeded in this enable operation
        for (const rollbackPid of loadedProfileIds) {
          try {
            const ses = session.fromPartition(partitionFor(rollbackPid));
            if (record.extensionId) {
              ses.extensions.removeExtension(record.extensionId);
            }
          } catch {}
        }
        record.enabled = false;
        record.lastLoadError = `Failed to enable in account profile "${pid}": ${err?.message || "Load failed"}`;
        extensionRegistry.save();
        throw new Error(`ENABLE_FAILED: Extension failed to load in Account session "${pid}": ${err.message}`);
      }
    }

    record.enabled = true;
    record.lastLoadError = null;
    extensionRegistry.save();
    return record;
  }

  /**
   * Disables an extension globally and unloads it from active sessions.
   */
  public async disableExtension(installId: string): Promise<ExtensionRegistryRecord> {
    const record = extensionRegistry.get(installId);
    if (!record) throw new Error(`Extension "${installId}" not found.`);

    record.enabled = false;
    extensionRegistry.save();

    // Close any popup open for this extension
    if (record.extensionId) {
      extensionPopupHost.onExtensionDisabledOrRemoved(record.extensionId);
    }

    // Unload from all active sessions
    if (record.extensionId) {
      await this.unloadFromActiveSessions(record.extensionId);
    }

    return record;
  }

  /**
   * Removes an extension globally.
   * Safest transaction order:
   * 1. Disable & unload from active sessions, close popup.
   * 2. Delete managed files from disk. If deletion fails, do NOT remove from registry; preserve record & flag error.
   * 3. Remove from registry only after verified disk deletion.
   * Per-Account storage partitions remain preserved by default.
   */
  public async removeExtension(installId: string): Promise<boolean> {
    const record = extensionRegistry.get(installId);
    if (!record) return false;

    // 1. Disable & unload
    if (record.extensionId) {
      extensionPopupHost.onExtensionDisabledOrRemoved(record.extensionId);
      await this.unloadFromActiveSessions(record.extensionId);
    }

    // 2. Delete managed folder
    const absPath = extensionRegistry.resolveAbsolutePath(record);
    if (fs.existsSync(absPath)) {
      try {
        fs.rmSync(absPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch (err: any) {
        console.warn(`[ExtensionService] Failed to delete extension files:`, err?.message);
        extensionRegistry.update(installId, {
          lastLoadError: `Failed to delete managed extension files on disk: ${err?.message || "Permission error"}`,
        });
        throw new Error(`REMOVE_FAILED: Failed to delete managed extension files on disk: ${err.message}`);
      }
    }

    // 3. Remove from registry
    const removed = extensionRegistry.remove(installId);
    if (!removed) {
      throw new Error(`REMOVE_FAILED: Failed to remove extension record from registry.`);
    }
    return true;
  }

  /**
   * Performs manual update of an extension from a newer unpacked folder.
   * Strict identity matching: installId and manifest key; name is never authority.
   */
  public async manualUpdateExtension(
    installId: string,
    sourceFolderPath: string,
    allowDowngrade: boolean = false
  ): Promise<ExtensionRegistryRecord> {
    const existing = extensionRegistry.get(installId);
    if (!existing) throw new Error(`Extension "${installId}" not found.`);

    // Stage and inspect new folder
    const inspection = stageAndValidateExtensionFolder(sourceFolderPath);
    const newManifest = inspection.manifest;

    // Strong identity validation
    if (existing.hasStableKey) {
      const existingKey = this.extractManifestKey(existing);
      const newKey = this.extractManifestKeyFromStaging(inspection.stagingPath);
      if (!newKey || existingKey !== newKey) {
        cleanupStagingFolder(inspection.stagingId);
        throw new Error("Update rejected: Manifest 'key' does not match existing extension identity.");
      }
    } else if (newManifest.hasStableKey && existing.extensionId) {
      cleanupStagingFolder(inspection.stagingId);
      throw new Error("Update rejected: Cannot replace path-derived extension identity with a new manifest key.");
    }

    // Version comparison
    const compare = this.compareVersions(newManifest.version, existing.version);
    if (compare < 0 && !allowDowngrade) {
      cleanupStagingFolder(inspection.stagingId);
      throw new Error(`DOWNGRADE_CONFIRMATION_REQUIRED: Attempting to update from version ${existing.version} to older version ${newManifest.version}. Explicit confirmation is required.`);
    }

    // Staged update with atomic rollback
    const absPath = extensionRegistry.resolveAbsolutePath(existing);
    const backupDir = absPath + ".backup." + Date.now();

    try {
      // Unload existing from active sessions first
      if (existing.extensionId) {
        extensionPopupHost.onExtensionDisabledOrRemoved(existing.extensionId);
        await this.unloadFromActiveSessions(existing.extensionId);
      }

      // Backup existing files
      if (fs.existsSync(absPath)) {
        fs.renameSync(absPath, backupDir);
      }

      // Promote new files to destination
      promoteStagedExtension(inspection.stagingId, existing.installId);

      // Update registry metadata
      existing.version = newManifest.version;
      existing.treeHash = inspection.treeHash;
      existing.updateTimestamp = Date.now();
      existing.permissions = newManifest.permissions;
      existing.hostPermissions = newManifest.hostPermissions;
      existing.action = newManifest.action;
      existing.tamperState = "CLEAN";
      existing.lastLoadError = null;
      extensionRegistry.save();

      // Reload into active sessions if enabled
      if (existing.enabled) {
        await this.provisionIntoActiveSessions(existing);
      }

      // Cleanup backup
      if (fs.existsSync(backupDir)) {
        fs.rmSync(backupDir, { recursive: true, force: true });
      }

      return existing;
    } catch (err: any) {
      console.error(`[ExtensionService] Update failed, rolling back:`, err?.message);
      // Rollback
      try {
        if (fs.existsSync(absPath)) fs.rmSync(absPath, { recursive: true, force: true });
        if (fs.existsSync(backupDir)) fs.renameSync(backupDir, absPath);
        if (existing.enabled) {
          await this.provisionIntoActiveSessions(existing);
        }
      } catch (rollbackErr: any) {
        console.error(`[ExtensionService] Fatal rollback failure:`, rollbackErr?.message);
      }
      throw err;
    }
  }

  private async provisionIntoActiveSessions(record: ExtensionRegistryRecord): Promise<void> {
    const activeProfiles = this.activeProfileIdsProvider();
    const absPath = extensionRegistry.resolveAbsolutePath(record);

    for (const pid of activeProfiles) {
      try {
        const ses = session.fromPartition(partitionFor(pid));
        const loaded = await ses.extensions.loadExtension(absPath, { allowFileAccess: true });
        if (loaded?.id && record.extensionId !== loaded.id) {
          record.extensionId = loaded.id;
          extensionRegistry.update(record.installId, { extensionId: loaded.id });
        }
      } catch (err: any) {
        console.warn(`[ExtensionService] Could not provision into active profile "${pid}":`, err?.message);
      }
    }
  }

  private async unloadFromActiveSessions(extensionId: string): Promise<void> {
    const activeProfiles = this.activeProfileIdsProvider();
    for (const pid of activeProfiles) {
      try {
        const ses = session.fromPartition(partitionFor(pid));
        ses.extensions.removeExtension(extensionId);
      } catch (err: any) {
        console.warn(`[ExtensionService] Could not remove extension "${extensionId}" from profile "${pid}":`, err?.message);
      }
    }
  }

  private extractManifestKey(record: ExtensionRegistryRecord): string | null {
    try {
      const absPath = extensionRegistry.resolveAbsolutePath(record);
      const manifest = JSON.parse(fs.readFileSync(path.join(absPath, "manifest.json"), "utf8"));
      return manifest.key || null;
    } catch {
      return null;
    }
  }

  private extractManifestKeyFromStaging(stagingPath: string): string | null {
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(stagingPath, "manifest.json"), "utf8"));
      return manifest.key || null;
    } catch {
      return null;
    }
  }

  private compareVersions(v1: string, v2: string): number {
    const p1 = v1.split(".").map((x) => parseInt(x, 10) || 0);
    const p2 = v2.split(".").map((x) => parseInt(x, 10) || 0);
    const maxLen = Math.max(p1.length, p2.length);
    for (let i = 0; i < maxLen; i++) {
      const num1 = p1[i] || 0;
      const num2 = p2[i] || 0;
      if (num1 > num2) return 1;
      if (num1 < num2) return -1;
    }
    return 0;
  }
}

export const extensionService = new ExtensionService();
