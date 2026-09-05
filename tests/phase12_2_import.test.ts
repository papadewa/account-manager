import { describe, it, expect, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import {
  stageAndValidateExtensionFolder,
  promoteStagedExtension,
  cleanupStagingFolder,
  computeExtensionTreeHash,
} from "../desktop/electron/security/extensionImport.js";
import {
  validateExtensionManifest,
  DEFAULT_MAX_EXTENSION_FILE_COUNT,
  DEFAULT_MAX_EXTENSION_TOTAL_SIZE_BYTES,
} from "../desktop/electron/security/extensionManifest.js";
import { getExtensionsInstalledDir } from "../desktop/electron/portable.js";

describe("Phase 12.2 — Managed Unpacked Extension Import", () => {
  const fixturesDir = path.resolve(__dirname, "fixtures/extensions");
  const stagingIdsToCleanup: string[] = [];
  const installIdsToCleanup: string[] = [];

  afterEach(() => {
    for (const s of stagingIdsToCleanup) cleanupStagingFolder(s);
    stagingIdsToCleanup.length = 0;

    const installedRoot = getExtensionsInstalledDir();
    for (const id of installIdsToCleanup) {
      try {
        const p = path.join(installedRoot, id);
        if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
      } catch {}
    }
    installIdsToCleanup.length = 0;
  });

  it("stages and validates a compatible MV2 extension folder", () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const result = stageAndValidateExtensionFolder(src);
    stagingIdsToCleanup.push(result.stagingId);

    expect(result.stagingId).toMatch(/^stage_/);
    expect(result.manifest.valid).toBe(true);
    expect(result.manifest.name).toBe("Test MV2 Compatible Extension");
    expect(result.manifest.version).toBe("1.0.0");
    expect(result.manifest.manifestVersion).toBe(2);
    expect(result.manifest.compatibilityStatus).toBe("COMPATIBLE");
    expect(result.manifest.action?.defaultPopup).toBe("popup.html");
    expect(result.manifest.hasStableKey).toBe(true);
    expect(result.manifest.idStabilityRisk).toBe(false);
    expect(result.fileCount).toBeGreaterThan(0);
    expect(result.treeHash).toHaveLength(64);
  });

  it("atomically promotes staged extension to installed directory", () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const result = stageAndValidateExtensionFolder(src);
    const installId = "ext_test_promote_" + Date.now();
    installIdsToCleanup.push(installId);

    const promotedPath = promoteStagedExtension(result.stagingId, installId);
    expect(fs.existsSync(promotedPath)).toBe(true);
    expect(fs.existsSync(path.join(promotedPath, "manifest.json"))).toBe(true);
  });

  it("modifying external source after import does not alter installed package", () => {
    // Create temporary source folder
    const tempSrc = path.join(fixturesDir, "temp-src-" + Date.now());
    fs.mkdirSync(tempSrc, { recursive: true });
    fs.writeFileSync(
      path.join(tempSrc, "manifest.json"),
      JSON.stringify({
        manifest_version: 2,
        name: "Mutable Source",
        version: "1.0.0",
        key: "ABCDEF==",
      }),
      "utf8"
    );

    const result = stageAndValidateExtensionFolder(tempSrc);
    const installId = "ext_isolated_source_" + Date.now();
    installIdsToCleanup.push(installId);
    const promotedPath = promoteStagedExtension(result.stagingId, installId);

    // Modify original source folder
    fs.writeFileSync(path.join(tempSrc, "manifest.json"), JSON.stringify({ name: "TAMPERED" }), "utf8");

    // Installed folder manifest remains unchanged
    const installedManifest = JSON.parse(fs.readFileSync(path.join(promotedPath, "manifest.json"), "utf8"));
    expect(installedManifest.name).toBe("Mutable Source");

    // Cleanup temp src
    fs.rmSync(tempSrc, { recursive: true, force: true });
  });

  it("rejects invalid or missing required manifest fields", () => {
    const src = path.join(fixturesDir, "invalid-manifest");
    expect(() => stageAndValidateExtensionFolder(src)).toThrow(/Manifest is missing required 'name' field/);
  });

  it("accepts MV3 extensions with background service worker as PARTIAL compatibility", () => {
    const src = path.join(fixturesDir, "mv3-unsupported-worker");
    const result = stageAndValidateExtensionFolder(src);
    stagingIdsToCleanup.push(result.stagingId);

    expect(result.manifest.valid).toBe(true);
    expect(result.manifest.manifestVersion).toBe(3);
    expect(result.manifest.compatibilityStatus).toBe("PARTIAL");
    expect(result.manifest.compatibilityWarnings.some((w) => w.includes("service worker"))).toBe(true);
  });

  it("classifies foreground-only MV3 extension as PARTIAL", () => {
    const src = path.join(fixturesDir, "mv3-partial");
    const result = stageAndValidateExtensionFolder(src);
    stagingIdsToCleanup.push(result.stagingId);

    expect(result.manifest.valid).toBe(true);
    expect(result.manifest.manifestVersion).toBe(3);
    expect(result.manifest.compatibilityStatus).toBe("PARTIAL");
    expect(result.manifest.compatibilityWarnings.some((w) => w.includes("partial support"))).toBe(true);
  });

  it("warns when extension manifest key is missing (ID stability risk)", () => {
    const src = path.join(fixturesDir, "missing-key");
    const result = stageAndValidateExtensionFolder(src);
    stagingIdsToCleanup.push(result.stagingId);

    expect(result.manifest.valid).toBe(true);
    expect(result.manifest.hasStableKey).toBe(false);
    expect(result.manifest.idStabilityRisk).toBe(true);
    expect(result.manifest.compatibilityWarnings.some((w) => w.includes("stable 'key'"))).toBe(true);
  });

  it("computes identical deterministic tree hash for identical content", () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    const hash1 = computeExtensionTreeHash(src);
    const hash2 = computeExtensionTreeHash(src);

    expect(hash1.treeHash).toBe(hash2.treeHash);
    expect(hash1.fileCount).toBe(hash2.fileCount);
    expect(hash1.totalSizeBytes).toBe(hash2.totalSizeBytes);
  });

  it("enforces configurable safeguard limits for max file count and size", () => {
    const src = path.join(fixturesDir, "mv2-compatible");
    // Limit to 1 file (mv2-compatible has 5 files)
    expect(() => stageAndValidateExtensionFolder(src, { maxFiles: 1 })).toThrow(/maximum allowed file count/);

    // Limit to 10 bytes
    expect(() => stageAndValidateExtensionFolder(src, { maxSizeBytes: 10 })).toThrow(/maximum allowed size/);
  });
});
