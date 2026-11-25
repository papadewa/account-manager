import type { Group, Account } from "../types";
import { timeAgo, groupColor } from "../lib/utils";
import { Play, Pencil, Trash2, Eraser, ShieldCheck, Users } from "lucide-react";

export function AccountGrid({ groups, accounts, selectedGroupId, search, onLaunch, onEdit, onDelete, onClear }:{
  groups: Group[]; accounts: Account[]; selectedGroupId: string|null; search:string;
  onLaunch:(a:Account)=>void; onEdit:(a:Account)=>void; onDelete:(id:string)=>void; onClear:(a:Account)=>void;
}){
  let list = selectedGroupId ? accounts.filter(a=>a.groupId===selectedGroupId) : accounts;
  if(search.trim()){
    const q=search.toLowerCase();
    list=list.filter(a=> a.name.toLowerCase().includes(q) || (a.notes||"").toLowerCase().includes(q) || (groups.find(g=>g.id===a.groupId)?.name.toLowerCase().includes(q)));
  }
  const getGroup=(gid:string)=> groups.find(g=>g.id===gid);
  if(list.length===0) return (
    <div className="flex-1 flex items-center justify-center p-12 text-center">
      <div>
        <div className="w-16 h-16 rounded-2xl bg-surface-2 border border-border mx-auto flex items-center justify-center text-accent">
          <Users size={32} />
        </div>
        <div className="mt-3 font-semibold text-text-primary text-base">No accounts found</div>
        <div className="text-sm text-text-muted mt-1 max-w-md">
          {selectedGroupId? "This group has no accounts yet. Add one to get isolated sessions." : "Create a Group first, then add accounts. Each account = isolated cookies, storage, IndexedDB."}
        </div>
      </div>
    </div>
  );

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {list.map(a=>{
        const g=getGroup(a.groupId);
        return (
          <div key={a.id} className="rounded-2xl bg-surface border border-border p-4 flex flex-col hover:border-accent/30 hover:shadow-gold-glow transition-all duration-200 group">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden shadow-sm" style={{background: groupColor(g?.name||a.name)}}>
                {g?.icon ? <img src={g.icon} alt="" className="w-full h-full object-cover rounded-xl"/> : (g?.name||"AC").slice(0,2).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="font-semibold text-text-primary truncate">{a.name}</div>
                <div className="text-xs text-text-muted truncate">
                  {g?.name || "Unknown group"} • {g? new URL(g.url.startsWith("http")?g.url:"https://"+g.url).hostname : ""}
                </div>
                <div className="text-[11px] font-mono text-text-muted/60 mt-1 truncate">partition: persist:account_{a.profileId}</div>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-success/10 border border-success/20 text-success flex items-center gap-1 whitespace-nowrap">
                <ShieldCheck size={10} /> isolated
              </span>
            </div>
            {a.notes && <div className="mt-3 text-xs text-text-muted bg-bg rounded-lg px-3 py-2 border border-border line-clamp-2">{a.notes}</div>}
            <div className="mt-3 flex items-center gap-2 text-[11px] text-text-muted font-mono">
              <span>Last opened: {timeAgo(a.lastOpenedAt)}</span>
              <span className="ml-auto">{a.profileId}</span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button onClick={()=>onLaunch(a)} className="col-span-2 h-9 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110 flex items-center justify-center gap-2 transition-all">
                <Play size={14} className="fill-current" /> Launch Isolated Window
              </button>
              <button onClick={()=>onEdit(a)} className="h-8 rounded-input bg-bg border border-border text-xs text-text-secondary hover:border-accent/30 flex items-center justify-center gap-1.5 transition-colors">
                <Pencil size={12} /> Edit
              </button>
              <button onClick={()=>onClear(a)} className="h-8 rounded-input bg-bg border border-border text-xs text-text-secondary hover:border-accent/30 flex items-center justify-center gap-1.5 transition-colors">
                <Eraser size={12} /> Clear Data
              </button>
              <button onClick={()=>onDelete(a.id)} className="col-span-2 h-8 rounded-input bg-danger/10 border border-danger/20 text-danger text-xs hover:bg-danger/15 flex items-center justify-center gap-1.5 transition-colors">
                <Trash2 size={12} /> Delete Account
              </button>
            </div>
            <div className="mt-3 text-[10px] text-text-muted leading-relaxed">
              Session persists to disk: cookies, localStorage, IndexedDB, cache • never shared. Close & relaunch stays logged in.
            </div>
          </div>
        )
      })}
    </div>
  )
}
