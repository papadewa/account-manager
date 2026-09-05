import fs from "fs";
import path from "path";
import { getExtensionsDir } from "../portable.js";
import { CompatibilityStatus, ExtensionActionMetadata } from "../security/extensionManifest.js";

export interface ExtensionRegistryRecord {
  installId: string;
  extensionId: string | null; // Captured from Electron session upon first load; null if pending
  name: string;
  version: string;
  manifestVersion: 2 | 3;
  description: string;
  relativeManagedPath: string; // Relative to Data/extensions
  enabled: boolean;
  installTimestamp: number;
  updateTimestamp: number;
  sourceType: "unpacked";
  treeHash: string;
  permissions: string[];
  hostPermissions: string[];
  compatibilityStatus: CompatibilityStatus;
  compatibilityWarnings: string[];
  lastLoadError: string | null;
  hasStableKey: boolean;
  idStabilityRisk: boolean;
  tamperState: "CLEAN" | "TAMPERED" | "UNVERIFIED";
  action: ExtensionActionMetadata | null;
}

export interface ExtensionRegistrySchema {
  schemaVersion: 1;
  updatedAt: number;
  extensions: ExtensionRegistryRecord[];
}

export class ExtensionRegistry {
  private registryPath: string;
  private backupPath: string;
  private cache: ExtensionRegistrySchema | null = null;

  constructor() {
    const extDir = getExtensionsDir();
    this.registryPath = path.join(extDir, "registry.json");
    this.backupPath = path.join(extDir, "registry.backup.json");
  }

  /**
   * Loads the registry from disk with automatic backup recovery if corrupted.
   */
  public load(): ExtensionRegistrySchema {
    const extDir = getExtensionsDir();
    if (!fs.existsSync(extDir)) {
      fs.mkdirSync(extDir, { recursive: true });
    }

    // Try loading main registry.json
    if (fs.existsSync(this.registryPath)) {
      try {
        const raw = fs.readFileSync(this.registryPath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.extensions)) {
          this.cache = parsed;
          return this.cache!;
        }
      } catch (err: any) {
        console.warn(`[ExtensionRegistry] Failed to parse ${this.registryPath}, attempting backup recovery:`, err?.message);
      }
    }

    // Attempt recovery from backup
    if (fs.existsSync(this.backupPath)) {
      try {
        const rawBackup = fs.readFileSync(this.backupPath, "utf8");
        const parsedBackup = JSON.parse(rawBackup);
        if (parsedBackup && typeof parsedBackup === "object" && Array.isArray(parsedBackup.extensions)) {
          console.log(`[ExtensionRegistry] Successfully recovered registry from backup`);
          this.cache = parsedBackup;
          this.save(); // restore primary
          return this.cache!;
        }
      } catch (backupErr: any) {
        console.error(`[ExtensionRegistry] Backup file also invalid:`, backupErr?.message);
      }
    }

    // Default empty registry
    this.cache = {
      schemaVersion: 1,
      updatedAt: Date.now(),
      extensions: [],
    };
    this.save();
    return this.cache;
  }

  /**
   * Resilient atomic save using .tmp write and atomic rename + backup update.
   */
  public save(): void {
    if (!this.cache) return;
    this.cache.updatedAt = Date.now();

    const extDir = getExtensionsDir();
    fs.mkdirSync(extDir, { recursive: true });

    const content = JSON.stringify(this.cache, null, 2);
    const tmpPath = path.join(extDir, `registry.tmp.${Date.now()}_${Math.random().toString(36).substring(2, 8)}`);

    try {
      fs.writeFileSync(tmpPath, content, "utf8");
      try {
        fs.renameSync(tmpPath, this.registryPath);
      } catch (renameErr: any) {
        if (renameErr.code === "EPERM" || renameErr.code === "EBUSY" || renameErr.code === "EEXIST") {
          // Windows atomic replacement fallback
          fs.copyFileSync(tmpPath, this.registryPath);
          try {
            if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
          } catch {}
        } else {
          throw renameErr;
        }
      }

      // Also maintain backup file
      try {
        fs.copyFileSync(this.registryPath, this.backupPath);
      } catch {}
    } catch (err: any) {
      console.error(`[ExtensionRegistry] Atomic save failed:`, err?.message);
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
      throw new Error(`Failed to persist extension registry: ${err.message}`);
    }
  }

  public list(): ExtensionRegistryRecord[] {
    if (!this.cache) this.load();
    return [...this.cache!.extensions];
  }

  public get(installId: string): ExtensionRegistryRecord | undefined {
    if (!this.cache) this.load();
    return this.cache!.extensions.find((e) => e.installId === installId);
  }

  public add(record: ExtensionRegistryRecord): void {
    if (!this.cache) this.load();
    const existingIdx = this.cache!.extensions.findIndex((e) => e.installId === record.installId);
    if (existingIdx >= 0) {
      this.cache!.extensions[existingIdx] = record;
    } else {
      this.cache!.extensions.push(record);
    }
    this.save();
  }

  public update(installId: string, patch: Partial<ExtensionRegistryRecord>): ExtensionRegistryRecord {
    if (!this.cache) this.load();
    const existing = this.cache!.extensions.find((e) => e.installId === installId);
    if (!existing) {
      throw new Error(`Extension with installId "${installId}" not found.`);
    }
    Object.assign(existing, patch);
    existing.updateTimestamp = Date.now();
    this.save();
    return existing;
  }

  public remove(installId: string): boolean {
    if (!this.cache) this.load();
    const initialLen = this.cache!.extensions.length;
    this.cache!.extensions = this.cache!.extensions.filter((e) => e.installId !== installId);
    if (this.cache!.extensions.length !== initialLen) {
      this.save();
      return true;
    }
    return false;
  }

  /**
   * Resolves absolute filesystem path for a managed extension record.
   */
  public resolveAbsolutePath(record: ExtensionRegistryRecord): string {
    const extDir = getExtensionsDir();
    const resolved = path.resolve(path.join(extDir, record.relativeManagedPath));
    const normalizedExtDir = path.resolve(extDir);

    // Guard against relative path traversal escaping Data/extensions
    if (!resolved.startsWith(normalizedExtDir)) {
      throw new Error(`Invalid managed extension path escapes extensions directory: "${record.relativeManagedPath}"`);
    }
    return resolved;
  }
}

export const extensionRegistry = new ExtensionRegistry();
