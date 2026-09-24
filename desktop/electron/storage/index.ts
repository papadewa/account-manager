import { app, session, shell } from "electron";
import fs from "fs";
import path from "path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { validateProfileId } from "../security/validation.js";
import { 
  getDataRoot, 
  getDatabaseDir, 
  getIconsDir, 
  getSettingsDir, 
  getBackupsDir,
  getCacheDir,
  getLogsDir
} from "../portable.js";
import { store } from "../store.js";

/** Phase P: always-on walk counters (cheap integers) backing regression tests. */
export interface WalkStats {
  walks: number;
  files: number;
  bytes: number;
}
let activeWalkStats: WalkStats | null = null;
export function startWalkStats(): WalkStats {
  activeWalkStats = { walks: 0, files: 0, bytes: 0 };
  return activeWalkStats;
}
export function stopWalkStats(): void {
  activeWalkStats = null;
}

function ensureInsidePartitionsRoot(resolvedPath: string){
  const root = path.resolve(getPartitionsDir());
  const resolved = path.resolve(resolvedPath);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked: outside profiles directory");
  }
  return resolved;
}

function humanSize(bytes:number){
  if(bytes===0) return "0 KB";
  const units=["KB","MB","GB","TB"];
  let b=bytes/1024;
  let i=0;
  while(b>=1024 && i<units.length-1){ b/=1024; i++; }
  return (i===0? b.toFixed(0) : b.toFixed(b<10?1:0))+" "+units[i];
}

function getPartitionsDir(){ return path.join(getDataRoot(),"Partitions"); }
export function getAccountPartitionPath(profileId:string){
  validateProfileId(profileId);
  return path.join(getPartitionsDir(),`account_${profileId}`);
}

/**
 * Phase P: volatile Chromium cache directories excluded from size math.
 * Cookies, Local Storage, IndexedDB and other persistent website data are
 * still measured. Displayed numbers are therefore a profile-data ESTIMATE,
 * never "total disk usage" — see STORAGE_SEMANTICS below and UI copy.
 */
export const VOLATILE_CACHE_DIR_NAMES = ["Cache", "Code Cache", "GPUCache"];
export const STORAGE_SEMANTICS = "profile-estimate-excludes-volatile-cache";

function dirSize(p:string, skipNames?: Set<string>):number{
  const stats = activeWalkStats;
  if (stats) stats.walks += 1;
  try{
    if(!fs.existsSync(p)) return 0;
    const lstat=fs.lstatSync(p);
    if(lstat.isSymbolicLink()) return 0; // do not follow symlinks (prevent traversal/counting outside)
    if(lstat.isFile()) {
      if (stats) { stats.files += 1; stats.bytes += lstat.size; }
      return lstat.size;
    }
    if(!lstat.isDirectory()) return 0;
    let total=0;
    const entries=fs.readdirSync(p,{withFileTypes:true});
    for(const e of entries){
      const full=path.join(p,e.name);
      try{
        if(e.isSymbolicLink()) continue;
        if(e.isDirectory()) {
          if (skipNames && skipNames.has(e.name)) continue;
          total+=dirSize(full, skipNames);
        }
        else if(e.isFile()) {
          const s=fs.lstatSync(full);
          if(!s.isSymbolicLink()) { total+=s.size; if (stats) { stats.files += 1; stats.bytes += s.size; } }
        }
      }catch{}
    }
    return total;
  }catch{ return 0; }
}

export interface SnapshotAccountEntry {
  accountId: string;
  profileId: string;
  exists: boolean;
  status: string;
  bytes: number;
  human: string;
  lastAccessed: number | undefined;
}
export interface SnapshotOrphanEntry {
  profileId: string;
  path: string;
  bytes: number;
  human: string;
}
export interface StorageSnapshot {
  measuredAt: number;
  semantics: string;
  volatileCacheExcluded: string[];
  accounts: SnapshotAccountEntry[];
  orphans: SnapshotOrphanEntry[];
  totals: {
    profileCount: number;
    accountCount: number;
    orphanCount: number;
    profilesBytes: number;
    databaseBytes: number;
    iconBytes: number;
    applicationBytes: number;
    totalBytes: number;
  };
}

