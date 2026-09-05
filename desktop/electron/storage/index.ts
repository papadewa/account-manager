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

function dirSize(p:string):number{
  try{
    if(!fs.existsSync(p)) return 0;
    const lstat=fs.lstatSync(p);
    if(lstat.isSymbolicLink()) return 0; // do not follow symlinks (prevent traversal/counting outside)
    if(lstat.isFile()) return lstat.size;
    if(!lstat.isDirectory()) return 0;
    let total=0;
    const entries=fs.readdirSync(p,{withFileTypes:true});
    for(const e of entries){
      const full=path.join(p,e.name);
      try{
        if(e.isSymbolicLink()) continue;
        if(e.isDirectory()) total+=dirSize(full);
        else if(e.isFile()) {
          const s=fs.lstatSync(full);
          if(!s.isSymbolicLink()) total+=s.size;
        }
      }catch{}
    }
    return total;
  }catch{ return 0; }
}

export function getStorageInfo(){
  const appData=getDataRoot();
  const profiles=getPartitionsDir();
  const dbPathSqlite=path.join(getDatabaseDir(),"workspace.db");
  const dbPathJson=path.join(getDatabaseDir(),"workspace-db.json");
  const iconCache=getIconsDir();
  const settingsPath=path.join(getSettingsDir(),"settings.json");

  let dbPath=dbPathSqlite;
  if(!fs.existsSync(dbPathSqlite) && fs.existsSync(dbPathJson)) dbPath=dbPathJson;

  const profilesSize=dirSize(profiles);
  const iconSize=dirSize(iconCache);
  const databaseSize=dirSize(getDatabaseDir());
  const applicationSize=Math.max(0,dirSize(appData)-profilesSize-databaseSize-iconSize);
  // count accounts = count profile dirs
  let profileCount=0;
  try{
    if(fs.existsSync(profiles)) profileCount=fs.readdirSync(profiles,{withFileTypes:true}).filter(entry=>entry.isDirectory() && entry.name.startsWith("account_")).length;
  }catch{}

  const total=profilesSize+databaseSize+iconSize+applicationSize;

  let dbCount=0;
  try{
    dbCount = store.getAccounts().length;
  }catch{
    try{
      const Database=require("better-sqlite3");
      const dbFile=dbPathSqlite;
      if(fs.existsSync(dbFile)){
        const db=new Database(dbFile,{readonly:true});
        const r=db.prepare("SELECT count(*) as c FROM accounts").get() as any;
        dbCount=r.c;
        db.close();
      }
    }catch{}
  }

  return {
    appData,
    profiles,
    dbPath,
    iconCache,
    settingsPath,
    stats:{
      profiles: { count: profileCount, accounts: dbCount, bytes: profilesSize, human: humanSize(profilesSize) },
      database: { bytes: databaseSize, human: humanSize(databaseSize) },
      iconCache: { bytes: iconSize, human: humanSize(iconSize) },
      applicationData: { bytes: applicationSize, human: humanSize(applicationSize) },
      total: { bytes: total, human: humanSize(total) }
    }
  };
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
    validateProfileId(account.profileId);
    const profilePath = getAccountPartitionPath(account.profileId);
    // Force recompute from portable root to handle drive move — always prefer portable-derived path
    // ensure path is inside profiles root — use effective portable path
    ensureInsidePartitionsRoot(profilePath);
    const bytes = dirSize(profilePath);
    const exists = fs.existsSync(profilePath);
    let status="profile_available";
    if(!exists) status="missing_profile";
    else {
      try{
        // check if locked/active is handled elsewhere, here just available
        status = account.status || "profile_available";
        if(account.status) status=account.status;
      }catch{}
    }
    return { accountId: account.id, profileId: account.profileId, profilePath, bytes, human: humanSize(bytes), exists, lastAccessed: account.lastAccessedAt||account.lastOpenedAt||account.updatedAt||account.createdAt, status };
  }catch(e:any){
    return { accountId: account.id, profileId: account.profileId, bytes:0, human:"0 KB", exists:false, status:"profile_error", error:e.message };
  }
}

