import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  useNodesState,
  useEdgesState,
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  NodeChange,
  Connection,
  Edge,
  EdgeChange,
  Node,
  ReactFlowInstance,
  BaseEdge,
  EdgeLabelRenderer,
  EdgeProps,
  getBezierPath,
  useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  Plus,
  Trash2,
  Copy,
  FolderOpen,
  Film,
  Sparkles,
  Play,
  ArrowLeft,
  ArrowRight,
  Clock,
  Mic,
  Music,
  CheckCircle2,
  Upload,
  User,
  Zap,
  Sliders,
  AlertTriangle,
  FileCode,
  Layers,
  ChevronRight,
  Monitor,
  Check,
  CheckSquare,
  X,
  RefreshCw,
  Send,
  Unplug,
  Plug,
  Type,
  Image as ImageIcon,
  Palette,
} from "lucide-react";

import { StudioProject, FlowTemplate, ShotItem, CharacterItem, AspectRatio, CanvasExtraNode, migrateStudioProject } from "./types";
import { toMediaUrl } from "./previewAudio";
import { STUDIO_TEMPLATES } from "./templates";
import { buildCanonicalTimeline } from "./timelineHelper";
import { analyzeCanvasExecution } from "../../../shared/canvasExecution";
import { resolveShotCharacterIds } from "../../../shared/shotPrompt";
import { executionBelongsToProject } from "../../../shared/studioExecution";
import {
  CanvasEdgeRecord,
  addShotEdgeRecords,
  nextShotPosition,
  buildCanvasLayout,
  defaultCanvasPositions,
  defaultCanvasEdges,
  normalizeCanvasEdges,
  removeShotEdgeRecords,
  resolveCanvasEdges,
  resolveCanvasPositions,
  shotNodeId,
  soundtrackNodeId,
  flowBrowserNodeId,
  musicBrowserNodeId,
} from "./canvasGraph";

const VISUAL_STYLE_PRESETS: Array<{ value: string; label: string }> = [
  { value: "", label: "Tanpa gaya" },
  { value: "Cinematic realistic, natural lighting, detailed textures, subtle film grain", label: "Cinematic realistic" },
  { value: "3D animated storybook, soft lighting, whimsical, consistent character design", label: "3D storybook" },
  { value: "Studio Ghibli inspired watercolor, hand-painted backgrounds, warm light", label: "Ghibli watercolor" },
  { value: "Anime style, clean lines, vibrant colors, expressive characters", label: "Anime" },
  { value: "Claymation, handmade clay textures, stop-motion look", label: "Claymation" },
  { value: "Documentary realism, natural light, handheld camera", label: "Documentary" },
];

/**
 * Edge with an always-available cut control. Keyboard Delete works too, but the
 * small × makes disconnecting a flow discoverable without selecting the line.
 */
function CanvasEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  selected,
}: EdgeProps) {
  const { deleteElements } = useReactFlow();
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  return (
    <>
      <BaseEdge id={id} path={path} style={style} markerEnd={markerEnd} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="nodrag nopan pointer-events-auto absolute w-5 h-5 rounded-full bg-[#14161C] border border-[#3A404F] text-text-muted hover:text-danger hover:border-danger flex items-center justify-center shadow-md transition-colors"
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            opacity: selected ? 1 : 0.55,
          }}
          title="Putuskan alur ini"
          onClick={(event) => {
            event.stopPropagation();
            void deleteElements({ edges: [{ id }] });
          }}
        >
          <X size={10} />
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

function toFlowEdge(record: CanvasEdgeRecord): Edge {
  const isMusic = record.target === soundtrackNodeId() || record.target === musicBrowserNodeId();
  return {
    id: record.id,
    type: "canvas",
    source: record.source,
    target: record.target,
    sourceHandle: record.sourceHandle || undefined,
    targetHandle: record.targetHandle || undefined,
    animated: record.animated !== false,
    style: {
      stroke: isMusic ? "#8B5CF6" : "#D4AF37",
      strokeWidth: 2,
    },
  };
}

interface FlowCanvasProps {
  projects: StudioProject[];
  activeProject: StudioProject | null;
  onSelectProject: (proj: StudioProject | null) => void;
  onSaveProject: (proj: StudioProject) => void;
  onDeleteProject: (projectId: string, deleteFiles: boolean) => void;
  onOpenEditor: (proj: StudioProject) => void;
  availableAccounts: Array<{ id: string; name: string; email?: string }>;
  selectedAccountId?: string;
  flowStatus?: any;
  onUpdateFlowStatus?: (status: any, isReady: boolean, details: string) => void;
}

// ---------------------------------------------------------------------------
// CUSTOM REACT FLOW NODES
// ---------------------------------------------------------------------------

// 1. Character Reference Node
function CharacterNodeComponent({ data }: { data: any }) {
  const { character, onUpdate, onRemove } = data;

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      onUpdate({ ...character, imageRef: ev.target?.result as string });
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="w-64 rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-[#D4AF37]/60">
      <div className="flex items-center justify-between border-b border-[#2B303B]/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-[#D4AF37]">
          <User size={14} />
          <span>Karakter Ref</span>
        </div>
        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/20">
          {character.id}
        </span>
      </div>

      <div className="space-y-2.5">
        <div className="flex gap-2.5 items-center">
          <label className="w-16 h-16 rounded-xl border border-dashed border-[#3A404F] bg-[#0D0F12] hover:border-[#D4AF37] flex flex-col items-center justify-center cursor-pointer overflow-hidden shrink-0 group transition-colors">
            {character.imageRef ? (
              <img src={character.imageRef} alt={character.name} className="w-full h-full object-cover" />
            ) : (
              <>
                <Upload size={14} className="text-text-muted group-hover:text-[#D4AF37]" />
                <span className="text-[9px] text-text-muted mt-1">Upload</span>
              </>
            )}
            <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
          </label>

          <div className="flex-1 space-y-1">
            <input
              type="text"
              value={character.name}
              onChange={(e) => onUpdate({ ...character, name: e.target.value })}
              placeholder="Nama Karakter..."
              className="w-full px-2 py-1 rounded bg-[#0D0F12] border border-[#2B303B] text-xs font-semibold focus:border-[#D4AF37] focus:outline-none"
            />
            <input
              type="text"
              value={character.id}
              onChange={(e) => onUpdate({ ...character, id: e.target.value })}
              placeholder="@tag..."
              className="w-full px-2 py-0.5 rounded bg-[#0D0F12] border border-[#2B303B] text-[10px] font-mono text-[#D4AF37] focus:border-[#D4AF37] focus:outline-none"
            />
          </div>
        </div>

        <textarea
          rows={2}
          value={character.description || ""}
          onChange={(e) => onUpdate({ ...character, description: e.target.value })}
          placeholder="Ciri visual: kostum, rambut, postur..."
          className="w-full px-2 py-1.5 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#D4AF37] focus:outline-none resize-none leading-relaxed"
        />

        <div className="flex justify-between items-center pt-1 text-[10px] text-text-muted">
          <span title="Deskripsi ini digabungkan ke prompt shot yang tersambung ke node ini.">
            Deskripsi → prompt shot tersambung
          </span>
          <button
            onClick={() => onRemove(character.id)}
            className="text-text-muted hover:text-danger p-0.5 transition-colors"
            title="Hapus Karakter"
          >
            <Trash2 size={12} />
          </button>
        </div>
        <p className="text-[9px] text-text-muted leading-tight -mt-1">
          Foto referensi belum dikirim ke Google Flow; hanya deskripsi yang masuk ke prompt.
        </p>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="char-out"
        className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]"
      />
    </div>
  );
}

// 1b. Free-standing text direction card
function TextNodeComponent({ data }: { data: any }) {
  const { node, onUpdate, onRemove } = data;
  return (
    <div className="w-60 rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-[#38BDF8]/60">
      <div className="flex items-center justify-between border-b border-[#2B303B]/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-[#38BDF8]">
          <Type size={14} />
          <span>Teks / Arahan</span>
        </div>
        <button
          onClick={() => onRemove(node.id)}
          className="text-text-muted hover:text-danger p-0.5 transition-colors"
          title="Hapus node teks"
        >
          <Trash2 size={12} />
        </button>
      </div>
      <textarea
        rows={3}
        value={node.text || ""}
        onChange={(e) => onUpdate({ ...node, text: e.target.value })}
        placeholder="Arahan gaya, lighting, mood, atau teks judul..."
        className="w-full px-2 py-1.5 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#38BDF8] focus:outline-none resize-none leading-relaxed"
      />
      <p className="text-[9px] text-text-muted leading-tight mt-1.5">
        Tersambung ke Shot → teks ini masuk ke prompt shot.
      </p>
      <Handle
        type="source"
        position={Position.Right}
        id="text-out"
        className="!w-3 !h-3 !bg-[#38BDF8] !border-2 !border-[#0D0F12]"
      />
    </div>
  );
}

// 1c. Image / video reference card
function MediaNodeComponent({ data }: { data: any }) {
  const { node, onUpdate, onRemove, onPickMedia } = data;
  const isImage = node.kind === "image";
  const preview =
    node.mediaUrl && /^(data:|https?:|media:)/i.test(node.mediaUrl)
      ? node.mediaUrl
      : node.mediaUrl
      ? toMediaUrl(node.mediaUrl)
      : undefined;

  return (
    <div className="w-64 rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-[#38BDF8]/60">
      <div className="flex items-center justify-between border-b border-[#2B303B]/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-[#38BDF8]">
          {isImage ? <ImageIcon size={14} /> : <Film size={14} />}
          <span>{isImage ? "Gambar Referensi" : "Footage Video"}</span>
        </div>
        <button
          onClick={() => onRemove(node.id)}
          className="text-text-muted hover:text-danger p-0.5 transition-colors"
          title="Hapus node media"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div className="h-24 rounded-xl border border-dashed border-[#3A404F] bg-[#0D0F12] overflow-hidden flex items-center justify-center mb-2">
        {isImage && preview ? (
          <img src={preview} alt={node.label} className="w-full h-full object-cover" />
        ) : node.mediaUrl ? (
          <div className="text-center text-text-muted">
            <Film size={18} className="mx-auto mb-1 text-[#38BDF8]" />
            <span className="text-[9px] px-2 block truncate">{node.label}</span>
          </div>
        ) : (
          <span className="text-[9px] text-text-muted">Belum ada {isImage ? "gambar" : "video"}</span>
        )}
      </div>

      <input
        type="text"
        value={node.label || ""}
        onChange={(e) => onUpdate({ ...node, label: e.target.value })}
        placeholder={isImage ? "Nama gambar / properti..." : "Nama footage..."}
        className="w-full px-2 py-1 rounded bg-[#0D0F12] border border-[#2B303B] text-[11px] font-semibold focus:border-[#38BDF8] focus:outline-none mb-1.5"
      />
      <button
        type="button"
        onClick={() => onPickMedia(node.id, node.kind)}
        className="w-full px-2 py-1 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[10px] text-text-secondary hover:border-[#38BDF8] hover:text-[#38BDF8] transition-colors mb-1.5"
      >
        {node.mediaUrl ? "Ganti file..." : "Pilih file..."}
      </button>
      <textarea
        rows={2}
        value={node.text || ""}
        onChange={(e) => onUpdate({ ...node, text: e.target.value })}
        placeholder="Deskripsi referensi yang ikut ke prompt..."
        className="w-full px-2 py-1.5 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#38BDF8] focus:outline-none resize-none leading-relaxed"
      />
      <p className="text-[9px] text-text-muted leading-tight mt-1.5">
        Tersambung ke Shot → tampil sebagai overlay pada durasi shot itu; deskripsinya masuk prompt.
      </p>
      <Handle
        type="source"
        position={Position.Right}
        id="media-out"
        className="!w-3 !h-3 !bg-[#38BDF8] !border-2 !border-[#0D0F12]"
      />
    </div>
  );
}

// 2. Shot Node
function ShotNodeComponent({ data }: { data: any }) {
  const {
    shot,
    onUpdate,
    onRemove,
    runState: rawRunState,
    characterRefs = [],
    flowDisconnected = false,
    onConnectFlow,
    onDisconnectFlow,
    onDetachCharacter,
  } = data;
  const runState = String(rawRunState || shot.status || "idle");

  const statusColors = {
    idle: "bg-surface text-text-muted border-border",
    queued: "bg-warning/10 text-warning border-warning/30",
    waiting: "bg-warning/10 text-warning border-warning/30",
    submitting: "bg-accent/10 text-accent border-accent/40 animate-pulse",
    rendering: "bg-accent/10 text-accent border-accent/40 animate-pulse",
    running: "bg-accent/10 text-accent border-accent/40 animate-pulse",
    downloading: "bg-accent/10 text-accent border-accent/40 animate-pulse",
    completed: "bg-success/10 text-success border-success/30",
    blocked: "bg-danger/10 text-danger border-danger/30",
    cancelled: "bg-surface text-text-muted border-border",
    retrying: "bg-warning/10 text-warning border-warning/30 animate-pulse",
    validating: "bg-accent/10 text-accent border-accent/40 animate-pulse",
    failed: "bg-danger/10 text-danger border-danger/30",
    error: "bg-danger/10 text-danger border-danger/30",
    download_failed: "bg-danger/10 text-danger border-danger/30",
    generation_failed: "bg-danger/10 text-danger border-danger/30",
    skipped: "bg-surface text-text-muted border-border line-through",
  };

  const narrationWords = shot.narration ? shot.narration.trim().split(/\s+/).filter(Boolean).length : 0;
  const estNarrationSec = narrationWords > 0 ? Math.ceil(narrationWords / 2.5) : 0;

  const referencePreview = shot.referenceImage
    ? /^(data:|https?:|media:)/i.test(shot.referenceImage)
      ? shot.referenceImage
      : toMediaUrl(shot.referenceImage)
    : undefined;
  const pickReferenceImage = async () => {
    const res = await (window as any).api?.studioImportMedia?.("image");
    if (!res || res.canceled || !res.asset?.filePath) return;
    onUpdate({ ...shot, referenceImage: res.asset.filePath });
  };

  return (
    <div className={`w-72 rounded-2xl bg-[#14161C] border shadow-2xl p-3.5 text-xs text-text-primary transition-[border-color,box-shadow] duration-200 hover:border-[#D4AF37]/60 ${
      runState === "running" || runState === "downloading"
        ? "border-[#D4AF37] shadow-[0_0_24px_rgba(212,175,55,0.18)]"
        : "border-[#2B303B]"
    }`}>
      <Handle
        type="target"
        position={Position.Left}
        id="shot-in"
        className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]"
      />

      <div className="flex items-center justify-between border-b border-[#2B303B]/80 pb-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-md bg-[#D4AF37]/15 text-[#D4AF37] flex items-center justify-center font-bold font-mono text-[11px] border border-[#D4AF37]/30">
            {shot.shotNumber}
          </span>
          <span className="font-semibold text-text-primary">Shot {shot.shotNumber}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border capitalize ${statusColors[runState as keyof typeof statusColors] || statusColors.idle}`}>
            {runState}
          </span>
          {!flowDisconnected && onDisconnectFlow && (
            <button
              onClick={() => onDisconnectFlow(shot.id)}
              className="text-text-muted hover:text-warning p-0.5 transition-colors"
              title="Putuskan shot dari Google Flow (shot dilewati saat render)"
            >
              <Unplug size={12} />
            </button>
          )}
          <button
            onClick={() => onRemove(shot.id)}
            className="text-text-muted hover:text-danger p-0.5 transition-colors"
            title="Hapus Shot"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>

      {flowDisconnected && (
        <button
          type="button"
          onClick={() => onConnectFlow?.(shot.id)}
          className="w-full mb-2 flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg bg-danger/10 border border-danger/30 text-danger text-[10px] font-semibold hover:bg-danger/20 transition-colors"
          title="Shot ini tidak punya jalur ke node Google Flow, jadi dilewati saat render."
        >
          <Plug size={11} /> Terputus dari Flow — sambungkan
        </button>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          {characterRefs.length > 0 ? (
            characterRefs.map((character: { id: string; name: string }) => (
              <span
                key={character.id}
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#D4AF37]/10 border border-[#D4AF37]/25 text-[9px] text-[#D4AF37] font-medium"
                title={`Deskripsi karakter ${character.name} ikut dikirim ke Google Flow`}
              >
                <User size={9} />
                {character.name || character.id}
                {onDetachCharacter && (
                  <button
                    type="button"
                    onClick={() => onDetachCharacter(shot.id, character.id)}
                    className="text-[#D4AF37]/70 hover:text-danger"
                    title="Lepas karakter ini dari shot"
                  >
                    <X size={8} />
                  </button>
                )}
              </span>
            ))
          ) : (
            <span className="text-[9px] text-text-muted leading-tight">
              Tanpa karakter — sambungkan node Karakter agar deskripsinya ikut ke prompt.
            </span>
          )}
        </div>
        <div className="flex items-center justify-between gap-2">
          <select
            value={shot.shotType}
            onChange={(e) => onUpdate({ ...shot, shotType: e.target.value })}
            className="flex-1 px-2 py-1 rounded bg-[#0D0F12] border border-[#2B303B] text-[11px] font-medium text-text-secondary focus:border-[#D4AF37] focus:outline-none"
          >
            <option value="Wide">Wide Shot (Landscape)</option>
            <option value="Close-up">Close-up (Face/Detail)</option>
            <option value="Medium">Medium Shot (Waist Up)</option>
            <option value="Drone">Drone / Aerial Sweep</option>
            <option value="POV">POV (Point of View)</option>
            <option value="Over-the-shoulder">Over-the-shoulder</option>
          </select>

          {/* Stepper with strict bounds min 3s, max 15s */}
          <div className="flex items-center bg-[#0D0F12] border border-[#2B303B] rounded-lg px-1.5 py-0.5 text-[11px] gap-1 shrink-0">
            <Clock size={11} className="text-[#D4AF37] shrink-0" />
            <button
              type="button"
              onClick={() => onUpdate({ ...shot, durationSeconds: Math.max(3, (shot.durationSeconds || 5) - 1) })}
              className="w-4 h-5 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
              title="Kurangi 1 detik (min 3s)"
            >
              -
            </button>
            <span className="font-mono font-bold text-text-primary w-6 text-center text-xs">
              {shot.durationSeconds || 5}s
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ ...shot, durationSeconds: Math.min(15, (shot.durationSeconds || 5) + 1) })}
              className="w-4 h-5 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
              title="Tambah 1 detik (max 15s)"
            >
              +
            </button>
          </div>
        </div>

        <div>
          <label className="text-[10px] text-text-muted font-medium mb-1 block">Visual Prompt (Google Flow Veo)</label>
          <textarea
            rows={3}
            value={shot.visualPrompt}
            onChange={(e) => onUpdate({ ...shot, visualPrompt: e.target.value })}
            placeholder="Deskripsikan aksi kamera, pencahayaan, gerakan objek..."
            className="w-full px-2 py-1.5 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#D4AF37] focus:outline-none resize-none leading-relaxed"
          />
        </div>

        <div className="rounded-lg border border-[#2B303B] bg-[#0D0F12] p-2 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-text-muted">
            <ImageIcon size={10} className="text-[#D4AF37]" /> Gambar acuan shot
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={pickReferenceImage}
              className="px-2 py-1 rounded border border-[#2B303B] text-[10px] text-text-secondary hover:border-[#D4AF37] hover:text-[#D4AF37] transition-colors"
            >
              {shot.referenceImage ? "Ganti gambar..." : "Pilih gambar..."}
            </button>
            {referencePreview && (
              <img
                src={referencePreview}
                alt="Referensi shot"
                className="w-8 h-8 rounded object-cover border border-[#2B303B]"
              />
            )}
          </div>
          <input
            type="text"
            value={shot.referenceNote || ""}
            onChange={(e) => onUpdate({ ...shot, referenceNote: e.target.value })}
            placeholder="Deskripsi acuan yang ikut ke prompt..."
            className="w-full px-2 py-1 rounded bg-[#14161C] border border-[#2B303B] text-[10px] text-text-secondary focus:border-[#D4AF37] focus:outline-none"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[10px] text-text-muted mb-1">
            <span className="flex items-center gap-1">
              <Mic size={10} className="text-[#D4AF37]" /> Narasi Suara (Edge-TTS)
            </span>
            {estNarrationSec > 0 && (
              <span className={`font-mono text-[9px] ${estNarrationSec > shot.durationSeconds ? "text-warning font-semibold" : "text-text-muted"}`}>
                ~{estNarrationSec}s ({narrationWords} kata)
              </span>
            )}
          </div>
          <input
            type="text"
            value={shot.narration || ""}
            onChange={(e) => onUpdate({ ...shot, narration: e.target.value })}
            placeholder="Teks naskah yang dibacakan pada adegan ini..."
            className="w-full px-2 py-1 rounded bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#D4AF37] focus:outline-none"
          />
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="shot-out"
        className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]"
      />
    </div>
  );
}

// 3. Audio & Music Node
function SoundtrackNodeComponent({ data }: { data: any }) {
  const {
    soundtrack,
    voiceover,
    onUpdateSoundtrack,
    onUpdateVoiceover,
    runState,
    musicDisconnected = false,
    onConnectMusic,
    onDisconnectMusic,
  } = data;

  return (
    <div className="w-72 rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-[#D4AF37]/60">
      <Handle
        type="target"
        position={Position.Left}
        id="audio-in"
        className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]"
      />

      <div className="flex items-center justify-between border-b border-[#2B303B]/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-[#D4AF37]">
          <Music size={14} />
          <span>Soundtrack & Suara</span>
        </div>
        <div className="flex items-center gap-1">
          {!musicDisconnected && soundtrack.prompt && onDisconnectMusic && (
            <button
              onClick={() => onDisconnectMusic()}
              className="text-text-muted hover:text-warning p-0.5 transition-colors"
              title="Putuskan soundtrack dari Flow Music (musik dilewati)"
            >
              <Unplug size={12} />
            </button>
          )}
          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
            runState === "running" ? "bg-accent/10 text-accent border-accent/40 animate-pulse" : "bg-surface border-border text-text-muted"
          }`}>
            {runState === "running" ? "running" : "Audio Engine"}
          </span>
        </div>
      </div>

      {musicDisconnected && soundtrack.prompt && (
        <button
          type="button"
          onClick={() => onConnectMusic?.()}
          className="w-full mb-2 flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg bg-warning/10 border border-warning/30 text-warning text-[10px] font-semibold hover:bg-warning/20 transition-colors"
          title="Soundtrack punya prompt tetapi tidak tersambung ke Flow Music, jadi musik dilewati."
        >
          <Plug size={11} /> Terputus dari Flow Music — sambungkan
        </button>
      )}

      <div className="space-y-3">
        <div>
          <label className="text-[10px] text-text-muted font-medium mb-1 block">
            Google Flow Music Prompt
          </label>
          <textarea
            rows={2}
            value={soundtrack.prompt}
            onChange={(e) => onUpdateSoundtrack({ ...soundtrack, prompt: e.target.value })}
            placeholder="Deskripsi instrumen, mood, tempo..."
            className="w-full px-2 py-1.5 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[11px] text-text-secondary focus:border-[#D4AF37] focus:outline-none resize-none leading-relaxed"
          />
        </div>

        <div>
          <label className="text-[10px] text-text-muted font-medium mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <Mic size={10} className="text-[#D4AF37]" /> Voice Model (Edge-TTS Free)
            </span>
            <span className="text-text-muted font-mono text-[9px]">Zero Quota</span>
          </label>
          <select
            value={voiceover.voiceName}
            onChange={(e) => onUpdateVoiceover({ ...voiceover, voiceName: e.target.value })}
            className="w-full px-2 py-1 rounded bg-[#0D0F12] border border-[#2B303B] text-[11px] font-medium text-text-secondary focus:border-[#D4AF37] focus:outline-none"
          >
            <option value="id-ID-ArdiNeural">Indonesian (Ardi - Deep Male)</option>
            <option value="id-ID-GadisNeural">Indonesian (Gadis - Warm Female)</option>
            <option value="en-US-GuyNeural">English (Guy - Confident Commercial)</option>
            <option value="en-US-JennyNeural">English (Jenny - Natural Female)</option>
            <option value="en-US-ChristopherNeural">English (Christopher - Documentary)</option>
          </select>
        </div>

        <div className="p-2 rounded-lg bg-[#0D0F12] border border-[#2B303B] text-[10px] space-y-1">
          <div className="flex justify-between text-text-muted">
            <span>Auto-Ducking dB:</span>
            <span className="font-mono text-[#D4AF37] font-bold">-18 dB</span>
          </div>
          <div className="text-[9px] text-text-muted leading-tight">
            Musik otomatis memelan saat ada naskah narasi aktif.
          </div>
        </div>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        id="audio-out"
        className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]"
      />
    </div>
  );
}