const VOLATILE_SKIP = new Set(VOLATILE_CACHE_DIR_NAMES);

let cachedSnapshot: StorageSnapshot | null = null;

/**
 * Phase P: ONE canonical filesystem pass producing every storage number.
 * Per-account sizes, orphan sizes, database/icons/application sizes and
 * existence are all derived from this single walk — callers must not walk.
 */
export function computeStorageSnapshot(): StorageSnapshot {
  const appData = getDataRoot();
  const profilesRoot = getPartitionsDir();
  const accounts: any[] = (() => { try { return store.getAccounts(); } catch { return []; } })();
  const accountIds = new Set(accounts.map((a: any) => a.profileId).filter(Boolean));

  const accountEntries: SnapshotAccountEntry[] = [];
  let profilesBytes = 0;
  const seenDirs = new Set<string>();
  try {
    if (fs.existsSync(profilesRoot)) {
      const dirs = fs.readdirSync(profilesRoot, { withFileTypes: true });
      for (const d of dirs) {
        if (d.isDirectory() && d.name.startsWith("account_")) seenDirs.add(d.name.slice("account_".length));
      }
    }
  } catch {}

  for (const a of accounts) {
    try {
      const profileId = a.profileId;
      validateProfileId(profileId);
      const profilePath = path.join(profilesRoot, `account_${profileId}`);
      ensureInsidePartitionsRoot(profilePath);
      const exists = fs.existsSync(profilePath);
      const bytes = exists ? dirSize(profilePath, VOLATILE_SKIP) : 0;
      profilesBytes += bytes;
      accountEntries.push({
        accountId: a.id,
        profileId,
        exists,
        status: exists ? (a.status || "profile_available") : "missing_profile",
        bytes,
        human: humanSize(bytes),
        lastAccessed: a.lastAccessedAt || a.lastOpenedAt || a.updatedAt || a.createdAt,
      });
    } catch (e: any) {
      accountEntries.push({
        accountId: a.id, profileId: a.profileId, exists: false, status: "profile_error",
        bytes: 0, human: humanSize(0), lastAccessed: undefined,
      });
    }
  }

  const orphans: SnapshotOrphanEntry[] = [];
  for (const profileId of seenDirs) {
    if (accountIds.has(profileId)) continue;
    try {
      validateProfileId(profileId);
      const profilePath = path.join(profilesRoot, `account_${profileId}`);
      ensureInsidePartitionsRoot(profilePath);
      const bytes = dirSize(profilePath, VOLATILE_SKIP);
      profilesBytes += bytes;
      orphans.push({ profileId, path: profilePath, bytes, human: humanSize(bytes) });
    } catch {}
  }

  const databaseBytes = dirSize(getDatabaseDir());
  const iconBytes = dirSize(getIconsDir());
  let applicationBytes = 0;
  try {
    const skipTop = new Set([path.basename(profilesRoot), path.basename(getDatabaseDir()), path.basename(getIconsDir())]);
    if (fs.existsSync(appData)) {
      for (const e of fs.readdirSync(appData, { withFileTypes: true })) {
        if (skipTop.has(e.name)) continue;
        const full = path.join(appData, e.name);
        try {
          if (e.isSymbolicLink()) continue;
          if (e.isDirectory()) applicationBytes += dirSize(full, VOLATILE_SKIP);
          else if (e.isFile()) {
            const s = fs.lstatSync(full);
            if (!s.isSymbolicLink()) applicationBytes += s.size;
          }
        } catch {}
      }
    }
  } catch {}

  const snap: StorageSnapshot = {
    measuredAt: Date.now(),
    semantics: STORAGE_SEMANTICS,
    volatileCacheExcluded: [...VOLATILE_CACHE_DIR_NAMES],
    accounts: accountEntries,
    orphans,
    totals: {
      profileCount: seenDirs.size,
      accountCount: accounts.length,
      orphanCount: orphans.length,
      profilesBytes,
      databaseBytes,
      iconBytes,
      applicationBytes,
      totalBytes: profilesBytes + databaseBytes + iconBytes + applicationBytes,
    },
  };
  return snap;
}

