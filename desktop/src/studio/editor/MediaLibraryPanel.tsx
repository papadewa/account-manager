import React, { useMemo, useState } from "react";
import {
  Film,
  Image as ImageIcon,
  Music,
  Mic,
  Type,
  Sparkles,
  Search,
  LayoutGrid,
  List,
  Plus,
  FolderOpen,
  PanelLeftClose,
} from "lucide-react";

/**
 * Presentation-only media library for the Video Editor.
 *
 * The items are derived by StudioEditor from the active project, so this panel
 * never owns project data, never invents placeholder assets and never touches
 * the timeline engine. Selecting an item calls back into the editor, which seeks
 * the playhead and selects the matching clip using the existing handlers.
 */
export type MediaCategory =
  | "footage"
  | "image"
  | "text"
  | "effect"
  | "transition"
  | "audio"
  | "sfx"
  | "music"
  | "generated";

/** Inspector tab an item belongs to, so selecting it opens the controls it needs. */
export type MediaInspectorTab = "clip" | "transform" | "effects" | "audio" | "transition" | "ai";

export type MediaEntity = "shot" | "narration" | "overlay" | "sfx" | "music";

export interface MediaLibraryItem {
  /** Stable key for React; unique across every entity type. */
  id: string;
  entity: MediaEntity;
  entityId: string;
  name: string;
  kind: "video" | "image" | "audio" | "text";
  category: MediaCategory;
  duration?: number;
  startTime?: number;
  mediaUrl?: string;
  subtitle?: string;
  /** True when the asset is placed on the timeline. */
  used?: boolean;
  status?: string;
  /** Inspector tab to focus after selecting this item. */
  inspectorTab?: MediaInspectorTab;
}

const CATEGORY_LABELS: Array<{ id: MediaCategory | "all"; label: string }> = [
  { id: "all", label: "Semua Media" },
  { id: "footage", label: "Footage" },
  { id: "image", label: "Gambar" },
  { id: "text", label: "Teks" },
  { id: "effect", label: "Efek" },
  { id: "transition", label: "Transisi" },
  { id: "audio", label: "Audio" },
  { id: "sfx", label: "SFX" },
  { id: "music", label: "Musik" },
  { id: "generated", label: "Generated (AI)" },
];

const GROUPS: Array<{ id: string; label: string; categories: MediaCategory[] }> = [
  { id: "media", label: "Media", categories: ["footage", "image", "generated"] },
  { id: "text", label: "Teks", categories: ["text"] },
  { id: "effect", label: "Efek", categories: ["effect"] },
  { id: "transition", label: "Transisi", categories: ["transition"] },
  { id: "audio", label: "Audio", categories: ["audio", "sfx", "music"] },
  { id: "ai", label: "AI", categories: ["generated"] },
];

function categoryIcon(category: MediaCategory) {
  switch (category) {
    case "image":
      return <ImageIcon size={13} className="text-sky-300" />;
    case "text":
      return <Type size={13} className="text-violet-300" />;
    case "effect":
      return <Sparkles size={13} className="text-violet-300" />;
    case "transition":
      return <Film size={13} className="text-orange-300" />;
    case "audio":
      return <Mic size={13} className="text-emerald-400" />;
    case "sfx":
      return <Music size={13} className="text-amber-400" />;
    case "music":
      return <Music size={13} className="text-purple-400" />;
    case "generated":
      return <Sparkles size={13} className="text-[#D4AF37]" />;
    default:
      return <Film size={13} className="text-[#D4AF37]" />;
  }
}

function formatDuration(seconds?: number): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return "--:--";
  const total = Math.max(0, seconds);
  const mm = Math.floor(total / 60);
  const ss = Math.floor(total % 60);
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
}

const STATUS_STYLES: Record<string, string> = {
  completed: "text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
  rendering: "text-[#D4AF37] bg-[#D4AF37]/10 border-[#D4AF37]/30",
  queued: "text-[#D4AF37] bg-[#D4AF37]/10 border-[#D4AF37]/30",
  error: "text-danger bg-danger/10 border-danger/30",
};

