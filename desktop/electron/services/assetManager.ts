import fs from "fs";
import path from "path";
import { getDataRoot } from "../portable.js";
import { validateVideoFile } from "./mediaValidator.js";

export interface CanonicalAsset {
  id: string;
  projectId?: string;
  executionId?: string;
  nodeId?: string;
  shotId?: string;
  jobId?: string;
  type: "video" | "audio" | "image" | "subtitle";
  filePath: string;
  filename: string;
  sizeBytes: number;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  audioCodec?: string;
  sampleRate?: number;
  provider: string;
  providerMediaId?: string;
  accountId?: string;
  actualOutputConfig?: {
    width?: number;
    height?: number;
    fps?: number;
    duration?: number;
    codec?: string;
    aspectRatio?: string;
    bitrate?: number;
  };
  validationStatus?: "valid" | "invalid" | "unvalidated";
  recoveryStatus?: "original" | "recovered_unassigned" | "recovered_assigned";
  createdAt: number;
  updatedAt?: number;
  isValid: boolean;
  validationError?: string;
}

export interface RegisterAssetParams {
  projectId?: string;
  executionId?: string;
  nodeId?: string;
  shotId?: string;
  jobId?: string;
  type: "video" | "audio" | "image" | "subtitle";
  filePath: string;
  provider?: string;
  providerMediaId?: string;
  accountId?: string;
  actualOutputConfig?: CanonicalAsset["actualOutputConfig"];
  validationStatus?: "valid" | "invalid" | "unvalidated";
  recoveryStatus?: "original" | "recovered_unassigned" | "recovered_assigned";
  duration?: number;
  width?: number;
  height?: number;
  codec?: string;
}

class AssetManager {
  private assets: Map<string, CanonicalAsset> = new Map();
  private storeFile: string;

  constructor() {
    const dataRoot = getDataRoot();
    const cacheDir = path.join(dataRoot, "cache");
    fs.mkdirSync(cacheDir, { recursive: true });
    this.storeFile = path.join(cacheDir, "canonical_assets.json");
    this.load();
  }

  private load() {
    try {
      if (fs.existsSync(this.storeFile)) {
        const raw = fs.readFileSync(this.storeFile, "utf-8");
        const list: CanonicalAsset[] = JSON.parse(raw);
        for (const item of list) {
          this.assets.set(item.id, item);
        }
      }
    } catch (e) {
      console.warn("[AssetManager] Failed to load canonical_assets.json:", e);
    }
  }

  /** Re-reads the asset index after an on-disk migration. */
  public reload(): void {
    this.assets.clear();
    this.load();
  }