/** Bounded cache: one snapshot reused until invalidated or force-refreshed. No polling. */
export function getStorageSnapshot(forceRefresh = false): StorageSnapshot {
  if (!forceRefresh && cachedSnapshot) return cachedSnapshot;
  cachedSnapshot = computeStorageSnapshot();
  return cachedSnapshot;
}

export function invalidateStorageSnapshot(): void {
  cachedSnapshot = null;
}

/**
 * Phase P: ONE canonical storage request for the Storage UI.
 * Computes at most one snapshot (zero walks on warm cache) and derives
 * every legacy shape from it — no duplicate fire-and-forget requests needed.
 */
export function getStorageViewModel(forceRefresh = false): {
  allStorage: ReturnType<typeof getAllStorage>;
  health: ReturnType<typeof checkProfiles>;
  orphans: ReturnType<typeof getOrphanedProfiles>;
  storageInfo: ReturnType<typeof getStorageInfo>;
  measuredAt: number;
  semantics: string;
  volatileCacheExcluded: string[];
} {
  if (forceRefresh) invalidateStorageSnapshot();
  const snap = getStorageSnapshot();
  const vm = {
    allStorage: getAllStorage(),
    health: checkProfiles(),
    orphans: getOrphanedProfiles(),
    storageInfo: getStorageInfo(),
    measuredAt: snap.measuredAt,
    semantics: snap.semantics,
    volatileCacheExcluded: snap.volatileCacheExcluded,
  };
  return vm;
}

export function getStorageInfo(){
  const snap = getStorageSnapshot();
  const appData=getDataRoot();
  const profiles=getPartitionsDir();
  const dbPathSqlite=path.join(getDatabaseDir(),"workspace.db");
  const dbPathJson=path.join(getDatabaseDir(),"workspace-db.json");
  const iconCache=getIconsDir();
  const settingsPath=path.join(getSettingsDir(),"settings.json");

  let dbPath=dbPathSqlite;
  if(!fs.existsSync(dbPathSqlite) && fs.existsSync(dbPathJson)) dbPath=dbPathJson;

  const t = snap.totals;
  const out = {
    appData,
    profiles,
    dbPath,
    iconCache,
    settingsPath,
    stats:{
      profiles: { count: t.profileCount, accounts: t.accountCount, bytes: t.profilesBytes, human: humanSize(t.profilesBytes) },
      database: { bytes: t.databaseBytes, human: humanSize(t.databaseBytes) },
      iconCache: { bytes: t.iconBytes, human: humanSize(t.iconBytes) },
      applicationData: { bytes: t.applicationBytes, human: humanSize(t.applicationBytes) },
      total: { bytes: t.totalBytes, human: humanSize(t.totalBytes) }
    }
  };
  return out;
}

export function getStoragePaths(){
  const appData=getDataRoot();
  return {
    appData,
    profiles: getPartitionsDir(),
    dbSqlite: path.join(getDatabaseDir(),"workspace.db"),
    dbJson: path.join(getDatabaseDir(),"workspace-db.json"),
    favicons: getIconsDir(),
    settings: path.join(getSettingsDir(),"settings.json"),
    icons: getIconsDir(),
    database: getDatabaseDir(),
    backups: getBackupsDir(),
    cache: getCacheDir(),
    logs: getLogsDir(),
  };
}

