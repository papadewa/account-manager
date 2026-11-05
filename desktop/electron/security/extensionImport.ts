import fs from "fs";
import path from "path";
import crypto from "crypto";
import {
  DEFAULT_MAX_EXTENSION_FILE_COUNT,
  DEFAULT_MAX_EXTENSION_TOTAL_SIZE_BYTES,
  DEFAULT_MAX_SINGLE_FILE_SIZE_BYTES,
  DEFAULT_MAX_PATH_DEPTH,
  validateExtensionManifest,
  ExtensionManifestValidationResult,
} from "./extensionManifest.js";
import { getExtensionsStagingDir, getExtensionsInstalledDir } from "../portable.js";

export interface ExtensionInspectionResult {
  stagingId: string;
  stagingPath: string;
  manifest: ExtensionManifestValidationResult;
  treeHash: string;
  fileCount: number;
  totalSizeBytes: number;
}

export interface ImportSafeguardLimits {
  maxFiles?: number;
  maxSizeBytes?: number;
  maxSingleFileSize?: number;
  maxDepth?: number;
}

// Windows reserved devices
const WINDOWS_RESERVED_NAMES = new Set([
  "con", "prn", "aux", "nul",
  "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
  "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
]);

/**
 * Computes a deterministic SHA-256 tree hash of all files in a directory.
 */
export function computeExtensionTreeHash(dirPath: string): { treeHash: string; fileCount: number; totalSizeBytes: number } {
  const fileEntries: { relPath: string; fullPath: string }[] = [];
  let totalSizeBytes = 0;

  function walk(current: string, base: string) {
    const items = fs.readdirSync(current, { withFileTypes: true });
    for (const item of items) {
      const full = path.join(current, item.name);
      const rel = path.relative(base, full).replace(/\\/g, "/");

      if (item.isDirectory()) {
        walk(full, base);
      } else if (item.isFile()) {
        const stats = fs.statSync(full);
        totalSizeBytes += stats.size;
        fileEntries.push({ relPath: rel, fullPath: full });
      }
    }
  }

  walk(dirPath, dirPath);

  // Sort files deterministically by relative path
  fileEntries.sort((a, b) => a.relPath.localeCompare(b.relPath));

  const hash = crypto.createHash("sha256");
  for (const file of fileEntries) {
    hash.update(file.relPath);
    hash.update("\0");
    const content = fs.readFileSync(file.fullPath);
    hash.update(content);
    hash.update("\0");
  }

  return {
    treeHash: hash.digest("hex"),
    fileCount: fileEntries.length,
    totalSizeBytes,
  };
}

/**
 * Inspects, validates, and stages an unpacked extension folder.
 */
