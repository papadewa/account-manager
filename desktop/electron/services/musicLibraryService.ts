import fs from "fs";
import path from "path";
import crypto from "crypto";
import { getDataRoot } from "../portable.js";

/**
 * Persistent music library for automatic film scoring.
 *
 * Every generated cue is remembered (mood, prompt signature, duration, hash)
 * so later productions can reuse it instead of asking Flow Music to produce
 * the same piece again. Reuse is preferred over generation, and a track that
 * was already used in the same project is only chosen when nothing else fits.
 */

export interface MusicLibraryEntry {
  id: string;
  mood: string;
  prompt: string;
  signature: string;
  filePath: string;
  durationSeconds: number;
  hash: string;
  createdAt: number;
  lastUsedAt: number;
  usageCount: number;
  projectIds: string[];
}

interface MusicLibraryIndex {
  version: 1;
  entries: MusicLibraryEntry[];
}

const LIBRARY_DIR = () => path.join(getDataRoot(), "music_library");
const AUDIO_DIR = () => path.join(LIBRARY_DIR(), "audio");
const INDEX_PATH = () => path.join(LIBRARY_DIR(), "index.json");

function ensureDirs(): void {
  fs.mkdirSync(AUDIO_DIR(), { recursive: true });
}

function loadIndex(): MusicLibraryIndex {
  ensureDirs();
  try {
    const raw = fs.readFileSync(INDEX_PATH(), "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.entries)) {
      return { version: 1, entries: parsed.entries.filter((e: any) => e && e.id && e.filePath) };
    }
  } catch {
    /* missing or unreadable -> start empty */
  }
  return { version: 1, entries: [] };
}

function saveIndex(index: MusicLibraryIndex): void {
  ensureDirs();
  const tmp = `${INDEX_PATH()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2));
  fs.renameSync(tmp, INDEX_PATH());
}

function hashFile(filePath: string): string {
  try {
    return crypto.createHash("sha1").update(fs.readFileSync(filePath)).digest("hex");
  } catch {
    return "";
  }
}

function fileExists(filePath?: string): boolean {
  try {
    return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).size > 100);
  } catch {
    return false;
  }
}

function sortByReusePreference(a: MusicLibraryEntry, b: MusicLibraryEntry, excludeProjectId?: string): number {
  const aRecent = excludeProjectId && a.projectIds.includes(excludeProjectId) ? 1 : 0;
  const bRecent = excludeProjectId && b.projectIds.includes(excludeProjectId) ? 1 : 0;
  if (aRecent !== bRecent) return aRecent - bRecent;
  if (a.usageCount !== b.usageCount) return a.usageCount - b.usageCount;
  return a.lastUsedAt - b.lastUsedAt;
}

/**
 * Finds a remembered cue that can cover the requested mood/duration.
 * Exact prompt signatures win; otherwise the least-used compatible mood
 * track is reused so a production does not keep buying the same music.
 */
export function findReusableCue(params: {
  mood: string;
  durationSeconds: number;
  prompt: string;
  excludeProjectId?: string;
}): MusicLibraryEntry | null {
  const index = loadIndex();
  const mood = String(params.mood || "").toLowerCase();
  const requested = Math.max(0.5, Number(params.durationSeconds) || 0);
  const promptKey = String(params.prompt || "").toLowerCase().replace(/\s+/g, " ").trim();

  // Export loops a cue if it is shorter than its run, so a 15s track can cover
  // a 30s run. Avoid reusing a very short cue for a long run, though.
  const minimumDuration = Math.min(15, requested * 0.6);
  const usable = index.entries.filter(
    (entry) =>
      fileExists(entry.filePath) &&
      String(entry.mood || "").toLowerCase() === mood &&
      Number(entry.durationSeconds || 0) >= minimumDuration
  );
  if (usable.length === 0) return null;

  const exact = usable.filter((entry) => {
    const entryPrompt = String(entry.prompt || "").toLowerCase().replace(/\s+/g, " ").trim();
    return entryPrompt === promptKey;
  });
  const pool = exact.length > 0 ? exact : usable;
  pool.sort((a, b) => sortByReusePreference(a, b, params.excludeProjectId));
  return pool[0] || null;
}

/**
 * Stores a freshly generated (or imported) cue in the library.
 * Identical audio is deduplicated by hash instead of being copied twice.
 */
export function registerLibraryCue(params: {
  mood: string;
  prompt: string;
  filePath: string;
  durationSeconds: number;
  projectId?: string;
}): MusicLibraryEntry | null {
  if (!fileExists(params.filePath)) return null;
  ensureDirs();
  const hash = hashFile(params.filePath);
  if (!hash) return null;

  const index = loadIndex();
  const existing = index.entries.find((entry) => entry.hash === hash && fileExists(entry.filePath));
  if (existing) {
    existing.lastUsedAt = Date.now();
    existing.usageCount += 1;
    if (params.projectId && !existing.projectIds.includes(params.projectId)) {
      existing.projectIds.push(params.projectId);
    }
    saveIndex(index);
    return existing;
  }

  const ext = path.extname(params.filePath) || ".mp3";
  const id = `cue_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const target = path.join(AUDIO_DIR(), `${id}_${hash.slice(0, 8)}${ext}`);
  try {
    fs.copyFileSync(params.filePath, target);
  } catch {
    return null;
  }

  const entry: MusicLibraryEntry = {
    id,
    mood: String(params.mood || "neutral").toLowerCase(),
    prompt: String(params.prompt || ""),
    signature: `${String(params.mood || "").toLowerCase()}|${Math.round(
      Number(params.durationSeconds) || 0
    )}|${String(params.prompt || "").toLowerCase().replace(/\s+/g, " ").trim()}`,
    filePath: target,
    durationSeconds: Math.max(0.5, Number(params.durationSeconds) || 0),
    hash,
    createdAt: Date.now(),
    lastUsedAt: Date.now(),
    usageCount: 1,
    projectIds: params.projectId ? [params.projectId] : [],
  };
  index.entries.push(entry);
  saveIndex(index);
  return entry;
}

export function markLibraryCueUsed(entryId: string, projectId?: string): MusicLibraryEntry | null {
  const index = loadIndex();
  const entry = index.entries.find((item) => item.id === entryId);
  if (!entry) return null;
  entry.lastUsedAt = Date.now();
  entry.usageCount += 1;
  if (projectId && !entry.projectIds.includes(projectId)) {
    entry.projectIds.push(projectId);
  }
  saveIndex(index);
  return entry;
}

export function listMusicLibrary(): MusicLibraryEntry[] {
  return loadIndex().entries.filter((entry) => fileExists(entry.filePath));
}

export function deleteMusicLibraryEntry(entryId: string): boolean {
  const index = loadIndex();
  const entry = index.entries.find((item) => item.id === entryId);
  if (!entry) return false;
  try {
    if (entry.filePath && fs.existsSync(entry.filePath)) fs.unlinkSync(entry.filePath);
  } catch {
    /* keep the index consistent even if the file is already gone */
  }
  index.entries = index.entries.filter((item) => item.id !== entryId);
  saveIndex(index);
  return true;
}

export function getMusicLibraryStats(): { entries: number; totalSeconds: number } {
  const entries = listMusicLibrary();
  return {
    entries: entries.length,
    totalSeconds: entries.reduce((sum, entry) => sum + (Number(entry.durationSeconds) || 0), 0),
  };
}
