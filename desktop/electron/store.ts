import { app } from "electron";
import fs from "fs";
import path from "path";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
import { getDatabaseDir, getDataRoot, getProfilesDir, getIconsDir, getBackupsDir } from "./portable.js";
import { evaluateResourceEntitlement, EntitlementLimits } from "../../shared/api-types.js";

/**
 * Phase P store write coalescing (last-opened timestamps only).
 * Rapid setLastOpened calls record intents; a single trailing flush reads
 * FRESH state, applies every pending intent, and writes once. Explicit
 * user mutations (group/account CRUD) keep synchronous immediate saves.
 * Durability: trailing timer + flushWorkspaceSave() at before-quit,
 * window close and backup export. Stale ids (deleted accounts) are skipped.
 */
const pendingLastOpened = new Map<string, number>();
let workspaceSaveTimer: NodeJS.Timeout | null = null;
const WORKSPACE_SAVE_DEBOUNCE_MS = 500;
function scheduleWorkspaceSaveFlush(): void {
  if (workspaceSaveTimer) return;
  workspaceSaveTimer = setTimeout(() => {
    workspaceSaveTimer = null;
    try { flushWorkspaceSave(); } catch {}
  }, WORKSPACE_SAVE_DEBOUNCE_MS);
}
export function flushWorkspaceSave(): boolean {
  if (workspaceSaveTimer) {
    clearTimeout(workspaceSaveTimer);
    workspaceSaveTimer = null;
  }
  if (pendingLastOpened.size === 0) return false;
  const intents = Array.from(pendingLastOpened.entries());
  pendingLastOpened.clear();
  try {
    ensureDb();
    const j = ensureJsonDb();
    let touched = false;
    for (const [id, ts] of intents) {
      const a = j.accounts.find(x => x.id === id);
      if (a) {
        (a as any).lastAccessedAt = ts;
        (a as any).lastOpenedAt = ts;
        touched = true;
      }
    }
    if (!touched) return false;
    saveJsonDb(j);
    return true;
  } catch {
    return false;
  }
}
import { isPresetColorToken, resolvePresetColor, type PresetColorToken } from "../../shared/presetColor.js";
export type { PresetColorToken };
export { resolvePresetColor };

function assertPresetColor(color: unknown): PresetColorToken {
  if (!isPresetColorToken(color)) throw new Error("Invalid preset color");
  return color;
}

/** Effective display color for a preset (stored token or deterministic default). Never throws. */
export function getPresetEffectiveColor(preset: { id: string; color?: unknown } | null | undefined): PresetColorToken {
  if (!preset || typeof preset.id !== "string") return resolvePresetColor(undefined, "");
  return resolvePresetColor(preset.color, preset.id);
}

let db: any = null;
let useSqlite = false;
let fallbackJsonPath = "";

// Canonical DB path — never legacy. Legacy handled once in portable.ts migrateLegacyData()
function getDbPath(){ return path.join(getDatabaseDir(), "workspace.db"); }
function getJsonPath(){
  const canonical = path.join(getDatabaseDir(), "workspace-db.json");
  try { console.log("[store] getJsonPath canonical", canonical, "exists", fs.existsSync(canonical)); } catch {}
  return canonical;
}
function getProfilesRoot(){ return getProfilesDir(); }

function uid(){ return Math.random().toString(36).slice(2,10)+Date.now().toString(36); }

const DEFAULT_GROUPS = [
  { name:"Google Flow", url:"https://labs.google/fx/tools/flow", description:"Google Flow" },
  { name:"Dreamina CapCut", url:"https://dreamina.capcut.com/ai-tool/home?type=video", description:"Dreamina CapCut" },
  { name:"Gemini", url:"https://gemini.google.com/", description:"Gemini" },
  { name:"Dola", url:"https://www.dola.com/chat/", description:"Dola" },
  { name:"ChatGPT", url:"https://chatgpt.com/", description:"ChatGPT" },
];

export interface Group { id:string; name:string; url:string; icon?:string; description?:string; sort_order:number; createdAt:number; updatedAt:number; status?:string; accountNameSequence?:number; }
export interface Account { id:string; groupId:string; name:string; profileId:string; profile_path?:string; notes?:string; icon?:string; status?:string; createdAt:number; updatedAt?:number; lastAccessedAt?:number; lastOpenedAt?:number; proxyConfig?:any; }
export interface UserProfile { id:string; name:string; email:string; avatar?:string; provider:"google"|"email"; createdAt:number; lastLoginAt:number; }

export interface PresetItem {
  id?: string;
  preset_id: string;
  group_id: string;
  account_id: string;
  url?: string;
}