// 4. Live Interactive Google Flow Browser Node
function GoogleFlowBrowserNodeComponent({ data }: { data: any }) {
  const { accountId, profileId } = data;
  const webviewRef = useRef<any>(null);
  const [statusMsg, setStatusMsg] = useState("Sesi Google Flow siap di kanvas.");

  const handleLogin = async () => {
    const webview = webviewRef.current;
    if (!webview) return;
    setStatusMsg("Membuka alur login Google...");
    try {
      const clicked = await webview.executeJavaScript(`
        (() => {
          const btns = Array.from(document.querySelectorAll('button, a'));
          const loginBtn = btns.find(b => {
            const txt = (b.textContent || '').trim().toLowerCase();
            return txt === 'log in' || txt === 'sign in' || txt === 'masuk' || txt.includes('sign in with google');
          });
          if (loginBtn) { loginBtn.click(); return true; }
          return false;
        })()
      `);
      setStatusMsg(clicked ? "Mengarahkan login Google..." : "Tombol login tidak ditemukan. Gunakan halaman Flow di dalam node.");
    } catch {
      setStatusMsg("Gagal membuka login Google.");
    }
  };

  const partition = data.partition || (profileId
    ? profileId.startsWith("account_")
      ? `persist:${profileId}`
      : `persist:account_${profileId}`
    : undefined);

  const handleOpenOrCreateProject = async () => {
    if (!webviewRef.current) return;
    setStatusMsg("Membuka project Google Flow...");
    try {
      webviewRef.current.loadURL("https://flow.google.com/");
    } catch {}
  };

  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    const api = (window as any).api;
    const registerWebview = () => {
      if (!accountId || !api?.studioRegisterFlowWebview) return;
      try {
        const webContentsId = webview.getWebContentsId?.();
        if (!webContentsId) return;
        api.studioRegisterFlowWebview({
          accountId,
          webContentsId,
          provider: "google_flow",
        }).then((result: any) => {
          if (result?.success) {
            setStatusMsg("Node terhubung ke engine otomasi Google Flow.");
          }
        }).catch(() => {});
      } catch {}
    };

    const handleCrash = (e: any) => {
      setStatusMsg(`Webview terhenti (${e.reason || "crash"}). Klik Muat Ulang.`);
    };

    const handleFailLoad = (e: any) => {
      if (e.errorCode === -3) return; // ignore ERR_ABORTED during redirects
      setStatusMsg(`Koneksi terhambat (${e.errorDescription || e.errorCode}). Klik 'Buka / Buat Project' untuk muat ulang.`);
    };

    webview.addEventListener("render-process-gone", handleCrash);
    webview.addEventListener("did-fail-load", handleFailLoad);
    webview.addEventListener("dom-ready", registerWebview);
    webview.addEventListener("did-attach", registerWebview);
    registerWebview();
    return () => {
      try {
        webview.removeEventListener("render-process-gone", handleCrash);
        webview.removeEventListener("did-fail-load", handleFailLoad);
        webview.removeEventListener("dom-ready", registerWebview);
        webview.removeEventListener("did-attach", registerWebview);
      } catch {}
      const unregister = api?.studioUnregisterFlowWebview?.({ accountId, provider: "google_flow" });
      unregister?.catch?.(() => {});
    };
  }, [partition, accountId]);

  return (
    <div className="w-[960px] min-w-[960px] rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl text-xs text-text-primary transition-colors duration-200 hover:border-[#D4AF37]/60 overflow-hidden">
      <Handle type="target" position={Position.Left} id="flow-in" className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]" />
      <div className="p-3 bg-[#10131A] border-b border-[#2B303B] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Film size={14} className="text-[#D4AF37]" />
          <span className="font-bold text-xs text-text-primary">Google Flow (Veo AI Video)</span>
        </div>
        <div className="flex items-center gap-2">
          <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
            data.runState === "running" || data.runState === "downloading"
              ? "bg-accent/10 text-accent border-accent/40 animate-pulse"
              : data.runState === "completed"
              ? "bg-success/10 text-success border-success/30"
              : "bg-surface text-text-muted border-border"
          }`}>
            {data.runState || "idle"}
          </span>
          <button onClick={handleOpenOrCreateProject} className="px-2 py-0.5 rounded bg-surface hover:bg-[#202530] text-[10px] text-text-muted hover:text-text-primary border border-border" title="Muat halaman utama Google Flow di node ini">
            Muat Flow
          </button>
        </div>
      </div>
      <div className="px-3 py-2 bg-[#0D0F12] border-b border-[#2B303B] flex items-center justify-between gap-2 text-[10px]">
        <div className="min-w-0">
          <span className="text-text-muted">Antrian: </span>
          <strong className="text-[#D4AF37]">{data.queueCount ?? 0} shot</strong>
          {data.activeShotLabel && (
            <span className="ml-2 text-text-secondary truncate" title={data.activeShotLabel}>
              aktif {data.activeShotLabel}
            </span>
          )}
        </div>
        <button
          onClick={handleLogin}
          className="px-2 py-1 rounded bg-surface border border-border text-[10px] text-text-muted hover:text-text-primary shrink-0"
          title="Buka alur login Google secara manual"
        >
          Login
        </button>
      </div>
      <div className="h-[560px] bg-black relative border-b border-[#2B303B] flex flex-col overflow-hidden">
        {/* @ts-ignore */}
        <webview
          key={`flow_wv_${partition || "default"}`}
          ref={webviewRef}
          src="https://flow.google.com/"
          partition={partition}
          style={{ width: "100%", height: "100%", display: "flex", flex: 1 }}
          {...({ allowpopups: "true" } as any)}
        />
      </div>
      <div className="p-2.5 bg-[#10131A] flex items-center justify-between text-[11px] text-text-muted">
        <span className="truncate" title={statusMsg}>{statusMsg}</span>
      </div>
      <Handle type="source" position={Position.Right} id="flow-out" className="!w-3 !h-3 !bg-[#D4AF37] !border-2 !border-[#0D0F12]" />
    </div>
  );
}

// 5. Live Interactive Google Flow Music Browser Node
function FlowMusicBrowserNodeComponent({ data }: { data: any }) {
  const { accountId, profileId, soundtrack } = data;
  const webviewRef = useRef<any>(null);
  const [statusMsg, setStatusMsg] = useState("Siap.");
  const [engineAttached, setEngineAttached] = useState(false);

  const partition = data.partition || (profileId
    ? profileId.startsWith("account_")
      ? `persist:${profileId}`
      : `persist:account_${profileId}`
    : undefined);

  const handleInjectMusicPrompt = async () => {
    if (!soundtrack?.prompt?.trim()) {
      setStatusMsg("Prompt musik masih kosong.");
      return;
    }
    try {
      await navigator.clipboard.writeText(soundtrack.prompt);
      setStatusMsg("Prompt musik disalin ke clipboard.");
    } catch {
      setStatusMsg("Gagal menyalin prompt musik.");
    }
  };

  const handleAutoLoginMusic = async () => {
    const webview = webviewRef.current;
    if (!webview) return;
    setStatusMsg("Menghubungkan akun Google...");
    try {
      const autoLoginCode = `
        (() => {
          const btns = Array.from(document.querySelectorAll('button, a'));
          const loginBtn = btns.find(b => {
            const txt = (b.textContent || '').trim().toLowerCase();
            return txt === 'log in' || txt === 'sign in' || txt === 'masuk' || txt.includes('sign in with google');
          });
          if (loginBtn) {
            loginBtn.click();
            return true;
          }
          return false;
        })()
      `;
      const clicked = await webview.executeJavaScript(autoLoginCode);
      if (clicked) {
        setStatusMsg("Mengarahkan login akun Google...");
      } else {
        setStatusMsg("Sesi MusicFX sudah login.");
      }
    } catch {
      setStatusMsg("Gagal memicu auto-login.");
    }
  };

  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;
    const api = (window as any).api;

    // Register the visible node as the automation surface. The engine drives
    // this exact webview instead of a hidden background worker.
    const registerWebview = () => {
      if (!accountId || !api?.studioRegisterFlowWebview) return;
      try {
        const webContentsId = webview.getWebContentsId?.();
        if (!webContentsId) return;
        api.studioRegisterFlowWebview({
          accountId,
          webContentsId,
          provider: "google_flow_music",
        }).then((result: any) => {
          if (result?.success) {
            setEngineAttached(true);
            setStatusMsg("Node terhubung ke engine otomasi Flow Music.");
          }
        }).catch(() => {});
      } catch {}
    };

    const handleFailLoad = (e: any) => {
      if (e.errorCode === -3) return;
      setStatusMsg(`Koneksi terhambat (${e.errorDescription || e.errorCode}). Klik 'Auto Login' untuk mencoba ulang.`);
    };

    webview.addEventListener("did-fail-load", handleFailLoad);
    webview.addEventListener("dom-ready", registerWebview);
    webview.addEventListener("did-attach", registerWebview);
    registerWebview();
    return () => {
      try {
        webview.removeEventListener("did-fail-load", handleFailLoad);
        webview.removeEventListener("dom-ready", registerWebview);
        webview.removeEventListener("did-attach", registerWebview);
      } catch {}
      setEngineAttached(false);
      const unregister = api?.studioUnregisterFlowWebview?.({ accountId, provider: "google_flow_music" });
      unregister?.catch?.(() => {});
    };
  }, [partition, accountId]);

  return (
    <div className="w-[900px] min-w-[900px] rounded-2xl bg-[#14161C] border border-[#2B303B] shadow-2xl text-xs text-text-primary transition-colors duration-200 hover:border-[#D4AF37]/60 overflow-hidden">
      <Handle type="target" position={Position.Left} id="music-in" className="!w-3 !h-3 !bg-purple-400 !border-2 !border-[#0D0F12]" />
      <div className="p-3 bg-[#10131A] border-b border-[#2B303B] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Music size={14} className="text-purple-400" />
          <span className="font-bold text-xs text-text-primary">Google Flow Music (MusicFX)</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleAutoLoginMusic}
            className="px-2 py-0.5 rounded bg-surface hover:bg-[#202530] text-[10px] text-text-muted hover:text-purple-300 border border-border cursor-pointer transition-all"
            title="Klik untuk login otomatis dengan sesi Google aktif"
          >
            Auto Login
          </button>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30">
            {data.runState === "running" ? "running" : engineAttached ? "Engine" : "Assisted"}
          </span>
        </div>
      </div>
      <div className="h-[520px] bg-[#0E1117] relative border-b border-[#2B303B] flex flex-col overflow-hidden">
        {/* @ts-ignore */}
        <webview
          key={`music_wv_${partition || "default"}`}
          ref={webviewRef}
          src="https://flowmusic.app/"
          partition={partition}
          style={{ width: "100%", height: "100%", display: "flex", flex: 1 }}
          {...({ allowpopups: "true" } as any)}
        />
      </div>
      <div className="p-2.5 bg-[#10131A] flex items-center justify-between text-xs">
        <span className="text-[11px] text-text-muted truncate">{statusMsg}</span>
        <button
          onClick={handleInjectMusicPrompt}
          className="px-3 py-1 rounded-lg bg-purple-600 text-white font-bold text-xs flex items-center gap-1.5 hover:bg-purple-500 transition-all shadow-[0_0_10px_rgba(168,85,247,0.3)] cursor-pointer"
        >
          <Send size={12} />
          <span>Salin Prompt</span>
        </button>
      </div>
      <Handle type="source" position={Position.Right} id="music-out" className="!w-3 !h-3 !bg-purple-400 !border-2 !border-[#0D0F12]" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4-MODE AUTO-PACING SCRIPT-TO-SHOTS ENGINE
// ---------------------------------------------------------------------------
export type AutoPaceMode = "ai_dynamic" | "target_total" | "custom_shot" | "natural_sentence";

interface AutoPaceConfig {
  mode: AutoPaceMode;
  targetTotalSeconds?: number;
  customShotSeconds?: number;
  characterTag?: string;
}

function autoPaceScriptToShots(
  script: string,
  config: AutoPaceConfig
): ShotItem[] {
  const clean = script.trim();
  if (!clean) return [];

  const { mode, targetTotalSeconds = 30, customShotSeconds = 6, characterTag } = config;

  // Split into raw sentences
  const rawSentences = clean
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  let shotTexts: string[] = [];

  if (mode === "natural_sentence") {
    // 1 Sentence = 1 Shot strictly
    shotTexts = rawSentences;
  } else if (mode === "custom_shot") {
    // Fixed target duration per shot
    const maxWords = Math.max(6, Math.round(customShotSeconds * 2.3));
    rawSentences.forEach((sentence) => {
      const words = sentence.split(/\s+/).filter(Boolean);
      if (words.length <= maxWords) {
        shotTexts.push(sentence);
      } else {
        for (let i = 0; i < words.length; i += maxWords) {
          shotTexts.push(words.slice(i, i + maxWords).join(" "));
        }
      }
    });
  } else {
    // "ai_dynamic" and "target_total"
    // Smart split: handles commas and conjunctions if sentences are long (> 16 words)
    rawSentences.forEach((sentence) => {
      const words = sentence.split(/\s+/).filter(Boolean);
      if (words.length <= 16) {
        shotTexts.push(sentence);
      } else {
        const subClauses = sentence
          .split(/,\s+|\s+(?:dan|namun|tetapi|karena|sehingga)\s+/i)
          .filter(Boolean);
        if (subClauses.length > 1) {
          subClauses.forEach((c) => shotTexts.push(c.trim()));
        } else {
          for (let i = 0; i < words.length; i += 14) {
            shotTexts.push(words.slice(i, i + 14).join(" "));
          }
        }
      }
    });
  }

  const shotTypes: Array<"Wide" | "Close-up" | "Medium" | "POV" | "Drone"> = [
    "Wide",
    "Medium",
    "Close-up",
    "POV",
    "Close-up",
    "Medium",
    "Wide",
  ];

  if (mode === "custom_shot") {
    return shotTexts.map((narration, index) => {
      const shotType = shotTypes[index % shotTypes.length];
      const charPrefix = characterTag ? `${characterTag} in ` : "";
      return {
        id: `shot_${Date.now()}_${index + 1}`,
        shotNumber: index + 1,
        shotType,
        characters: characterTag ? [characterTag] : [],
        visualPrompt: `${shotType} shot, cinematic lighting, ${charPrefix}visualizing: "${narration.slice(0, 75)}...", 4k high detail`,
        narration,
        durationSeconds: Math.min(15, Math.max(3, customShotSeconds)),
        status: "idle",
      };
    });
  }

  if (mode === "target_total") {
    const totalWords = shotTexts.reduce(
      (acc, t) => acc + t.split(/\s+/).filter(Boolean).length,
      0
    ) || 1;

    return shotTexts.map((narration, index) => {
      const wordCount = narration.split(/\s+/).filter(Boolean).length;
      const proportion = wordCount / totalWords;
      let dur = Math.round(proportion * targetTotalSeconds);
      dur = Math.min(15, Math.max(3, dur));

      const shotType = shotTypes[index % shotTypes.length];
      const charPrefix = characterTag ? `${characterTag} in ` : "";

      return {
        id: `shot_${Date.now()}_${index + 1}`,
        shotNumber: index + 1,
        shotType,
        characters: characterTag ? [characterTag] : [],
        visualPrompt: `${shotType} shot, cinematic lighting, ${charPrefix}visualizing: "${narration.slice(0, 75)}...", 4k high detail`,
        narration,
        durationSeconds: dur,
        status: "idle",
      };
    });
  }

  // mode === "ai_dynamic" or "natural_sentence"
  return shotTexts.map((narration, index) => {
    const wordCount = narration.split(/\s+/).filter(Boolean).length;
    const baseSec = wordCount / 2.3;
    const hasPunctuation = /[.!?]$/.test(narration.trim());
    const estSec = Math.round(baseSec + (hasPunctuation ? 0.6 : 0.2));
    const duration = Math.min(15, Math.max(3, estSec));

    const shotType = shotTypes[index % shotTypes.length];
    const charPrefix = characterTag ? `${characterTag} in ` : "";

    return {
      id: `shot_${Date.now()}_${index + 1}`,
      shotNumber: index + 1,
      shotType,
      characters: characterTag ? [characterTag] : [],
      visualPrompt: `${shotType} shot, cinematic lighting, ${charPrefix}visualizing: "${narration.slice(0, 75)}...", 4k high detail`,
      narration,
      durationSeconds: duration,
      status: "idle",
    };
  });
}

// ---------------------------------------------------------------------------
// MAIN FLOW CANVAS COMPONENT
// ---------------------------------------------------------------------------

export const FlowCanvas: React.FC<FlowCanvasProps> = ({
  projects,
  activeProject,
  onSelectProject,
  onSaveProject: onSaveProjectProp,
  onDeleteProject,
  onOpenEditor,
  availableAccounts,
  selectedAccountId,
  flowStatus,
}) => {
  // Hub sub-tab state (when activeProject is null)
  const [hubTab, setHubTab] = useState<"flows" | "templates" | "assets">("flows");

  // Project reference + canvas history live above every handler so all canvas
  // mutations (nodes, edges, text edits) are undoable.
  const activeProjectRef = useRef<StudioProject | null>(activeProject);
  activeProjectRef.current = activeProject;
  const canvasHistoryRef = useRef<StudioProject[]>([]);
  const canvasRedoRef = useRef<StudioProject[]>([]);
  const lastHistoryAtRef = useRef(0);
  const canvasClipboardRef = useRef<{ nodes: Node[]; edges: CanvasEdgeRecord[] } | null>(null);

  /**
   * Saves through the parent while recording the previous canvas state.
   * Rapid edits (typing) coalesce into one undo entry instead of one per key.
   */
  const onSaveProject = useCallback(
    (next: StudioProject) => {
      const current = activeProjectRef.current;
      if (current && current.id === next.id) {
        const now = Date.now();
        if (now - lastHistoryAtRef.current > 400) {
          canvasHistoryRef.current = [...canvasHistoryRef.current.slice(-19), { ...current }];
          lastHistoryAtRef.current = now;
        }
        canvasRedoRef.current = [];
      }
      onSaveProjectProp(next);
    },
    [onSaveProjectProp]
  );
  const [templateFilter, setTemplateFilter] = useState<string>("all");
  const [deleteConfirmProj, setDeleteConfirmProj] = useState<StudioProject | null>(null);
  const [purgeCacheFiles, setPurgeCacheFiles] = useState(true);

  // Asset Manager state
  const [showAssetDrawer, setShowAssetDrawer] = useState(false);
  const [canonicalAssets, setCanonicalAssets] = useState<any[]>([]);
  const [isRefreshingAssets, setIsRefreshingAssets] = useState(false);
  const [isBulkAssetMode, setIsBulkAssetMode] = useState(false);
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set());

  // Non-blocking in-canvas notifications
  const [canvasNotification, setCanvasNotification] = useState<{
    id: string;
    type: "info" | "warning" | "error" | "success";
    title: string;
    message: string;
  } | null>(null);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance | null>(null);

  const notify = useCallback((type: "info" | "warning" | "error" | "success", title: string, message: string) => {
    setCanvasNotification({ id: `notif_${Date.now()}`, type, title, message });
  }, []);

  const loadAssets = useCallback(async (showFeedback = false) => {
    if ((window as any).api?.studioListAssets) {
      setIsRefreshingAssets(true);
      try {
        const list = await (window as any).api.studioListAssets(activeProjectRef.current?.id);
        if (Array.isArray(list)) {
          setCanonicalAssets(list);
          if (showFeedback) {
            notify("success", "Asset Manager", `Daftar aset diperbarui (${list.length} berkas).`);
          }
        }
      } catch (e) {
        console.warn("Failed to load canonical assets", e);
        if (showFeedback) {
          notify("error", "Asset Manager", "Gagal memperbarui daftar aset.");
        }
      } finally {
        setIsRefreshingAssets(false);
      }
    }
  }, [notify]);

  const handleDeleteAsset = async (assetId: string, filename: string) => {
    if (!window.confirm(`Hapus berkas aset "${filename}" secara permanen?`)) return;
    try {
      if ((window as any).api?.studioDeleteAsset) {
        await (window as any).api.studioDeleteAsset({ assetId, deleteFile: true });
        notify("success", "Aset Dihapus", `Aset "${filename}" berhasil dihapus.`);
        await loadAssets(false);
      }
    } catch (err: any) {
      notify("error", "Gagal Menghapus Aset", err?.message || "Terjadi kesalahan.");
    }
  };

  const toggleAssetSelection = (assetId: string) => {
    setSelectedAssetIds((prev) => {
      const next = new Set(prev);
      if (next.has(assetId)) next.delete(assetId);
      else next.add(assetId);
      return next;
    });
  };

  const handleBulkDeleteAssets = async () => {
    const ids = Array.from(selectedAssetIds);
    if (ids.length === 0) return;
    if (!window.confirm(`Hapus ${ids.length} aset terpilih secara permanen?`)) return;
    let ok = 0;
    let fail = 0;
    for (const id of ids) {
      const asset = canonicalAssets.find((a) => a.id === id);
      try {
        if ((window as any).api?.studioDeleteAsset) {
          await (window as any).api.studioDeleteAsset({ assetId: id, deleteFile: true });
          ok++;
        }
      } catch (err) {
        fail++;
        console.warn("Failed to delete asset", id, err);
      }
    }
    setSelectedAssetIds(new Set());
    await loadAssets(false);
    notify(
      fail > 0 ? "warning" : "success",
      "Hapus Massal Aset",
      `${ok} aset dihapus${fail > 0 ? `, ${fail} gagal` : ""}.`
    );
  };

  useEffect(() => {
    loadAssets(false);
  }, [loadAssets, activeProject]);

  const handleAssignAsset = async (assetId: string, shotId: string) => {
    if (!activeProject) return;
    if ((window as any).api?.studioAssignAssetToShot) {
      try {
        const updated = await (window as any).api.studioAssignAssetToShot({
          assetId,
          projectId: activeProject.id,
          shotId,
        });
        if (updated) {
          const updatedShots = activeProject.shots.map((s) => {
            if (s.id === shotId) {
              return {
                ...s,
                videoUrl: updated.filePath,
                status: "completed" as const,
                sourceDuration: updated.duration,
                validatedDuration: updated.duration,
                assetId: updated.id,
              };
            }
            return s;
          });
          onSaveProject({
            ...activeProject,
            shots: updatedShots,
          });
          notify("success", "Aset Ditautkan", "Aset berhasil dikaitkan ke shot");
          loadAssets();
        }
      } catch (err: any) {
        notify("error", "Gagal Menautkan", err.message || String(err));
        console.warn("Failed to assign asset:", err);
      }
    }
  };

  // Auto-Pacing Script modal state
  const [showAutoPaceModal, setShowAutoPaceModal] = useState(false);
  const [scriptInput, setScriptInput] = useState("");
  const [autoPaceMode, setAutoPaceMode] = useState<AutoPaceMode>("ai_dynamic");
  const [targetTotalSeconds, setTargetTotalSeconds] = useState<number>(30);
  const [customShotSeconds, setCustomShotSeconds] = useState<number>(6);
  const [selectedCharForPacing, setSelectedCharForPacing] = useState<string>("");
  const [previewShots, setPreviewShots] = useState<ShotItem[]>([]);
  const [autoPaceAppend, setAutoPaceAppend] = useState(false);

  // Auto-Pilot execution state
  const [isAutoPiloting, setIsAutoPiloting] = useState(false);
  const [runNodeStatuses, setRunNodeStatuses] = useState<Record<string, string>>({});
  const [runNodeProgress, setRunNodeProgress] = useState<Record<string, number>>({});
  const [executionId, setExecutionId] = useState<string | null>(null);
  const [executionLogs, setExecutionLogs] = useState<Array<{ id: string; message: string; at: number }>>([]);
  const [executionHistory, setExecutionHistory] = useState<any[]>([]);
  const [autoPilotProgress, setAutoPilotProgress] = useState<{
    step: number;
    totalSteps: number;
    currentAction: string;
    completed: boolean;
    finalVideoUrl?: string;
    progressPercent?: number;
    error?: string;
    sessionId?: string;
  }>({
    step: 0,
    totalSteps: 4,
    currentAction: "",
    completed: false,
  });

  // Flow nodes and edges state
  const edgeTypes = useMemo(() => ({ canvas: CanvasEdgeComponent }), []);

  const nodeTypes = useMemo(
    () => ({
      characterNode: CharacterNodeComponent,
      textNode: TextNodeComponent,
      mediaNode: MediaNodeComponent,
      shotNode: ShotNodeComponent,
      soundtrackNode: SoundtrackNodeComponent,
      flowBrowserNode: GoogleFlowBrowserNodeComponent,
      flowMusicBrowserNode: FlowMusicBrowserNodeComponent,
    }),
    []
  );

  // Undo history is per project; switching documents starts a fresh stack.
  useEffect(() => {
    canvasHistoryRef.current = [];
    canvasRedoRef.current = [];
    lastHistoryAtRef.current = 0;
  }, [activeProject?.id]);

  // Project ID tracking and current project reference to prevent position resets
  const lastLoadedProjectIdRef = useRef<string | null>(null);
  const removeShotRef = useRef<(shotId: string) => void>(() => {});
  const canvasNodeOpsRef = useRef<{
    update: (node: CanvasExtraNode) => void;
    remove: (nodeId: string) => void;
    pick: (nodeId: string, kind: "image" | "video") => void;
  }>({ update: () => {}, remove: () => {}, pick: () => {} });
  const providerLinkRef = useRef<{
    connectShot: (shotId: string) => void;
    disconnectShot: (shotId: string) => void;
    connectMusic: () => void;
    disconnectMusic: () => void;
    detachCharacter: (shotId: string, characterId: string) => void;
  }>({
    connectShot: () => {},
    disconnectShot: () => {},
    connectMusic: () => {},
    disconnectMusic: () => {},
    detachCharacter: () => {},
  });

  // Execution snapshots are project-scoped. A late event from project A must
  // never paint progress onto project B's canvas.
  const applyExecutionSnapshot = useCallback((execution: any) => {
    const currentProject = activeProjectRef.current;
    if (!execution || !currentProject || !executionBelongsToProject(execution, currentProject.id)) return;
    setExecutionId(execution.executionId);
    const rank: Record<string, number> = {
      idle: 0, queued: 1, validating: 2, retrying: 3, running: 4, submitting: 5,
      downloading: 6, completed: 7, cancelled: 8, blocked: 9, failed: 10,
      skipped: 10,
    };
    const statuses: Record<string, string> = {};
    for (const node of execution.nodes || []) {
      const canvasId = node.canvasNodeId || node.nodeId;
      if (!canvasId) continue;
      const previous = statuses[canvasId];
      if (!previous || (rank[node.status] || 0) > (rank[previous] || 0)) {
        statuses[canvasId] = node.status;
      }
    }
    const shotNodes = (execution.nodes || []).filter((node: any) => node.kind === "google_flow_video");
    if (shotNodes.some((node: any) => ["running", "submitting", "downloading", "retrying"].includes(node.status))) {
      statuses["node-flow-browser"] = "running";
    } else if (shotNodes.length > 0 && shotNodes.every((node: any) => node.status === "completed")) {
      statuses["node-flow-browser"] = "completed";
    } else if (shotNodes.some((node: any) => ["failed", "blocked"].includes(node.status))) {
      statuses["node-flow-browser"] = "failed";
    }
    setRunNodeStatuses((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(statuses);
      if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === statuses[k])) {
        return prev;
      }
      return statuses;
    });
    const progressByCanvasNode: Record<string, number> = {};
    for (const node of execution.nodes || []) {
      const canvasId = node.canvasNodeId || node.nodeId;
      if (!canvasId) continue;
      progressByCanvasNode[canvasId] = Math.max(
        progressByCanvasNode[canvasId] || 0,
        Number(node.progressPercent) || 0
      );
    }
    setRunNodeProgress((prev) => {
      const prevKeys = Object.keys(prev);
      const nextKeys = Object.keys(progressByCanvasNode);
      if (prevKeys.length === nextKeys.length && nextKeys.every((k) => prev[k] === progressByCanvasNode[k])) {
        return prev;
      }
      return progressByCanvasNode;
    });
    const failed = execution.status === "failed" || execution.status === "cancelled";
    const completed = execution.status === "completed" && Boolean(execution.masterVideoPath);
    setAutoPilotProgress({
      step: completed ? 4 : Math.max(1, Math.min(4, Math.ceil((execution.progressPercent || 0) / 25) || 1)),
      totalSteps: 4,
      currentAction:
        execution.events?.[execution.events.length - 1]?.message ||
        (completed ? "Master video selesai dan tervalidasi." : "Menjalankan workflow..."),
      completed,
      finalVideoUrl: execution.masterVideoPath,
      progressPercent: execution.progressPercent || 0,
      error: failed
        ? execution.error || (execution.status === "cancelled" ? "Eksekusi dibatalkan." : "Workflow gagal.")
        : execution.status === "completed" && !execution.masterVideoPath
        ? "Workflow selesai tetapi tidak menghasilkan master video tervalidasi."
        : undefined,
      sessionId: execution.executionId,
    });
    setExecutionLogs(
      (execution.events || []).slice(-8).map((event: any) => ({
        id: event.id,
        message: event.message,
        at: event.at,
      }))
    );
  }, []);

  const handleRemoveCharacter = useCallback((charId: string) => {
    const currentProj = activeProjectRef.current;
    if (!currentProj) return;
    const usedByShot = currentProj.shots.some((shot) =>
      Array.isArray(shot.characters) && shot.characters.includes(charId)
    );
    if (usedByShot && !window.confirm("Karakter ini dipakai oleh satu atau lebih shot. Hapus karakter dan tautannya?")) {
      return;
    }
    onSaveProject({
      ...currentProj,
      characters: currentProj.characters.filter((character) => character.id !== charId),
      shots: currentProj.shots.map((shot) => ({
        ...shot,
        characters: Array.isArray(shot.characters)
          ? shot.characters.filter((id) => id !== charId)
          : [],
      })),
      updatedAt: Date.now(),
    });
  }, [onSaveProject]);

  // Build nodes while preserving user-dragged positions
  const buildNodes = useCallback(
    (proj: StudioProject, currentNodes: Node[] = []): Node[] => {
      const graphPlan = analyzeCanvasExecution(proj);
      const existingNodeMap = new Map<string, Node>(currentNodes.map((n) => [n.id, n]));
      const savedPositions = resolveCanvasPositions(proj, proj.canvasLayout);
      const nodes: Node[] = [];
      let xOffset = 50;

      // Characters column
      proj.characters.forEach((char, index) => {
        const id = `char-${char.id}`;
        const existing = existingNodeMap.get(id);
        const position =
          savedPositions[id] || existing?.position || { x: xOffset, y: 50 + index * 260 };

        nodes.push({
          id,
          type: "characterNode",
          position,
          measured: existing?.measured,
          selected: existing?.selected,
          width: existing?.width,
          height: existing?.height,
          data: {
            character: char,
            onUpdate: (updatedChar: CharacterItem) => {
              const currentProj = activeProjectRef.current;
              if (!currentProj) return;
              const newChars = currentProj.characters.map((c: CharacterItem) =>
                c.id === updatedChar.id ? updatedChar : c
              );
              onSaveProject({ ...currentProj, characters: newChars });
            },
            onRemove: handleRemoveCharacter,
          },
        });
      });

      // Free-standing text and media cards share the left column; dragged
      // positions always win.
      (proj.canvasNodes || []).forEach((extra, index) => {
        const existing = existingNodeMap.get(extra.id);
        const position =
          savedPositions[extra.id] || existing?.position || {
            x: 50,
            y: 50 + (proj.characters.length + index) * 220,
          };

        nodes.push({
          id: extra.id,
          type: extra.kind === "text" ? "textNode" : "mediaNode",
          position,
          measured: existing?.measured,
          selected: existing?.selected,
          width: existing?.width,
          height: existing?.height,
          data: {
            node: extra,
            onUpdate: (updated: CanvasExtraNode) => canvasNodeOpsRef.current.update(updated),
            onRemove: (nodeId: string) => canvasNodeOpsRef.current.remove(nodeId),
            onPickMedia: (nodeId: string, kind: "image" | "video") =>
              canvasNodeOpsRef.current.pick(nodeId, kind),
          },
        });
      });

      xOffset += 320;

      // Shots sequence column
      proj.shots.forEach((shot, index) => {
        const id = `shot-${shot.id}`;
        const existing = existingNodeMap.get(id);
        const position =
          savedPositions[id] || existing?.position || { x: xOffset + index * 340, y: 100 };

        const characterRefs = resolveShotCharacterIds({
          shot,
          edges: proj.canvasLayout?.edges,
        })
          .map((characterId) => proj.characters.find((character) => character.id === characterId))
          .filter((character): character is CharacterItem => Boolean(character))
          .map((character) => ({ id: character.id, name: character.name || character.id }));

        nodes.push({
          id,
          type: "shotNode",
          position,
          measured: existing?.measured,
          selected: existing?.selected,
          width: existing?.width,
          height: existing?.height,
          data: {
            shot,
            characterRefs,
            flowDisconnected: graphPlan.disconnectedShotIds.includes(shot.id),
            onConnectFlow: (shotId: string) => providerLinkRef.current.connectShot(shotId),
            onDisconnectFlow: (shotId: string) => providerLinkRef.current.disconnectShot(shotId),
            onDetachCharacter: (shotId: string, characterId: string) =>
              providerLinkRef.current.detachCharacter(shotId, characterId),
            runState: runNodeStatuses[`shot-${shot.id}`] || shot.status || "idle",
            onUpdate: (updatedShot: ShotItem) => {
              const currentProj = activeProjectRef.current;
              if (!currentProj) return;
              const newShots = currentProj.shots.map((s: ShotItem) =>
                s.id === updatedShot.id ? updatedShot : s
              );
              onSaveProject({ ...currentProj, shots: newShots });
            },
            onRemove: (shotId: string) => {
              removeShotRef.current(shotId);
            },
          },
        });
      });

      // Soundtrack node follows the last shot. Persisted positions always win.
      const soundId = soundtrackNodeId();
      const existingSound = existingNodeMap.get(soundId);
      const soundPos =
        savedPositions[soundId] || existingSound?.position || { x: xOffset + proj.shots.length * 340, y: 100 };

      nodes.push({
        id: soundId,
        type: "soundtrackNode",
        position: soundPos,
        measured: existingSound?.measured,
        selected: existingSound?.selected,
        width: existingSound?.width,
        height: existingSound?.height,
        data: {
          soundtrack: proj.soundtrack,
          voiceover: proj.voiceover,
          musicDisconnected: !graphPlan.musicConnected && Boolean(proj.soundtrack?.prompt),
          onConnectMusic: () => providerLinkRef.current.connectMusic(),
          onDisconnectMusic: () => providerLinkRef.current.disconnectMusic(),
          runState: runNodeStatuses["node-soundtrack"] || "idle",
          onUpdateSoundtrack: (updatedSt: any) => {
            const currentProj = activeProjectRef.current;
            if (!currentProj) return;
            onSaveProject({ ...currentProj, soundtrack: updatedSt });
          },
          onUpdateVoiceover: (updatedVo: any) => {
            const currentProj = activeProjectRef.current;
            if (!currentProj) return;
            onSaveProject({ ...currentProj, voiceover: updatedVo });
          },
        },
      });

      // 4. Google Flow Live Browser Node
      const flowId = flowBrowserNodeId();
      const existingFlow = existingNodeMap.get(flowId);
      const flowPos = savedPositions[flowId] || existingFlow?.position || { x: 370, y: 560 };
      const selectedAccount =
        (selectedAccountId ? availableAccounts.find((a) => a.id === selectedAccountId) : null) ||
        availableAccounts.find((a) => a.id === proj.targetAccountId) ||
        availableAccounts[0];

      const activeProfileId = (selectedAccount as any)?.profileId || selectedAccount?.id || undefined;
      const activePartition = activeProfileId
        ? activeProfileId.startsWith("account_")
          ? `persist:${activeProfileId}`
          : `persist:account_${activeProfileId}`
        : undefined;

      nodes.push({
        id: flowId,
        type: "flowBrowserNode",
        position: flowPos,
        measured: existingFlow?.measured,
        selected: existingFlow?.selected,
        // Let the desktop-sized node CSS win over a legacy phone-sized measurement.
        width: undefined,
        height: undefined,
        data: {
          accountId: selectedAccount?.id || proj.targetAccountId || "",
          accountName: selectedAccount?.name || "Google Flow",
          profileId: activeProfileId,
          partition: activePartition,
          shots: proj.shots,
          queueCount: graphPlan.queuedShotIds.length,
          runState: runNodeStatuses["node-flow-browser"] || "idle",
          activeShotLabel: (() => {
            const active = proj.shots.find((shot) => {
              const state = runNodeStatuses[`shot-${shot.id}`];
              return state === "running" || state === "downloading" || state === "submitting";
            });
            return active ? `#${active.shotNumber}` : "";
          })(),
          activeShotId: proj.shots[0]?.id || "",
        },
      });

      // 5. Google Flow MusicFX Live Browser Node
      const musicId = musicBrowserNodeId();
      const existingMusic = existingNodeMap.get(musicId);
      const musicPos =
        savedPositions[musicId] ||
        existingMusic?.position || {
          x: Math.max(710, xOffset + proj.shots.length * 340),
          y: 560,
        };

      nodes.push({
        id: musicId,
        type: "flowMusicBrowserNode",
        position: musicPos,
        measured: existingMusic?.measured,
        selected: existingMusic?.selected,
        width: undefined,
        height: undefined,
        data: {
          accountId: selectedAccount?.id || proj.targetAccountId || "",
          profileId: activeProfileId,
          partition: activePartition,
          soundtrack: proj.soundtrack,
          runState: runNodeStatuses["node-music-browser"] || "idle",
        },
      });

      // Nodes are removed through their own controls, which also clean up their
      // edges. Keyboard delete is reserved for edges so the flow can be cut.
      return nodes.map((node) => ({ ...node, deletable: false }));
    },
    [onSaveProject, availableAccounts, selectedAccountId, handleRemoveCharacter, runNodeStatuses]
  );

  // Edges are persisted project data. Legacy projects without a layout get a
  // generated default; after the first graph change the full edge set is saved.
  const buildInitialEdges = useCallback((proj: StudioProject): Edge[] => {
    return resolveCanvasEdges(proj, proj.canvasLayout).map(toFlowEdge);
  }, []);

  const [nodes, setNodes] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  nodesRef.current = nodes;
  edgesRef.current = edges;

  const handleNodesChange = useCallback(
    (changes: NodeChange<Node>[]) => {
      // Filter out redundant dimension changes where measured width and height have not meaningfully changed (< 0.5px)
      const meaningfulChanges = changes.filter((change) => {
        if (change.type !== "dimensions" || !change.dimensions) return true;
        const existingNode = nodesRef.current.find((n) => n.id === change.id);
        if (!existingNode?.measured) return true;
        const dw = Math.abs((existingNode.measured.width || 0) - (change.dimensions.width || 0));
        const dh = Math.abs((existingNode.measured.height || 0) - (change.dimensions.height || 0));
        return dw >= 0.5 || dh >= 0.5;
      });
      if (meaningfulChanges.length > 0) {
        setNodes((nds) => applyNodeChanges(meaningfulChanges, nds));
      }
    },
    [setNodes]
  );

  const focusCanvasNode = useCallback(
    (nodeId: string, label: string) => {
      const node = nodesRef.current.find((item) => item.id === nodeId);
      if (!node) {
        notify("warning", label, "Node tidak ditemukan pada canvas ini.");
        return;
      }
      setNodes((prev) => prev.map((item) => ({ ...item, selected: item.id === nodeId })));
      if (rfInstance) {
        const width = (node as any).measured?.width || 320;
        const height = (node as any).measured?.height || 240;
        rfInstance.setCenter(node.position.x + width / 2, node.position.y + height / 2, {
          zoom: 1.1,
          duration: 400,
        });
      }
      notify("info", label, "Node difokuskan di canvas.");
    },
    [notify, rfInstance, setNodes]
  );

  const isValidCanvasConnection = useCallback((connection: Connection | Edge) => {
    // (allowed source/target types are declared below, after this guard)
    const source = connection.source;
    const target = connection.target;
    if (!source || !target || source === target) return false;

    const sourceType = nodesRef.current.find((node) => node.id === source)?.type;
    const targetType = nodesRef.current.find((node) => node.id === target)?.type;
    if (!sourceType || !targetType) return false;

    const allowedTargets: Record<string, string[]> = {
      characterNode: ["shotNode"],
      textNode: ["shotNode"],
      mediaNode: ["shotNode"],
      shotNode: ["shotNode", "soundtrackNode", "flowBrowserNode", "flowMusicBrowserNode"],
      soundtrackNode: ["flowBrowserNode", "flowMusicBrowserNode"],
      flowBrowserNode: ["flowMusicBrowserNode"],
      flowMusicBrowserNode: [],
    };
    if (!(allowedTargets[sourceType] || []).includes(targetType)) return false;

    // Avoid duplicate route and cycles. Provider nodes are sinks, so cycles here
    // would make the compiled workflow impossible to validate.
    const duplicate = edgesRef.current.some(
      (edge) => edge.source === source && edge.target === target
    );
    if (duplicate) return false;

    const adjacency = new Map<string, string[]>();
    edgesRef.current.forEach((edge) => {
      const list = adjacency.get(edge.source) || [];
      list.push(edge.target);
      adjacency.set(edge.source, list);
    });
    const stack = [target];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === source) return false;
      if (seen.has(current)) continue;
      seen.add(current);
      (adjacency.get(current) || []).forEach((next) => stack.push(next));
    }
    return true;
  }, []);

  const toCanvasRecords = (list: Edge[]): CanvasEdgeRecord[] =>
    list.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle || null,
      targetHandle: e.targetHandle || null,
      animated: e.animated !== false,
    }));

  const persistCanvasGraph = useCallback(
    (project: StudioProject, nextNodes: Node[], nextEdges: Edge[]) => {
      const layout = buildCanvasLayout(project, nextNodes, toCanvasRecords(nextEdges));
      onSaveProject({
        ...project,
        canvasLayout: layout,
        updatedAt: Date.now(),
      });
    },
    [onSaveProject]
  );

  /**
   * Deleting an edge must persist the same way the Unplug buttons do. A deleted
   * Character → Shot edge also removes that assignment from the shot, otherwise
   * the prompt would keep the character the user just disconnected visually.
   */
  const handleEdgesDelete = useCallback(
    (deleted: Edge[]) => {
      const project = activeProjectRef.current;
      if (!project || deleted.length === 0) return;
      const removedIds = new Set(deleted.map((edge) => edge.id));
      const nextEdges = edgesRef.current.filter((edge) => !removedIds.has(edge.id));

      const detached = new Map<string, Set<string>>();
      for (const edge of deleted) {
        if (!edge.source?.startsWith("char-") || !edge.target?.startsWith("shot-")) continue;
        const shotId = edge.target.slice("shot-".length);
        const characterId = edge.source.slice("char-".length);
        const set = detached.get(shotId) || new Set<string>();
        set.add(characterId);
        detached.set(shotId, set);
      }

      const nextProject =
        detached.size === 0
          ? project
          : {
              ...project,
              shots: project.shots.map((shot) =>
                detached.has(shot.id)
                  ? {
                      ...shot,
                      characters: (shot.characters || []).filter(
                        (characterId) => !detached.get(shot.id)!.has(characterId)
                      ),
                    }
                  : shot
              ),
            };

      persistCanvasGraph(nextProject, nodesRef.current, nextEdges);
    },
    [persistCanvasGraph]
  );

  const updateCanvasExtraNode = useCallback(
    (updated: CanvasExtraNode) => {
      const project = activeProjectRef.current;
      if (!project) return;
      onSaveProject({
        ...project,
        canvasNodes: (project.canvasNodes || []).map((node) =>
          node.id === updated.id ? updated : node
        ),
        updatedAt: Date.now(),
      });
    },
    [onSaveProject]
  );

  const removeCanvasExtraNode = useCallback(
    (nodeId: string) => {
      const project = activeProjectRef.current;
      if (!project) return;
      const nextProject = {
        ...project,
        canvasNodes: (project.canvasNodes || []).filter((node) => node.id !== nodeId),
      };
      const nextEdges = edgesRef.current.filter(
        (edge) => edge.source !== nodeId && edge.target !== nodeId
      );
      setEdges(nextEdges);
      persistCanvasGraph(
        nextProject,
        nodesRef.current.filter((node) => node.id !== nodeId),
        nextEdges
      );
    },
    [persistCanvasGraph, setEdges]
  );

  const pickCanvasMedia = useCallback(
    async (nodeId: string, kind: "image" | "video") => {
      const res = await (window as any).api?.studioImportMedia?.(kind);
      if (!res || res.canceled || !res.asset?.filePath) return;
      const project = activeProjectRef.current;
      if (!project) return;
      onSaveProject({
        ...project,
        canvasNodes: (project.canvasNodes || []).map((node) =>
          node.id === nodeId
            ? { ...node, mediaUrl: res.asset.filePath, label: res.asset.filename || node.label }
            : node
        ),
        updatedAt: Date.now(),
      });
    },
    [onSaveProject]
  );

  canvasNodeOpsRef.current = {
    update: updateCanvasExtraNode,
    remove: removeCanvasExtraNode,
    pick: pickCanvasMedia,
  };

  const addCanvasExtraNode = useCallback(
    async (kind: "text" | "image" | "video") => {
      const project = activeProjectRef.current;
      if (!project) return;
      let mediaUrl: string | undefined;
      let label =
        kind === "text" ? "Teks Arahan" : kind === "image" ? "Gambar Referensi" : "Footage Video";
      if (kind !== "text") {
        const res = await (window as any).api?.studioImportMedia?.(kind);
        if (!res || res.canceled || !res.asset?.filePath) return;
        mediaUrl = res.asset.filePath;
        label = res.asset.filename || label;
      }
      onSaveProject({
        ...project,
        canvasNodes: [
          ...(project.canvasNodes || []),
          { id: `${kind}_${Date.now().toString(36)}`, kind, label, text: "", mediaUrl },
        ],
        updatedAt: Date.now(),
      });
    },
    [onSaveProject]
  );

  /**
   * Connects or disconnects a provider edge from the canvas. Provider edges are
   * the run gate: a disconnected Shot or Soundtrack is skipped by Auto-Pilot.
   */
  const setProviderEdge = useCallback(
    (source: string, target: string, connected: boolean) => {
      const project = activeProjectRef.current;
      if (!project) return;
      const exists = edgesRef.current.some((edge) => edge.source === source && edge.target === target);
      if (connected === exists) return;

      const nextEdges = connected
        ? addEdge(
            {
              id: `edge-${source}->${target}`,
              source,
              target,
              sourceHandle: source === soundtrackNodeId() ? "audio-out" : "shot-out",
              targetHandle: target === musicBrowserNodeId() ? "music-in" : "flow-in",
              animated: true,
              style: { stroke: "#D4AF37", strokeWidth: 2 },
            },
            edgesRef.current
          )
        : edgesRef.current.filter((edge) => !(edge.source === source && edge.target === target));

      setEdges(nextEdges);
      persistCanvasGraph(project, nodesRef.current, nextEdges);
    },
    [persistCanvasGraph, setEdges]
  );

  // Synchronize React Flow nodes & edges without destroying moved positions or user connections
  React.useEffect(() => {
    if (!activeProject) {
      lastLoadedProjectIdRef.current = null;
      setNodes([]);
      setEdges([]);
      return;
    }

    // Switching to a DIFFERENT project: initialize new layout and default edges
    if (lastLoadedProjectIdRef.current !== activeProject.id) {
      lastLoadedProjectIdRef.current = activeProject.id;
      setNodes(buildNodes(activeProject, []));
      setEdges(buildInitialEdges(activeProject));
    } else {
      // SAME project: Update data, KEEP user-dragged positions intact!
      setNodes((currentNodes) => buildNodes(activeProject, currentNodes));

      // Hydrate the saved edge set when available; only prune legacy in-memory
      // edges if they point at nodes that no longer exist.
      setEdges((currentEdges) => {
        if (activeProject.canvasLayout) {
          return resolveCanvasEdges(activeProject, activeProject.canvasLayout).map(toFlowEdge);
        }
        const validNodeIds = new Set<string>();
        activeProject.characters.forEach((c) => validNodeIds.add(`char-${c.id}`));
        activeProject.shots.forEach((s) => validNodeIds.add(`shot-${s.id}`));
        validNodeIds.add(soundtrackNodeId());

        return currentEdges.filter(
          (edge) => validNodeIds.has(edge.source) && validNodeIds.has(edge.target)
        );
      });
    }
  }, [activeProject, buildNodes, buildInitialEdges, setNodes, setEdges]);

  const onConnect = useCallback(
    (params: Connection) => {
      const project = activeProjectRef.current;
      if (!project) return;
      const nextEdges = addEdge(
        {
          ...params,
          animated: true,
          style: { stroke: "#D4AF37", strokeWidth: 2 },
        },
        edgesRef.current
      );
      setEdges(nextEdges);

      // A Character → Shot connection also records the assignment in the shot,
      // so project data matches the graph the user drew.
      const source = String(params.source || "");
      const target = String(params.target || "");
      const nextProject =
        source.startsWith("char-") && target.startsWith("shot-")
          ? {
              ...project,
              shots: project.shots.map((shot) =>
                shot.id === target.slice("shot-".length)
                  ? {
                      ...shot,
                      characters: Array.from(
                        new Set([...(shot.characters || []), source.slice("char-".length)])
                      ),
                    }
                  : shot
              ),
            }
          : project;

      persistCanvasGraph(nextProject, nodesRef.current, nextEdges);
    },
    [persistCanvasGraph, setEdges]
  );

  const handleEdgesChange = useCallback(
    (changes: EdgeChange[]) => {
      onEdgesChange(changes);
      if (!changes.some((change) => change.type === "remove")) return;
      const project = activeProjectRef.current;
      if (!project) return;
      const nextEdges = applyEdgeChanges(changes, edgesRef.current);
      setEdges(nextEdges);
      persistCanvasGraph(project, nodesRef.current, nextEdges);
    },
    [onEdgesChange, persistCanvasGraph, setEdges]
  );

  const handleNodeDragStop = useCallback(
    (_event: any, node: Node) => {
      const project = activeProjectRef.current;
      if (!project) return;
      const nextNodes = nodesRef.current.map((item) =>
        item.id === node.id ? { ...item, position: node.position } : item
      );
      setNodes(nextNodes);
      persistCanvasGraph(project, nextNodes, edgesRef.current);
    },
    [persistCanvasGraph, setNodes]
  );

  // Handlers for Hub actions
  const handleCreateNewFlow = () => {
    const newProj: StudioProject = {
      schemaVersion: 2,
      id: `proj_${Date.now()}`,
      title: "Flow Baru Tanpa Judul",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      targetAccountId: availableAccounts[0]?.id || "",
      directorPreset: "Cinematic 4K",
      scriptPayload: "",
      characters: [
        {
          id: "@karakter_1",
          name: "Protagonis",
          description: "Karakter utama dengan gaya modern.",
        },
      ],
      shots: [
        {
          id: `shot_1`,
          shotNumber: 1,
          shotType: "Wide",
          characters: ["@karakter_1"],
          visualPrompt: "Establishing shot, suasana senja sinematik, sudut pandang lebar.",
          narration: "Setiap petualangan selalu dimulai dengan sebuah langkah kecil.",
          durationSeconds: 4,
          status: "idle",
        },
        {
          id: `shot_2`,
          shotNumber: 2,
          shotType: "Close-up",
          characters: ["@karakter_1"],
          visualPrompt: "Close-up wajah penuh determinasi, pantulan cahaya halus.",
          narration: "Dan tekad yang kokoh melampaui segala batas keraguan.",
          durationSeconds: 4,
          status: "idle",
        },
      ],
      soundtrack: {
        prompt: "Cinematic ambient with slow piano and rising electronic pads",
        genreOrMood: "Inspirational Cinematic",
        durationSeconds: 15,
        volume: 0.8,
        status: "idle",
      },
      voiceover: {
        voiceName: "id-ID-ArdiNeural",
        volume: 1.0,
        status: "idle",
      },
      autoDuckingDb: -18,
      burnSubtitles: true,
      exportSettings: {
        format: "mp4",
        resolution: "1080p",
        fps: 30,
        bitrateMbps: 16,
      },
    };

    onSaveProject(newProj);
    onSelectProject(newProj);
  };

  const handleUseTemplate = (tpl: FlowTemplate) => {
    const rawShots = tpl.defaultProject.shots || [];
    const clonedShots: ShotItem[] = rawShots.map((s, idx) => ({
      ...s,
      id: `shot-${Date.now()}-${idx + 1}`,
      shotNumber: idx + 1,
      durationSeconds: s.durationSeconds || 5,
      trimStart: 0,
      trimEnd: s.durationSeconds || 5,
      sourceDuration: s.durationSeconds || 5,
      characters: Array.isArray(s.characters) ? [...s.characters] : [],
      status: "idle",
      progressPercent: 0,
    }));

    const newProj: StudioProject = {
      schemaVersion: 2,
      id: `proj_${Date.now()}`,
      templateId: tpl.id,
      title: `${tpl.title} (Salinan)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: tpl.aspectRatio,
      targetAccountId: availableAccounts[0]?.id || "",
      directorPreset: tpl.badge,
      scriptPayload: tpl.defaultProject.scriptPayload || "",
      characters: tpl.defaultProject.characters ? JSON.parse(JSON.stringify(tpl.defaultProject.characters)) : [],
      shots: clonedShots,
      soundtrack: tpl.defaultProject.soundtrack
        ? { ...tpl.defaultProject.soundtrack }
        : {
            prompt: "Modern background beats",
            genreOrMood: "Modern",
            durationSeconds: 30,
            volume: 0.8,
            status: "idle",
          },
      voiceover: tpl.defaultProject.voiceover
        ? { ...tpl.defaultProject.voiceover }
        : {
            voiceName: "id-ID-ArdiNeural",
            volume: 1.0,
            status: "idle",
          },
      autoDuckingDb: typeof tpl.defaultProject.autoDuckingDb === "number" ? tpl.defaultProject.autoDuckingDb : -18,
      burnSubtitles: typeof tpl.defaultProject.burnSubtitles === "boolean" ? tpl.defaultProject.burnSubtitles : true,
      exportSettings: {
        format: "mp4",
        resolution: "1080p",
        fps: 30,
        bitrateMbps: 16,
      },
    };

    // Hydrate timeline and canvas layout deterministically based on template structure
    newProj.timeline = buildCanonicalTimeline(newProj);
    newProj.canvasLayout = {
      version: 2,
      positions: defaultCanvasPositions(newProj),
      edges: defaultCanvasEdges(newProj),
    };

    onSaveProject(newProj);
    onSelectProject(newProj);
  };

  const handleDuplicateProject = (proj: StudioProject) => {
    const dup: StudioProject = {
      ...proj,
      id: `proj_${Date.now()}`,
      title: `${proj.title} (Duplikat)`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    onSaveProject(dup);
  };

  // Add node buttons in active flow canvas
  const handleAddShot = () => {
    const project = activeProjectRef.current;
    if (!project) return;
    const newShotNum = project.shots.length + 1;
    const newShot: ShotItem = {
      id: `shot_${Date.now()}`,
      shotNumber: newShotNum,
      shotType: "Medium",
      // Wiring is explicit: the user connects a character or Flow on the canvas.
      characters: [],
      visualPrompt: `Adegan kelanjutan shot ${newShotNum}, kamera bergerak maju perlahan.`,
      narration: "",
      durationSeconds: 4,
      status: "idle",
    };

    const baseLayout = {
      ...(project.canvasLayout || {
        version: 1 as const,
        positions: resolveCanvasPositions(project, null),
        edges: [],
      }),
      edges: resolveCanvasEdges(project, project.canvasLayout),
    };
    const nextProjectWithShot: StudioProject = {
      ...project,
      shots: [...project.shots, newShot],
    };
    const newPosition = nextShotPosition(project, baseLayout);
    const positions = {
      ...baseLayout.positions,
      [shotNodeId(newShot.id)]: newPosition,
    };

    // Legacy layouts may have the soundtrack exactly where the next shot goes.
    // Move only that card, preserving every other user position.
    const soundId = soundtrackNodeId();
    const soundtrackPosition = positions[soundId];
    if (
      soundtrackPosition &&
      Math.abs(soundtrackPosition.x - newPosition.x) < 300 &&
      Math.abs(soundtrackPosition.y - newPosition.y) < 160
    ) {
      positions[soundId] = {
        x: newPosition.x + 340,
        y: soundtrackPosition.y,
      };
    }

    const nextProject: StudioProject = {
      ...nextProjectWithShot,
      canvasLayout: {
        version: 2,
        positions,
        edges: addShotEdgeRecords(nextProjectWithShot, baseLayout.edges, newShot.id),
      },
      updatedAt: Date.now(),
    };

    const nextNodes = buildNodes(nextProject, nodesRef.current);
    setNodes(nextNodes);
    setEdges((nextProject.canvasLayout?.edges || []).map(toFlowEdge));
    onSaveProject(nextProject);
  };

  const handleRemoveShot = (shotId: string) => {
    const project = activeProjectRef.current;
    if (!project) return;
    const targetShot = project.shots.find((shot) => shot.id === shotId);
    if (!targetShot) return;
    const hasRenderedMedia = Boolean(targetShot.videoUrl || targetShot.assetId || targetShot.status === "completed");
    if (hasRenderedMedia && !window.confirm(
      `Shot #${targetShot.shotNumber} sudah memiliki video/aset. Hapus shot ini dari canvas? Aset tetap tersimpan di Asset Manager.`
    )) {
      return;
    }
    const remaining = project.shots.filter((shot) => shot.id !== shotId);
    if (remaining.length === project.shots.length) return;
    const reindexed = remaining.map((shot, index) => ({ ...shot, shotNumber: index + 1 }));
    const baseLayout = {
      ...(project.canvasLayout || {
        version: 1 as const,
        positions: resolveCanvasPositions(project, null),
        edges: [],
      }),
      edges: resolveCanvasEdges(project, project.canvasLayout),
    };
    const nextProjectBase: StudioProject = {
      ...project,
      shots: reindexed,
      updatedAt: Date.now(),
    };
    const positions = { ...baseLayout.positions };
    delete positions[shotNodeId(shotId)];
    const nextProject: StudioProject = {
      ...nextProjectBase,
      canvasLayout: {
        version: 2,
        positions,
        edges: removeShotEdgeRecords(nextProjectBase, baseLayout.edges, shotId),
      },
    };

    const nextNodes = buildNodes(
      nextProject,
      nodesRef.current.filter((node) => node.id !== shotNodeId(shotId))
    );
    setNodes(nextNodes);
    setEdges((nextProject.canvasLayout?.edges || []).map(toFlowEdge));
    onSaveProject(nextProject);
  };
  removeShotRef.current = handleRemoveShot;

  /**
   * Detaches a Character from a Shot: removes the canvas edge and the shot's
   * character assignment so the description stops entering the prompt.
   */
  const detachCharacterFromShot = useCallback(
    (shotId: string, characterId: string) => {
      const project = activeProjectRef.current;
      if (!project) return;
      const shotCanvasId = shotNodeId(shotId);
      const characterCanvasId = `char-${characterId}`;
      const nextEdges = edgesRef.current.filter(
        (edge) => !(edge.source === characterCanvasId && edge.target === shotCanvasId)
      );
      const nextShots = project.shots.map((shot) =>
        shot.id === shotId
          ? {
              ...shot,
              characters: Array.isArray(shot.characters)
                ? shot.characters.filter((id) => id !== characterId)
                : [],
            }
          : shot
      );
      setEdges(nextEdges);
      onSaveProject({
        ...project,
        shots: nextShots,
        canvasLayout: buildCanvasLayout(project, nodesRef.current, toCanvasRecords(nextEdges)),
        updatedAt: Date.now(),
      });
    },
    [onSaveProject, setEdges]
  );

  providerLinkRef.current = {
    connectShot: (shotId: string) => setProviderEdge(shotNodeId(shotId), flowBrowserNodeId(), true),
    disconnectShot: (shotId: string) => setProviderEdge(shotNodeId(shotId), flowBrowserNodeId(), false),
    connectMusic: () => setProviderEdge(soundtrackNodeId(), musicBrowserNodeId(), true),
    disconnectMusic: () => setProviderEdge(soundtrackNodeId(), musicBrowserNodeId(), false),
    detachCharacter: detachCharacterFromShot,
  };

  const handleAddCharacter = () => {
    if (!activeProject) return;
    const count = activeProject.characters.length + 1;
    const newChar: CharacterItem = {
      id: `@karakter_${count}`,
      name: `Karakter ${count}`,
      // Empty on purpose: the textarea placeholder is a hint, not prompt text.
      description: "",
    };
    onSaveProject({
      ...activeProject,
      characters: [...activeProject.characters, newChar],
      updatedAt: Date.now(),
    });
  };

  // -------------------------------------------------------------------------
  // CANVAS KEYBOARD: Delete, Ctrl+Z / Ctrl+Shift+Z (redo), Ctrl+C / Ctrl+V
  // -------------------------------------------------------------------------
  const undoCanvasChange = useCallback(() => {
    const previous = canvasHistoryRef.current.pop();
    const current = activeProjectRef.current;
    if (!previous) return false;
    if (current) canvasRedoRef.current.push({ ...current });
    onSaveProjectProp(previous);
    return true;
  }, [onSaveProjectProp]);

  const redoCanvasChange = useCallback(() => {
    const next = canvasRedoRef.current.pop();
    const current = activeProjectRef.current;
    if (!next) return false;
    if (current) canvasHistoryRef.current.push({ ...current });
    onSaveProjectProp(next);
    return true;
  }, [onSaveProjectProp]);

  const copySelection = useCallback(() => {
    const project = activeProjectRef.current;
    const selected = nodesRef.current.filter((node) => node.selected);
    if (!project || selected.length === 0) return false;
    const selectedIds = new Set(selected.map((node) => node.id));
    // Only edges fully inside the selection travel with the clipboard.
    const edges = (project.canvasLayout?.edges || []).filter(
      (edge) => selectedIds.has(edge.source) && selectedIds.has(edge.target)
    );
    canvasClipboardRef.current = {
      nodes: selected.map((node) => ({ ...node, selected: false })),
      edges: edges.map((edge) => ({ ...edge })),
    };
    return true;
  }, []);

  const pasteSelection = useCallback(() => {
    const project = activeProjectRef.current;
    const clipboard = canvasClipboardRef.current;
    if (!project || !clipboard) return false;

    const now = Date.now();
    const idMap = new Map<string, string>();
    const characters: CharacterItem[] = [];
    const shots: ShotItem[] = [];
    const extras: CanvasExtraNode[] = [];
    const positions = { ...resolveCanvasPositions(project, project.canvasLayout) };
    let characterIndex = (project.characters || []).length;
    let nextShotNumber = Math.max(0, ...(project.shots || []).map((shot) => shot.shotNumber || 0)) + 1;

    clipboard.nodes.forEach((node, index) => {
      const position = { x: node.position.x + 48, y: node.position.y + 48 };
      if (node.type === "characterNode") {
        const source = node.data?.character as CharacterItem;
        if (!source) return;
        characterIndex += 1;
        let characterId = `@karakter_${characterIndex}`;
        while (
          (project.characters || []).some((character) => character.id === characterId) ||
          characters.some((character) => character.id === characterId)
        ) {
          characterIndex += 1;
          characterId = `@karakter_${characterIndex}`;
        }
        idMap.set(node.id, `char-${characterId}`);
        characters.push({ ...source, id: characterId, name: `${source.name || characterId} copy` });
        positions[`char-${characterId}`] = position;
      } else if (node.type === "shotNode") {
        const source = node.data?.shot as ShotItem;
        if (!source) return;
        const shotId = `shot_${now}_${index}`;
        idMap.set(node.id, `shot-${shotId}`);
        shots.push({
          ...source,
          id: shotId,
          shotNumber: nextShotNumber++,
          characters: [],
          status: "idle",
          progressPercent: 0,
          videoUrl: undefined,
          assetId: undefined,
          ttsAudioPath: undefined,
          ttsAssetId: undefined,
          errorMsg: undefined,
        });
        positions[`shot-${shotId}`] = position;
      } else if (node.type === "textNode" || node.type === "mediaNode") {
        const source = node.data?.node as CanvasExtraNode;
        if (!source) return;
        const nodeId = `${source.kind}_${now}_${index}`;
        idMap.set(node.id, nodeId);
        extras.push({ ...source, id: nodeId });
        positions[nodeId] = position;
      }
    });

    if (idMap.size === 0) return false;

    const copiedEdges: CanvasEdgeRecord[] = clipboard.edges
      .filter((edge) => idMap.has(edge.source) && idMap.has(edge.target))
      .map((edge, index) => ({
        ...edge,
        id: `edge-copy-${now}-${index}`,
        source: idMap.get(edge.source)!,
        target: idMap.get(edge.target)!,
      }));

    const nextProject: StudioProject = {
      ...project,
      characters: [...(project.characters || []), ...characters],
      shots: [...(project.shots || []), ...shots],
      canvasNodes: [...(project.canvasNodes || []), ...extras],
      canvasLayout: {
        version: 2,
        positions,
        edges: [...(project.canvasLayout?.edges || []), ...copiedEdges],
      },
      updatedAt: now,
    };

    onSaveProject(nextProject);
    return true;
  }, [onSaveProject]);

  const deleteSelectedNodes = useCallback(() => {
    const project = activeProjectRef.current;
    const selected = nodesRef.current.filter((node) => node.selected);
    if (!project || selected.length === 0) return false;

    const characterIds = new Set<string>();
    const shotIds = new Set<string>();
    const extraIds = new Set<string>();
    const deletedNodeIds = new Set<string>();
    for (const node of selected) {
      const data = node.data as any;
      if (node.type === "characterNode" && data?.character?.id) {
        characterIds.add(data.character.id);
        deletedNodeIds.add(node.id);
      } else if (node.type === "shotNode" && data?.shot?.id) {
        shotIds.add(data.shot.id);
        deletedNodeIds.add(node.id);
      } else if ((node.type === "textNode" || node.type === "mediaNode") && data?.node?.id) {
        extraIds.add(data.node.id);
        deletedNodeIds.add(node.id);
      }
    }
    if (deletedNodeIds.size === 0) return false;

    const positions = { ...resolveCanvasPositions(project, project.canvasLayout) };
    deletedNodeIds.forEach((id) => delete positions[id]);

    const nextProject: StudioProject = {
      ...project,
      characters: (project.characters || []).filter((character) => !characterIds.has(character.id)),
      shots: (project.shots || [])
        .filter((shot) => !shotIds.has(shot.id))
        .map((shot) => ({
          ...shot,
          characters: (shot.characters || []).filter((id) => !characterIds.has(id)),
        })),
      canvasNodes: (project.canvasNodes || []).filter((node) => !extraIds.has(node.id)),
      canvasLayout: {
        version: 2,
        positions,
        edges: (project.canvasLayout?.edges || []).filter(
          (edge) => !deletedNodeIds.has(edge.source) && !deletedNodeIds.has(edge.target)
        ),
      },
      updatedAt: Date.now(),
    };

    onSaveProject(nextProject);
    return true;
  }, [onSaveProject]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      // Never hijack typing surfaces: native text undo/copy must keep working.
      if (typing) return;

      if (mod && key === "z") {
        event.preventDefault();
        if (event.shiftKey) redoCanvasChange();
        else undoCanvasChange();
        return;
      }
      if (mod && key === "y") {
        event.preventDefault();
        redoCanvasChange();
        return;
      }
      if (mod && key === "c") {
        if (copySelection()) event.preventDefault();
        return;
      }
      if (mod && key === "v") {
        if (pasteSelection()) event.preventDefault();
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        deleteSelectedNodes();
        // Edges are handled by React Flow's own deleteKeyCode.
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undoCanvasChange, redoCanvasChange, copySelection, pasteSelection, deleteSelectedNodes]);

  // Real-time project duration calculations
  const totalDurationSeconds = useMemo(() => {
    if (!activeProject) return 0;
    return activeProject.shots.reduce((acc, s) => acc + (s.durationSeconds || 5), 0);
  }, [activeProject]);

  const totalNarrationWords = useMemo(() => {
    if (!activeProject) return 0;
    return activeProject.shots.reduce((acc, s) => {
      const words = s.narration ? s.narration.trim().split(/\s+/).filter(Boolean).length : 0;
      return acc + words;
    }, 0);
  }, [activeProject]);

  const formatDurationDisplay = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const flowSessionStatus = String(flowStatus?.status || "NOT_INITIALIZED");
  const flowSessionReady = Boolean(flowStatus?.isReady);
  const flowStatusLabel = flowSessionReady
    ? "Siap"
    : flowSessionStatus === "AUTH_REQUIRED" || flowSessionStatus === "AUTHENTICATING"
    ? "Perlu Login"
    : flowSessionStatus === "ERROR" ||
      flowSessionStatus === "PROVIDER_ERROR" ||
      flowSessionStatus === "NAVIGATION_ERROR" ||
      flowSessionStatus === "FLOW_UNAVAILABLE" ||
      flowSessionStatus === "DISCONNECTED"
    ? "Gagal / Terputus"
    : flowSessionStatus === "NOT_INITIALIZED"
    ? "Belum Diperiksa"
    : "Belum Siap";
  const flowStatusDotClass = flowSessionReady
    ? "bg-success animate-pulse"
    : flowSessionStatus === "AUTH_REQUIRED" || flowSessionStatus === "AUTHENTICATING"
    ? "bg-warning"
    : flowSessionStatus === "ERROR" ||
      flowSessionStatus === "PROVIDER_ERROR" ||
      flowSessionStatus === "NAVIGATION_ERROR" ||
      flowSessionStatus === "FLOW_UNAVAILABLE" ||
      flowSessionStatus === "DISCONNECTED"
    ? "bg-danger"
    : "bg-text-muted";

  const displayEdges = useMemo(() => {
    const isRunning = (status?: string) =>
      status === "running" || status === "downloading" || status === "submitting";
    const isFailed = (status?: string) =>
      status === "failed" ||
      status === "error" ||
      status === "blocked" ||
      status === "download_failed" ||
      status === "generation_failed";
    return edges.map((edge) => {
      const sourceStatus = runNodeStatuses[edge.source];
      const targetStatus = runNodeStatuses[edge.target];
      const running = isRunning(sourceStatus) || isRunning(targetStatus);
      const failed = isFailed(sourceStatus) || isFailed(targetStatus);
      const completed = sourceStatus === "completed" && targetStatus === "completed";
      return {
        ...edge,
        animated: running,
        style: {
          ...(edge.style || {}),
          stroke: failed ? "#F43F5E" : completed ? "#10B981" : running ? "#D4AF37" : (edge.style?.stroke || "#4B5563"),
          strokeWidth: running || failed ? 2.5 : 1.5,
        },
      };
    });
  }, [edges, runNodeStatuses]);

  // Re-compute preview shots live whenever script or auto-pace options change
  React.useEffect(() => {
    if (!scriptInput.trim()) {
      setPreviewShots([]);
      return;
    }
    const generated = autoPaceScriptToShots(scriptInput, {
      mode: autoPaceMode,
      targetTotalSeconds,
      customShotSeconds,
      characterTag: selectedCharForPacing || undefined,
    });
    setPreviewShots(generated);
  }, [scriptInput, autoPaceMode, targetTotalSeconds, customShotSeconds, selectedCharForPacing]);

  const handleUpdatePreviewShotDuration = (index: number, delta: number) => {
    setPreviewShots((prev) => {
      const copy = [...prev];
      const cur = copy[index];
      if (!cur) return prev;
      const newDur = Math.min(15, Math.max(3, cur.durationSeconds + delta));
      copy[index] = { ...cur, durationSeconds: newDur };
      return copy;
    });
  };

  const handleApplyAutoPacedShots = () => {
    if (!activeProject || previewShots.length === 0) return;

    const existingShots = activeProject.shots;
    if (!autoPaceAppend && existingShots.length > 0) {
      const hasMedia = existingShots.some((shot) => shot.videoUrl || shot.assetId || shot.status === "completed");
      const message = hasMedia
        ? "Auto-Pace akan mengganti semua shot. Shot yang sudah memiliki video/aset akan dilepas dari project (aset tetap di Asset Manager). Lanjutkan?"
        : `Auto-Pace akan mengganti ${existingShots.length} shot yang ada. Lanjutkan?`;
      if (!window.confirm(message)) return;
    }

    const appendedShots = autoPaceAppend
      ? previewShots.map((shot, index) => ({
          ...shot,
          id: `shot_${Date.now()}_append_${index + 1}`,
          shotNumber: existingShots.length + index + 1,
        }))
      : previewShots;

    onSaveProject({
      ...activeProject,
      scriptPayload: scriptInput,
      shots: autoPaceAppend ? [...existingShots, ...appendedShots] : appendedShots,
      // Shot IDs and graph structure changed; let the canvas rebuild a
      // deterministic layout instead of keeping stale positions/edges.
      canvasLayout: undefined,
      updatedAt: Date.now(),
    });

    setShowAutoPaceModal(false);
  };

  // Real Auto-Pilot pipeline events. Success is only accepted when the backend
  // returns a validated master file path; progress copy alone can never finish.
  useEffect(() => {
    const api = (window as any).api;
    if (!api) return;

    const unsubProgress = api.onStudioAutoPilotProgress?.((session: any) => {
      if (!session) return;
      const percent = Math.max(0, Math.min(100, Number(session.overallProgressPercent) || 0));
      const state = String(session.state || "");
      const hasMaster = Boolean(session.masterVideoPath);
      const failed = state === "FAILED" || state === "CANCELLED";
      if (session.nodeStatuses && typeof session.nodeStatuses === "object") {
        setRunNodeStatuses(session.nodeStatuses);
      }
      setAutoPilotProgress({
        step: state === "SUCCESS" ? 4 : Math.max(1, Math.min(4, Math.ceil(percent / 25) || 1)),
        totalSteps: 4,
        currentAction: session.currentActionMessage || "Menjalankan pipeline Auto-Pilot...",
        completed: state === "SUCCESS" && hasMaster,
        finalVideoUrl: hasMaster ? session.masterVideoPath : undefined,
        progressPercent: percent,
        error: failed
          ? session.error || session.currentActionMessage || `Pipeline berhenti (${state}).`
          : state === "SUCCESS" && !hasMaster
          ? "Pipeline selesai tanpa master video yang tervalidasi."
          : undefined,
        sessionId: session.sessionId,
      });
    });

    const unsubCompleted = api.onStudioAutoPilotCompleted?.((data: any) => {
      const masterPath = data?.masterVideoPath || data?.session?.masterVideoPath;
      if (!masterPath) {
        setAutoPilotProgress((prev) => ({
          ...prev,
          completed: false,
          error: "Pipeline melaporkan selesai tanpa berkas master video.",
        }));
        return;
      }
      if (data?.project) onSaveProject(data.project);
      setAutoPilotProgress({
        step: 4,
        totalSteps: 4,
        currentAction: "Master video selesai dan tervalidasi.",
        completed: true,
        finalVideoUrl: masterPath,
        progressPercent: 100,
        sessionId: data?.session?.sessionId,
      });
      if (data?.session?.nodeStatuses) setRunNodeStatuses(data.session.nodeStatuses);
    });

    const unsubError = api.onStudioAutoPilotError?.((err: any) => {
      setAutoPilotProgress((prev) => ({
        ...prev,
        completed: false,
        error: err?.error || "Pipeline Auto-Pilot gagal.",
      }));
    });

    return () => {
      unsubProgress?.();
      unsubCompleted?.();
      unsubError?.();
    };
  }, [onSaveProject]);

  // The workflow engine writes shots, overlays and renderState straight to the
  // backend. Refresh the renderer copy as soon as a validated master exists,
  // otherwise "Buka di Studio Editor" opens the pre-run project and shows a
  // timeline/preview that differs from the master that was just produced.
  const syncedMasterRef = useRef<string>("");
  useEffect(() => {
    if (!autoPilotProgress.completed) return;
    const syncKey = autoPilotProgress.finalVideoUrl || "completed";
    if (syncedMasterRef.current === syncKey) return;
    syncedMasterRef.current = syncKey;
    const api = (window as any).api;
    const projectId = activeProjectRef.current?.id;
    if (!api?.studioGetProject || !projectId) return;
    let cancelled = false;
    api
      .studioGetProject(projectId)
      .then((latest: any) => {
        if (!cancelled && latest?.id === projectId) onSaveProjectProp(migrateStudioProject(latest));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [autoPilotProgress.completed, autoPilotProgress.finalVideoUrl, onSaveProjectProp]);

  // Canonical workflow-engine events. This is the primary execution channel;
  // the legacy Auto-Pilot subscription above remains only for older builds.
  useEffect(() => {
    const api = (window as any).api;
    if (!api?.onStudioExecutionEvent) return;
    const projectId = activeProjectRef.current?.id;
    if (!projectId) return;

    let mounted = true;
    setExecutionHistory([]);
    setExecutionId(null);
    setRunNodeStatuses({});
    setRunNodeProgress({});
    setExecutionLogs([]);
    const unsubscribe = api.onStudioExecutionEvent((payload: any) => {
      if (!mounted) return;
      const execution = payload?.execution;
      if (!execution || !executionBelongsToProject(execution, activeProjectRef.current?.id)) return;
      applyExecutionSnapshot(execution);
      setExecutionHistory((prev) => [execution, ...prev.filter((item) => item.executionId !== execution.executionId)].slice(0, 5));
      if (execution.status === "running" || execution.status === "queued" || execution.status === "validating") {
        setIsAutoPiloting(true);
      }
    });

    api.studioGetActiveExecution?.(projectId).then((execution: any) => {
      if (!mounted || !execution) return;
      applyExecutionSnapshot(execution);
      setIsAutoPiloting(true);
    }).catch(() => {});
    api.studioListExecutions?.(projectId, 5).then((list: any[]) => {
      if (mounted && Array.isArray(list)) setExecutionHistory(list);
    }).catch(() => {});

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [activeProject?.id, applyExecutionSnapshot]);

  const startAutoPilot = async () => {
    const project = activeProjectRef.current;
    if (!project) return;
    const api = (window as any).api;
    if (!api?.studioStartAutoPilot) {
      setIsAutoPiloting(true);
      setAutoPilotProgress({
        step: 0,
        totalSteps: 4,
        currentAction: "Pipeline Auto-Pilot tidak tersedia di lingkungan ini.",
        completed: false,
        error: "Renderer backend Auto-Pilot tidak tersedia. Tidak ada output yang dibuat.",
      });
      return;
    }

    const accountId = selectedAccountId || project.targetAccountId;
    if (!accountId) {
      setIsAutoPiloting(true);
      setAutoPilotProgress({
        step: 0,
        totalSteps: 4,
        currentAction: "Akun Google Flow belum dipilih.",
        completed: false,
        error: "Pilih akun Google Flow terlebih dahulu. Auto-Pilot tidak dijalankan.",
      });
      return;
    }

    setIsAutoPiloting(true);
    setRunNodeStatuses({});
    setExecutionId(null);
    setExecutionLogs([]);
    setAutoPilotProgress({
      step: 1,
      totalSteps: 4,
      currentAction: "Memvalidasi sesi Google Flow dan kesiapan pipeline...",
      completed: false,
      progressPercent: 0,
    });

    if (api.studioStartExecution) {
      try {
        const execution = await api.studioStartExecution({
          project,
          accountId,
          expectedProjectRevision: project.revision,
        });
        if (execution) applyExecutionSnapshot(execution);
        if (execution?.status === "failed" || execution?.status === "cancelled") {
          setAutoPilotProgress((prev) => ({
            ...prev,
            completed: false,
            error: execution.error || (execution.status === "cancelled" ? "Eksekusi dibatalkan." : "Workflow gagal."),
          }));
        }
      } catch (err: any) {
        setAutoPilotProgress((prev) => ({
          ...prev,
          completed: false,
          error: err?.message || String(err),
        }));
      }
      return;
    }

    try {
      const res = await api.studioStartAutoPilot({ project, accountId });
      if (res?.success && res.session?.masterVideoPath) {
        if (res.project) onSaveProject(res.project);
        setAutoPilotProgress({
          step: 4,
          totalSteps: 4,
          currentAction: "Master video selesai dan tervalidasi.",
          completed: true,
          finalVideoUrl: res.session.masterVideoPath,
          progressPercent: 100,
          sessionId: res.session.sessionId,
        });
      } else {
        setAutoPilotProgress((prev) => ({
          ...prev,
          completed: false,
          error:
            res?.error ||
            res?.session?.error ||
            "Pipeline tidak menghasilkan master video yang tervalidasi.",
        }));
      }
    } catch (err: any) {
      setAutoPilotProgress((prev) => ({
        ...prev,
        completed: false,
        error: err?.message || String(err),
      }));
    }
  };

  // Filter templates
  const filteredTemplates = useMemo(() => {
    if (templateFilter === "all") return STUDIO_TEMPLATES;
    return STUDIO_TEMPLATES.filter((t) => t.category === templateFilter);
  }, [templateFilter]);

  // ---------------------------------------------------------------------------
  // RENDER: HUB / ONBOARDING VIEW (When no project is opened)
  // ---------------------------------------------------------------------------
  if (!activeProject) {
    return (
      <div className="flex-1 flex flex-col min-h-0 bg-[#0D0F12] text-text-primary overflow-y-auto selection:bg-[#D4AF37]/30 selection:text-white">
        {/* HERO SECTION MATCHING USER'S SCREENSHOT */}
        <div className="relative pt-12 pb-16 px-8 border-b border-[#1E222B] overflow-hidden bg-gradient-to-b from-[#14171E] to-[#0D0F12]">
          {/* Subtle background nodes & connecting glow wires */}
          <div className="absolute inset-0 pointer-events-none opacity-25">
            <div className="absolute top-8 right-24 w-80 h-44 rounded-2xl bg-[#181B22] border border-[#2D3340] shadow-2xl p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] text-[#D4AF37]">
                <span className="flex items-center gap-1.5 font-bold">
                  <Film size={12} /> Image Generator 1
                </span>
                <span className="w-2 h-2 rounded-full bg-success"></span>
              </div>
              <div className="h-24 rounded-lg bg-gradient-to-tr from-rose-950 via-slate-900 to-amber-950 flex items-center justify-center border border-white/5">
                <Sparkles size={24} className="text-[#D4AF37]/50" />
              </div>
              <div className="flex items-center justify-between text-[10px] text-text-muted">
                <span>Veo 2.0 • 16:9</span>
                <span className="px-2 py-0.5 rounded-full bg-accent/20 text-accent font-semibold font-mono">
                  100% Run
                </span>
              </div>
            </div>
            {/* Curved wire SVG */}
            <svg className="absolute inset-0 w-full h-full">
              <path
                d="M 220 50 C 400 50, 450 110, 720 110"
                fill="none"
                stroke="#D4AF37"
                strokeWidth="1.5"
                strokeDasharray="4 4"
                className="opacity-40"
              />
            </svg>
          </div>

          <div className="relative max-w-5xl mx-auto flex flex-col items-start gap-4">
            {/* Glowing + New Flow button as seen in reference image */}
            <button
              onClick={handleCreateNewFlow}
              className="px-6 py-2.5 rounded-full bg-gradient-to-r from-slate-100 via-slate-200 to-slate-300 text-slate-950 font-bold text-sm shadow-[0_0_25px_rgba(255,255,255,0.25)] hover:shadow-[0_0_35px_rgba(212,175,55,0.4)] hover:brightness-110 flex items-center gap-2 transition-all transform hover:-translate-y-0.5 active:translate-y-0"
            >
              <Plus size={16} strokeWidth={2.5} />
              <span>+ New Flow</span>
            </button>

            <div className="mt-2 text-2xl font-bold tracking-tight text-text-primary flex items-center gap-3">
              <span>Account Manager Content Studio</span>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/30 font-mono">
                VEOS + FLOW
              </span>
            </div>
            <p className="text-xs text-text-muted max-w-xl leading-relaxed">
              Buat video sinematik, video storytelling, iklan viral, dan video otomatis dengan orkestrasi
              Google Flow Veo, Flow Music, dan Edge-TTS bebas kuota.
            </p>
          </div>
        </div>

        {/* SUBTABS: MY FLOWS | TEMPLATES */}
        <div className="max-w-5xl mx-auto w-full px-8 pt-8 pb-16 flex-1 flex flex-col">
          <div className="flex items-center gap-8 border-b border-[#232733] pb-4 mb-6">
            <button
              onClick={() => setHubTab("flows")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "flows"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-[#D4AF37] after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              My Flows ({projects.length})
            </button>
            <button
              onClick={() => setHubTab("templates")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "templates"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-[#D4AF37] after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              Templates ({STUDIO_TEMPLATES.length})
            </button>
            <button
              onClick={() => setHubTab("assets")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "assets"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-[#D4AF37] after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              Asset Manager ({canonicalAssets.length})
            </button>
          </div>

          {/* TAB 1: MY FLOWS */}
          {hubTab === "flows" && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {/* Dotted + New Flow card matching user reference image */}
              <button
                onClick={handleCreateNewFlow}
                className="group h-56 rounded-2xl border-2 border-dashed border-[#2B303C] hover:border-[#D4AF37] bg-[#101217] hover:bg-[#13161D] p-6 flex flex-col items-center justify-center gap-3 transition-all duration-200 relative overflow-hidden"
                style={{
                  backgroundImage: "radial-gradient(#262B37 1px, transparent 1px)",
                  backgroundSize: "16px 16px",
                }}
              >
                <div className="w-12 h-12 rounded-full bg-[#181B22] border border-[#2E3442] group-hover:border-[#D4AF37] group-hover:shadow-[0_0_15px_rgba(212,175,55,0.3)] flex items-center justify-center text-text-muted group-hover:text-[#D4AF37] transition-all">
                  <Plus size={22} />
                </div>
                <div className="text-sm font-bold text-text-primary group-hover:text-[#D4AF37] transition-colors">
                  New Flow
                </div>
                <div className="text-[11px] text-text-muted text-center max-w-[200px]">
                  Mulai kanvas baru dari nol dengan nodes fleksibel
                </div>
              </button>

              {/* Saved User Flows */}
              {projects.map((proj) => {
                const totalDur = proj.shots.reduce((acc, s) => acc + (s.durationSeconds || 4), 0);
                return (
                  <div
                    key={proj.id}
                    className="h-56 rounded-2xl bg-[#14161C] border border-[#242934] hover:border-[#D4AF37]/60 hover:shadow-2xl p-5 flex flex-col justify-between transition-all duration-200 group relative"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-[#D4AF37]/10 text-[#D4AF37] border border-[#D4AF37]/20 font-bold">
                          {proj.aspectRatio}
                        </span>
                        <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDuplicateProject(proj);
                            }}
                            title="Duplikat Flow"
                            className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-surface transition-colors"
                          >
                            <Copy size={13} />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setDeleteConfirmProj(proj);
                            }}
                            title="Hapus Flow"
                            className="p-1 rounded text-text-muted hover:text-danger hover:bg-danger/10 transition-colors"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      <div
                        onClick={() => onSelectProject(proj)}
                        className="mt-3 cursor-pointer group-hover:text-[#D4AF37] transition-colors"
                      >
                        <h3 className="font-bold text-sm text-text-primary line-clamp-1">{proj.title}</h3>
                        <p className="text-[11px] text-text-muted mt-1 font-mono">
                          {proj.shots.length} Shot • {proj.characters.length} Karakter • ±{totalDur}s
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-[#232733] pt-3 flex items-center justify-between">
                      <div className="text-[10px] text-text-muted">
                        Update {new Date(proj.updatedAt).toLocaleDateString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onSelectProject(proj)}
                          className="px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-semibold text-text-primary hover:border-[#D4AF37] hover:text-[#D4AF37] flex items-center gap-1 transition-all"
                        >
                          <Layers size={12} /> Buka Flow
                        </button>
                        <button
                          onClick={() => onOpenEditor(proj)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#D4AF37] text-xs font-semibold hover:bg-[#D4AF37] hover:text-sidebar flex items-center gap-1 transition-all"
                          title="Buka di Studio Editor"
                        >
                          <Film size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* TAB 2: TEMPLATES CATALOG */}
          {hubTab === "templates" && (
            <div className="space-y-6">
              {/* Category Filters */}
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: "all", label: "Semua Template" },
                  { id: "creator", label: "Kreator & Viral" },
                  { id: "ads", label: "Iklan & Ads" },
                  { id: "film", label: "Sinematik & Cerita" },
                  { id: "ambience", label: "Musik & Suasana" },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setTemplateFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                      templateFilter === cat.id
                        ? "bg-[#D4AF37] text-sidebar shadow-gold-glow"
                        : "bg-surface border border-border text-text-muted hover:text-text-primary hover:border-[#D4AF37]/40"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Template Cards Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredTemplates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="group rounded-2xl bg-[#14161C] border border-[#242934] hover:border-[#D4AF37]/60 hover:shadow-2xl overflow-hidden flex flex-col justify-between transition-all duration-300"
                  >
                    {/* Thumbnail Preview Banner */}
                    <div className="relative h-44 w-full bg-[#0D0F12] overflow-hidden">
                      {tpl.thumbnailUrl ? (
                        <img
                          src={tpl.thumbnailUrl}
                          alt={tpl.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-tr from-slate-900 to-[#14161C]">
                          <Film size={28} className="text-[#D4AF37]/30" />
                        </div>
                      )}
                      {/* Gradient Overlay for crisp contrast */}
                      <div className="absolute inset-0 bg-gradient-to-t from-[#14161C] via-[#14161C]/30 to-transparent" />

                      {/* Top Floating Badges */}
                      <div className="absolute top-3 left-3 flex items-center gap-1.5">
                        <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-[#14161C]/85 backdrop-blur-md text-[#D4AF37] border border-[#D4AF37]/40 font-bold shadow-md">
                          {tpl.badge}
                        </span>
                      </div>
                      <div className="absolute top-3 right-3">
                        <span className="text-[10px] font-mono text-white/95 bg-[#14161C]/85 backdrop-blur-md px-2 py-0.5 rounded-full border border-white/10 font-semibold shadow-md">
                          {tpl.aspectRatio} • {tpl.estimatedDuration}
                        </span>
                      </div>
                    </div>

                    <div className="p-5 pt-1 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="font-bold text-sm text-text-primary group-hover:text-[#D4AF37] transition-colors">
                          {tpl.title}
                        </h3>
                        <p className="text-xs text-text-muted mt-1.5 leading-relaxed line-clamp-2">
                          {tpl.description}
                        </p>

                        <div className="mt-3.5 p-2 rounded-lg bg-[#0D0F12] border border-[#232733] text-[10px] text-text-muted">
                          <span className="text-text-secondary font-medium">BGM: </span>
                          {tpl.defaultProject.soundtrack?.genreOrMood || "Cinematic"} •{" "}
                          {tpl.defaultProject.shots?.length || 0} Shot Siap Pakai
                        </div>
                      </div>

                      <div className="mt-5 pt-3 border-t border-[#232733] flex justify-end">
                        <button
                          onClick={() => handleUseTemplate(tpl)}
                          className="w-full py-2.5 rounded-xl gold-btn-gradient text-sidebar font-bold text-xs shadow-gold-glow flex items-center justify-center gap-1.5 hover:brightness-110 transition-all active:scale-[0.99]"
                        >
                          <Sparkles size={14} /> Gunakan Template
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: ASSET MANAGER CATALOG */}
          {hubTab === "assets" && (
            <div className="flex-1 flex flex-col space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-sm text-text-muted">
                  Total {canonicalAssets.length} aset video tersimpan di canonical storage
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setIsBulkAssetMode((v) => !v);
                      setSelectedAssetIds(new Set());
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                      isBulkAssetMode
                        ? "border-[#D4AF37] text-[#D4AF37] bg-[#D4AF37]/10"
                        : "border-[#2B303C] text-text-muted hover:border-[#D4AF37] hover:text-text-primary"
                    }`}
                    title="Mode pilih massal"
                  >
                    <CheckSquare size={12} />
                    <span>{isBulkAssetMode ? "Selesai Pilih" : "Pilih Massal"}</span>
                  </button>
                  {isBulkAssetMode && (
                    <>
                      <button
                        onClick={() => {
                          if (selectedAssetIds.size === canonicalAssets.length) {
                            setSelectedAssetIds(new Set());
                          } else {
                            setSelectedAssetIds(new Set(canonicalAssets.map((a) => a.id)));
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-[#2B303C] hover:border-[#D4AF37] text-xs text-text-muted hover:text-text-primary flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        {selectedAssetIds.size === canonicalAssets.length ? "Batal Semua" : "Pilih Semua"}
                      </button>
                      <button
                        onClick={handleBulkDeleteAssets}
                        disabled={selectedAssetIds.size === 0}
                        className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 size={12} />
                        <span>Hapus ({selectedAssetIds.size})</span>
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => loadAssets(true)}
                    disabled={isRefreshingAssets}
                    className="px-3 py-1.5 rounded-lg border border-[#2B303C] hover:border-[#D4AF37] text-xs text-text-muted hover:text-text-primary flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                    title="Segarkan daftar aset"
                  >
                    <RefreshCw size={12} className={isRefreshingAssets ? "animate-spin" : ""} />
                    <span>{isRefreshingAssets ? "Memuat..." : "Segarkan"}</span>
                  </button>
                </div>
              </div>

              {canonicalAssets.length === 0 ? (
                <div className="h-64 rounded-2xl border-2 border-dashed border-[#2B303C] bg-[#101217] flex flex-col items-center justify-center gap-2 text-text-muted">
                  <Film size={32} className="opacity-40" />
                  <p className="text-sm">Belum ada aset media terdaftar</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {canonicalAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="rounded-2xl border border-[#262B37] bg-[#101217] p-5 flex flex-col justify-between gap-4 transition-all hover:border-[#D4AF37]/50"
                    >
                      <div className="space-y-2">
                                              <div className="flex items-center justify-between gap-2">
                        {isBulkAssetMode && (
                          <input
                            type="checkbox"
                            checked={selectedAssetIds.has(asset.id)}
                            onChange={() => toggleAssetSelection(asset.id)}
                            className="shrink-0 accent-[#D4AF37] cursor-pointer"
                          />
                        )}
                        <span className="font-bold text-sm text-text-primary truncate" title={asset.filename}>
                            {asset.filename}
                          </span>
                          {asset.recoveryStatus === "recovered_unassigned" ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              Pulih (Belum Terkait)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                              Terverifikasi
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-text-muted space-y-1">
                          <div>Durasi: {asset.duration ? `${asset.duration.toFixed(2)}s` : "-"}</div>
                          <div>Resolusi: {asset.width && asset.height ? `${asset.width}x${asset.height}` : "-"}</div>
                          <div>Ukuran: {(asset.sizeBytes / 1024 / 1024).toFixed(2)} MB</div>
                          {asset.providerMediaId && (
                            <div className="text-[10px] font-mono text-text-muted truncate">
                              Media ID: {asset.providerMediaId}
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="pt-3 border-t border-[#232733] flex items-center justify-between">
                        <span className="text-[10px] text-text-muted">
                          {asset.provider || "google_flow"}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              if ((window as any).api?.showItemInFolder) {
                                (window as any).api.showItemInFolder(asset.filePath);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-surface hover:bg-[#202530] text-xs text-text-muted hover:text-text-primary transition-all cursor-pointer"
                          >
                            Buka Berkas
                          </button>
                          <button
                            onClick={() => handleDeleteAsset(asset.id, asset.filename)}
                            className="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 transition-all cursor-pointer"
                            title="Hapus berkas aset permanen"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* DELETE CONFIRMATION MODAL */}
        {deleteConfirmProj && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
            <div className="w-full max-w-md rounded-2xl bg-[#14161C] border border-[#2B303C] shadow-2xl p-6 text-text-primary space-y-4">
              <div className="flex items-center gap-3 text-danger">
                <div className="w-10 h-10 rounded-xl bg-danger/10 border border-danger/30 flex items-center justify-center">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-text-primary">Hapus Project Flow?</h3>
                  <p className="text-xs text-text-muted mt-0.5">Tindakan ini tidak dapat dibatalkan.</p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[#0D0F12] border border-[#2B303C] text-xs">
                <span className="text-text-muted">Judul: </span>
                <span className="font-semibold text-text-primary">{deleteConfirmProj.title}</span>
              </div>

              {/* Disk cache checkbox requested by user */}
              <label className="flex items-start gap-2.5 text-xs text-text-secondary cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={purgeCacheFiles}
                  onChange={(e) => setPurgeCacheFiles(e.target.checked)}
                  className="mt-0.5 rounded border-[#2B303C] text-[#D4AF37] focus:ring-0"
                />
                <span>Hapus juga file rekaman clip video dan audio cache dari disk</span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  onClick={() => setDeleteConfirmProj(null)}
                  className="px-4 py-2 rounded-xl bg-surface border border-border text-xs font-semibold text-text-secondary hover:text-text-primary"
                >
                  Batal
                </button>
                <button
                  onClick={() => {
                    onDeleteProject(deleteConfirmProj.id, purgeCacheFiles);
                    setDeleteConfirmProj(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-danger text-white text-xs font-bold hover:bg-danger/90 transition-colors"
                >
                  Ya, Hapus Flow
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // RENDER: ACTIVE FLOW CANVAS (REACT FLOW NODE GRAPH)
  // ---------------------------------------------------------------------------
  return (
    <div className="flex-1 flex flex-col min-h-0 bg-[#0D0F12] text-text-primary relative overflow-hidden">
      {/* CANVAS SUB-HEADER */}
      <div className="h-14 px-6 border-b border-[#232733] bg-[#14161C] flex items-center justify-between gap-4 shrink-0 z-10">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => onSelectProject(null)}
            className="h-8 px-2.5 rounded-lg bg-surface border border-border hover:border-[#D4AF37] text-text-secondary hover:text-[#D4AF37] flex items-center gap-1.5 text-xs font-medium transition-all"
            title="Kembali ke Daftar Flow"
          >
            <ArrowLeft size={14} /> Hub
          </button>

          <div className="h-4 w-[1px] bg-[#2B303B]"></div>

          <input
            type="text"
            value={activeProject.title}
            onChange={(e) =>
              onSaveProject({
                ...activeProject,
                title: e.target.value,
                updatedAt: Date.now(),
              })
            }
            className="font-bold text-sm bg-transparent border-b border-transparent hover:border-[#3A404F] focus:border-[#D4AF37] px-1 py-0.5 text-text-primary focus:outline-none min-w-[200px]"
            placeholder="Judul Project..."
          />

          {/* Aspect Ratio Selector */}
          <div className="flex items-center bg-[#0D0F12] border border-[#2B303B] rounded-lg p-0.5 text-[11px]">
            {(["16:9", "9:16", "2.39:1", "1:1"] as AspectRatio[]).map((ar) => (
              <button
                key={ar}
                onClick={() => onSaveProject({ ...activeProject, aspectRatio: ar })}
                className={`px-2 py-0.5 rounded font-mono font-bold transition-colors ${
                  activeProject.aspectRatio === ar
                    ? "bg-[#D4AF37] text-sidebar"
                    : "text-text-muted hover:text-text-primary"
                }`}
              >
                {ar}
              </button>
            ))}
          </div>

          {/* Project-wide visual style: every shot prompt inherits it. */}
          <div className="flex items-center gap-1.5 bg-[#0D0F12] border border-[#2B303B] rounded-lg px-2 py-1 text-[11px]" title="Gaya visual ini ditambahkan ke prompt setiap shot agar hasil konsisten">
            <Palette size={12} className="text-[#D4AF37] shrink-0" />
            <input
              type="text"
              list="visual-style-presets"
              value={activeProject.visualStyle || ""}
              onChange={(e) =>
                onSaveProject({
                  ...activeProject,
                  visualStyle: e.target.value || undefined,
                  updatedAt: Date.now(),
                })
              }
              placeholder="Gaya visual..."
              className="bg-transparent text-text-secondary placeholder:text-text-muted focus:outline-none w-[130px]"
            />
            <datalist id="visual-style-presets">
              {VISUAL_STYLE_PRESETS.map((preset) => (
                <option key={preset.value || "none"} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </datalist>
          </div>

          <div className="h-4 w-[1px] bg-[#2B303B]"></div>

          {/* Real-time Total Duration Badge */}
          <div className="flex items-center gap-2 bg-[#0D0F12] border border-[#2B303B] px-3 py-1 rounded-xl text-xs font-mono">
            <Clock size={13} className="text-[#D4AF37]" />
            <span className="text-text-muted">Total:</span>
            <span className="font-bold text-[#D4AF37]">{formatDurationDisplay(totalDurationSeconds)}</span>
            <span className="text-text-muted text-[10px]">
              ({activeProject.shots.length} Shot • {totalNarrationWords} kata)
            </span>
          </div>
        </div>

        {/* Quick Node Adders */}
        <div className="flex items-center gap-2">
          {/* Auto-Pace Script Button */}
          <button
            onClick={() => {
              setScriptInput(activeProject.scriptPayload || "");
              setShowAutoPaceModal(true);
            }}
            className="h-8 px-3 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#D4AF37] hover:bg-[#D4AF37] hover:text-sidebar text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
            title="Pecah naskah cerita jadi shot otomatis berdasarkan tempo bicara"
          >
            <Sparkles size={13} />
            <span>Auto-Pace Naskah</span>
          </button>

          <button
            onClick={() => focusCanvasNode(flowBrowserNodeId(), "Google Flow")}
            className="h-8 px-3 rounded-lg bg-surface border border-[#D4AF37]/50 text-[#D4AF37] hover:bg-[#D4AF37]/15 text-xs font-semibold flex items-center gap-1.5 transition-all"
            title="Fokuskan node Google Flow di canvas"
          >
            <Film size={13} /> Google Flow
          </button>
          <button
            onClick={() => focusCanvasNode(musicBrowserNodeId(), "Flow Music")}
            className="h-8 px-3 rounded-lg bg-surface border border-purple-500/50 text-purple-300 hover:bg-purple-500/15 text-xs font-semibold flex items-center gap-1.5 transition-all"
            title="Fokuskan node Flow Music di canvas"
          >
            <Music size={13} /> Flow Music
          </button>
        </div>
      </div>

      {/* REACT FLOW GRAPH AREA */}
      <div className="flex-1 w-full h-full relative flex min-h-0">
        <div className="relative flex-1 min-w-0 h-full">
        {/* NON-BLOCKING IN-CANVAS NOTIFICATION BANNER (Investigation E) */}
        {canvasNotification && (
          <div
            className={`absolute top-4 left-1/2 -translate-x-1/2 z-50 max-w-lg w-full px-4 py-3 rounded-xl border shadow-2xl backdrop-blur-md flex items-start justify-between gap-3 animate-in fade-in slide-in-from-top-3 ${
              canvasNotification.type === "error"
                ? "bg-[#250E11]/95 border-rose-500/60 text-rose-200"
                : canvasNotification.type === "warning"
                ? "bg-[#261C08]/95 border-amber-500/60 text-amber-200"
                : canvasNotification.type === "success"
                ? "bg-[#0B2516]/95 border-emerald-500/60 text-emerald-200"
                : "bg-[#14161C]/95 border-[#D4AF37]/60 text-text-primary"
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle size={16} className={`shrink-0 mt-0.5 ${
                canvasNotification.type === "error" ? "text-rose-400" : canvasNotification.type === "warning" ? "text-amber-400" : "text-[#D4AF37]"
              }`} />
              <div className="min-w-0">
                <p className="font-bold text-xs">{canvasNotification.title}</p>
                <p className="text-xs opacity-90 mt-0.5 whitespace-pre-line break-words leading-relaxed">{canvasNotification.message}</p>
              </div>
            </div>
            <button
              onClick={() => setCanvasNotification(null)}
              className="p-1 rounded hover:bg-white/10 text-xs shrink-0 cursor-pointer text-text-muted hover:text-text-primary"
              title="Tutup Notifikasi"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {(Object.keys(runNodeStatuses).length > 0 || executionHistory.length > 0) && (
          <div className="absolute top-4 right-4 z-30 w-64 rounded-xl bg-[#14161C]/95 backdrop-blur-md border border-[#2B303B] shadow-2xl p-3 text-[11px] space-y-2">
            <div className="flex items-center justify-between border-b border-[#2B303B] pb-1.5">
              <span className="font-bold text-text-primary">Execution Graph</span>
              <span className="font-mono text-[10px] text-text-muted">
                {Object.values(runNodeStatuses).filter((s) => s === "completed").length}/
                {Object.keys(runNodeStatuses).length}
              </span>
            </div>
            <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
              {activeProject.shots.map((shot) => {
                const status = runNodeStatuses[`shot-${shot.id}`] || "queued";
                return (
                  <div key={shot.id} className="flex items-center justify-between gap-2 rounded bg-[#0D0F12] border border-[#232733] px-2 py-1">
                    <span className="truncate text-text-secondary">Shot #{shot.shotNumber}</span>
                    <span className={`font-mono text-[9px] uppercase ${
                      status === "completed" ? "text-success"
                      : status === "failed" || status === "error" || status === "download_failed" || status === "generation_failed" ? "text-danger"
                      : status === "blocked" ? "text-danger"
                      : status === "running" || status === "downloading" ? "text-[#D4AF37] animate-pulse"
                      : "text-text-muted"
                    }`}>
                      {status}
                      {runNodeProgress[`shot-${shot.id}`] ? ` ${runNodeProgress[`shot-${shot.id}`]}%` : ""}
                    </span>
                  </div>
                );
              })}
              {[
                { id: "node-flow-browser", label: "Google Flow" },
                { id: "node-soundtrack", label: "Soundtrack & Suara" },
                { id: "node-music-browser", label: "Flow Music" },
                { id: "node-timeline-output", label: "Timeline & Master" },
              ].map((item) => {
                const status = runNodeStatuses[item.id];
                if (!status) return null;
                return (
                  <div key={item.id} className="flex items-center justify-between gap-2 rounded bg-[#0D0F12] border border-[#232733] px-2 py-1">
                    <span className="truncate text-text-secondary">{item.label}</span>
                    <span className={`font-mono text-[9px] uppercase ${
                      status === "completed" ? "text-success"
                      : status === "failed" || status === "error" || status === "download_failed" || status === "generation_failed" ? "text-danger"
                      : status === "blocked" ? "text-danger"
                      : status === "running" ? "text-[#D4AF37] animate-pulse"
                      : "text-text-muted"
                    }`}>{status}</span>
                  </div>
                );
              })}
              {executionHistory.length > 0 && (
                <div className="border-t border-[#2B303B] pt-1.5 mt-1 space-y-1">
                  <div className="text-[9px] uppercase tracking-wider text-text-muted">Riwayat Eksekusi</div>
                  {executionHistory.slice(0, 3).map((run) => (
                    <div key={run.executionId} className="flex items-center justify-between gap-2 rounded bg-[#0D0F12] border border-[#232733] px-2 py-1">
                      <span className="truncate text-text-secondary font-mono text-[9px]" title={run.executionId}>
                        {new Date(run.createdAt).toLocaleTimeString()}
                      </span>
                      {run.status === "failed" || run.status === "cancelled" ? (
                        <button
                          onClick={async () => {
                            const api = (window as any).api;
                            if (!api?.studioRetryExecution) return;
                            setIsAutoPiloting(true);
                            try {
                              const execution = await api.studioRetryExecution(run.executionId);
                              if (execution) applyExecutionSnapshot(execution);
                            } catch (err: any) {
                              setAutoPilotProgress((prev) => ({ ...prev, completed: false, error: err?.message || String(err) }));
                            }
                          }}
                          className="text-[9px] font-bold text-[#D4AF37] hover:text-amber-300"
                        >
                          RETRY
                        </button>
                      ) : (
                        <span className="font-mono text-[9px] uppercase text-text-muted">{run.status}</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Node palette: adds real canvas cards, not cosmetic chips. */}
        <div className="absolute left-4 top-24 z-20 flex flex-col items-center gap-1 p-1.5 rounded-2xl bg-[#14161C]/95 backdrop-blur-md border border-[#2B303B] shadow-2xl">
          <span className="text-[8px] uppercase tracking-wider text-text-muted pb-0.5">Node</span>
          <div className="relative group">
            <button
              type="button"
              onClick={handleAddCharacter}
              aria-label="Tambah Karakter"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-[#D4AF37] hover:bg-[#1E232E] transition-colors"
            >
              <User size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-[#0D0F12]/98 border border-[#2B303B] px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Tambah Karakter
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("text")}
              aria-label="Tambah node Teks / Arahan"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-[#38BDF8] hover:bg-[#1E232E] transition-colors"
            >
              <Type size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-[#0D0F12]/98 border border-[#2B303B] px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Teks / Arahan
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("image")}
              aria-label="Tambah node Gambar (karakter / properti)"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-[#38BDF8] hover:bg-[#1E232E] transition-colors"
            >
              <ImageIcon size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-[#0D0F12]/98 border border-[#2B303B] px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Gambar (karakter / properti)
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("video")}
              aria-label="Tambah node Footage Video"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-[#38BDF8] hover:bg-[#1E232E] transition-colors"
            >
              <Film size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-[#0D0F12]/98 border border-[#2B303B] px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Footage Video
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={handleAddShot}
              aria-label="Tambah Shot baru"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-[#D4AF37] hover:bg-[#1E232E] transition-colors"
            >
              <Plus size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-[#0D0F12]/98 border border-[#2B303B] px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Shot Baru
            </span>
          </div>
        </div>

        <ReactFlow
          nodes={nodes}
          edges={displayEdges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onConnect={onConnect}
          isValidConnection={isValidCanvasConnection}
          onNodeDragStop={handleNodeDragStop}
          onInit={setRfInstance}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          deleteKeyCode={["Backspace", "Delete"]}
          onEdgesDelete={handleEdgesDelete}
          minZoom={0.3}
          maxZoom={4}
          fitView
          fitViewOptions={{ padding: 0.12, minZoom: 0.4, maxZoom: 2 }}
          className="bg-[#0A0C0F]"
        >
          <Background color="#1E232E" gap={24} size={1.5} />
          <Controls className="!bg-[#14161C] !border !border-[#2B303B] !rounded-xl overflow-hidden [&>button]:!bg-[#14161C] [&>button]:!border-b [&>button]:!border-[#2B303B] [&>button]:!text-text-secondary hover:[&>button]:!text-[#D4AF37]" />
        </ReactFlow>

        {/* FLOATING BOTTOM ACTION BAR */}
        <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-5 py-2.5 rounded-2xl bg-[#14161C]/95 backdrop-blur-md border border-[#2B303B] shadow-[0_10px_35px_rgba(0,0,0,0.7)]">
          <div className="flex items-center gap-2 text-xs text-text-muted pr-3 border-r border-[#2B303B]">
            <span className={`w-2 h-2 rounded-full ${flowStatusDotClass}`}></span>
            <span>
              Google Flow:{" "}
              <strong className="text-text-primary">
                {availableAccounts.find((a) => a.id === (selectedAccountId || activeProject.targetAccountId))?.name ||
                  "Sesi Google One Aktif"}
              </strong>
              <span className="ml-1.5 font-mono text-[10px] text-text-muted" title={flowStatus?.details || "Status kesiapan Google Flow"}>
                ({flowStatusLabel})
              </span>
            </span>
          </div>

          {/* DUAL BUTTON ACTIONS */}
          <button
            onClick={() => setShowAssetDrawer(!showAssetDrawer)}
            className={`h-9 px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-all ${
              showAssetDrawer
                ? "bg-[#D4AF37]/20 border-[#D4AF37] text-[#D4AF37]"
                : "bg-surface border-border text-text-muted hover:text-text-primary"
            }`}
            title="Buka panel kelola aset & pulihkan video"
          >
            <Film size={14} />
            <span>Aset ({canonicalAssets.length})</span>
          </button>

          <button
            onClick={startAutoPilot}
            disabled={isAutoPiloting}
            className="h-9 px-4 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-600 text-sidebar font-bold text-xs shadow-gold-glow hover:brightness-110 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            <Zap size={14} className="fill-current" />
            <span>1-Click Auto-Pilot</span>
          </button>

          <button
            onClick={() => onOpenEditor(activeProject)}
            className="h-9 px-4 rounded-xl bg-surface border border-[#D4AF37]/50 text-[#D4AF37] hover:bg-[#D4AF37] hover:text-sidebar font-bold text-xs shadow-md transition-all flex items-center gap-2"
          >
            <span>Buka di Studio Editor</span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>

      {/* AUTO-PILOT PROGRESS PANEL — docks to the right of the canvas instead of covering it */}
      {isAutoPiloting && (
        <aside
          className="w-[340px] shrink-0 h-full overflow-y-auto border-l border-[#2B303B] bg-[#0F1116] text-text-primary animate-in slide-in-from-right-4 duration-200"
          aria-label="Auto-Pilot progress"
        >
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#D4AF37] font-bold text-base">
                <Zap size={18} className="fill-current" />
                <span>
                  {autoPilotProgress.error
                    ? "Auto-Pilot Gagal"
                    : autoPilotProgress.completed
                    ? "Auto-Pilot Selesai"
                    : "Auto-Pilot Pipeline Sedang Berjalan"}
                </span>
              </div>
              <span className="text-xs font-mono text-text-muted">
                {autoPilotProgress.completed
                  ? "Tervalidasi"
                  : autoPilotProgress.error
                  ? "Berhenti"
                  : `Step ${autoPilotProgress.step} dari ${autoPilotProgress.totalSteps}`}
              </span>
              {executionId && !autoPilotProgress.completed && !autoPilotProgress.error && (
                <button
                  onClick={async () => {
                    const api = (window as any).api;
                    if (api?.studioCancelExecution) {
                      await api.studioCancelExecution(executionId).catch(() => {});
                    }
                  }}
                  className="px-2.5 py-1 rounded-lg border border-danger/40 text-[10px] text-danger hover:bg-danger/10"
                >
                  Batalkan
                </button>
              )}
            </div>

            {/* Progress Bar */}
            <div className="w-full h-2 rounded-full bg-[#0D0F12] border border-[#2B303B] overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-500 to-yellow-400 transition-all duration-500 rounded-full"
                style={{
                  width: `${Math.max(
                    0,
                    Math.min(
                      100,
                      autoPilotProgress.progressPercent ??
                        (autoPilotProgress.step / autoPilotProgress.totalSteps) * 100
                    )
                  )}%`,
                }}
              />
            </div>

            {executionLogs.length > 0 && (
              <div className="max-h-28 overflow-y-auto rounded-xl bg-[#0A0C0F] border border-[#232733] p-2.5 space-y-1">
                {executionLogs.map((entry) => (
                  <div key={entry.id} className="text-[10px] text-text-muted leading-relaxed flex gap-2">
                    <span className="font-mono text-[9px] text-[#D4AF37] shrink-0">
                      {new Date(entry.at).toLocaleTimeString()}
                    </span>
                    <span className="truncate" title={entry.message}>{entry.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Current Action Banner */}
            <div className="p-3.5 rounded-xl bg-[#0D0F12] border border-[#2B303B] flex items-center gap-3">
              {autoPilotProgress.error ? (
                <AlertTriangle size={20} className="text-danger shrink-0" />
              ) : !autoPilotProgress.completed ? (
                <div className="w-5 h-5 border-2 border-[#D4AF37] border-t-transparent rounded-full animate-spin shrink-0"></div>
              ) : (
                <CheckCircle2 size={20} className="text-success shrink-0" />
              )}
              <span className="text-xs text-text-secondary font-medium">
                {autoPilotProgress.error || autoPilotProgress.currentAction}
              </span>
            </div>

            {/* Auto-Pilot Finish State — only after a validated master exists */}
            {autoPilotProgress.completed && !autoPilotProgress.error && (
              <div className="space-y-4 pt-2">
                <div className="p-3 rounded-xl bg-success/10 border border-success/30 text-xs text-success flex items-center gap-2">
                  <CheckCircle2 size={16} />
                  <span>Master video tervalidasi dan tersimpan.</span>
                </div>
                <div className="text-[10px] font-mono text-text-muted break-all">
                  {autoPilotProgress.finalVideoUrl}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                  <button
                    onClick={() => {
                      const api = (window as any).api;
                      const masterPath = String(autoPilotProgress.finalVideoUrl || "");
                      const folder = masterPath.replace(/[\\/][^\\/]+$/, "");
                      if (api?.openPath && folder && folder !== masterPath) {
                        api.openPath(folder).catch(() => {});
                      }
                    }}
                    disabled={!autoPilotProgress.finalVideoUrl}
                    title="Buka folder tempat master video dirender"
                    className="px-4 py-2.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary hover:border-[#D4AF37] hover:text-[#D4AF37] flex items-center gap-1.5 disabled:opacity-40"
                  >
                    <FolderOpen size={14} /> Buka Folder Hasil Render
                  </button>
                  <button
                    onClick={async () => {
                      setIsAutoPiloting(false);
                      const api = (window as any).api;
                      const projectId = activeProjectRef.current?.id;
                      let latest = activeProjectRef.current;
                      if (api?.studioGetProject && projectId) {
                        const fetched = await api.studioGetProject(projectId).catch(() => null);
                        if (fetched?.id === projectId) latest = migrateStudioProject(fetched);
                      }
                      if (latest) onOpenEditor(latest);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary hover:border-[#D4AF37] hover:text-[#D4AF37] flex items-center gap-1.5"
                  >
                    <Film size={14} /> Buka di Studio Editor untuk Edit Detail
                  </button>
                  <button
                    onClick={() => setIsAutoPiloting(false)}
                    className="px-4 py-2.5 rounded-xl gold-btn-gradient text-sidebar text-xs font-bold shadow-gold-glow hover:brightness-110"
                  >
                    Selesai & Simpan
                  </button>
                </div>
              </div>
            )}

            {autoPilotProgress.error && (
              <div className="space-y-4 pt-2">
                <div className="p-3 rounded-xl bg-danger/10 border border-danger/30 text-xs text-danger flex items-start gap-2">
                  <AlertTriangle size={16} className="shrink-0 mt-0.5" />
                  <span>{autoPilotProgress.error}</span>
                </div>
                <div className="flex justify-end gap-3">
                  <button
                    onClick={() => setIsAutoPiloting(false)}
                    className="px-4 py-2 rounded-xl bg-surface border border-border text-xs text-text-primary hover:border-danger/50"
                  >
                    Tutup
                  </button>
                  <button
                    onClick={async () => {
                      const api = (window as any).api;
                      if (executionId && api?.studioRetryExecution) {
                        try {
                          const execution = await api.studioRetryExecution(executionId);
                          if (execution) applyExecutionSnapshot(execution);
                          return;
                        } catch {}
                      }
                      await startAutoPilot();
                    }}
                    className="px-4 py-2 rounded-xl bg-[#D4AF37] text-sidebar text-xs font-bold"
                  >
                    Coba Lagi
                  </button>
                </div>
              </div>
            )}
          </div>
        </aside>
      )}
      </div>

      {/* SLIDE-OVER ASSET MANAGER DRAWER */}
      {showAssetDrawer && (
        <div className="absolute right-4 top-16 bottom-20 w-96 bg-[#14161C]/95 backdrop-blur-md border border-[#2B303B] rounded-2xl shadow-2xl z-40 p-4 flex flex-col justify-between animate-fadeIn">
          <div className="flex items-center justify-between border-b border-[#2B303B] pb-2.5">
            <div className="flex items-center gap-2">
              <Film size={14} className="text-[#D4AF37]" />
              <span className="font-bold text-xs text-text-primary">Asset Manager</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#202530] text-text-muted">{canonicalAssets.length} Berkas</span>
            </div>
            <button
              onClick={() => setShowAssetDrawer(false)}
              className="p-1 rounded hover:bg-surface text-text-muted hover:text-text-primary"
            >
              <X size={13} />
            </button>
          </div>

          <div className="flex-1 my-3 overflow-y-auto space-y-2.5 pr-1 select-text">
            {canonicalAssets.length === 0 ? (
              <div className="text-center text-text-muted text-[11px] py-8">
                Belum ada aset terdaftar.
              </div>
            ) : (
              canonicalAssets.map((asset) => (
                <div key={asset.id} className="p-2.5 rounded-xl bg-[#0D0F12] border border-[#232733] text-[11px] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-text-primary truncate max-w-[180px]" title={asset.filename}>
                      {asset.filename}
                    </span>
                    {asset.recoveryStatus === "recovered_unassigned" ? (
                      <span className="px-1.5 py-0.5 rounded text-[9px] bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        Pulih (Belum Terkait)
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded text-[9px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                        Valid
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-text-muted flex items-center gap-3">
                    <span>{asset.duration ? `${asset.duration.toFixed(1)}s` : "Video"}</span>
                    <span>{asset.width && asset.height ? `${asset.width}x${asset.height}` : ""}</span>
                    <span>{(asset.sizeBytes / 1024 / 1024).toFixed(2)} MB</span>
                  </div>
                  {activeProject && (
                    <div className="pt-1 border-t border-[#1C202A] flex items-center gap-2">
                      <select
                        onChange={(e) => {
                          if (e.target.value) {
                            handleAssignAsset(asset.id, e.target.value);
                          }
                        }}
                        defaultValue=""
                        className="flex-1 bg-[#151821] border border-[#2A2E3D] rounded px-2 py-1 text-[10px] text-text-primary cursor-pointer"
                      >
                        <option value="" disabled>Tautkan ke Shot...</option>
                        {activeProject.shots.map((s) => (
                          <option key={s.id} value={s.id}>
                            Shot #{s.shotNumber}: {s.visualPrompt.slice(0, 30)}...
                          </option>
                        ))}
                      </select>
                      <button
                        onClick={() => {
                          if ((window as any).api?.showItemInFolder) {
                            (window as any).api.showItemInFolder(asset.filePath);
                          }
                        }}
                        className="px-2 py-1 rounded bg-surface hover:bg-[#202530] text-text-muted hover:text-text-primary text-[10px] cursor-pointer"
                        title="Buka lokasi berkas"
                      >
                        Buka
                      </button>
                      <button
                        onClick={() => handleDeleteAsset(asset.id, asset.filename)}
                        className="p-1 rounded bg-red-500/10 hover:bg-red-500/20 text-red-400 hover:text-red-300 transition-all cursor-pointer"
                        title="Hapus aset permanen"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="pt-2 border-t border-[#2B303B] flex items-center justify-between text-[11px] text-text-muted">
            <span>Canonical Storage</span>
            <button
              onClick={() => loadAssets(true)}
              disabled={isRefreshingAssets}
              className="flex items-center gap-1.5 text-[#D4AF37] hover:underline disabled:opacity-50 cursor-pointer"
              title="Segarkan daftar aset"
            >
              <RefreshCw size={12} className={isRefreshingAssets ? "animate-spin" : ""} />
              <span>{isRefreshingAssets ? "Memuat..." : "Segarkan"}</span>
            </button>
          </div>
        </div>
      )}

      {/* AUTO-PACE SCRIPT MODAL */}
      {showAutoPaceModal && (
        <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fadeIn">
          <div className="w-full max-w-xl rounded-2xl bg-[#14161C] border border-[#2B303C] shadow-2xl p-6 text-text-primary space-y-5">
            <div className="flex items-center justify-between border-b border-[#232733] pb-3">
              <div className="flex items-center gap-2.5 text-[#D4AF37]">
                <div className="w-8 h-8 rounded-lg bg-[#D4AF37]/10 border border-[#D4AF37]/30 flex items-center justify-center">
                  <Sparkles size={18} />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-text-primary">Auto-Pace Naskah Jadi Shot Otomatis</h3>
                  <p className="text-[11px] text-text-muted">
                    Sistem otomatis menghitung durasi bicara (~2.5 kata/detik) & membagi kalimat menjadi shot 3s–15s.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAutoPaceModal(false)}
                className="text-text-muted hover:text-text-primary p-1 rounded-lg"
              >
                <X size={16} />
              </button>
            </div>

            {/* 4 Mode Selector Tabs */}
            <div className="space-y-2">
              <label className="text-xs text-text-muted font-medium">Pilih Metode Pacing Naskah:</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {[
                  {
                    id: "ai_dynamic",
                    title: "🧠 Smart AI Dynamic",
                    sub: "Otomatis penuh (3s–15s)",
                  },
                  {
                    id: "target_total",
                    title: "🎯 Target Total Video",
                    sub: "Pas 30s / 60s / 90s",
                  },
                  {
                    id: "custom_shot",
                    title: "⏱️ Slider per Shot",
                    sub: "Bebas atur detik klip",
                  },
                  {
                    id: "natural_sentence",
                    title: "✍️ Jeda Alami Titik",
                    sub: "1 Kalimat = 1 Shot",
                  },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAutoPaceMode(m.id as AutoPaceMode)}
                    className={`p-2.5 rounded-xl border text-left transition-all ${
                      autoPaceMode === m.id
                        ? "bg-[#D4AF37]/15 border-[#D4AF37] text-text-primary shadow-sm"
                        : "bg-[#0D0F12] border-[#2B303B] text-text-muted hover:border-[#3A404F]"
                    }`}
                  >
                    <div className="font-bold text-xs text-text-primary">{m.title}</div>
                    <div className="text-[10px] text-text-muted mt-0.5">{m.sub}</div>
                  </button>
                ))}
              </div>

              {/* Dynamic Sub-Controls Based on Selected Mode */}
              {autoPaceMode === "ai_dynamic" && (
                <div className="p-2.5 rounded-xl bg-[#D4AF37]/10 border border-[#D4AF37]/30 text-xs text-text-secondary flex items-center gap-2">
                  <Sparkles size={14} className="text-[#D4AF37] shrink-0" />
                  <span>
                    <strong>Mode Otomatis Cerdas:</strong> Durasi tiap adegan bervariasi secara alami (3s–15s) sesuai panjang kalimat dan jeda nafas tanda baca.
                  </span>
                </div>
              )}

              {autoPaceMode === "target_total" && (
                <div className="p-3 rounded-xl bg-[#0D0F12] border border-[#2B303B] flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-text-muted">Target Durasi Total Video:</span>
                  <div className="flex items-center gap-2">
                    {[30, 45, 60, 90].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setTargetTotalSeconds(sec)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all ${
                          targetTotalSeconds === sec
                            ? "bg-[#D4AF37] text-sidebar"
                            : "bg-[#14161C] border border-[#2B303B] text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                    <div className="flex items-center gap-1 bg-[#14161C] border border-[#2B303B] px-2 py-0.5 rounded-lg">
                      <input
                        type="number"
                        min={15}
                        max={300}
                        value={targetTotalSeconds}
                        onChange={(e) => setTargetTotalSeconds(Number(e.target.value) || 30)}
                        className="w-10 bg-transparent text-center font-mono font-bold text-text-primary focus:outline-none"
                      />
                      <span className="text-text-muted font-mono">s</span>
                    </div>
                  </div>
                </div>
              )}

              {autoPaceMode === "custom_shot" && (
                <div className="p-3 rounded-xl bg-[#0D0F12] border border-[#2B303B] flex items-center justify-between gap-4 text-xs">
                  <span className="text-text-muted">Durasi Tiap Shot (Seragam):</span>
                  <div className="flex items-center gap-3 flex-1 max-w-xs">
                    <input
                      type="range"
                      min={3}
                      max={15}
                      step={1}
                      value={customShotSeconds}
                      onChange={(e) => setCustomShotSeconds(Number(e.target.value))}
                      className="flex-1 accent-[#D4AF37] cursor-pointer"
                    />
                    <span className="font-mono font-bold text-[#D4AF37] bg-[#14161C] border border-[#2B303B] px-2.5 py-1 rounded-lg min-w-[42px] text-center">
                      {customShotSeconds}s
                    </span>
                  </div>
                </div>
              )}

              {autoPaceMode === "natural_sentence" && (
                <div className="p-2.5 rounded-xl bg-[#0D0F12] border border-[#2B303B] text-xs text-text-muted flex items-center gap-2">
                  <span>✍️ <strong>Jeda Alami:</strong> Setiap tanda baca titik (.), tanda tanya (?), atau tanda seru (!) langsung menjadi batas 1 adegan shot.</span>
                </div>
              )}
            </div>

            {/* Character Association (Optional) */}
            {activeProject.characters.length > 0 && (
              <div className="flex items-center justify-between text-xs bg-[#0D0F12] border border-[#2B303B] p-2.5 rounded-xl">
                <span className="text-text-muted">Kaitkan Karakter Utama ke Visual Prompt:</span>
                <select
                  value={selectedCharForPacing}
                  onChange={(e) => setSelectedCharForPacing(e.target.value)}
                  className="bg-[#14161C] border border-[#2B303B] text-text-primary rounded-lg px-2 py-1 text-xs focus:outline-none"
                >
                  <option value="">Tanpa Karakter Spesifik</option>
                  {activeProject.characters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.id})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Script Textarea */}
            <div className="space-y-1">
              <div className="flex justify-between items-center text-xs">
                <label className="text-text-muted font-medium">Tempelkan Naskah Cerita / Script:</label>
                <span className="text-[10px] font-mono text-text-muted">
                  {scriptInput.trim() ? scriptInput.trim().split(/\s+/).filter(Boolean).length : 0} kata
                </span>
              </div>
              <textarea
                rows={4}
                value={scriptInput}
                onChange={(e) => setScriptInput(e.target.value)}
                placeholder="Tempelkan naskah cerita lengkap di sini... Contoh: Di kedalaman samudra yang gelap, terdapat makhluk bercahaya misterius. Tekanan air di sini mampu meremukkan kapal selam baja. Namun peneliti baru saja menemukan sinyal aneh yang belum pernah terdengar sebelumnya..."
                className="w-full px-3 py-2.5 rounded-xl bg-[#0D0F12] border border-[#2B303B] text-xs text-text-secondary focus:border-[#D4AF37] focus:outline-none resize-none leading-relaxed font-sans"
              />
            </div>

            {/* Live Interactive Preview List */}
            {previewShots.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="font-semibold text-text-primary flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-[#D4AF37]" />
                    Pratinjau Hasil Pembagian ({previewShots.length} Shot):
                  </span>
                  <span className="font-mono text-[#D4AF37] font-bold">
                    Total: {formatDurationDisplay(previewShots.reduce((a, s) => a + s.durationSeconds, 0))}
                  </span>
                </div>

                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 border border-[#2B303B] rounded-xl p-2 bg-[#0D0F12]">
                  {previewShots.map((shot, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 p-2 rounded-lg bg-[#14161C] border border-[#232733] text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-[#D4AF37]/15 text-[#D4AF37] border border-[#D4AF37]/30 shrink-0">
                          Shot {shot.shotNumber} ({shot.shotType})
                        </span>
                        <span className="text-text-secondary truncate text-[11px]">
                          "{shot.narration}"
                        </span>
                      </div>

                      {/* Stepper to fine tune specific preview shot */}
                      <div className="flex items-center bg-[#0D0F12] border border-[#2B303B] rounded-lg px-1 py-0.5 text-[11px] gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdatePreviewShotDuration(idx, -1)}
                          className="w-4 h-4 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
                          title="Kurangi 1 detik"
                        >
                          -
                        </button>
                        <span className="font-mono font-bold text-text-primary w-6 text-center text-xs">
                          {shot.durationSeconds}s
                        </span>
                        <button
                          type="button"
                          onClick={() => handleUpdatePreviewShotDuration(idx, 1)}
                          className="w-4 h-4 rounded hover:bg-[#1E232E] text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
                          title="Tambah 1 detik"
                        >
                          +
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Modal Actions */}
            <label className="flex items-start gap-2.5 text-xs text-text-secondary cursor-pointer px-1">
              <input
                type="checkbox"
                checked={autoPaceAppend}
                onChange={(e) => setAutoPaceAppend(e.target.checked)}
                className="mt-0.5 rounded border-[#2B303B] text-[#D4AF37] focus:ring-0"
              />
              <span>
                Tambahkan ke shot yang sudah ada. Jika tidak dicentang, shot lama akan diganti.
              </span>
            </label>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowAutoPaceModal(false)}
                className="px-4 py-2 rounded-xl bg-surface border border-border text-xs font-semibold text-text-secondary hover:text-text-primary"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={previewShots.length === 0}
                onClick={handleApplyAutoPacedShots}
                className="px-5 py-2.5 rounded-xl gold-btn-gradient text-sidebar font-bold text-xs shadow-gold-glow flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition-all"
              >
                <Sparkles size={14} />
                <span>Terapkan {previewShots.length > 0 ? `(${previewShots.length} Shot)` : ""} ke Canvas</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
