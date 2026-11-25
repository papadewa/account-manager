import fs from "fs";
import path from "path";
import { getDataRoot } from "./portable.js";

/**
 * Creative Studio file layout.
 *
 * Every artifact a person may want to open lives under one root, grouped by
 * project, so nothing has to be dug out of Data/cache:
 *
 *   Data/Studio/
 *   ├── Exports/
 *   │   └── <Project Title>/
 *   │       └── <Project Title>_<YYYYMMDD-HHmmss>.<ext>
 *   └── Downloads/
 *       └── <Project Title>/
 *           ├── Video/
 *           ├── Music/
 *           ├── Images/
 *           └── Reference Sheets/
 */
export type StudioDownloadKind = "video" | "music" | "image" | "reference";

const DOWNLOAD_FOLDER: Record<StudioDownloadKind, string> = {
  video: "Video",
  music: "Music",
  image: "Images",
  reference: "Reference Sheets",
};

const FALLBACK_PROJECT_FOLDER = "Tanpa Proyek";

export function getStudioRoot(): string {
  return path.join(getDataRoot(), "Studio");
}

export function getStudioExportsRoot(): string {
  return path.join(getStudioRoot(), "Exports");
}

export function getStudioDownloadsRoot(): string {
  return path.join(getStudioRoot(), "Downloads");
}

/** Filesystem-safe, human-readable folder segment (never empty). */
export function studioSafeName(
  raw: string | undefined | null,
  fallback: string = FALLBACK_PROJECT_FOLDER
): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/[<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "")
    .slice(0, 60)
    .trim();
  return cleaned || fallback;
}

/** Sortable, filename-safe local timestamp: 20261125-143502 */
export function studioTimestamp(date: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
  ].join("") + "-" + [pad(date.getHours()), pad(date.getMinutes()), pad(date.getSeconds())].join("");
}

/** Folder that receives master renders for one project. */
export function studioExportDir(projectTitle?: string | null): string {
  return path.join(getStudioExportsRoot(), studioSafeName(projectTitle));
}

/** Folder that receives generated media for one project, split by media kind. */
export function studioDownloadDir(
  kind: StudioDownloadKind,
  projectTitle?: string | null
): string {
  return path.join(getStudioDownloadsRoot(), studioSafeName(projectTitle), DOWNLOAD_FOLDER[kind]);
}

export function ensureStudioDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Sibling folder of an existing Studio download, so a QA sheet lands in the
 * project it belongs to: <Project>/Video/shot.mp4 -> <Project>/Reference Sheets/
 */
export function studioSiblingDownloadDir(
  filePath: string | undefined | null,
  kind: StudioDownloadKind
): string | null {
  if (!filePath) return null;
  try {
    const root = path.resolve(getStudioDownloadsRoot());
    const relative = path.relative(root, path.resolve(filePath));
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) return null;
    const projectFolder = relative.split(/[\\/]/)[0];
    if (!projectFolder) return null;
    return path.join(root, projectFolder, DOWNLOAD_FOLDER[kind]);
  } catch {
    return null;
  }
}

export function ensureStudioLayout(): void {
  try {
    ensureStudioDir(getStudioExportsRoot());
    ensureStudioDir(getStudioDownloadsRoot());
  } catch (e: any) {
    console.warn("[studioPaths] Failed to prepare Studio folders:", e?.message);
  }
}

/** Adds `-2`, `-3`, ... until the path is free, so nothing is overwritten. */
export function studioUniquePath(dir: string, baseName: string, extension: string): string {
  const ext = extension.startsWith(".") ? extension : extension ? `.${extension}` : "";
  let candidate = path.join(dir, `${baseName}${ext}`);
  for (let index = 2; fs.existsSync(candidate); index += 1) {
    candidate = path.join(dir, `${baseName}-${index}${ext}`);
  }
  return candidate;
}

/**
 * Moves the pre-Studio master renders (`Data/output/<Title>_<ts>.<ext>`) into
 * `Data/Studio/Exports/<Title>/`. Renders are never referenced by stored paths,
 * so this is a safe one-time tidy-up; files that cannot move stay where they are.
 */