export interface Preset {
  id: string;
  name: string;
  items: PresetItem[];
  createdAt: number;
  updatedAt: number;
  /** Optional palette token (Phase H). Absent on legacy records — resolved via effective color. */
  color?: PresetColorToken;
}

export interface ProfileIdConflict {
  profileId: string;
  accountIds: string[];
  accountNames: string[];
}

export interface ProfileIsolationValidationResult {
  status: "SAFE" | "PROFILE_ID_CONFLICT";
  safe: boolean;
  conflicts: ProfileIdConflict[];
  totalAccounts: number;
  conflictingAccountsCount: number;
  conflictingAccountIds: string[];
}

interface JsonDbStructure {
  groups: Group[];
  accounts: Account[];
  presets: Preset[];
  currentUser?: UserProfile | null;
  multiViewOrder?: string[];
}

function escapeRegExp(value:string){ return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

export function deriveAccountNameSequence(groupName:string, accounts:Account[]):number {
  const pattern=new RegExp(`^${escapeRegExp(groupName.trim())}\\s+(\\d+)$`, "i");
  return accounts.reduce((max, account)=>{
    const match=String(account.name||"").trim().match(pattern);
    return match ? Math.max(max, Number(match[1])||0) : max;
  },0);
}

export function allocateGeneratedAccountName(group:Group, accounts:Account[]):{name:string;sequence:number} {
  const groupAccounts=accounts.filter(account=>account.groupId===group.id);
  let sequence=Math.max(Number(group.accountNameSequence)||0, deriveAccountNameSequence(group.name, groupAccounts));
  const names=new Set(accounts.map(account=>String(account.name||"").trim().toLowerCase()));
  let name="";
  do { sequence+=1; name=`${group.name.trim()} ${sequence}`; } while(names.has(name.toLowerCase()));
  return { name, sequence };
}

function initSqlite(): boolean {
  useSqlite = false;
  return false;
}

function getBackupJsonPath(): string {
  return path.join(getDatabaseDir(), "workspace-db.backup.json");
}

function validateAndParseDb(raw: string): JsonDbStructure {
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object") throw new Error("Invalid JSON structure");
  if (parsed.groups && !Array.isArray(parsed.groups)) throw new Error("Corrupted groups");
  if (parsed.accounts && !Array.isArray(parsed.accounts)) throw new Error("Corrupted accounts");
  if (parsed.presets && !Array.isArray(parsed.presets)) parsed.presets = [];
  if (Array.isArray(parsed.presets)) {
    for (const p of parsed.presets) {
      if (p && Array.isArray(p.items)) {
        for (let idx = 0; idx < p.items.length; idx++) {
          if (!p.items[idx].id) {
            p.items[idx].id = `psi_${p.items[idx].account_id || idx}_${idx}`;
          }
        }
      }
    }
  }

  const rawAccounts: Account[] = parsed.accounts || [];
  const legacyConflicts = detectProfileIdConflicts(rawAccounts);
  if (legacyConflicts.length > 0) {
    console.warn(`[store:legacy] Detected duplicate profileId conflict(s) in persisted workspace:`, JSON.stringify(legacyConflicts));
  }

  return {
    groups: parsed.groups || [],
    accounts: rawAccounts,
    presets: parsed.presets || [],
    currentUser: parsed.currentUser || null,
    multiViewOrder: Array.isArray(parsed.multiViewOrder) ? parsed.multiViewOrder.filter((x: any) => typeof x === "string") : []
  };
}

function ensureJsonDb(): JsonDbStructure {
  const p = getJsonPath();
  const backupPath = getBackupJsonPath();

  // 1. Try reading and parsing canonical workspace-db.json
  if (fs.existsSync(p)) {
    try {
      const raw = fs.readFileSync(p, "utf-8");
      if (raw.trim().length > 0) {
        const loaded = validateAndParseDb(raw);
        // Sync backup if valid and backup does not exist yet
        try {
          if (!fs.existsSync(backupPath)) {
            fs.copyFileSync(p, backupPath);
          }
        } catch {}
        return loaded;
      }
    } catch (parseErr: any) {
      console.error("[DB] workspace-db.json read/parse error:", parseErr.message);
      try {
        const backupPathCorrupt = p + ".corrupted." + Date.now();
        fs.copyFileSync(p, backupPathCorrupt);
        console.warn("[DB] Corrupted workspace backed up to", backupPathCorrupt);
      } catch {}
    }
  }

  // 2. If canonical failed or is missing, try recovering from workspace-db.backup.json
  if (fs.existsSync(backupPath)) {
    try {
      const backupRaw = fs.readFileSync(backupPath, "utf-8");
      if (backupRaw.trim().length > 0) {
        const recovered = validateAndParseDb(backupRaw);
        console.warn("[DB] Successfully recovered workspace database from backup:", backupPath);
        try {
          fs.copyFileSync(backupPath, p);
        } catch {}
        return recovered;
      }
    } catch (bErr: any) {
      console.error("[DB] Failed reading backup file:", bErr.message);
    }
  }

  // 3. Try recovering from any valid .corrupted archive (e.g. from fast restart/concurrency)
  try {
    const dbDir = getDatabaseDir();
    if (fs.existsSync(dbDir)) {
      const candidateFiles = fs.readdirSync(dbDir)
        .filter(f => f.startsWith("workspace-db.json.corrupted."))
        .sort((a, b) => b.localeCompare(a));

      for (const cf of candidateFiles) {
        const fullCand = path.join(dbDir, cf);
        try {
          const candRaw = fs.readFileSync(fullCand, "utf-8");
          if (candRaw.trim().length > 0) {
            const candDb = validateAndParseDb(candRaw);
            if (candDb.groups.length > 0 || candDb.accounts.length > 0) {
              console.warn(`[DB] Successfully recovered workspace database from archive: ${cf}`);
              try {
                fs.copyFileSync(fullCand, p);
                fs.copyFileSync(fullCand, backupPath);
              } catch {}
              return candDb;
            }
          }
        } catch {}
      }
    }
  } catch {}

  // 4. Truly fresh workspace (no database, no backup, no archive exists)
  const now = Date.now();
  const groups: Group[] = DEFAULT_GROUPS.map((g, i) => ({
    id: uid(),
    name: g.name,
    url: g.url,
    description: g.description,
    sort_order: i,
    createdAt: now + i,
    updatedAt: now + i
  }));
  const dbJson: JsonDbStructure = { groups, accounts: [] as Account[], presets: [] as Preset[], multiViewOrder: [] };
  try {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    saveJsonDb(dbJson);
  } catch {}
  return dbJson;
}

function saveJsonDb(dbJson: JsonDbStructure) {
  const p = getJsonPath();
  const backupPath = getBackupJsonPath();
  const dir = path.dirname(p);
  fs.mkdirSync(dir, { recursive: true });

  const content = JSON.stringify(dbJson, null, 2);
  const tmp = p + ".tmp." + process.pid + "." + Date.now();

  try {
    fs.writeFileSync(tmp, content, "utf-8");
    let replaced = false;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmp, p);
        replaced = true;
        break;
      } catch {
        if (attempt === 4) {
          fs.copyFileSync(tmp, p);
          try { fs.unlinkSync(tmp); } catch {}
          replaced = true;
        } else {
          const end = Date.now() + 15;
          while (Date.now() < end) {}
        }
      }
    }
    if (replaced) {
      try {
        fs.copyFileSync(p, backupPath);
      } catch {}
    }
  } catch (err: any) {
    console.error("[DB] Failed saving workspace-db:", err.message);
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
  }
}

