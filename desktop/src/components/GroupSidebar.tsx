import type { Group, Account } from "../types";
import { groupColor } from "../lib/utils";
import { Plus, Pencil, Trash2, ShieldCheck, Layers } from "lucide-react";

export function GroupSidebar({ groups, accounts, selectedId, onSelect, onEdit, onDelete, onAdd }:{
  groups: Group[]; accounts: Account[]; selectedId: string|null;
  onSelect:(id:string|null)=>void; onEdit:(g:Group)=>void; onDelete:(id:string)=>void; onAdd:()=>void;
}){
  const count = (gid:string)=> accounts.filter(a=>a.groupId===gid).length;
  return (
    <div className="w-[280px] shrink-0 bg-sidebar border-r border-border flex flex-col">
      <div className="p-4 border-b border-border">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-xs tracking-wider text-text-muted">GROUPS</h2>
          <button onClick={onAdd} className="no-drag w-7 h-7 rounded-lg bg-accent text-accent-ink font-bold flex items-center justify-center hover:brightness-110 text-sm shadow-gold-glow">
            <Plus size={14} />
          </button>
        </div>
        <p className="text-xs text-text-muted mt-1">Dynamic providers • Zero hardcoded</p>
      </div>
      <div className="flex-1 overflow-y-auto p-2 space-y-1">
        <button onClick={()=>onSelect(null)} className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center gap-3 border transition-colors ${selectedId===null? "bg-surface border-accent/30 text-text-primary": "border-transparent hover:bg-surface text-text-secondary"}`}>
          <span className="w-9 h-9 rounded-lg bg-gradient-to-br from-accent to-accent-2 flex items-center justify-center text-accent-ink font-bold text-sm">
            <Layers size={18} />
          </span>
          <span className="flex-1">
            <div className="text-sm font-medium">All Accounts</div>
            <div className="text-xs text-text-muted">{accounts.length} total</div>
          </span>
        </button>
        {groups.map(g=>(
          <div key={g.id} className={`group/item relative rounded-xl border transition-colors ${selectedId===g.id? "bg-surface border-accent/30": "border-transparent hover:bg-surface"}`}>
            <button onClick={()=>onSelect(g.id)} className="w-full text-left px-3 py-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden" style={{background: groupColor(g.name)}}>
                {g.icon ? <img src={g.icon} alt="" className="w-full h-full object-cover" /> : g.name.slice(0,2).toUpperCase()}
              </div>
              <span className="flex-1 min-w-0">
                <div className="text-sm font-medium text-text-primary truncate">{g.name}</div>
                <div className="text-xs text-text-muted truncate">{count(g.id)} accounts • {new URL(g.url.startsWith("http")?g.url:"https://"+g.url).hostname}</div>
              </span>
            </button>
            <div className="absolute right-2 top-2.5 hidden group-hover/item:flex gap-1">
              <button onClick={()=>onEdit(g)} title="Edit Group" className="w-7 h-7 rounded-lg bg-surface-3 border border-border text-xs text-text-muted hover:text-text-primary hover:border-accent/30 flex items-center justify-center transition-colors">
                <Pencil size={12} />
              </button>
              <button onClick={()=>onDelete(g.id)} title="Delete Group" className="w-7 h-7 rounded-lg bg-danger/10 border border-danger/20 text-danger text-xs hover:bg-danger/20 flex items-center justify-center transition-colors">
                <Trash2 size={12} />
              </button>
            </div>
          </div>
        ))}
        {groups.length===0 && <div className="text-center py-8 text-text-muted text-sm">No groups yet.<br/>Create your first service.</div>}
      </div>
      <div className="p-3 border-t border-border">
        <div className="rounded-xl bg-surface border border-border p-3 batik-corner">
          <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
            <ShieldCheck size={14} /> Zero Credential Storage
          </div>
          <div className="text-[11px] text-text-muted mt-1 leading-relaxed">
            We never ask for passwords. Each account opens an isolated browser window • log in manually, session persists on disk.
          </div>
        </div>
      </div>
    </div>
  )
}