export function migrateLegacyStudioOutput(): number {
  const legacyDir = path.join(getDataRoot(), "output");
  const pathMap = new Map<string, string>();
  let moved = 0;
  try {
    if (!fs.existsSync(legacyDir)) return 0;
    const entries = fs.readdirSync(legacyDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const source = path.join(legacyDir, entry.name);
      const extension = path.extname(entry.name);
      const stem = path.basename(entry.name, extension);
      const title = stem.replace(/_\d{10,}$/, "");
      const targetDir = ensureStudioDir(studioExportDir(title || stem));
      const target = studioUniquePath(targetDir, stem, extension);
      try {
        fs.renameSync(source, target);
        moved += 1;
        pathMap.set(normalizePathKey(source), target);
      } catch {
        try {
          fs.copyFileSync(source, target);
          fs.unlinkSync(source);
          moved += 1;
          pathMap.set(normalizePathKey(source), target);
        } catch (copyErr: any) {
          console.warn("[studioPaths] Could not move legacy export:", entry.name, copyErr?.message);
        }
      }
    }
    // Drop the legacy folder only when it is empty.
    try {
      if (fs.readdirSync(legacyDir).length === 0) fs.rmdirSync(legacyDir);
    } catch {}
    // Renders are sometimes recorded as canonical assets; keep them playable.
    if (pathMap.size > 0) {
      rewriteStoreFiles(getDataRoot(), (value) => pathMap.get(normalizePathKey(value)));
    }
  } catch (e: any) {
    console.warn("[studioPaths] Legacy export migration skipped:", e?.message);
  }
  return moved;
}

export interface StudioRelocation {
  from: string;
  to: string;
}

export interface StudioDownloadMigrationResult {
  moved: number;
  rewrittenRefs: number;
  failed: number;
  /** Every successful move, so callers can also update the SQLite job store. */
  relocated: StudioRelocation[];
  backupDir?: string;
}

const DOWNLOAD_KIND_BY_EXTENSION: Record<string, StudioDownloadKind> = {
  ".mp4": "video",
  ".webm": "video",
  ".mov": "video",
  ".mkv": "video",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".webp": "image",
  ".mp3": "music",
  ".m4a": "music",
  ".wav": "music",
  ".aac": "music",
};

function normalizePathKey(value: string): string {
  return value.replace(/\\/g, "/").trim().toLowerCase();
}

function readJsonFile(filePath: string): any | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/** Recursively rewrites stored strings through a resolver. */
function rewriteStoredPathsWith(
  node: any,
  resolve: (value: string) => string | undefined
): { value: any; changes: number } {
  if (typeof node === "string") {
    const next = resolve(node);
    return next ? { value: next, changes: 1 } : { value: node, changes: 0 };
  }
  if (Array.isArray(node)) {
    let changes = 0;
    const value = node.map((item) => {
      const result = rewriteStoredPathsWith(item, resolve);
      changes += result.changes;
      return result.value;
    });
    return { value, changes };
  }
  if (node && typeof node === "object") {
    let changes = 0;
    const value: Record<string, any> = {};
    for (const [key, child] of Object.entries(node)) {
      const result = rewriteStoredPathsWith(child, resolve);
      changes += result.changes;
      value[key] = result.value;
    }
    return { value, changes };
  }
  return { value: node, changes: 0 };
}

function rewriteStoredPaths(node: any, map: Map<string, string>): { value: any; changes: number } {
  return rewriteStoredPathsWith(node, (value) => map.get(normalizePathKey(value)));
}

/** JSON stores that may remember absolute Studio media paths. */
function studioStoreFiles(dataRoot: string): string[] {
  return [
    path.join(dataRoot, "database", "studio_projects.json"),
    path.join(dataRoot, "cache", "canonical_assets.json"),
    path.join(dataRoot, "cache", "studio_jobs.json"),
    path.join(dataRoot, "cache", "workflow_executions.json"),
    path.join(dataRoot, "cache", "autopilot_sessions.json"),
    path.join(dataRoot, "cache", "flow_baselines.json"),
    ...listFilesRecursive(path.join(dataRoot, "cache", "execution_snapshots")),
  ];
}

/**
 * Applies a resolver to every JSON store, backing up each file it changes under
 * Data/backups/studio-migration/<timestamp>/ before writing.
 */