function ensureDb(){
  ensureJsonDb();
}
function profilePathFor(pid:string){ return path.join(getProfilesRoot(), pid); }

export function detectProfileIdConflicts(accounts: Array<{ id: string; name?: string; profileId?: string; profile_id?: string }>): ProfileIdConflict[] {
  const map = new Map<string, { accountIds: string[]; accountNames: string[] }>();
  for (const a of accounts) {
    const pid = String(a.profileId || a.profile_id || "").trim();
    if (!pid) continue;
    let entry = map.get(pid);
    if (!entry) {
      entry = { accountIds: [], accountNames: [] };
      map.set(pid, entry);
    }
    entry.accountIds.push(a.id);
    entry.accountNames.push(a.name || a.id);
  }

  const conflicts: ProfileIdConflict[] = [];
  for (const [profileId, entry] of map.entries()) {
    if (entry.accountIds.length > 1) {
      conflicts.push({
        profileId,
        accountIds: entry.accountIds,
        accountNames: entry.accountNames,
      });
    }
  }
  return conflicts;
}

export function validateAccountProfileIsolation(accounts?: Account[]): ProfileIsolationValidationResult {
  const targetAccounts = accounts ?? store.getAccounts();
  const conflicts = detectProfileIdConflicts(targetAccounts);
  const conflictingAccountIdsSet = new Set<string>();
  for (const c of conflicts) {
    for (const id of c.accountIds) {
      conflictingAccountIdsSet.add(id);
    }
  }

  const isSafe = conflicts.length === 0;
  return {
    status: isSafe ? "SAFE" : "PROFILE_ID_CONFLICT",
    safe: isSafe,
    conflicts,
    totalAccounts: targetAccounts.length,
    conflictingAccountsCount: conflictingAccountIdsSet.size,
    conflictingAccountIds: Array.from(conflictingAccountIdsSet),
  };
}