export function getAllStorage(){
  try{
    const groups=store.getGroups();
    const accounts=store.getAccounts();
    const groupMap=new Map<string, any>();
    for(const g of groups){
      groupMap.set(g.id, { group:g, accounts:[], totalBytes:0 });
    }
    const accountStorages=accounts.map((a:any)=> getAccountStorage(a));
    for(const s of accountStorages){
      const acc=accounts.find((a:any)=>a.id===s.accountId);
      if(!acc) continue;
      const entry=groupMap.get(acc.groupId);
      if(entry){ entry.accounts.push({ account:acc, storage:s }); entry.totalBytes+=s.bytes; }
    }
    const groupsWithStorage=Array.from(groupMap.values()).map(v=> ({ ...v, human: humanSize(v.totalBytes) }));
    const totalBytes=getStorageInfo().stats.total.bytes;
    return { groups: groupsWithStorage, accountStorages, totalBytes, totalHuman: humanSize(totalBytes) };
  }catch(e:any){
    return { groups:[], accountStorages:[], totalBytes:0, totalHuman:"0 KB", error:e.message };
  }
}

export function checkProfiles(){
  try{
    const accounts=store.getAccounts();
    const profilesRoot=getPartitionsDir();
    const seen=new Map<string,string>();
    let healthy=0, missing=0, invalid=0, duplicate=0, active=0, orphan=0;
    const issues:any[]=[];
    const profileIdsFromAccounts=new Set(accounts.map((a:any)=>a.profileId));
    for(const a of accounts){
      const s=getAccountStorage(a);
      if(!s.exists){ missing++; issues.push({type:"missing", accountId:a.id, profileId:a.profileId, message:"Profile directory missing"}); }
      else if(s.status==="profile_error"){ invalid++; issues.push({type:"invalid", accountId:a.id, profileId:a.profileId}); }
      else healthy++;
      if(a.profileId && seen.has(a.profileId)){ duplicate++; issues.push({type:"duplicate", profileId:a.profileId, accounts:[seen.get(a.profileId), a.id]}); }
      else seen.set(a.profileId, a.id);
      if(!a.profileId) { issues.push({type:"no_profile", accountId:a.id}); }
    }
    // check for profile dirs without account
    try{
      if(fs.existsSync(profilesRoot)){
        const dirs=fs.readdirSync(profilesRoot,{withFileTypes:true});
        for(const d of dirs){
          if(!d.isDirectory() || !d.name.startsWith("account_")) continue;
          const profileId=d.name.slice("account_".length);
          if(!profileIdsFromAccounts.has(profileId)){
            orphan++;
            issues.push({type:"orphan", profileId, path:path.join(profilesRoot,d.name)});
          }
        }
      }
    }catch{}
    // check active - need to know from main tabs map, but here we just return counts
    return { healthy, missing, invalid, duplicate, orphan, total: accounts.length, issues, summary: { healthy, missing, orphan, total: accounts.length } };
  }catch(e:any){
    return { healthy:0, missing:0, orphan:0, total:0, issues:[{type:"error", message:e.message}], error:e.message };
  }
}

export function getOrphanedProfiles(){
  try{
    const accounts=store.getAccounts();
    const ids=new Set(accounts.map((a:any)=>a.profileId));
    const root=getPartitionsDir();
    if(!fs.existsSync(root)) return [];
    const dirs=fs.readdirSync(root,{withFileTypes:true});
    return dirs
      .filter(d=> d.isDirectory() && d.name.startsWith("account_") && !ids.has(d.name.slice("account_".length)))
      .map(d=> {
        const profileId=d.name.slice("account_".length);
        const profilePath=path.join(root,d.name);
        const bytes=dirSize(profilePath);
        return { profileId, path:profilePath, bytes, human:humanSize(bytes) };
      });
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