export function stageAndValidateExtensionFolder(
  sourceFolderPath: string,
  limits?: ImportSafeguardLimits
): ExtensionInspectionResult {
  const maxFiles = limits?.maxFiles ?? DEFAULT_MAX_EXTENSION_FILE_COUNT;
  const maxSizeBytes = limits?.maxSizeBytes ?? DEFAULT_MAX_EXTENSION_TOTAL_SIZE_BYTES;
  const maxSingleFileSize = limits?.maxSingleFileSize ?? DEFAULT_MAX_SINGLE_FILE_SIZE_BYTES;
  const maxDepth = limits?.maxDepth ?? DEFAULT_MAX_PATH_DEPTH;

  if (!sourceFolderPath || typeof sourceFolderPath !== "string") {
    throw new Error("Invalid extension source folder path");
  }

  const resolvedSource = path.resolve(sourceFolderPath);
  if (!fs.existsSync(resolvedSource)) {
    throw new Error(`Extension source folder does not exist: "${sourceFolderPath}"`);
  }

  const sourceStat = fs.statSync(resolvedSource);
  if (!sourceStat.isDirectory()) {
    throw new Error("Selected path must be a directory containing an unpacked extension.");
  }

  // Check manifest.json exists in root
  const manifestPath = path.join(resolvedSource, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("Missing manifest.json in selected extension directory.");
  }

  // Pre-validate manifest JSON syntax
  let rawManifest: any;
  try {
    const manifestContent = fs.readFileSync(manifestPath, "utf8");
    rawManifest = JSON.parse(manifestContent);
  } catch (err: any) {
    throw new Error(`Failed to parse manifest.json: ${err.message}`);
  }

  // Perform initial manifest security check
  const manifestValidation = validateExtensionManifest(rawManifest, resolvedSource);
  if (!manifestValidation.valid) {
    throw new Error(manifestValidation.rejectionReason || "Manifest validation failed.");
  }

  // Create staging directory
  const stagingRoot = getExtensionsStagingDir();
  fs.mkdirSync(stagingRoot, { recursive: true });
  const stagingId = "stage_" + crypto.randomBytes(8).toString("hex");
  const stagingPath = path.join(stagingRoot, stagingId);
  fs.mkdirSync(stagingPath, { recursive: true });

  let fileCount = 0;
  let totalSizeBytes = 0;

  try {
    // Copy all files into staging while validating safeguards
    const copyRecursive = (srcDir: string, destDir: string, currentDepth: number) => {
      if (currentDepth > maxDepth) {
        throw new Error(`Extension folder nesting exceeds maximum allowed depth (${maxDepth}).`);
      }

      const items = fs.readdirSync(srcDir, { withFileTypes: true });
      for (const item of items) {
        const srcItemPath = path.join(srcDir, item.name);
        const destItemPath = path.join(destDir, item.name);

        // Reject Windows reserved names
        const baseLower = path.basename(item.name).toLowerCase().split(".")[0];
        if (WINDOWS_RESERVED_NAMES.has(baseLower)) {
          throw new Error(`Invalid reserved system filename in extension: "${item.name}"`);
        }

        // Check symlinks / reparse points
        const lstat = fs.lstatSync(srcItemPath);
        if (lstat.isSymbolicLink()) {
          // Reject symlink escapes
          const realTarget = fs.realpathSync(srcItemPath);
          if (!realTarget.startsWith(resolvedSource)) {
            throw new Error(`Symlink escapes extension root directory: "${item.name}"`);
          }
        }

        if (item.isDirectory()) {
          fs.mkdirSync(destItemPath, { recursive: true });
          copyRecursive(srcItemPath, destItemPath, currentDepth + 1);
        } else if (item.isFile()) {
          fileCount++;
          if (fileCount > maxFiles) {
            throw new Error(`Extension exceeds maximum allowed file count (${maxFiles} files).`);
          }

          const stats = fs.statSync(srcItemPath);
          if (stats.size > maxSingleFileSize) {
            throw new Error(`Single file "${item.name}" exceeds maximum allowed size (${Math.round(maxSingleFileSize / (1024 * 1024))} MB).`);
          }
          totalSizeBytes += stats.size;
          if (totalSizeBytes > maxSizeBytes) {
            throw new Error(`Extension exceeds maximum allowed size (${Math.round(maxSizeBytes / (1024 * 1024))} MB).`);
          }

          fs.copyFileSync(srcItemPath, destItemPath);
        }
      }
    };

    copyRecursive(resolvedSource, stagingPath, 1);

    // Revalidate inside staging
    const stagedManifestPath = path.join(stagingPath, "manifest.json");
    const stagedManifestRaw = JSON.parse(fs.readFileSync(stagedManifestPath, "utf8"));
    const postValidation = validateExtensionManifest(stagedManifestRaw, stagingPath);
    if (!postValidation.valid) {
      throw new Error(postValidation.rejectionReason || "Post-staging validation failed.");
    }

    // Compute deterministic tree hash of staged files
    const { treeHash } = computeExtensionTreeHash(stagingPath);

    return {
      stagingId,
      stagingPath,
      manifest: postValidation,
      treeHash,
      fileCount,
      totalSizeBytes,
    };
  } catch (err: any) {
    // Cleanup staging on error
    try {
      if (fs.existsSync(stagingPath)) {
        fs.rmSync(stagingPath, { recursive: true, force: true });
      }
    } catch {}
    throw err;
  }
}

/**
 * Atomically promotes staged extension directory to final managed installed directory.
 */
export function promoteStagedExtension(stagingId: string, installId: string): string {
  const stagingRoot = getExtensionsStagingDir();
  const stagingPath = path.join(stagingRoot, stagingId);
  if (!fs.existsSync(stagingPath)) {
    throw new Error(`Staged extension not found: "${stagingId}"`);
  }

  const installedRoot = getExtensionsInstalledDir();
  fs.mkdirSync(installedRoot, { recursive: true });
  const finalPath = path.join(installedRoot, installId);

  // If destination already exists, remove it first
  if (fs.existsSync(finalPath)) {
    fs.rmSync(finalPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }

  // Atomic rename/move
  fs.renameSync(stagingPath, finalPath);
  return finalPath;
}

/**
 * Cleans up a staging directory.
 */
export function cleanupStagingFolder(stagingId: string): void {
  try {
    const stagingPath = path.join(getExtensionsStagingDir(), stagingId);
    if (fs.existsSync(stagingPath)) {
      fs.rmSync(stagingPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
    }
  } catch (e: any) {
    console.warn(`[extensionImport] Failed to cleanup staging folder ${stagingId}:`, e?.message);
  }
}
