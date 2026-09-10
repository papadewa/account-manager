import type { Group, Account, Preset, PresetItem } from "../types";
const KEY="workspace_db_fallback";
function load():{groups:Group[],accounts:Account[],presets:Preset[]}{
  try{ const r=localStorage.getItem(KEY); if(r) return { presets: [], ...JSON.parse(r) };}catch{}
  return {groups:[],accounts:[],presets:[]};
}
function save(d:any){ localStorage.setItem(KEY, JSON.stringify(d)); }

export const fallbackStore={
  async getGroups(){ return load().groups; },
  async getAccounts(){ return load().accounts; },
  async addGroup(g:Group){ const d=load(); d.groups.push(g); save(d); return g; },
  async updateGroup(id:string,patch:Partial<Group>){ const d=load(); const i=d.groups.findIndex(x=>x.id===id); if(i!==-1) d.groups[i]={...d.groups[i],...patch}; save(d); return d.groups[i]; },
  async deleteGroup(id:string){ 
    const d=load(); 
    const childAccounts = d.accounts.filter(a=>a.groupId===id);
    const childIds = new Set(childAccounts.map(a=>a.id));
    d.groups=d.groups.filter(g=>g.id!==id); 
    d.accounts=d.accounts.filter(a=>a.groupId!==id);
    if(d.presets){
      d.presets.forEach(p => {
        p.items = p.items.filter(item => item.group_id !== id && !childIds.has(item.account_id));
      });
    }
    save(d); 
  },
  async addAccount(a:Account){ const d=load(); d.accounts.push(a); save(d); return a; },
  async updateAccount(id:string,patch:Partial<Account>){ const d=load(); const i=d.accounts.findIndex(x=>x.id===id); if(i!==-1) d.accounts[i]={...d.accounts[i],...patch}; save(d); return d.accounts[i]; },
  async deleteAccount(id:string){ 
    const d=load(); 
    d.accounts=d.accounts.filter(a=>a.id!==id); 
    if(d.presets){
      d.presets.forEach(p => {
        p.items = p.items.filter(item => item.account_id !== id);
      });
    }
    save(d); 
  },
  async launchAccount(){ alert("Isolated browser sessions require the desktop app (Electron).\n\nRun: npm run dev in the Electron project.\nWeb preview cannot isolate cookies/storage."); return {success:false}; },
  async clearAccountData(){ return {success:true}; },
  async exportDB(){ return load(); },
  async importDB(data:any){ save(data); return data; },

  // Presets (Phase 8.5)
  async presetList(): Promise<Preset[]> { return load().presets || []; },
  async presetGet(id: string): Promise<Preset | null> { return (load().presets || []).find(p=>p.id===id) || null; },
  async presetCreate(name: string, items: { id?: string; groupId: string; accountId: string; url?: string }[] = [], color?: string): Promise<Preset> {
    const d = load();
    const pid = "pst_" + Math.random().toString(36).slice(2, 10);
    const validItems: PresetItem[] = [];
    const seen = new Set<string>();
    let idx = 0;
    for (const it of items) {
      const g = d.groups.find(x => x.id === it.groupId);
      const a = d.accounts.find(x => x.id === it.accountId);
      if (!g || !a || a.groupId !== it.groupId) continue;
      const key = it.id || (it.url ? `${pid}:${it.groupId}:${it.accountId}:${it.url}` : `${pid}:${it.groupId}:${it.accountId}`);
      if (seen.has(key)) continue;
      seen.add(key);
      const itemId = it.id || `psi_${it.accountId}_${Date.now()}_${idx++}`;
      validItems.push({ id: itemId, preset_id: pid, group_id: it.groupId, account_id: it.accountId, url: it.url });
    }
    const preset: Preset = { id: pid, name: name.trim(), items: validItems, createdAt: Date.now(), updatedAt: Date.now(), ...(color ? { color: color as Preset["color"] } : {}) };
    d.presets = d.presets || [];
    d.presets.push(preset);
    save(d);
    return preset;
  },
  async presetUpdate(id: string, patch: { name?: string; items?: { id?: string; groupId: string; accountId: string; url?: string }[]; color?: string }): Promise<Preset> {
    const d = load();
    const idx = (d.presets || []).findIndex(p => p.id === id);
    if (idx === -1) throw new Error("Preset not found");
    const p = d.presets[idx];
    if (patch.name !== undefined) p.name = patch.name.trim();
    if (patch.color !== undefined) p.color = patch.color as Preset["color"];
    if (patch.items !== undefined) {
      const validItems: PresetItem[] = [];
      const seen = new Set<string>();
      let itemIdx = 0;
      for (const it of patch.items) {
        const g = d.groups.find(x => x.id === it.groupId);
        const a = d.accounts.find(x => x.id === it.accountId);
        if (!g || !a || a.groupId !== it.groupId) continue;
        const key = it.id || (it.url ? `${id}:${it.groupId}:${it.accountId}:${it.url}` : `${id}:${it.groupId}:${it.accountId}`);
        if (seen.has(key)) continue;
        seen.add(key);
        const itemId = it.id || `psi_${it.accountId}_${Date.now()}_${itemIdx++}`;
        validItems.push({ id: itemId, preset_id: id, group_id: it.groupId, account_id: it.accountId, url: it.url });
      }
      p.items = validItems;
    }
    p.updatedAt = Date.now();
    save(d);
    return p;
  },
  async presetDelete(id: string): Promise<boolean> {
    const d = load();
    d.presets = (d.presets || []).filter(p => p.id !== id);
    save(d);
    return true;
  },
  async presetAddItems(presetId: string, items: { id?: string; groupId: string; accountId: string; url?: string }[]): Promise<Preset> {
    const d = load();
    const p = (d.presets || []).find(x => x.id === presetId);
    if (!p) throw new Error("Preset not found");
    const seen = new Set(p.items.map(it => it.id || (it.url ? `${it.preset_id}:${it.group_id}:${it.account_id}:${it.url}` : `${it.preset_id}:${it.group_id}:${it.account_id}`)));
    let idx = 0;
    for (const it of items) {
      const g = d.groups.find(x => x.id === it.groupId);
      const a = d.accounts.find(x => x.id === it.accountId);
      if (!g || !a || a.groupId !== it.groupId) continue;
      const key = it.id || (it.url ? `${presetId}:${it.groupId}:${it.accountId}:${it.url}` : `${presetId}:${it.groupId}:${it.accountId}`);
      if (!seen.has(key)) {
        seen.add(key);
        const itemId = it.id || `psi_${it.accountId}_${Date.now()}_${idx++}`;
        p.items.push({ id: itemId, preset_id: presetId, group_id: it.groupId, account_id: it.accountId, url: it.url });
      }
    }
    p.updatedAt = Date.now();
    save(d);
    return p;
  },
  async presetRemoveItem(presetId: string, itemIdOrAccountId: string): Promise<Preset> {
    const d = load();
    const p = (d.presets || []).find(x => x.id === presetId);
    if (!p) throw new Error("Preset not found");
    const hasMatchById = p.items.some(it => it.id === itemIdOrAccountId);
    if (hasMatchById) {
      p.items = p.items.filter(it => it.id !== itemIdOrAccountId);
    } else {
      p.items = p.items.filter(it => it.account_id !== itemIdOrAccountId);
    }
    p.updatedAt = Date.now();
    save(d);
    return p;
  },
  async presetOpen(_presetId: string): Promise<{ openedCount: number }> {
    alert("Preset Tab Launching requires the desktop app (Electron).");
    return { openedCount: 0 };
  },

  // Bulk Operations (Phase 8.5)
  async bulkDeleteAccounts(accountIds: string[]): Promise<{ deletedCount: number; affectedPresets: string[]; failedIds: string[] }> {
    const d = load();
    const idSet = new Set(accountIds);
    const prev = d.accounts.length;
    d.accounts = d.accounts.filter(a => !idSet.has(a.id));
    const deletedCount = prev - d.accounts.length;
    const affected: Set<string> = new Set();
    if (d.presets) {
      d.presets.forEach(p => {
        const len = p.items.length;
        p.items = p.items.filter(it => !idSet.has(it.account_id));
        if (p.items.length !== len) affected.add(p.name);
      });
    }
    save(d);
    return { deletedCount, affectedPresets: Array.from(affected), failedIds: [] };
  },
  async bulkArchiveAccounts(accountIds: string[]): Promise<{ archivedCount: number; failedIds: string[] }> {
    const d = load();
    const idSet = new Set(accountIds);
    let count = 0;
    d.accounts.forEach(a => { if (idSet.has(a.id)) { a.status = "archived"; count++; } });
    save(d);
    return { archivedCount: count, failedIds: [] };
  },
  async bulkDeleteGroups(groupIds: string[]): Promise<{ deletedGroupsCount: number; deletedAccountsCount: number; affectedPresets: string[]; failedIds: string[] }> {
    const d = load();
    const idSet = new Set(groupIds);
    const prevG = d.groups.length;
    const childs = d.accounts.filter(a => idSet.has(a.groupId));
    const childIds = new Set(childs.map(a => a.id));
    d.groups = d.groups.filter(g => !idSet.has(g.id));
    d.accounts = d.accounts.filter(a => !idSet.has(a.groupId));
    const affected: Set<string> = new Set();
    if (d.presets) {
      d.presets.forEach(p => {
        const len = p.items.length;
        p.items = p.items.filter(it => !idSet.has(it.group_id) && !childIds.has(it.account_id));
        if (p.items.length !== len) affected.add(p.name);
      });
    }
    save(d);
    return { deletedGroupsCount: prevG - d.groups.length, deletedAccountsCount: childs.length, affectedPresets: Array.from(affected), failedIds: [] };
  },
  async bulkArchiveGroups(groupIds: string[]): Promise<{ archivedCount: number; failedIds: string[] }> {
    const d = load();
    const idSet = new Set(groupIds);
    let count = 0;
    d.groups.forEach(g => { if (idSet.has(g.id)) { g.status = "archived"; count++; } });
    d.accounts.forEach(a => { if (idSet.has(a.groupId)) { a.status = "archived"; } });
    save(d);
    return { archivedCount: count, failedIds: [] };
  },
  async bulkClearSessions(_accountIds: string[]): Promise<{ clearedCount: number; failedIds: string[] }> {
    return { clearedCount: _accountIds.length, failedIds: [] };
  },
  async bulkDeleteProfiles(_profileIds: string[]): Promise<{ deletedCount: number; failedIds: string[] }> {
    return { deletedCount: _profileIds.length, failedIds: [] };
  },

  async authGetUser(){
    try{ const r=localStorage.getItem("workspace_current_user"); if(r) return JSON.parse(r); }catch{}
    return null;
  },
  async authLoginGoogle(data?:any){
    const user = {
      id: "usr_" + Math.random().toString(36).slice(2,8),
      name: data?.name || "Google User",
      email: data?.email || "workspace.user@gmail.com",
      avatar: data?.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(data?.email||"google")}`,
      provider: "google",
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };
    try{ localStorage.setItem("workspace_current_user", JSON.stringify(user)); }catch{}
    return user;
  },
  async authLoginEmail(data:any){
    const user = {
      id: "usr_" + Math.random().toString(36).slice(2,8),
      name: data.name || data.email.split("@")[0],
      email: data.email,
      avatar: `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(data.email)}`,
      provider: "email",
      createdAt: Date.now(),
      lastLoginAt: Date.now(),
    };
    try{ localStorage.setItem("workspace_current_user", JSON.stringify(user)); }catch{}
    return user;
  },
  async authLogout(){
    try{ localStorage.removeItem("workspace_current_user"); }catch{}
    return { success: true };
  }
};
