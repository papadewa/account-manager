import { describe, expect, it, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import { getDataRoot } from "../desktop/electron/portable.js";
import {
  ensureStudioLayout,
  getStudioDownloadsRoot,
  getStudioExportsRoot,
  getStudioRoot,
  migrateLegacyStudioDownloads,
  migrateLegacyStudioOutput,
  repairLegacyOutputReferences,
  rewriteSqliteJobPaths,
  studioDownloadDir,
  studioExportDir,
  studioSafeName,
  studioTimestamp,
  studioUniquePath,
} from "../desktop/electron/studioPaths.js";

const dataRoot = () => getDataRoot();

beforeEach(() => {
  fs.rmSync(getStudioRoot(), { recursive: true, force: true });
  fs.rmSync(path.join(dataRoot(), "output"), { recursive: true, force: true });
});

afterEach(() => {
  fs.rmSync(getStudioRoot(), { recursive: true, force: true });
  fs.rmSync(path.join(dataRoot(), "output"), { recursive: true, force: true });
});

describe("studio folder layout", () => {
  it("keeps every Studio artifact under Data/Studio", () => {
    expect(getStudioRoot()).toBe(path.join(dataRoot(), "Studio"));
    expect(getStudioExportsRoot()).toBe(path.join(dataRoot(), "Studio", "Exports"));
    expect(getStudioDownloadsRoot()).toBe(path.join(dataRoot(), "Studio", "Downloads"));
  });

  it("groups exports per project and downloads per project and media kind", () => {
    expect(studioExportDir("Viral Hook")).toBe(
      path.join(dataRoot(), "Studio", "Exports", "Viral Hook")
    );
    expect(studioDownloadDir("video", "Viral Hook")).toBe(
      path.join(dataRoot(), "Studio", "Downloads", "Viral Hook", "Video")
    );
    expect(studioDownloadDir("music", "Viral Hook")).toBe(
      path.join(dataRoot(), "Studio", "Downloads", "Viral Hook", "Music")
    );
    expect(studioDownloadDir("reference")).toBe(
      path.join(dataRoot(), "Studio", "Downloads", "Tanpa Proyek", "Reference Sheets")
    );
  });

  it("sanitizes folder names and never returns an empty segment", () => {
    expect(studioSafeName('Promo: "Diskon" 50% / 2026')).toBe("Promo Diskon 50% 2026");
    expect(studioSafeName("   ")).toBe("Tanpa Proyek");
    expect(studioSafeName(undefined)).toBe("Tanpa Proyek");
    expect(studioSafeName("shot/1", "clip")).toBe("shot 1");
  });

  it("builds sortable timestamps", () => {
    expect(studioTimestamp(new Date(2026, 10, 25, 14, 3, 2))).toBe("20261125-140302");
  });

  it("creates the Studio root without touching data outside it", () => {
    ensureStudioLayout();
    expect(fs.existsSync(getStudioExportsRoot())).toBe(true);
    expect(fs.existsSync(getStudioDownloadsRoot())).toBe(true);
  });

  it("never overwrites an existing file", () => {
    const dir = fs.mkdtempSync(path.join(dataRoot(), "studio-unique-"));
    fs.writeFileSync(path.join(dir, "clip.mp4"), "a");
    expect(studioUniquePath(dir, "clip", ".mp4")).toBe(path.join(dir, "clip-2.mp4"));
    expect(studioUniquePath(dir, "other", "mp4")).toBe(path.join(dir, "other.mp4"));
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("legacy export migration", () => {
  it("moves Data/output renders into a per-project Exports folder", () => {
    const legacyDir = path.join(dataRoot(), "output");
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "Viral Hook_1729830000000.mp4"), "video");

    expect(migrateLegacyStudioOutput()).toBe(1);
    expect(fs.existsSync(path.join(legacyDir, "Viral Hook_1729830000000.mp4"))).toBe(false);
    expect(
      fs.existsSync(path.join(studioExportDir("Viral Hook"), "Viral Hook_1729830000000.mp4"))
    ).toBe(true);
    expect(fs.existsSync(legacyDir)).toBe(false);
  });

  it("is a no-op when there is nothing to migrate", () => {
    expect(migrateLegacyStudioOutput()).toBe(0);
  });

  it("repoints stored references at the moved export", () => {
    const legacyDir = path.join(dataRoot(), "output");
    fs.mkdirSync(legacyDir, { recursive: true });
    const fileName = "Promo_1795303319017.mp4";
    fs.writeFileSync(path.join(legacyDir, fileName), "video");

    const assetsFile = path.join(dataRoot(), "cache", "canonical_assets.json");
    fs.mkdirSync(path.dirname(assetsFile), { recursive: true });
    fs.writeFileSync(
      assetsFile,
      JSON.stringify([{ id: "asset-1", filePath: path.join(legacyDir, fileName) }], null, 2)
    );

    try {
      expect(migrateLegacyStudioOutput()).toBe(1);
      const movedPath = path.join(studioExportDir("Promo"), fileName);
      const assets = JSON.parse(fs.readFileSync(assetsFile, "utf8"));
      expect(assets[0].filePath).toBe(movedPath);
    } finally {
      fs.rmSync(assetsFile, { force: true });
      fs.rmSync(path.join(dataRoot(), "backups", "studio-migration"), { recursive: true, force: true });
    }
  });

  it("repairs references to exports that were moved in an earlier run", () => {
    const fileName = "Judul Lama_1795303319017.mp4";
    const exportedDir = studioExportDir("Judul Lama");
    fs.mkdirSync(exportedDir, { recursive: true });
    fs.writeFileSync(path.join(exportedDir, fileName), "video");

    const assetsFile = path.join(dataRoot(), "cache", "canonical_assets.json");
    fs.mkdirSync(path.dirname(assetsFile), { recursive: true });
    fs.writeFileSync(
      assetsFile,
      JSON.stringify(
        [{ id: "asset-1", filePath: path.join(dataRoot(), "output", fileName) }],
        null,
        2
      )
    );

    try {
      expect(repairLegacyOutputReferences()).toBe(1);
      const assets = JSON.parse(fs.readFileSync(assetsFile, "utf8"));
      expect(assets[0].filePath).toBe(path.join(exportedDir, fileName));
    } finally {
      fs.rmSync(assetsFile, { force: true });
      fs.rmSync(path.join(dataRoot(), "backups", "studio-migration"), { recursive: true, force: true });
    }
  });
});

describe("legacy download migration", () => {
  const legacyVideo = () =>
    path.join(dataRoot(), "cache", "flow_downloads", "flow_shot_d1_1_1795266752816.mp4");
  const legacySheet = () =>
    path.join(dataRoot(), "cache", "reference_sheets", "job_1795012082834_ieyoj6.png");
  const projectsFile = () => path.join(dataRoot(), "database", "studio_projects.json");
  const assetsFile = () => path.join(dataRoot(), "cache", "canonical_assets.json");
  const jobsFile = () => path.join(dataRoot(), "cache", "studio_jobs.json");

  beforeEach(() => {
    fs.mkdirSync(path.dirname(legacyVideo()), { recursive: true });
    fs.mkdirSync(path.dirname(legacySheet()), { recursive: true });
    fs.writeFileSync(legacyVideo(), "video-content");
    fs.writeFileSync(legacySheet(), "sheet-content");

    fs.mkdirSync(path.dirname(projectsFile()), { recursive: true });
    fs.writeFileSync(
      projectsFile(),
      JSON.stringify(
        [
          {
            id: "proj_promo",
            title: "Promo Akhir Tahun",
            shots: [{ id: "shot-1", videoUrl: legacyVideo() }],
          },
        ],
        null,
        2
      )
    );
    fs.writeFileSync(
      assetsFile(),
      JSON.stringify([{ id: "asset-1", projectId: "proj_promo", filePath: legacyVideo() }], null, 2)
    );
    fs.writeFileSync(
      jobsFile(),
      JSON.stringify(
        [
          {
            jobId: "job-1",
            projectId: "proj_promo",
            downloadedAssetPath: legacyVideo(),
            characterReferenceSheet: { path: legacySheet() },
          },
        ],
        null,
        2
      )
    );
  });

  afterEach(() => {
    fs.rmSync(path.join(dataRoot(), "cache", "flow_downloads"), { recursive: true, force: true });
    fs.rmSync(path.join(dataRoot(), "cache", "reference_sheets"), { recursive: true, force: true });
    fs.rmSync(path.join(getStudioRoot(), "Downloads"), { recursive: true, force: true });
    fs.rmSync(projectsFile(), { force: true });
    fs.rmSync(assetsFile(), { force: true });
    fs.rmSync(jobsFile(), { force: true });
    fs.rmSync(path.join(dataRoot(), "backups", "studio-migration"), { recursive: true, force: true });
  });

  it("moves old downloads into the project folders and rewrites stored paths", () => {
    const result = migrateLegacyStudioDownloads();

    expect(result.failed).toBe(0);
    expect(result.moved).toBe(2);
    expect(fs.existsSync(legacyVideo())).toBe(false);
    expect(fs.existsSync(legacySheet())).toBe(false);

    const movedVideo = path.join(
      studioDownloadDir("video", "Promo Akhir Tahun"),
      "flow_shot_d1_1_1795266752816.mp4"
    );
    const movedSheet = path.join(
      studioDownloadDir("reference", "Promo Akhir Tahun"),
      "job_1795012082834_ieyoj6.png"
    );
    expect(fs.existsSync(movedVideo)).toBe(true);
    expect(fs.existsSync(movedSheet)).toBe(true);

    const projects = JSON.parse(fs.readFileSync(projectsFile(), "utf8"));
    expect(projects[0].shots[0].videoUrl).toBe(movedVideo);

    const assets = JSON.parse(fs.readFileSync(assetsFile(), "utf8"));
    expect(assets[0].filePath).toBe(movedVideo);

    expect(result.rewrittenRefs).toBeGreaterThan(0);
    expect(result.backupDir).toBeTruthy();
    expect(fs.existsSync(path.join(result.backupDir!, "studio_projects.json"))).toBe(true);
  });

  it("is idempotent once the legacy folders are empty", () => {
    expect(migrateLegacyStudioDownloads().moved).toBe(2);
    const second = migrateLegacyStudioDownloads();
    expect(second.moved).toBe(0);
    expect(second.failed).toBe(0);
  });

  it("repoints SQLite job rows at the moved files", () => {
    const result = migrateLegacyStudioDownloads();
    const rows = [
      { id: "job-1", downloadedAssetPath: legacyVideo(), metadata: JSON.stringify({ path: legacyVideo() }) },
    ];
    const updates: any[] = [];
    const db = {
      prepare: (sql: string) =>
        sql.startsWith("SELECT")
          ? { all: () => rows }
          : { run: (params: any) => updates.push(params) },
    };

    expect(rewriteSqliteJobPaths(db, result.relocated)).toBe(1);
    const expected = path.join(
      studioDownloadDir("video", "Promo Akhir Tahun"),
      "flow_shot_d1_1_1795266752816.mp4"
    );
    expect(updates[0].path).toBe(expected);
    expect(JSON.parse(updates[0].metadata).path).toBe(expected);
  });
});
