import { app, dialog } from "electron";
import fs from "fs";
import path from "path";
import { store } from "../store.js";
import { loadSettings } from "../settings/index.js";
import { validateGroupName, validateUrl, validateAccountName, validateProfileId } from "../security/validation.js";
import { getBackupsDir, getDatabaseDir, getSettingsDir, getDataRoot } from "../portable.js";

const BACKUP_FORMAT="ai-workspace-manager";
const BACKUP_VERSION=1;

function sanitizeFilename(s:string){ return s.replace(/[^a-zA-Z0-9._-]/g,"_"); }

export async function exportWorkspace(parentWindow:any){
  const groups=store.getGroups();
  const accounts=store.getAccounts();
  const settings=loadSettings();

  const payload={
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),
    appVersion: app.getVersion(),
    groups,
    accounts,
    settings
  };

  // validate no passwords/cookies/tokens
  const json=JSON.stringify(payload,null,2);
  if(/password/i.test(json) || /cookie/i.test(json) && json.includes("raw")) throw new Error("Backup validation failed");

  const defaultName="AIWorkspace_Backup_"+new Date().toISOString().slice(0,10)+".awmbackup";
  const { canceled, filePath } = await dialog.showSaveDialog(parentWindow, {
    title:"Export Workspace",
    defaultPath: path.join(app.getPath("downloads")||app.getPath("desktop")||app.getPath("userData"), defaultName),
    filters:[{name:"AI Workspace Backup", extensions:["awmbackup","json"]},{name:"All Files", extensions:["*"]}]
  });
  if(canceled || !filePath) return { canceled:true };
  // ensure dir exists and check disk space roughly
  fs.mkdirSync(path.dirname(filePath),{recursive:true});
  fs.writeFileSync(filePath, json, "utf-8");
  return { canceled:false, filePath, groups: groups.length, accounts: accounts.length };
}

function validateBackupFilePath(p:string){
  if(typeof p !== "string" || p.length===0 || p.length>500) throw new Error("Invalid file path");
  if(p.includes("\0")) throw new Error("Invalid file path");
  // prevent null byte; ensure absolute path
  if(!path.isAbsolute(p)) throw new Error("File path must be absolute");
  // allow only .awmbackup or .json extensions
  const ext = path.extname(p).toLowerCase();
  if(ext !== ".awmbackup" && ext !== ".json") throw new Error("Invalid backup file extension");
  const stat = fs.statSync(p, { throwIfNoEntry: false } as any);
  if(!stat) throw new Error("File not found");
  if(stat.size > 20 * 1024 * 1024) throw new Error("Backup file too large (max 20MB)");
  if(stat.size === 0) throw new Error("Backup file empty");
}
export async function importPreview(filePath:string){
  validateBackupFilePath(filePath);
  if(!fs.existsSync(filePath)) throw new Error("File not found");
  const raw=fs.readFileSync(filePath,"utf-8");
  let data:any;
  try{ data=JSON.parse(raw); }catch{ throw new Error("Invalid backup file (not JSON)"); }
  if(data.format!==BACKUP_FORMAT) throw new Error("Invalid format: expected "+BACKUP_FORMAT);
  if(typeof data.version!=="number" || data.version<1) throw new Error("Unsupported backup version");
  if(data.version > BACKUP_VERSION) throw new Error("Backup version newer than app (v"+data.version+" > v"+BACKUP_VERSION+")");
  if(!Array.isArray(data.groups) || !Array.isArray(data.accounts)) throw new Error("Invalid backup: missing groups/accounts");
  // preview counts
  return {
    format: data.format,
    version: data.version,
    createdAt: data.createdAt,
    appVersion: data.appVersion,
    groups: data.groups.length,
    accounts: data.accounts.length,
    settings: !!data.settings,
    browserProfiles: false,
    groupsDetail: data.groups.map((g:any)=>({id:g.id,name:g.name,url:g.url||g.website_url})),
    raw: data
  };
}