export function getAccountStorage(account:any){
  try{
    // Phase P: snapshot-backed, no filesystem walk.
    const snap = getStorageSnapshot();
    const entry = snap.accounts.find(e => e.accountId === account.id);
    if (entry) {
      const profilePath = getAccountPartitionPath(entry.profileId);
      return { accountId: entry.accountId, profileId: entry.profileId, profilePath, bytes: entry.bytes, human: entry.human, exists: entry.exists, lastAccessed: entry.lastAccessed, status: entry.status };
    }
    const profilePath = getAccountPartitionPath(account.profileId);
    return { accountId: account.id, profileId: account.profileId, profilePath, bytes: 0, human: humanSize(0), exists: false, lastAccessed: account.lastAccessedAt||account.lastOpenedAt||account.updatedAt||account.createdAt, status: "missing_profile" };
  }catch(e:any){
    return { accountId: account.id, profileId: account.profileId, bytes:0, human:"0 KB", exists:false, status:"profile_error", error:e.message };
  }
}

export function getAllStorage(){
  try{
    // Phase P: single snapshot read — no nested full scans.
    const snap = getStorageSnapshot();
    const groups=store.getGroups();
    const accounts=store.getAccounts();
    const groupMap=new Map<string, any>();
    for(const g of groups){
      groupMap.set(g.id, { group:g, accounts:[], totalBytes:0 });
    }
    const accountStorages = snap.accounts.map(e => {
      const acc = accounts.find((a:any)=>a.id===e.accountId);
      return {
        accountId: e.accountId, profileId: e.profileId,
        profilePath: getAccountPartitionPath(e.profileId),
        bytes: e.bytes, human: e.human, exists: e.exists,
        lastAccessed: e.lastAccessed, status: e.status,
      };
    });
    for(const s of accountStorages){
      const acc=accounts.find((a:any)=>a.id===s.accountId);
      if(!acc) continue;
      const entry=groupMap.get(acc.groupId);
      if(entry){ entry.accounts.push({ account:acc, storage:s }); entry.totalBytes+=s.bytes; }
    }
    const groupsWithStorage=Array.from(groupMap.values()).map(v=> ({ ...v, human: humanSize(v.totalBytes) }));
    const totalBytes=snap.totals.totalBytes;
    return { groups: groupsWithStorage, accountStorages, totalBytes, totalHuman: humanSize(totalBytes) };
  }catch(e:any){
    return { groups:[], accountStorages:[], totalBytes:0, totalHuman:"0 KB", error:e.message };
  }
}

export function checkProfiles(){
  try{
    // Phase P: health needs existence only — snapshot-backed, zero walks.
    const snap = getStorageSnapshot();
    const accounts=store.getAccounts();
    const seen=new Map<string,string>();
    let healthy=0, missing=0, invalid=0, duplicate=0;
    const issues:any[]=[];
    for(const a of accounts){
      const s=snap.accounts.find(e => e.accountId === a.id);
      if(!s || !s.exists){ missing++; issues.push({type:"missing", accountId:a.id, profileId:a.profileId, message:"Profile directory missing"}); }
      else if(s.status==="profile_error"){ invalid++; issues.push({type:"invalid", accountId:a.id, profileId:a.profileId}); }
      else healthy++;
      if(a.profileId && seen.has(a.profileId)){ duplicate++; issues.push({type:"duplicate", profileId:a.profileId, accounts:[seen.get(a.profileId), a.id]}); }
      else seen.set(a.profileId, a.id);
      if(!a.profileId) { issues.push({type:"no_profile", accountId:a.id}); }
    }
    const orphan = snap.totals.orphanCount;
    for(const o of snap.orphans){
      issues.push({type:"orphan", profileId:o.profileId, path:o.path});
    }
    // check active - need to know from main tabs map, but here we just return counts
    return { healthy, missing, invalid, duplicate, orphan, total: accounts.length, issues, summary: { healthy, missing, orphan, total: accounts.length } };
  }catch(e:any){
    return { healthy:0, missing:0, orphan:0, total:0, issues:[{type:"error", message:e.message}], error:e.message };
  }
}