function rewriteStoreFiles(
  dataRoot: string,
  resolve: (value: string) => string | undefined
): { changes: number; backupDir?: string } {
  const backupDir = path.join(dataRoot, "backups", "studio-migration", studioTimestamp());
  let changes = 0;
  let backupFor = backupDir;
  for (const storeFile of studioStoreFiles(dataRoot)) {
    const parsed = readJsonFile(storeFile);
    if (parsed === null) continue;
    const result = rewriteStoredPathsWith(parsed, resolve);
    if (result.changes === 0) continue;
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      fs.copyFileSync(storeFile, path.join(backupDir, path.basename(storeFile)));
      const tmp = `${storeFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(result.value, null, 2), "utf8");
      fs.renameSync(tmp, storeFile);
      changes += result.changes;
    } catch (writeError: any) {
      backupFor = backupDir;
      console.warn("[studioPaths] Could not rewrite references in", storeFile, writeError?.message);
    }
  }
  return { changes, backupDir: changes > 0 ? backupFor : undefined };
}

function listFilesRecursive(dir: string): string[] {
  const files: string[] = [];
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) files.push(...listFilesRecursive(full));
      else if (entry.isFile()) files.push(full);
    }
  } catch {}
  return files;
}

/**
 * Moves the pre-Studio download caches into the tidy Downloads tree and rewrites
 * every stored reference (projects, canonical assets, jobs, workflow executions)
 * so existing projects keep playing their media.
 *
 * Files are moved only after their owner is known; every rewritten JSON file is
 * backed up first under Data/backups/studio-migration/<timestamp>/.
 */
export function migrateLegacyStudioDownloads(): StudioDownloadMigrationResult {
  const result: StudioDownloadMigrationResult = {
    moved: 0,
    rewrittenRefs: 0,
    failed: 0,
    relocated: [],
  };

  let dataRoot: string;
  try {
    dataRoot = getDataRoot();
  } catch {
    return result;
  }

  const legacyDirs: Array<{
    dir: string;
    fallbackKind: StudioDownloadKind;
    /** Sheet PNGs must not be re-routed to Images by their extension. */
    forceKind?: StudioDownloadKind;
  }> = [
    { dir: path.join(dataRoot, "cache", "flow_downloads"), fallbackKind: "video" },
    { dir: path.join(dataRoot, "cache", "flow_music_downloads"), fallbackKind: "music", forceKind: "music" },
    { dir: path.join(dataRoot, "cache", "reference_sheets"), fallbackKind: "reference", forceKind: "reference" },
  ];
  const existingDirs = legacyDirs.filter((entry) => {
    try {
      return fs.existsSync(entry.dir) && fs.readdirSync(entry.dir).length > 0;
    } catch {
      return false;
    }
  });
  if (existingDirs.length === 0) return result;

  // 1. Who owns each legacy file? Projects, jobs and canonical assets all keep
  //    absolute paths next to a project id, so they answer that question.
  const projectTitles = new Map<string, string>();
  const owners = new Map<string, string>();
  const remember = (filePath: any, projectId: any) => {
    if (typeof filePath !== "string" || !filePath.trim() || typeof projectId !== "string") return;
    if (!/^([a-zA-Z]:[\\/]|\/|\\\\)/.test(filePath.trim())) return;
    const key = normalizePathKey(filePath);
    if (!owners.has(key)) owners.set(key, projectId);
  };

  const projects = readJsonFile(path.join(dataRoot, "database", "studio_projects.json"));
  if (Array.isArray(projects)) {
    for (const project of projects) {
      if (!project?.id) continue;
      if (typeof project.title === "string" && project.title.trim()) {
        projectTitles.set(project.id, project.title);
      }
      for (const shot of Array.isArray(project.shots) ? project.shots : []) {
        remember(shot?.videoUrl, project.id);
        remember(shot?.audioUrl, project.id);
      }
    }
  }

  const jobs = readJsonFile(path.join(dataRoot, "cache", "studio_jobs.json"));
  if (Array.isArray(jobs)) {
    for (const job of jobs) {
      if (!job?.projectId) continue;
      remember(job.downloadedAssetPath, job.projectId);
      remember(job.localFilePath, job.projectId);
      remember(job.referenceImagePath, job.projectId);
      remember(job.characterReferenceSheet?.path, job.projectId);
    }
  }

  const assets = readJsonFile(path.join(dataRoot, "cache", "canonical_assets.json"));
  if (Array.isArray(assets)) {
    for (const asset of assets) remember(asset?.filePath, asset?.projectId);
  }

  // 2. Move files into <Downloads>/<Project>/<Kind>/, keeping their names.
  const pathMap = new Map<string, string>();
  for (const legacy of existingDirs) {
    for (const source of listFilesRecursive(legacy.dir)) {
      const extension = path.extname(source).toLowerCase();
      const kind = legacy.forceKind || DOWNLOAD_KIND_BY_EXTENSION[extension] || legacy.fallbackKind;
      const projectId = owners.get(normalizePathKey(source));
      const title = projectId ? projectTitles.get(projectId) : undefined;
      const targetDir = ensureStudioDir(studioDownloadDir(kind, title));
      const target = studioUniquePath(targetDir, path.basename(source, extension), extension);
      try {
        fs.renameSync(source, target);
      } catch {
        try {
          fs.copyFileSync(source, target);
          fs.unlinkSync(source);
        } catch (moveError: any) {
          result.failed += 1;
          console.warn("[studioPaths] Could not move legacy download:", source, moveError?.message);
          continue;
        }
      }
      result.moved += 1;
      result.relocated.push({ from: source, to: target });
      pathMap.set(normalizePathKey(source), target);
    }
  }

  if (pathMap.size === 0) return result;

  // 3. Point every stored reference at the new location.
  const rewritten = rewriteStoreFiles(dataRoot, (value) => pathMap.get(normalizePathKey(value)));
  result.rewrittenRefs += rewritten.changes;
  if (rewritten.backupDir) result.backupDir = rewritten.backupDir;

  // 4. Drop legacy folders once they are empty.
  for (const legacy of existingDirs) {
    try {
      if (fs.existsSync(legacy.dir) && fs.readdirSync(legacy.dir).length === 0) {
        fs.rmdirSync(legacy.dir);
      }
    } catch {}
  }

  return result;
}

/** Rewrites the SQLite job store's own copies of the same paths. */
export function rewriteSqliteJobPaths(
  db: any,
  relocated: StudioRelocation[]
): number {
  if (!db || relocated.length === 0) return 0;
  const map = new Map<string, string>();
  for (const move of relocated) map.set(normalizePathKey(move.from), move.to);
  let changes = 0;
  try {
    const rows = db.prepare("SELECT id, downloadedAssetPath, metadata FROM jobs").all() as any[];
    const update = db.prepare(
      "UPDATE jobs SET downloadedAssetPath = @path, metadata = @metadata, updatedAt = @now WHERE id = @id"
    );
    for (const row of rows) {
      const currentPath = typeof row.downloadedAssetPath === "string" ? row.downloadedAssetPath : null;
      const nextPath = currentPath ? map.get(normalizePathKey(currentPath)) || currentPath : currentPath;
      let nextMetadata = row.metadata;
      if (typeof row.metadata === "string" && row.metadata.length > 0) {
        try {
          const parsed = JSON.parse(row.metadata);
          const rewritten = rewriteStoredPaths(parsed, map);
          if (rewritten.changes > 0) nextMetadata = JSON.stringify(rewritten.value);
        } catch {}
      }
      if (nextPath !== currentPath || nextMetadata !== row.metadata) {
        update.run({ path: nextPath, metadata: nextMetadata, now: Date.now(), id: row.id });
        changes += 1;
      }
    }
  } catch (error: any) {
    console.warn("[studioPaths] SQLite job path rewrite skipped:", error?.message);
  }
  return changes;
}

/**
 * Repairs references to `Data/output/<file>` that a render export left behind
 * after the file was already moved into `Data/Studio/Exports/<title>/<file>`.
 * Only rewrites when the destination file really exists, so nothing is invented.
 */
export function repairLegacyOutputReferences(): number {
  let dataRoot: string;
  try {
    dataRoot = getDataRoot();
  } catch {
    return 0;
  }
  if (!fs.existsSync(getStudioExportsRoot())) return 0;

  const resolve = (value: string): string | undefined => {
    const match = value.match(/(?:^|[\\/])output[\\/]([^\\/]+)$/i);
    if (!match) return undefined;
    const fileName = match[1];
    const extension = path.extname(fileName);
    const stem = path.basename(fileName, extension);
    const title = stem.replace(/_\d{10,}$/, "");
    const candidate = path.join(studioExportDir(title), fileName);
    return fs.existsSync(candidate) ? candidate : undefined;
  };

  const rewritten = rewriteStoreFiles(dataRoot, resolve);
  return rewritten.changes;
}