export function MediaLibraryPanel({
  items,
  activeId,
  onSelectItem,
  onImportMedia,
  onCollapse,
  onAddText,
  width,
}: {
  items: MediaLibraryItem[];
  activeId?: string | null;
  onSelectItem: (item: MediaLibraryItem) => void;
  onImportMedia: () => void;
  onCollapse: () => void;
  onAddText?: () => void;
  width: number;
}) {
  const [group, setGroup] = useState<string>("media");
  const [category, setCategory] = useState<MediaCategory | "all">("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"grid" | "list">("grid");

  const activeGroup = GROUPS.find((entry) => entry.id === group) ?? GROUPS[0];

  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of items) map.set(item.category, (map.get(item.category) || 0) + 1);
    return map;
  }, [items]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category === "all") {
        if (!activeGroup.categories.includes(item.category)) return false;
      } else if (item.category !== category) {
        return false;
      }
      if (!needle) return true;
      return `${item.name} ${item.subtitle || ""}`.toLowerCase().includes(needle);
    });
  }, [items, category, activeGroup, query]);

  return (
    <aside
      className="shrink-0 min-h-0 bg-[#12151D] border-r border-[#202530] flex flex-col"
      style={{ width }}
      aria-label="Media Library"
    >
      {/* Panel header */}
      <div className="h-10 px-3 flex items-center justify-between gap-2 border-b border-[#202530] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FolderOpen size={14} className="text-[#D4AF37] shrink-0" />
          <span className="text-xs font-semibold tracking-wide text-text-primary truncate">Media Library</span>
          <span className="text-[10px] font-mono text-text-muted">{items.length}</span>
        </div>
        <button
          onClick={onCollapse}
          className="p-1 rounded text-text-muted hover:text-[#D4AF37] hover:bg-[#1B202A] transition-colors cursor-pointer"
          title="Sembunyikan Media Library"
          aria-label="Sembunyikan Media Library"
        >
          <PanelLeftClose size={14} />
        </button>
      </div>

      {/* Group tabs */}
      <div className="px-2 pt-2 flex items-center gap-1 shrink-0 overflow-x-auto">
        {GROUPS.map((entry) => (
          <button
            key={entry.id}
            onClick={() => {
              setGroup(entry.id);
              setCategory("all");
            }}
            aria-selected={group === entry.id}
            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
              group === entry.id
                ? "bg-[#D4AF37]/15 text-[#D4AF37] border border-[#D4AF37]/40"
                : "text-text-muted hover:text-text-primary border border-transparent"
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {/* Search + view mode */}
      <div className="px-2 pt-2 flex items-center gap-1.5 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-muted" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari aset…"
            className="w-full h-7 pl-7 pr-2 rounded-md bg-[#0E1015] border border-[#2A3040] text-[11px] text-text-primary placeholder:text-text-muted focus:outline-none focus:border-[#D4AF37]/70"
          />
        </div>
        <button
          onClick={() => setView(view === "grid" ? "list" : "grid")}
          className="p-1.5 rounded-md border border-[#2A3040] text-text-muted hover:text-[#D4AF37] hover:border-[#D4AF37]/50 transition-colors cursor-pointer"
          title={view === "grid" ? "Tampilan daftar" : "Tampilan grid"}
        >
          {view === "grid" ? <List size={12} /> : <LayoutGrid size={12} />}
        </button>
      </div>

      {/* Category filters */}
      <div className="px-2 pt-2 pb-1 flex flex-wrap gap-1 shrink-0 max-h-24 overflow-y-auto">
        {CATEGORY_LABELS.map((entry) => {
          const count = entry.id === "all" ? items.length : counts.get(entry.id) || 0;
          const disabled = entry.id !== "all" && count === 0;
          return (
            <button
              key={entry.id}
              onClick={() => {
                setCategory(entry.id);
                if (entry.id !== "all") {
                  const owning = GROUPS.find((g) => g.categories.includes(entry.id as MediaCategory));
                  if (owning) setGroup(owning.id);
                }
              }}
              disabled={disabled}
              className={`px-2 py-0.5 rounded text-[10px] border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-default ${
                category === entry.id
                  ? "border-[#D4AF37]/60 bg-[#D4AF37]/10 text-[#D4AF37]"
                  : "border-[#252B38] text-text-muted hover:text-text-primary"
              }`}
            >
              {entry.label}
              <span className="ml-1 font-mono opacity-70">{count}</span>
            </button>
          );
        })}
      </div>

      {/* Asset list */}
      <div className="flex-1 min-h-0 overflow-y-auto px-2 py-1">
        {visible.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
            <div className="w-9 h-9 rounded-xl bg-[#181C26] border border-[#252B38] flex items-center justify-center">
              <Film size={15} className="text-text-muted" />
            </div>
            <div className="text-[11px] text-text-muted">
              {items.length === 0 ? "Belum ada aset di proyek ini." : "Tidak ada aset pada filter ini."}
            </div>
            {items.length === 0 && (
              <button
                onClick={onImportMedia}
                className="text-[11px] text-[#D4AF37] hover:underline"
              >
                Impor media…
              </button>
            )}
          </div>
        ) : view === "grid" ? (
          <div className="grid grid-cols-2 gap-1.5">
            {visible.map((item) => {
              const active = activeId === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectItem(item)}
                  title={`${item.name}${item.startTime !== undefined ? ` • mulai ${item.startTime.toFixed(2)}s` : ""}`}
                  className={`group relative text-left rounded-lg overflow-hidden border transition-colors cursor-pointer ${
                    active
                      ? "border-[#D4AF37] ring-1 ring-[#D4AF37]/40 bg-[#1B202A]"
                      : "border-[#252B38] bg-[#0E1015] hover:border-[#D4AF37]/60"
                  }`}
                >
                  <div className="relative aspect-video bg-black/40 flex items-center justify-center overflow-hidden">
                    {item.mediaUrl && item.kind === "video" ? (
                      <video
                        src={item.mediaUrl}
                        muted
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-cover"
                      />
                    ) : item.mediaUrl && item.kind === "image" ? (
                      <img src={item.mediaUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      <div className="flex flex-col items-center gap-1 text-text-muted">
                        {categoryIcon(item.category)}
                        <span className="text-[9px] uppercase tracking-wide">{item.category}</span>
                      </div>
                    )}
                    <span className="absolute right-1 bottom-1 px-1 rounded bg-black/75 text-[9px] font-mono text-text-secondary">
                      {formatDuration(item.duration)}
                    </span>
                    {item.used && (
                      <span className="absolute left-1 top-1 w-1.5 h-1.5 rounded-full bg-emerald-400" title="Dipakai di timeline" />
                    )}
                  </div>
                  <div className="px-1.5 py-1 min-w-0">
                    <div className="flex items-center gap-1 min-w-0">
                      {categoryIcon(item.category)}
                      <span className="text-[10px] text-text-primary truncate">{item.name}</span>
                    </div>
                    {item.status && STATUS_STYLES[item.status] && (
                      <span className={`inline-block mt-0.5 px-1 rounded border text-[9px] ${STATUS_STYLES[item.status]}`}>
                        {item.status}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-1">
            {visible.map((item) => {
              const active = activeId === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectItem(item)}
                  className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md border text-left transition-colors cursor-pointer ${
                    active
                      ? "border-[#D4AF37] bg-[#D4AF37]/10"
                      : "border-transparent hover:border-[#2A3040] hover:bg-[#181C26]"
                  }`}
                >
                  <span className="shrink-0">{categoryIcon(item.category)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] text-text-primary truncate">{item.name}</span>
                    {item.subtitle && (
                      <span className="block text-[9px] text-text-muted truncate">{item.subtitle}</span>
                    )}
                  </span>
                  <span className="text-[9px] font-mono text-text-muted shrink-0">{formatDuration(item.duration)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Footer actions */}
      <div className="p-2 border-t border-[#202530] flex items-center gap-1.5 shrink-0">
        <button
          onClick={onImportMedia}
          className="flex-1 h-7 rounded-md bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#D4AF37] text-[11px] font-semibold flex items-center justify-center gap-1 hover:bg-[#D4AF37]/25 transition-colors cursor-pointer"
        >
          <Plus size={12} /> Impor Media
        </button>
        {onAddText && (
          <button
            onClick={onAddText}
            className="h-7 px-2 rounded-md bg-surface border border-[#2A3040] text-text-secondary text-[11px] flex items-center gap-1 hover:border-[#D4AF37]/60 hover:text-[#D4AF37] transition-colors cursor-pointer"
            title="Tambah teks ke track T1"
          >
            <Type size={12} /> Teks
          </button>
        )}
      </div>
    </aside>
  );
}