  private save() {
    try {
      const list = Array.from(this.assets.values());
      const tmp = `${this.storeFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf-8");
      fs.renameSync(tmp, this.storeFile);
    } catch (e) {
      console.warn("[AssetManager] Failed to save canonical_assets.json:", e);
    }
  }

  public findAssetByMediaId(providerMediaId: string): CanonicalAsset | undefined {
    if (!providerMediaId) return undefined;
    for (const asset of this.assets.values()) {
      if (asset.providerMediaId === providerMediaId) {
        return asset;
      }
    }
    return undefined;
  }

  public findAssetByFilePath(filePath: string): CanonicalAsset | undefined {
    if (!filePath) return undefined;
    const normalized = path.resolve(filePath).toLowerCase();
    for (const asset of this.assets.values()) {
      if (path.resolve(asset.filePath).toLowerCase() === normalized) {
        return asset;
      }
    }
    return undefined;
  }

  /**
   * Registers a newly generated, downloaded, or recovered media asset with full metadata and validation.
   * Prevents duplicate registration by checking providerMediaId and filePath.
   */
  public async registerAsset(params: RegisterAssetParams): Promise<CanonicalAsset> {
    const {
      projectId,
      executionId,
      nodeId,
      type,
      filePath,
      shotId,
      jobId,
      provider = "local",
      providerMediaId,
      accountId,
      recoveryStatus = "original",
    } = params;

    if (!fs.existsSync(filePath)) {
      throw new Error(`Asset file does not exist at path: ${filePath}`);
    }

    // Check duplicate by providerMediaId
    if (providerMediaId) {
      const existingByMediaId = this.findAssetByMediaId(providerMediaId);
      if (existingByMediaId) {
        console.log(`[AssetManager] Asset already exists for media ID ${providerMediaId}: ${existingByMediaId.id}`);
        // Update association if provided
        let modified = false;
        if (projectId && existingByMediaId.projectId !== projectId) {
          existingByMediaId.projectId = projectId;
          modified = true;
        }
        if (shotId && existingByMediaId.shotId !== shotId) {
          existingByMediaId.shotId = shotId;
          modified = true;
        }
        if (executionId && existingByMediaId.executionId !== executionId) {
          existingByMediaId.executionId = executionId;
          modified = true;
        }
        if (nodeId && existingByMediaId.nodeId !== nodeId) {
          existingByMediaId.nodeId = nodeId;
          modified = true;
        }
        if (jobId && !existingByMediaId.jobId) {
          existingByMediaId.jobId = jobId;
          modified = true;
        }
        if (modified) {
          existingByMediaId.updatedAt = Date.now();
          this.save();
        }
        return existingByMediaId;
      }
    }

    // Check duplicate by filePath
    const existingByPath = this.findAssetByFilePath(filePath);
    if (existingByPath) {
      console.log(`[AssetManager] Asset already exists for path ${filePath}: ${existingByPath.id}`);
      let modified = false;
      if (providerMediaId && !existingByPath.providerMediaId) {
        existingByPath.providerMediaId = providerMediaId;
        modified = true;
      }
      if (projectId && existingByPath.projectId !== projectId) {
        existingByPath.projectId = projectId;
        modified = true;
      }
      if (shotId && existingByPath.shotId !== shotId) {
        existingByPath.shotId = shotId;
        modified = true;
      }
      if (executionId && existingByPath.executionId !== executionId) {
        existingByPath.executionId = executionId;
        modified = true;
      }
      if (nodeId && existingByPath.nodeId !== nodeId) {
        existingByPath.nodeId = nodeId;
        modified = true;
      }
      if (modified) {
        existingByPath.updatedAt = Date.now();
        this.save();
      }
      return existingByPath;
    }

    const stat = fs.statSync(filePath);
    const filename = path.basename(filePath);
    const id = `asset_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    let duration: number | undefined = params.duration;
    let width: number | undefined = params.width;
    let height: number | undefined = params.height;
    let codec: string | undefined = params.codec;
    let isValid = true;
    let validationError: string | undefined;

    // Validate media with ffprobe if video and not pre-provided
    if (type === "video") {
      const val = await validateVideoFile(filePath);
      if (val.isValid) {
        duration = val.duration ?? duration;
        width = val.width ?? width;
        height = val.height ?? height;
        codec = val.codec ?? codec;
        isValid = true;
      } else {
        isValid = false;
        validationError = val.error;
      }
    }

    const asset: CanonicalAsset = {
      id,
      projectId: projectId || "",
      executionId,
      nodeId,
      type,
      filePath,
      filename,
      sizeBytes: stat.size,
      duration,
      width,
      height,
      codec,
      shotId,
      jobId,
      provider,
      providerMediaId,
      accountId,
      actualOutputConfig: params.actualOutputConfig || {
        width,
        height,
        duration,
        codec,
        aspectRatio: width && height ? `${width}:${height}` : undefined,
      },
      validationStatus: isValid ? "valid" : "invalid",
      recoveryStatus,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      isValid,
      validationError,
    };

    this.assets.set(id, asset);
    this.save();
    return asset;
  }

  public getAsset(assetId: string): CanonicalAsset | undefined {
    return this.assets.get(assetId);
  }

  public getAssetsForProject(projectId: string): CanonicalAsset[] {
    return Array.from(this.assets.values()).filter((a) => a.projectId === projectId);
  }

  public getAssetsForShot(shotId: string): CanonicalAsset[] {
    return Array.from(this.assets.values()).filter((a) => a.shotId === shotId);
  }

  public getAssetsForExecution(executionId: string): CanonicalAsset[] {
    return Array.from(this.assets.values()).filter((a) => a.executionId === executionId);
  }

  /**
   * Returns assets whose file disappeared or that are not attached to a
   * project. Recovery UI can safely reattach or purge these later.
   */
  public getOrphanedAssets(): CanonicalAsset[] {
    return Array.from(this.assets.values()).filter((asset) => {
      if (!asset.projectId) return true;
      try {
        return !fs.existsSync(asset.filePath) || fs.statSync(asset.filePath).size === 0;
      } catch {
        return true;
      }
    });
  }

  public validateAssetIntegrity(assetId: string): { valid: boolean; error?: string } {
    const asset = this.assets.get(assetId);
    if (!asset) return { valid: false, error: "ASSET_NOT_FOUND" };
    try {
      if (!fs.existsSync(asset.filePath)) return { valid: false, error: "ASSET_FILE_MISSING" };
      if (fs.statSync(asset.filePath).size === 0) return { valid: false, error: "ASSET_FILE_EMPTY" };
      return { valid: true };
    } catch (err: any) {
      return { valid: false, error: err?.message || "ASSET_INTEGRITY_FAILED" };
    }
  }

  public getAllAssets(projectId?: string): CanonicalAsset[] {
    const list = Array.from(this.assets.values());
    if (projectId) {
      return list.filter((a) => !a.projectId || a.projectId === projectId);
    }
    return list;
  }

  /**
   * Associates an unassigned recovered asset to a specific project and shot.
   */
  public assignAssetToShot(assetId: string, projectId: string, shotId: string): CanonicalAsset | null {
    const asset = this.assets.get(assetId);
    if (!asset) return null;

    asset.projectId = projectId;
    asset.shotId = shotId;
    if (asset.recoveryStatus === "recovered_unassigned") {
      asset.recoveryStatus = "recovered_assigned";
    }
    asset.updatedAt = Date.now();
    this.save();
    return asset;
  }

  public deleteAsset(assetId: string, deleteFile = true): boolean {
    const asset = this.assets.get(assetId);
    if (!asset) return false;

    if (deleteFile && asset.filePath) {
      try {
        if (fs.existsSync(asset.filePath)) {
          fs.unlinkSync(asset.filePath);
        }
      } catch (e: any) {
        console.warn(`[AssetManager] Could not delete physical file for asset ${assetId}:`, e?.message);
      }
    }

    const deleted = this.assets.delete(assetId);
    if (deleted) {
      this.save();
    }
    return deleted;
  }
}

export const assetManager = new AssetManager();