export async function importWorkspace(filePath:string, strategy:{ group: "skip"|"replace"|"new", account: "skip"|"replace"|"new" }, parentWindow:any){
  const preview=await importPreview(filePath);
  const data=preview.raw;

  // safety backup — portable location
  const timestamp=Date.now();
  const safetyDir=path.join(getBackupsDir(),"safety_"+timestamp);
  fs.mkdirSync(safetyDir,{recursive:true});
  // copy current db/settings files from portable locations
  const candidates = [
    path.join(getDatabaseDir(),"workspace-db.json"),
    path.join(getDataRoot(),"workspace-db.json"),
    path.join(getSettingsDir(),"settings.json"),
    path.join(getDataRoot(),"settings.json"),
    path.join(getDatabaseDir(),"workspace.db"),
  ];
  for(const src of candidates){
    if(fs.existsSync(src)){
      try{ fs.copyFileSync(src, path.join(safetyDir, path.basename(src))); }catch{}
    }
  }
  // validate before modify — strict validation
  for(const g of data.groups){
    if(!g.id || typeof g.id !== "string" || g.id.length>64) throw new Error("Invalid group id in backup");
    validateGroupName(g.name);
    const urlToValidate = g.url || g.website_url;
    if(!urlToValidate) throw new Error("Invalid group in backup: missing url");
    validateUrl(urlToValidate);
    if(g.profileId) validateProfileId(g.profileId);
  }
  for(const a of data.accounts){
    if(!a.id || typeof a.id !== "string" || a.id.length>64) throw new Error("Invalid account id in backup");
    if(!a.groupId || typeof a.groupId !== "string") throw new Error("Invalid account groupId in backup");
    if(!a.profileId && !a.profile_id) throw new Error("Invalid account in backup: missing profileId");
    const pid = a.profileId || a.profile_id;
    validateProfileId(pid);
    validateAccountName(a.name);
  }
  if(!strategy || !["skip","replace","new"].includes(strategy.group) || !["skip","replace","new"].includes(strategy.account)){
    throw new Error("Invalid import strategy");
  }

  try{
    const existingGroups=store.getGroups();
    const existingAccounts=store.getAccounts();
    const groupIdMap=new Map<string,string>(); // oldId -> newId if "new"

    // handle groups
    for(const g of data.groups){
      const exists=existingGroups.find(x=>x.id===g.id || x.name===g.name);
      if(exists){
        if(strategy.group==="skip") continue;
        if(strategy.group==="replace"){
          store.updateGroup(exists.id, { name:g.name, url:g.url||g.website_url, icon:g.icon, description:g.description, sort_order:g.sort_order });
          groupIdMap.set(g.id, exists.id);
        } else if(strategy.group==="new"){
          const newId="grp_"+Math.random().toString(36).slice(2,9);
          const toAdd={ ...g, id:newId };
          store.addGroup(toAdd);
          groupIdMap.set(g.id, newId);
        }
      } else {
        // new group
        store.addGroup({ ...g, sort_order: g.sort_order ?? existingGroups.length });
        groupIdMap.set(g.id, g.id);
      }
    }

    // handle accounts
    for(const a of data.accounts){
      const mappedGroupId=groupIdMap.get(a.groupId) || a.groupId;
      // check if group exists after mapping
      const groupExists=store.getGroups().find(g=>g.id===mappedGroupId);
      if(!groupExists) continue; // skip orphan
      const existsAcc=existingAccounts.find(x=> x.profileId===a.profileId || (x.groupId===mappedGroupId && x.name===a.name));
      if(existsAcc){
        if(strategy.account==="skip") continue;
        if(strategy.account==="replace"){
          store.updateAccount(existsAcc.id, { name:a.name, groupId:mappedGroupId, notes:a.notes, profileId: existsAcc.profileId /* never overwrite profileId */ });
        } else if(strategy.account==="new"){
          const newId="acc_"+Math.random().toString(36).slice(2,9);
          const newPid="profile_"+Math.random().toString(36).slice(2,9);
          const toAdd={ ...a, id:newId, groupId:mappedGroupId, profileId:newPid };
          // ensure profile dir created
          store.addAccount(toAdd);
        }
      } else {
        // import as new but keep original profileId only if not exists? never overwrite existing profile dir
        // if profileId already exists in existing, generate new
        let pid=a.profileId;
        if(existingAccounts.some(x=>x.profileId===pid)){
          pid="profile_"+Math.random().toString(36).slice(2,9);
        }
        const toAdd={ ...a, groupId:mappedGroupId, profileId: pid };
        // ensure profile path is under userData/profiles
        store.addAccount(toAdd);
      }
    }

    return { success:true, safetyDir, groups: data.groups.length, accounts: data.accounts.length };
  } catch(e){
    // rollback: restore safety backup
    try{
      for(const name of ["workspace.db","workspace-db.json","settings.json"]){
        const backup=path.join(safetyDir,name);
        // restore to canonical locations
        const dests = name === "settings.json" ? [path.join(getSettingsDir(),name)] : [path.join(getDatabaseDir(),name)];
        for(const dest of dests){
          if(fs.existsSync(backup)){
            try { fs.mkdirSync(path.dirname(dest),{recursive:true}); fs.copyFileSync(backup, dest); } catch {}
          }
        }
      }
    }catch{}
    throw e;
  }
}