export function getOrphanedProfiles(){
  try{
    // Phase P: orphan list (with sizes) comes from the single snapshot pass.
    const snap = getStorageSnapshot();
    const out = snap.orphans.map(o => ({ profileId: o.profileId, path: o.path, bytes: o.bytes, human: o.human }));
    return out;
  }catch{ return []; }
}

export async function clearCacheSafe(profileId:string){
  validateProfileId(profileId);
  // safe: only clear cache, not cookies/auth
  const part="persist:account_"+profileId;
  const ses=session.fromPartition(part);
  try{
    await ses.clearCache();
    // do NOT clear storageData for cookies/localStorage
    invalidateStorageSnapshot();
    return { success:true, message:"Cache cleared (cookies preserved)" };
  }catch(e:any){
    throw new Error("Failed to clear cache: "+e.message);
  }
}

export async function clearSessionSafe(profileId:string){
  validateProfileId(profileId);
  const part="persist:account_"+profileId;
  const ses=session.fromPartition(part);
  try{
    await ses.clearStorageData({ storages: ["cookies", "localstorage", "indexdb", "serviceworkers", "cachestorage"] });
    invalidateStorageSnapshot();
    return { success:true, message:"Session and cookies cleared" };
  }catch(e:any){
    throw new Error("Failed to clear session: "+e.message);
  }
}

export async function deleteProfile(profileId:string, activeCheck?: (pid:string)=>boolean){
  validateProfileId(profileId);
  const p=getAccountPartitionPath(profileId);
  ensureInsidePartitionsRoot(p);
  if(activeCheck && activeCheck(profileId)){
    throw new Error("This profile is currently active. Close the session before deleting.");
  }
  if(!fs.existsSync(p)) throw new Error("Profile not found");
  // extra confirmation is handled in UI, here just delete
  fs.rmSync(p,{recursive:true,force:true});
  invalidateStorageSnapshot();
  return { success:true };
}

export async function clearAllCacheSafe(){
  const accounts = store.getAccounts();
  const profileIds = new Set<string>();
  for(const a of accounts){
    if(a.profileId) profileIds.add(a.profileId);
  }
  const root = getPartitionsDir();
  if(fs.existsSync(root)){
    try{
      const dirs = fs.readdirSync(root, { withFileTypes: true });
      for(const d of dirs){
        if(d.isDirectory() && d.name.startsWith("account_")){
          profileIds.add(d.name.slice("account_".length));
        }
      }
    }catch{}
  }

  let cleared = 0;
  for(const pid of profileIds){
    try{
      validateProfileId(pid);
      const part = "persist:account_" + pid;
      const ses = session.fromPartition(part);
      await ses.clearCache();
      cleared++;
    }catch{}
  }
  invalidateStorageSnapshot();
  return { success: true, count: cleared, message: `Cache untuk ${cleared} profil berhasil dibersihkan (sesi login tetap aman).` };
}

export async function deleteAllOrphans(activeCheck?: (pid:string)=>boolean){
  const orphans = getOrphanedProfiles();
  let deletedCount = 0;
  for(const o of orphans){
    try{
      if(activeCheck && activeCheck(o.profileId)) continue;
      validateProfileId(o.profileId);
      const p = o.path;
      ensureInsidePartitionsRoot(p);
      if(fs.existsSync(p)){
        fs.rmSync(p, { recursive: true, force: true });
        deletedCount++;
      }
    }catch{}
  }
  invalidateStorageSnapshot();
  return { success: true, count: deletedCount, message: `Berhasil menghapus ${deletedCount} direktori profil orphan.` };
}

export function openProfileFolder(profileId:string){
  validateProfileId(profileId);
  const p=getAccountPartitionPath(profileId);
  ensureInsidePartitionsRoot(p);
  if(!fs.existsSync(p)) throw new Error("Profile directory not found");
  shell.openPath(p);
  return { success:true, path:p };
}