export function ensureUniqueProfileId(accounts: Account[], candidateProfileId: string, excludeAccountId?: string): void {
  if (!candidateProfileId || !String(candidateProfileId).trim()) {
    throw new Error("profileId is required");
  }
  const trimmed = candidateProfileId.trim();
  const duplicate = accounts.find(a => a.profileId === trimmed && (!excludeAccountId || a.id !== excludeAccountId));
  if (duplicate) {
    const err: any = new Error(`DUPLICATE_PROFILE_ID: profileId "${trimmed}" is already used by Account "${duplicate.name}" (${duplicate.id}). Each Account must have a unique profileId.`);
    err.code = "DUPLICATE_PROFILE_ID";
    err.conflicts = [{
      profileId: trimmed,
      accountIds: [duplicate.id],
      accountNames: [duplicate.name],
    }];
    throw err;
  }
}

/** Recompute profile_path from profileId — ensures portability after folder move */
function normalizeAccount(a: any): Account {
  if (a && a.profileId) {
    const correct = profilePathFor(a.profileId);
    if (!a.profile_path || path.resolve(a.profile_path) !== path.resolve(correct)) {
      a.profile_path = correct;
    }
  }
  return a as Account;
}

// Public API
export const store = {
  getGroups(): Group[]{
    ensureDb();
    const j=ensureJsonDb();
    let changed=false;
    for(const group of j.groups){
      if(!Number.isInteger(group.accountNameSequence) || Number(group.accountNameSequence)<0){
        group.accountNameSequence=deriveAccountNameSequence(group.name,j.accounts.filter(account=>account.groupId===group.id));
        changed=true;
      }
    }
    if(changed) saveJsonDb(j);
    return [...j.groups].sort((a,b)=>a.sort_order-b.sort_order);
  },
  getGroup(id:string): Group | null {
    ensureDb();
    const j=ensureJsonDb();
    return j.groups.find(g=>g.id===id) || null;
  },
  getAccounts(): Account[]{
    ensureDb();
    return ensureJsonDb().accounts.map(normalizeAccount);
  },
  getAccount(id:string): Account | null {
    ensureDb();
    const j=ensureJsonDb();
    const a = j.accounts.find(x=>x.id===id);
    return a ? normalizeAccount(a) : null;
  },
  getAccountsByGroup(groupId:string){
    ensureDb();
    return ensureJsonDb().accounts.filter(a=>a.groupId===groupId).map(normalizeAccount);
  },
  addGroup(g:Group, options?: { maxGroups?: number | null }){
    ensureDb();
    const j=ensureJsonDb(); 
    if (options?.maxGroups !== undefined && options?.maxGroups !== null) {
      if (j.groups.length >= options.maxGroups) {
        const err: any = new Error("Group limit reached.");
        err.code = "ENTITLEMENT_LIMIT_REACHED";
        throw err;
      }
    }
    if(!Number.isInteger(g.accountNameSequence) || Number(g.accountNameSequence)<0) g.accountNameSequence=0;
    j.groups.push(g); 
    saveJsonDb(j);
    return g;
  },
  updateGroup(id:string,patch:Partial<Group>){
    ensureDb();
    const j=ensureJsonDb(); 
    const i=j.groups.findIndex(x=>x.id===id); 
    if(i===-1) throw new Error("Group not found"); 
    j.groups[i]={...j.groups[i],...patch,updatedAt:Date.now()} as Group; 
    saveJsonDb(j); 
    return j.groups[i];
  },
  reorderGroups(orderedIds:string[]){
    ensureDb();
    const j=ensureJsonDb();
    const map=new Map(j.groups.map(g=>[g.id,g]));
    j.groups=orderedIds.map((id,idx)=>{ 
      const g=map.get(id); 
      if(!g) throw new Error("Group not found "+id); 
      return {...g, sort_order:idx}; 
    });
    saveJsonDb(j);
  },
  deleteGroup(id:string){
    ensureDb();
    const j=ensureJsonDb(); 
    // Collect child account IDs
    const childAccounts = j.accounts.filter(a=>a.groupId===id);
    const childAccountIds = new Set(childAccounts.map(a=>a.id));

    // Remove group and its child accounts
    j.groups=j.groups.filter(g=>g.id!==id); 
    j.accounts=j.accounts.filter(a=>a.groupId!==id); 

    // Clean preset items referencing this group or its child accounts
    const now = Date.now();
    if(j.presets && Array.isArray(j.presets)){
      j.presets.forEach(p => {
        const initialCount = p.items.length;
        p.items = p.items.filter(item => item.group_id !== id && !childAccountIds.has(item.account_id));
        if (p.items.length !== initialCount) {
          p.updatedAt = now;
        }
      });
    }

    saveJsonDb(j);
    return { deletedGroupId: id, deletedAccountsCount: childAccounts.length };
  },
  addAccount(a:Account, options?: { maxAccounts?: number | null }){
    ensureDb();
    const j=ensureJsonDb(); 
    if (options?.maxAccounts !== undefined && options?.maxAccounts !== null) {
      if (j.accounts.length >= options.maxAccounts) {
        const err: any = new Error("Account limit reached.");
        err.code = "ENTITLEMENT_LIMIT_REACHED";
        throw err;
      }
    }
    const group=j.groups.find(g=>g.id===a.groupId);
    if(!String(a.name||"").trim()){
      if(!group) throw new Error("Group not found");
      const generated=allocateGeneratedAccountName(group,j.accounts);
      a.name=generated.name;
      group.accountNameSequence=generated.sequence;
      group.updatedAt=Date.now();
    } else if(group && !Number.isInteger(group.accountNameSequence)) {
      group.accountNameSequence=deriveAccountNameSequence(group.name,j.accounts.filter(account=>account.groupId===group.id));
    }
    if(!a.profileId || !String(a.profileId).trim()) throw new Error("profileId is required");
    ensureUniqueProfileId(j.accounts, a.profileId);
    if(!a.profile_path) a.profile_path=profilePathFor(a.profileId);
    if(!a.status) a.status="profile_available";
    j.accounts.push(a as Account); 
    saveJsonDb(j);
    try{ fs.mkdirSync(a.profile_path!,{recursive:true}); }catch{}
    return a;
  },
  updateAccount(id:string,patch:Partial<Account>){
    ensureDb();
    const j=ensureJsonDb(); 
    const i=j.accounts.findIndex(x=>x.id===id); 
    if(i===-1) throw new Error("Account not found"); 
    if(patch.profileId){
      ensureUniqueProfileId(j.accounts, patch.profileId, id);
    }
    j.accounts[i]={...j.accounts[i],...patch, updatedAt:Date.now()} as Account; 
    saveJsonDb(j); 
    return j.accounts[i];
  },
  deleteAccount(id:string){
    ensureDb();
    const j=ensureJsonDb(); 
    j.accounts=j.accounts.filter(a=>a.id!==id); 

    // Clean all preset items referencing this account
    const now = Date.now();
    if(j.presets && Array.isArray(j.presets)){
      j.presets.forEach(p => {
        const initialCount = p.items.length;
        p.items = p.items.filter(item => item.account_id !== id);
        if (p.items.length !== initialCount) {
          p.updatedAt = now;
        }
      });
    }

    saveJsonDb(j);
  },
  setLastOpened(id:string){
    pendingLastOpened.set(id, Date.now());
    scheduleWorkspaceSaveFlush();
  },
  /** Phase P: synchronously persist coalesced timestamps (quit/close/export boundaries). */
  flushWorkspaceSave(): boolean {
    return flushWorkspaceSave();
  },

  // ==========================================
  // PRESET MANAGEMENT (PHASE 8.5)
  // ==========================================
  getPresets(): Preset[] {
    ensureDb();
    const j = ensureJsonDb();
    return [...(j.presets || [])].sort((a,b)=> b.updatedAt - a.updatedAt);
  },

  getPreset(id: string): Preset | null {
    ensureDb();
    const j = ensureJsonDb();
    return j.presets.find(p => p.id === id) || null;
  },

  createPreset(name: string, items: { id?: string; groupId: string; accountId: string; url?: string }[] = [], options?: { maxPresets?: number | null; color?: unknown }): Preset {
    ensureDb();
    const trimmedName = (name || "").trim();
    if (!trimmedName) throw new Error("Preset name cannot be empty");
    // Phase H8: allowlist validation — invalid colors are rejected, never persisted.
    let color: PresetColorToken | undefined;
    if (options?.color !== undefined) color = assertPresetColor(options.color);

    const j = ensureJsonDb();
    if (options?.maxPresets !== undefined && options?.maxPresets !== null) {
      if ((j.presets || []).length >= options.maxPresets) {
        const err: any = new Error("Preset limit reached.");
        err.code = "ENTITLEMENT_LIMIT_REACHED";
        throw err;
      }
    }
    const now = Date.now();
    const presetId = `pst_${uid()}`;

    // Validate membership integrity: account must exist and belong to the referenced group
    const validItems: PresetItem[] = [];
    const seen = new Set<string>();

    for (const item of items) {
      const group = j.groups.find(g => g.id === item.groupId);
      if (!group) throw new Error(`Group ${item.groupId} not found`);

      const account = j.accounts.find(a => a.id === item.accountId);
      if (!account) throw new Error(`Account ${item.accountId} not found`);

      if (account.groupId !== item.groupId) {
        throw new Error(`Account ${account.name} does not belong to group ${group.name}`);
      }

      // If item has a specific id (e.g. from open tab instances), preserve each instance.
      // If item.id is omitted, deduplicate identical (groupId, accountId, url) tuples.
      const key = item.id || (item.url ? `${presetId}:${item.groupId}:${item.accountId}:${item.url}` : `${presetId}:${item.groupId}:${item.accountId}`);
      if (!seen.has(key)) {
        seen.add(key);
        validItems.push({
          id: item.id || `psi_${uid()}`,
          preset_id: presetId,
          group_id: item.groupId,
          account_id: item.accountId,
          url: item.url ? String(item.url) : undefined,
        });
      }
    }

    const preset: Preset = {
      id: presetId,
      name: trimmedName,
      items: validItems,
      createdAt: now,
      updatedAt: now,
      ...(color ? { color } : {}),
    };

    if (!j.presets) j.presets = [];
    j.presets.push(preset);
    saveJsonDb(j);
    return preset;
  },

  updatePreset(id: string, patch: { name?: string; items?: { id?: string; groupId: string; accountId: string; url?: string }[]; color?: unknown }): Preset {
    ensureDb();
    const j = ensureJsonDb();
    const i = j.presets.findIndex(p => p.id === id);
    if (i === -1) throw new Error("Preset not found");

    const preset = j.presets[i];
    const now = Date.now();

    if (patch.name !== undefined) {
      const trimmed = patch.name.trim();
      if (!trimmed) throw new Error("Preset name cannot be empty");
      preset.name = trimmed;
    }

    if (patch.color !== undefined) {
      preset.color = assertPresetColor(patch.color);
    }

    if (patch.items !== undefined) {
      const validItems: PresetItem[] = [];
      const seen = new Set<string>();

      for (const item of patch.items) {
        const group = j.groups.find(g => g.id === item.groupId);
        if (!group) throw new Error(`Group ${item.groupId} not found`);

        const account = j.accounts.find(a => a.id === item.accountId);
        if (!account) throw new Error(`Account ${item.accountId} not found`);

        if (account.groupId !== item.groupId) {
          throw new Error(`Account ${account.name} does not belong to group ${group.name}`);
        }

        const key = item.id || (item.url ? `${id}:${item.groupId}:${item.accountId}:${item.url}` : `${id}:${item.groupId}:${item.accountId}`);
        if (!seen.has(key)) {
          seen.add(key);
          validItems.push({
            id: item.id || `psi_${uid()}`,
            preset_id: id,
            group_id: item.groupId,
            account_id: item.accountId,
            url: item.url ? String(item.url) : undefined,
          });
        }
      }
      preset.items = validItems;
    }

    preset.updatedAt = now;
    saveJsonDb(j);
    return preset;
  },

  deletePreset(id: string): boolean {
    ensureDb();
    const j = ensureJsonDb();
    const initialLen = j.presets.length;
    j.presets = j.presets.filter(p => p.id !== id);
    saveJsonDb(j);
    return j.presets.length < initialLen;
  },

  addAccountsToPreset(presetId: string, items: { id?: string; groupId: string; accountId: string; url?: string }[]): Preset {
    ensureDb();
    const j = ensureJsonDb();
    const preset = j.presets.find(p => p.id === presetId);
    if (!preset) throw new Error("Preset not found");

    const seen = new Set(preset.items.map(it => it.id || (it.url ? `${it.group_id}:${it.account_id}:${it.url}` : `${it.group_id}:${it.account_id}`)));

    for (const item of items) {
      const group = j.groups.find(g => g.id === item.groupId);
      if (!group) throw new Error(`Group ${item.groupId} not found`);

      const account = j.accounts.find(a => a.id === item.accountId);
      if (!account) throw new Error(`Account ${item.accountId} not found`);

      if (account.groupId !== item.groupId) {
        throw new Error(`Account ${account.name} does not belong to group ${group.name}`);
      }

      const key = item.id || (item.url ? `${item.groupId}:${item.accountId}:${item.url}` : `${item.groupId}:${item.accountId}`);
      if (!seen.has(key)) {
        seen.add(key);
        preset.items.push({
          id: item.id || `psi_${uid()}`,
          preset_id: presetId,
          group_id: item.groupId,
          account_id: item.accountId,
          url: item.url ? String(item.url) : undefined,
        });
      }
    }

    preset.updatedAt = Date.now();
    saveJsonDb(j);
    return preset;
  },

  removeAccountFromPreset(presetId: string, itemIdOrAccountId: string): Preset {
    ensureDb();
    const j = ensureJsonDb();
    const preset = j.presets.find(p => p.id === presetId);
    if (!preset) throw new Error("Preset not found");

    const hasItemIdMatch = preset.items.some(it => it.id === itemIdOrAccountId);
    if (hasItemIdMatch) {
      preset.items = preset.items.filter(it => it.id !== itemIdOrAccountId);
    } else {
      preset.items = preset.items.filter(it => it.account_id !== itemIdOrAccountId);
    }
    preset.updatedAt = Date.now();
    saveJsonDb(j);
    return preset;
  },

  // ==========================================
  // BULK OPERATIONS (PHASE 8.5)
  // ==========================================
  bulkDeleteAccounts(accountIds: string[]): { deletedCount: number; affectedPresets: string[]; failedIds: string[] } {
    ensureDb();
    const j = ensureJsonDb();
    const idSet = new Set(accountIds);
    const initialCount = j.accounts.length;

    j.accounts = j.accounts.filter(a => !idSet.has(a.id));
    const deletedCount = initialCount - j.accounts.length;

    // Clean preset items referencing any of these accounts
    const now = Date.now();
    const affectedPresetNames: Set<string> = new Set();

    if (j.presets && Array.isArray(j.presets)) {
      j.presets.forEach(p => {
        const prevLen = p.items.length;
        p.items = p.items.filter(item => !idSet.has(item.account_id));
        if (p.items.length !== prevLen) {
          p.updatedAt = now;
          affectedPresetNames.add(p.name);
        }
      });
    }

    saveJsonDb(j);
    return {
      deletedCount,
      affectedPresets: Array.from(affectedPresetNames),
      failedIds: [],
    };
  },

  bulkArchiveAccounts(accountIds: string[]): { archivedCount: number; failedIds: string[] } {
    ensureDb();
    const j = ensureJsonDb();
    const idSet = new Set(accountIds);
    let archivedCount = 0;

    j.accounts.forEach(a => {
      if (idSet.has(a.id)) {
        a.status = "archived";
        a.updatedAt = Date.now();
        archivedCount++;
      }
    });

    saveJsonDb(j);
    return { archivedCount, failedIds: [] };
  },

  bulkDeleteGroups(groupIds: string[]): { deletedGroupsCount: number; deletedAccountsCount: number; affectedPresets: string[]; failedIds: string[] } {
    ensureDb();
    const j = ensureJsonDb();
    const gidSet = new Set(groupIds);

    const childAccounts = j.accounts.filter(a => gidSet.has(a.groupId));
    const childAccountIds = new Set(childAccounts.map(a => a.id));

    const initialGroups = j.groups.length;
    j.groups = j.groups.filter(g => !gidSet.has(g.id));
    const deletedGroupsCount = initialGroups - j.groups.length;

    j.accounts = j.accounts.filter(a => !gidSet.has(a.groupId));
    const deletedAccountsCount = childAccounts.length;

    // Clean preset items referencing deleted groups or child accounts
    const now = Date.now();
    const affectedPresetNames: Set<string> = new Set();

    if (j.presets && Array.isArray(j.presets)) {
      j.presets.forEach(p => {
        const prevLen = p.items.length;
        p.items = p.items.filter(item => !gidSet.has(item.group_id) && !childAccountIds.has(item.account_id));
        if (p.items.length !== prevLen) {
          p.updatedAt = now;
          affectedPresetNames.add(p.name);
        }
      });
    }

    saveJsonDb(j);
    return {
      deletedGroupsCount,
      deletedAccountsCount,
      affectedPresets: Array.from(affectedPresetNames),
      failedIds: [],
    };
  },

  bulkArchiveGroups(groupIds: string[]): { archivedCount: number; failedIds: string[] } {
    ensureDb();
    const j = ensureJsonDb();
    const gidSet = new Set(groupIds);
    let archivedCount = 0;

    j.groups.forEach(g => {
      if (gidSet.has(g.id)) {
        g.status = "archived";
        g.updatedAt = Date.now();
        archivedCount++;
      }
    });

    // Also archive child accounts
    j.accounts.forEach(a => {
      if (gidSet.has(a.groupId)) {
        a.status = "archived";
        a.updatedAt = Date.now();
      }
    });

    saveJsonDb(j);
    return { archivedCount, failedIds: [] };
  },

  exportDB(){
    ensureDb();
    const j = ensureJsonDb();
    return { groups: j.groups, accounts: j.accounts, presets: j.presets || [] };
  },
  importDB(data:any){
    ensureDb();
    if(!data.groups||!data.accounts) throw new Error("Invalid import");

    // 1. Transactional check: Reject internal duplicates within imported accounts
    const internalConflicts = detectProfileIdConflicts(data.accounts);
    if (internalConflicts.length > 0) {
      const summary = internalConflicts.map(c =>
        `profileId "${c.profileId}" shared by accounts [${c.accountNames.map((n, i) => `${n} (${c.accountIds[i]})`).join(", ")}]`
      ).join("; ");
      const err: any = new Error(`DUPLICATE_PROFILE_ID: Import rejected before commit. Imported data contains internal duplicate profileId(s): ${summary}. Active workspace remains unchanged.`);
      err.code = "DUPLICATE_PROFILE_ID";
      err.conflicts = internalConflicts;
      throw err;
    }

    // 2. Transactional check: Reject conflicts against active workspace accounts of different identity
    const currentAccounts = ensureJsonDb().accounts;
    const existingMap = new Map<string, Account>();
    for (const a of currentAccounts) {
      if (a.profileId) existingMap.set(a.profileId, a);
    }
    const externalConflicts: ProfileIdConflict[] = [];
    for (const imp of data.accounts as any[]) {
      const pid = imp.profileId || imp.profile_id;
      if (pid && existingMap.has(pid)) {
        const existing = existingMap.get(pid)!;
        if (existing.id !== imp.id) {
          externalConflicts.push({
            profileId: pid,
            accountIds: [existing.id, imp.id],
            accountNames: [existing.name, imp.name || imp.id],
          });
        }
      }
    }
    if (externalConflicts.length > 0) {
      const summary = externalConflicts.map(c =>
        `profileId "${c.profileId}" conflicts between active account "${c.accountNames[0]}" (${c.accountIds[0]}) and imported account "${c.accountNames[1]}" (${c.accountIds[1]})`
      ).join("; ");
      const err: any = new Error(`DUPLICATE_PROFILE_ID: Import rejected before commit. Imported data conflicts with active workspace: ${summary}. Active workspace remains unchanged.`);
      err.code = "DUPLICATE_PROFILE_ID";
      err.conflicts = externalConflicts;
      throw err;
    }

    // 3. Commit only after verifying 100% uniqueness — preserve imported profileIds without automatic rewrite
    const norm={ 
      groups: data.groups.map((g:any,i:number)=> ({ sort_order:g.sort_order??i, updatedAt:g.updatedAt??g.createdAt, ...g })), 
      accounts: (data.accounts as any[]).map(a => {
        const pid = a.profileId || a.profile_id;
        return {
          ...a,
          profileId: pid,
          profile_path: a.profile_path || profilePathFor(pid),
        };
      }),
      presets: data.presets || [],
      multiViewOrder: Array.isArray(data.multiViewOrder) ? data.multiViewOrder : []
    };
    saveJsonDb(norm as any);
    return norm;
  },
  validateProfileIsolation(accounts?: Account[]): ProfileIsolationValidationResult {
    ensureDb();
    return validateAccountProfileIsolation(accounts);
  },
  getProfileConflicts(accounts?: Account[]): ProfileIdConflict[] {
    ensureDb();
    const accountsToCheck = accounts || ensureJsonDb().accounts;
    return detectProfileIdConflicts(accountsToCheck);
  },
  getPath(){
    ensureDb();
    return getJsonPath();
  },
  getProfilePath(profileId:string){ ensureDb(); return profilePathFor(profileId); },
  isSqlite(){ ensureDb(); return useSqlite; },
  getCurrentUser(): UserProfile | null {
    ensureDb();
    const j = ensureJsonDb();
    return j.currentUser || null;
  },
  setCurrentUser(user: UserProfile | null): UserProfile | null {
    ensureDb();
    const j = ensureJsonDb();
    j.currentUser = user;
    saveJsonDb(j as any);
    return j.currentUser || null;
  },
  logout(): boolean {
    ensureDb();
    const j = ensureJsonDb();
    j.currentUser = null;
    saveJsonDb(j as any);
    return true;
  },
  getResourceEntitlementState(limits?: EntitlementLimits | null) {
    ensureDb();
    const j = ensureJsonDb();
    return evaluateResourceEntitlement(j.groups, j.accounts, j.presets || [], limits);
  },
  getMultiViewOrder(): string[] {
    ensureDb();
    const j = ensureJsonDb();
    return Array.isArray(j.multiViewOrder) ? j.multiViewOrder : [];
  },
  setMultiViewOrder(order: string[]): boolean {
    if (!Array.isArray(order)) return false;
    ensureDb();
    const j = ensureJsonDb();
    j.multiViewOrder = order.filter(x => typeof x === "string");
    saveJsonDb(j as any);
    return true;
  }
};
