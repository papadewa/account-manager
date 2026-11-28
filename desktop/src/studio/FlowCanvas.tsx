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
import { MOOD_LABELS, SHOT_MOODS } from "../../../shared/musicScoring";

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
  Package,
  Palette,
} from "lucide-react";

import { StudioProject, FlowTemplate, ShotItem, CharacterItem, AspectRatio, CanvasExtraNode, OverlayClip, migrateStudioProject } from "./types";
import { toMediaUrl } from "./previewAudio";
import { STUDIO_TEMPLATES, TEMPLATE_CANVAS_EXAMPLES } from "./templates";
import { buildCanonicalTimeline } from "./timelineHelper";
import { analyzeCanvasExecution } from "../../../shared/canvasExecution";
import { resolveShotCharacterIds } from "../../../shared/shotPrompt";
import { executionBelongsToProject } from "../../../shared/studioExecution";
import {
  CanvasEdgeRecord,
  CanvasLayout,
  addGeneratedShotRecords,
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
import { VISUAL_STYLE_PRESETS } from "./visualStylePresets";
import { validateCanvasGraph } from "./graphValidator";
import {
  OMNI_FLASH_MODELS,
  rebalanceOmniFlashDurations,
  resolveOmniFlashModel,
  snapOmniFlashDuration,
  stepOmniFlashDuration,
  type OmniFlashModelId,
} from "../../../shared/omniFlash";

/**
 * Applies an Omni revision to a project: the choice is stored on the project and
 * every shot duration is re-fitted to that model's duration menu, so the
 * settings sheet never has to round a shot here.
 */
function withVideoModel(project: StudioProject, videoModel: string): StudioProject {
  const model = resolveOmniFlashModel(videoModel);
  const current = project.shots.map((shot) => Math.max(1, shot.durationSeconds || model.defaultDuration));
  const snapped = rebalanceOmniFlashDurations(
    model.id,
    current,
    current.reduce((sum, seconds) => sum + seconds, 0)
  );
  return {
    ...project,
    videoModel: model.id,
    updatedAt: Date.now(),
    shots: project.shots.map((shot, index) => {
      const seconds = snapped[index] ?? shot.durationSeconds;
      // A shot that already has footage keeps its trimmed source; only the
      // storyboard duration is rewritten.
      if (shot.videoUrl) return { ...shot, durationSeconds: seconds };
      return { ...shot, durationSeconds: seconds, trimEnd: seconds, sourceDuration: seconds };
    }),
  };
}


interface TtsVoiceOption {
  name: string;
  gender: string;
  locale: string;
  personalities?: string;
}

// Only Indonesian, English and Mandarin are offered in the voice pickers.
const ALLOWED_TTS_LOCALES = ["id-ID", "en-US", "en-GB", "en-AU", "en-CA", "en-IE", "en-IN", "en-NZ", "en-ZA", "en-SG", "en-HK", "en-KE", "en-NG", "en-PH", "en-TZ", "zh-CN", "zh-TW"];

function isAllowedTtsLocale(locale: string): boolean {
  return ALLOWED_TTS_LOCALES.includes(locale);
}

// Shown until the live Edge-TTS catalog arrives (or when the CLI is missing).
const FALLBACK_TTS_VOICES: TtsVoiceOption[] = [
  { name: "id-ID-ArdiNeural", gender: "Male", locale: "id-ID" },
  { name: "id-ID-GadisNeural", gender: "Female", locale: "id-ID" },
  { name: "en-US-GuyNeural", gender: "Male", locale: "en-US" },
  { name: "en-US-JennyNeural", gender: "Female", locale: "en-US" },
  { name: "en-US-ChristopherNeural", gender: "Male", locale: "en-US" },
  { name: "en-GB-RyanNeural", gender: "Male", locale: "en-GB" },
  { name: "en-GB-SoniaNeural", gender: "Female", locale: "en-GB" },
  { name: "en-AU-NatashaNeural", gender: "Female", locale: "en-AU" },
  { name: "en-IN-NeerjaNeural", gender: "Female", locale: "en-IN" },
  { name: "zh-CN-YunxiNeural", gender: "Male", locale: "zh-CN" },
  { name: "zh-CN-XiaoxiaoNeural", gender: "Female", locale: "zh-CN" },
  { name: "zh-TW-HsiaoChenNeural", gender: "Female", locale: "zh-TW" },
  { name: "zh-TW-YunJheNeural", gender: "Male", locale: "zh-TW" },
];

const GOOGLE_TTS_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "gtts:id", label: "Indonesian" },
  { value: "gtts:en", label: "English" },
  { value: "gtts:zh-CN", label: "Chinese (Mandarin)" },
];

function voiceLocaleLabel(locale: string): string {
  try {
    const label = new Intl.DisplayNames(["id", "en"], { type: "language" }).of(locale);
    return label ? `${label} (${locale})` : locale;
  } catch {
    return locale;
  }
}

type TtsProviderName = "Edge-TTS" | "Google Translate" | "Cartesia" | "ElevenLabs";

interface TtsPickerVoice {
  value: string;
  label: string;
  provider: TtsProviderName;
  providerRank: number;
}

interface TtsLanguageGroup {
  key: string;
  label: string;
  rank: number;
  voices: TtsPickerVoice[];
}

function resolveTtsLanguage(code?: string): { key: string; label: string; rank: number } {
  const raw = String(code || "").trim().toLowerCase();
  if (raw.startsWith("id") || raw.startsWith("indonesian")) return { key: "id", label: "Indonesia", rank: 0 };
  if (raw.startsWith("en") || raw.startsWith("english")) return { key: "en", label: "Inggris", rank: 1 };
  if (raw.startsWith("zh") || raw.startsWith("cmn") || raw.startsWith("yue") || raw.startsWith("chinese") || raw.startsWith("mandarin")) {
    return { key: "zh", label: "Mandarin", rank: 2 };
  }
  if (!raw || raw.startsWith("multi") || raw === "unknown") return { key: "multi", label: "Multilingual", rank: 3 };
  return { key: `other:${raw}`, label: voiceLocaleLabel(raw), rank: 4 };
}

function buildTtsLanguageGroups(input: {
  edgeVoices: TtsVoiceOption[];
  elevenLabsVoices: Array<{ voice_id: string; name: string; labels?: Record<string, string> }>;
  cartesiaVoices: Array<{ id: string; name: string; language?: string; accent?: string }>;
}): TtsLanguageGroup[] {
  const groups = new Map<string, TtsLanguageGroup>();
  const addVoice = (languageCode: string | undefined, voice: TtsPickerVoice) => {
    const language = resolveTtsLanguage(languageCode);
    const group = groups.get(language.key) || {
      key: language.key,
      label: language.label,
      rank: language.rank,
      voices: [],
    };
    group.voices.push(voice);
    groups.set(language.key, group);
  };

  for (const voice of input.edgeVoices) {
    const shortName = voice.name.replace(`${voice.locale}-`, "").replace(/Neural$/, "");
    addVoice(voice.locale, {
      value: voice.name,
      label: `Edge-TTS • ${shortName} (${voice.locale}) • ${voice.gender}`,
      provider: "Edge-TTS",
      providerRank: 0,
    });
  }

  for (const option of GOOGLE_TTS_OPTIONS) {
    const code = option.value.replace("gtts:", "");
    const language = resolveTtsLanguage(code);
    addVoice(code, {
      value: option.value,
      label: `Google Translate • ${language.label}`,
      provider: "Google Translate",
      providerRank: 1,
    });
  }

  for (const voice of input.cartesiaVoices) {
    addVoice(voice.language, {
      value: cartesiaVoiceValue(voice),
      label: `Cartesia • ${voice.name}${voice.accent ? ` • ${voice.accent}` : ""}`,
      provider: "Cartesia",
      providerRank: 2,
    });
  }

  for (const voice of input.elevenLabsVoices) {
    addVoice(voice.labels?.language || "multi", {
      value: elevenLabsVoiceValue(voice),
      label: `ElevenLabs • ${voice.name}${voice.labels?.accent ? ` • ${voice.labels.accent}` : ""}`,
      provider: "ElevenLabs",
      providerRank: 3,
    });
  }

  return Array.from(groups.values())
    .map((group) => ({
      ...group,
      voices: group.voices.sort(
        (a, b) => a.providerRank - b.providerRank || a.label.localeCompare(b.label, "id")
      ),
    }))
    .sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label, "id"));
}

function TtsLanguageOptions({ groups }: { groups: TtsLanguageGroup[] }) {
  return (
    <>
      {groups.map((group) => (
        <optgroup key={group.key} label={`${group.label} (${group.voices.length})`}>
          {group.voices.map((voice) => (
            <option key={voice.value} value={voice.value}>
              {voice.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

function edgeFallbackForLanguage(language?: string): string {
  const lang = String(language || "").toLowerCase();
  if (lang.startsWith("en")) return "en-US-GuyNeural";
  if (lang.startsWith("zh")) return "zh-CN-YunxiNeural";
  return "id-ID-ArdiNeural";
}

function elevenLabsVoiceValue(voice: { voice_id: string; labels?: Record<string, string> }): string {
  return `elevenlabs:${voice.voice_id}|edge:${edgeFallbackForLanguage(voice.labels?.language)}`;
}

function cartesiaVoiceValue(voice: { id: string; language?: string }): string {
  return `cartesia:${voice.id}|edge:${edgeFallbackForLanguage(voice.language)}`;
}

function voiceSelectionPatch(value: string) {
  const provider = value.startsWith("cartesia:")
    ? "cartesia"
    : value.startsWith("elevenlabs:")
    ? "elevenlabs"
    : value.startsWith("gtts:")
    ? "google"
    : "edge";
  const fallback = value.match(/\|edge:([^|]+)/)?.[1];
  return { voiceName: value, ttsProvider: provider as "cartesia" | "elevenlabs" | "google" | "edge", fallbackVoice: fallback };
}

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
          className="nodrag nopan pointer-events-auto absolute w-5 h-5 rounded-full bg-bg-2 border border-border text-text-muted hover:text-danger hover:border-danger flex items-center justify-center shadow-md transition-colors"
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
  /** Google Flow account used by this canvas and by Auto-Pilot. */
  onSelectAccount?: (accountId: string) => void;
  onOpenAccountTab?: (accountId: string) => void;
  flowStatus?: any;
  onUpdateFlowStatus?: (status: any, isReady: boolean, details: string) => void;
  onRefreshFlowStatus?: () => void;
  isCheckingFlowStatus?: boolean;
  onOpenTtsSettings?: () => void;
  /** Reports Auto-Pilot activity so the parent can keep this tab (and its live
   * Google Flow webview) mounted while the user looks at another tab. */
  onAutoPilotRunningChange?: (running: boolean) => void;
  /** False while the parent keeps this canvas mounted but another tab is shown. */
  isActive?: boolean;
}

// ---------------------------------------------------------------------------
// CUSTOM REACT FLOW NODES
// ---------------------------------------------------------------------------

// 1. Character Reference Node
function CharacterNodeComponent({ data }: { data: any }) {
  const { character, onUpdate, onRemove } = data;
  const preview = toMediaUrl(character.imageRef);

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
    <div className="w-64 rounded-2xl bg-bg-2 border border-border shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-accent/60">
      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-accent">
          <User size={14} />
          <span>Karakter Ref</span>
        </div>
        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-accent/10 text-accent border border-accent/20">
          {character.id}
        </span>
      </div>

      <div className="space-y-2.5">
        <div className="flex gap-2.5 items-center">
          <label className="w-16 h-16 rounded-xl border border-dashed border-border bg-bg hover:border-accent flex flex-col items-center justify-center cursor-pointer overflow-hidden shrink-0 group transition-colors">
            {preview ? (
              <img src={preview} alt={character.name} className="w-full h-full object-cover" />
            ) : (
              <>
                <Upload size={14} className="text-text-muted group-hover:text-accent" />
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
              className="w-full px-2 py-1 rounded bg-bg border border-border text-xs font-semibold focus:border-accent focus:outline-none"
            />
            <input
              type="text"
              value={character.id}
              onChange={(e) => onUpdate({ ...character, id: e.target.value })}
              placeholder="@tag..."
              className="w-full px-2 py-0.5 rounded bg-bg border border-border text-[10px] font-mono text-accent focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <textarea
          rows={2}
          value={character.description || ""}
          onChange={(e) => onUpdate({ ...character, description: e.target.value })}
          placeholder="Ciri visual: kostum, rambut, postur..."
          className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed"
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
          Foto referensi dikirim ke Google Flow sebagai bahan prompt shot yang tersambung.
        </p>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="char-out"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
      />
    </div>
  );
}

// 1b. Free-standing text direction card
function TextNodeComponent({ data }: { data: any }) {
  const { node, onUpdate, onRemove } = data;
  return (
    <div className="w-60 rounded-2xl bg-bg-2 border border-border shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-accent/60">
      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-accent">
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
        className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed"
      />
      <p className="text-[9px] text-text-muted leading-tight mt-1.5">
        Tersambung ke Shot → teks ini masuk ke prompt shot.
      </p>
      <Handle
        type="source"
        position={Position.Right}
        id="text-out"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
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
    <div className="w-64 rounded-2xl bg-bg-2 border border-border shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-accent/60">
      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-accent">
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

      <div className="h-24 rounded-xl border border-dashed border-border bg-bg overflow-hidden flex items-center justify-center mb-2">
        {isImage && preview ? (
          <img src={preview} alt={node.label} className="w-full h-full object-cover" />
        ) : node.mediaUrl ? (
          <div className="text-center text-text-muted">
            <Film size={18} className="mx-auto mb-1 text-accent" />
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
        placeholder={isImage ? "Nama gambar / moodboard..." : "Nama footage..."}
        className="w-full px-2 py-1 rounded bg-bg border border-border text-[11px] font-semibold focus:border-accent focus:outline-none mb-1.5"
      />
      <button
        type="button"
        onClick={() => onPickMedia(node.id, node.kind)}
        className="w-full px-2 py-1 rounded-lg bg-bg border border-border text-[10px] text-text-secondary hover:border-accent hover:text-accent transition-colors mb-1.5"
      >
        {node.mediaUrl ? "Ganti file..." : "Pilih file..."}
      </button>
      <textarea
        rows={2}
        value={node.text || ""}
        onChange={(e) => onUpdate({ ...node, text: e.target.value })}
        placeholder="Deskripsi referensi yang ikut ke prompt..."
        className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed"
      />
      <p className="text-[9px] text-text-muted leading-tight mt-1.5">
        Tersambung ke Shot → tampil sebagai overlay pada durasi shot itu; deskripsinya masuk prompt.
      </p>
      <Handle
        type="source"
        position={Position.Right}
        id="media-out"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
      />
    </div>
  );
}

// 1c-2. Reusable product / object reference card
function PropertyNodeComponent({ data }: { data: any }) {
  const { node, onUpdate, onRemove, onPickMedia } = data;
  const preview =
    node.mediaUrl && /^(data:|https?:|media:)/i.test(node.mediaUrl)
      ? node.mediaUrl
      : node.mediaUrl
      ? toMediaUrl(node.mediaUrl)
      : undefined;

  return (
    <div className="w-64 rounded-2xl bg-bg-2 border border-border shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-warning/60">
      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-warning">
          <Package size={14} />
          <span>Properti / Objek</span>
        </div>
        <button
          onClick={() => onRemove(node.id)}
          className="text-text-muted hover:text-danger p-0.5 transition-colors"
          title="Hapus node properti"
        >
          <Trash2 size={12} />
        </button>
      </div>

      <div className="h-24 rounded-xl border border-dashed border-border bg-bg overflow-hidden flex items-center justify-center mb-2">
        {preview ? (
          <img src={preview} alt={node.label} className="w-full h-full object-cover" />
        ) : (
          <div className="text-center text-text-muted">
            <Package size={18} className="mx-auto mb-1 text-warning" />
            <span className="text-[9px] px-2 block">Belum ada foto properti</span>
          </div>
        )}
      </div>

      <input
        type="text"
        value={node.label || ""}
        onChange={(e) => onUpdate({ ...node, label: e.target.value })}
        placeholder="Nama properti (mis. Botol parfum)"
        className="w-full px-2 py-1 rounded bg-bg border border-border text-[11px] font-semibold focus:border-warning focus:outline-none mb-1.5"
      />
      <button
        type="button"
        onClick={() => onPickMedia(node.id, "image")}
        className="w-full px-2 py-1 rounded-lg bg-bg border border-border text-[10px] text-text-secondary hover:border-warning hover:text-warning transition-colors mb-1.5"
      >
        {node.mediaUrl ? "Ganti foto properti..." : "Pilih foto properti..."}
      </button>
      <textarea
        rows={3}
        value={node.text || ""}
        onChange={(e) => onUpdate({ ...node, text: e.target.value })}
        placeholder="Deskripsi visual: material, warna, bentuk, logo, tekstur..."
        className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-warning focus:outline-none resize-none leading-relaxed"
      />
      <p className="text-[9px] text-text-muted leading-tight mt-1.5">
        Sambungkan ke Shot → properti jadi acuan visual; fotonya tampil sebagai overlay.
      </p>
      <Handle
        type="source"
        position={Position.Right}
        id="prop-out"
        className="!w-3 !h-3 !bg-warning !border-2 !border-bg"
      />
    </div>
  );
}

// 2. Shot Node
function ShotNodeComponent({ data }: { data: any }) {
  const {
    shot,
    videoModel,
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

  // The stepper walks the duration menu of the project's Omni revision, so a
  // 1.1 shot can only ever be 4/6/8/10s.
  const shotModel = resolveOmniFlashModel(videoModel);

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
    <div className={`w-72 rounded-2xl bg-bg-2 border shadow-2xl p-3.5 text-xs text-text-primary transition-[border-color,box-shadow] duration-200 hover:border-accent/60 ${
      runState === "running" || runState === "downloading"
        ? "border-accent shadow-[0_0_24px_rgba(212,175,55,0.18)]"
        : "border-border"
    }`}>
      <Handle
        type="target"
        position={Position.Left}
        id="shot-in"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
      />

      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-2">
          <span className="w-5 h-5 rounded-md bg-accent/15 text-accent flex items-center justify-center font-bold font-mono text-[11px] border border-accent/30">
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
                className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent/10 border border-accent/25 text-[9px] text-accent font-medium"
                title={`Deskripsi karakter ${character.name} ikut dikirim ke Google Flow`}
              >
                <User size={9} />
                {character.name || character.id}
                {onDetachCharacter && (
                  <button
                    type="button"
                    onClick={() => onDetachCharacter(shot.id, character.id)}
                    className="text-accent/70 hover:text-danger"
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
            className="flex-1 px-2 py-1 rounded bg-bg border border-border text-[11px] font-medium text-text-secondary focus:border-accent focus:outline-none"
          >
            <option value="Wide">Wide Shot (Landscape)</option>
            <option value="Close-up">Close-up (Face/Detail)</option>
            <option value="Medium">Medium Shot (Waist Up)</option>
            <option value="Drone">Drone / Aerial Sweep</option>
            <option value="POV">POV (Point of View)</option>
            <option value="Over-the-shoulder">Over-the-shoulder</option>
          </select>

          {/* Stepper follows the duration menu of the project's Omni model. */}
          <div className="flex items-center bg-bg border border-border rounded-lg px-1.5 py-0.5 text-[11px] gap-1 shrink-0">
            <Clock size={11} className="text-accent shrink-0" />
            <button
              type="button"
              onClick={() => onUpdate({ ...shot, durationSeconds: stepOmniFlashDuration(shotModel.id, shot.durationSeconds || 5, -1) })}
              className="w-4 h-5 rounded hover:bg-surface text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
              title={`Durasi sebelumnya (${shotModel.shortLabel}: ${shotModel.durationSummary})`}
            >
              -
            </button>
            <span className="font-mono font-bold text-text-primary w-6 text-center text-xs">
              {shot.durationSeconds || 5}s
            </span>
            <button
              type="button"
              onClick={() => onUpdate({ ...shot, durationSeconds: stepOmniFlashDuration(shotModel.id, shot.durationSeconds || 5, 1) })}
              className="w-4 h-5 rounded hover:bg-surface text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
              title={`Durasi berikutnya (${shotModel.shortLabel}: ${shotModel.durationSummary})`}
            >
              +
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Music size={11} className="text-[#A855F7] shrink-0" />
          <label className="text-[10px] text-text-muted font-medium shrink-0">Mood musik</label>
          <select
            value={shot.musicMood || "auto"}
            onChange={(e) => onUpdate({ ...shot, musicMood: e.target.value === "auto" ? undefined : e.target.value })}
            className="flex-1 px-2 py-1 rounded bg-bg border border-border text-[11px] text-text-secondary focus:border-[#A855F7] focus:outline-none"
            title="Auto mendeteksi mood dari prompt/narasi. Pilih manual bila hasil scoring belum sesuai."
          >
            <option value="auto">Auto — deteksi dari cerita</option>
            {SHOT_MOODS.map((mood) => (
              <option key={mood} value={mood}>
                {MOOD_LABELS[mood]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="text-[10px] text-text-muted font-medium mb-1 block">Visual Prompt (Google Flow Veo)</label>
          <textarea
            rows={3}
            value={shot.visualPrompt}
            onChange={(e) => onUpdate({ ...shot, visualPrompt: e.target.value })}
            placeholder="Deskripsikan aksi kamera, pencahayaan, gerakan objek..."
            className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed"
          />
        </div>

        <div className="rounded-lg border border-border bg-bg p-2 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[10px] text-text-muted">
            <ImageIcon size={10} className="text-accent" /> Gambar acuan shot
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={pickReferenceImage}
              className="px-2 py-1 rounded border border-border text-[10px] text-text-secondary hover:border-accent hover:text-accent transition-colors"
            >
              {shot.referenceImage ? "Ganti gambar..." : "Pilih gambar..."}
            </button>
            {referencePreview && (
              <img
                src={referencePreview}
                alt="Referensi shot"
                className="w-8 h-8 rounded object-cover border border-border"
              />
            )}
          </div>
          <input
            type="text"
            value={shot.referenceNote || ""}
            onChange={(e) => onUpdate({ ...shot, referenceNote: e.target.value })}
            placeholder="Deskripsi acuan yang ikut ke prompt..."
            className="w-full px-2 py-1 rounded bg-bg-2 border border-border text-[10px] text-text-secondary focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <div className="flex items-center justify-between text-[10px] text-text-muted mb-1">
            <span className="flex items-center gap-1">
              <Mic size={10} className="text-accent" /> Narasi Suara (Edge-TTS)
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
            className="w-full px-2 py-1 rounded bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="shot-out"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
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
    voiceOptions,
    elevenLabsVoices = [],
    elevenLabsConfigured = false,
    onOpenElevenLabs,
    cartesiaVoices = [],
    cartesiaConfigured = false,
    onOpenTtsSettings,
    musicCueCount = 0,
    musicRebuilding = false,
    onRebuildMusic,
  } = data;

  const edgeVoices: TtsVoiceOption[] = Array.isArray(voiceOptions) && voiceOptions.length ? voiceOptions : FALLBACK_TTS_VOICES;
  const ttsLanguageGroups = useMemo(
    () =>
      buildTtsLanguageGroups({
        edgeVoices,
        elevenLabsVoices,
        cartesiaVoices,
      }),
    [edgeVoices, elevenLabsVoices, cartesiaVoices]
  );

  return (
    <div className="w-72 rounded-2xl bg-bg-2 border border-border shadow-2xl p-3.5 text-xs text-text-primary transition-colors duration-200 hover:border-accent/60">
      <Handle
        type="target"
        position={Position.Left}
        id="audio-in"
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
      />

      <div className="flex items-center justify-between border-b border-border/80 pb-2 mb-2.5">
        <div className="flex items-center gap-1.5 font-bold text-accent">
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
            className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed"
          />
          {onRebuildMusic && !musicDisconnected && (
            <button
              type="button"
              onClick={() => onRebuildMusic()}
              disabled={musicRebuilding}
              className="mt-1.5 w-full flex items-center justify-center gap-1 px-2 py-1 rounded border border-accent/40 bg-accent/10 text-[10px] font-semibold text-accent hover:bg-accent/20 disabled:opacity-50 disabled:cursor-wait transition-colors"
              title="Deteksi mood per shot, pakai ulang library, lalu buat cue yang belum ada"
            >
              <RefreshCw size={10} className={musicRebuilding ? "animate-spin" : ""} />
              {musicRebuilding
                ? "Menyusun cue musik..."
                : musicCueCount > 0
                  ? `Susun ulang ${musicCueCount} cue musik`
                  : "Buat cue musik otomatis"}
            </button>
          )}
          <div className="mt-1 text-[9px] leading-tight text-text-muted">
            Mood per shot otomatis. Ubah di node Shot untuk override; cue hanya berganti saat mood berubah.
          </div>
        </div>

        <div>
          <label className="text-[10px] text-text-muted font-medium mb-1 flex items-center justify-between">
            <span className="flex items-center gap-1">
              <Mic size={10} className="text-accent" /> Voice Model (TTS)
            </span>
            <span className="text-text-muted font-mono text-[9px]">Dikelompokkan per bahasa</span>
          </label>
          <select
            value={voiceover.voiceName}
            onChange={(e) => onUpdateVoiceover({ ...voiceover, ...voiceSelectionPatch(e.target.value) })}
            className="w-full px-2 py-1 rounded bg-bg border border-border text-[11px] font-medium text-text-secondary focus:border-accent focus:outline-none"
          >
            <TtsLanguageOptions groups={ttsLanguageGroups} />
          </select>
          {onOpenElevenLabs && (
            <button
              type="button"
              onClick={onOpenElevenLabs}
              className="mt-1.5 w-full flex items-center justify-center gap-1 px-2 py-1 rounded border border-[#7C3AED]/40 bg-[#7C3AED]/10 text-[10px] font-semibold text-[#A78BFA] hover:bg-[#7C3AED]/20 transition-colors"
              title="API key disimpan terenkripsi di perangkat ini"
            >
              <Sparkles size={10} />
              {elevenLabsConfigured ? "Atur suara ElevenLabs" : "Hubungkan ElevenLabs (API key)"}
            </button>
          )}
          {onOpenTtsSettings && (
            <button
              type="button"
              onClick={onOpenTtsSettings}
              className="mt-1 w-full flex items-center justify-center gap-1 px-2 py-1 rounded border border-accent/40 bg-accent/10 text-[10px] font-semibold text-accent hover:bg-accent/20 transition-colors"
              title="Buka halaman setelan TTS dan panduan Cartesia"
            >
              <Mic size={10} />
              {cartesiaConfigured ? "Atur suara Cartesia" : "Tambah Cartesia (API key + panduan)"}
            </button>
          )}
        </div>

        <div className="p-2 rounded-lg bg-bg border border-border text-[10px] space-y-1">
          <div className="flex justify-between text-text-muted">
            <span>Auto-Ducking dB:</span>
            <span className="font-mono text-accent font-bold">-18 dB</span>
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
        className="!w-3 !h-3 !bg-accent !border-2 !border-bg"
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
    const webview = webviewRef.current;
    if (!webview) return;
    setStatusMsg("Membuka project Google Flow...");
    try {
      // loadURL returns a promise; ignoring it turned navigation failures into
      // unhandled rejections and left the node with no explanation.
      await webview.loadURL("https://flow.google.com/");
    } catch {
      setStatusMsg("Gagal memuat ulang halaman Google Flow. Coba lagi.");
    }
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
    <div className="w-[960px] min-w-[960px] rounded-2xl bg-bg-2 border border-border shadow-2xl text-xs text-text-primary transition-colors duration-200 hover:border-accent/60 overflow-hidden">
      <Handle type="target" position={Position.Left} id="flow-in" className="!w-3 !h-3 !bg-accent !border-2 !border-bg" />
      <div className="p-3 bg-bg-2 border-b border-border flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Film size={14} className="text-accent" />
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
          <button onClick={handleOpenOrCreateProject} className="px-2 py-0.5 rounded bg-surface hover:bg-border text-[10px] text-text-muted hover:text-text-primary border border-border" title="Muat halaman utama Google Flow di node ini">
            Muat Flow
          </button>
        </div>
      </div>
      <div className="px-3 py-2 bg-bg border-b border-border flex items-center justify-between gap-2 text-[10px]">
        <div className="min-w-0">
          <span className="text-text-muted">Antrian: </span>
          <strong className="text-accent">{data.queueCount ?? 0} shot</strong>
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
      <div className="h-[560px] bg-black relative border-b border-border flex flex-col overflow-hidden">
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
      <div className="p-2.5 bg-bg-2 flex items-center justify-between text-[11px] text-text-muted">
        <span className="truncate" title={statusMsg}>{statusMsg}</span>
      </div>
      <Handle type="source" position={Position.Right} id="flow-out" className="!w-3 !h-3 !bg-accent !border-2 !border-bg" />
    </div>
  );
}

// 5. Live Interactive Google Flow Music Browser Node
function FlowMusicBrowserNodeComponent({ data }: { data: any }) {
  const { accountId, profileId, soundtrack, account } = data;
  const webviewRef = useRef<any>(null);
  const [statusMsg, setStatusMsg] = useState("Menyiapkan node Flow Music...");
  const [engineAttached, setEngineAttached] = useState(false);
  const [sessionState, setSessionState] = useState<"checking" | "login-required" | "auth-pending" | "logged-in" | "error">("checking");
  const [googleEmail, setGoogleEmail] = useState("");
  const [lastError, setLastError] = useState("");
  const [webviewKey, setWebviewKey] = useState(0);
  const autoLoginStartedRef = useRef(false);
  const pendingTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  /** Timers owned by this node, cleared if the node unmounts mid-wait. */
  const scheduleTimer = useCallback((fn: () => void, delayMs: number) => {
    const timer = setTimeout(() => {
      pendingTimersRef.current = pendingTimersRef.current.filter((item) => item !== timer);
      fn();
    }, delayMs);
    pendingTimersRef.current.push(timer);
  }, []);

  useEffect(() => {
    return () => {
      pendingTimersRef.current.forEach(clearTimeout);
      pendingTimersRef.current = [];
    };
  }, []);

  const partition = data.partition || (profileId
    ? profileId.startsWith("account_")
      ? `persist:${profileId}`
      : `persist:account_${profileId}`
    : undefined);

  const applySession = useCallback((res: any) => {
    if (!res) return;
    if (res.googleEmail) setGoogleEmail(res.googleEmail);
    if (res.state === "logged-in") {
      setSessionState("logged-in");
      setLastError("");
      setStatusMsg(`Flow Music siap${res.googleEmail ? ` • ${res.googleEmail}` : ""}.`);
      return;
    }
    if (res.state === "login-required") {
      setSessionState("login-required");
      setStatusMsg(`Perlu login Flow Music${res.googleEmail ? ` (${res.googleEmail})` : ""}.`);
      return;
    }
    if (res.state === "auth-pending") {
      setSessionState("auth-pending");
      setStatusMsg("Login Google sedang diproses Flow Music...");
      return;
    }
    setSessionState("error");
    setLastError(res.error || "Webview Flow Music tidak merespons.");
    setStatusMsg(res.error || "Webview Flow Music tidak merespons.");
  }, []);

  const refreshSession = useCallback(async () => {
    const api = (window as any).api;
    if (!accountId || !api?.studioGetMusicSession) return null;
    try {
      const res = await api.studioGetMusicSession(accountId);
      applySession(res);
      return res;
    } catch (err: any) {
      setSessionState("error");
      setLastError(String(err?.message || err));
      return null;
    }
  }, [accountId, applySession]);

  const runAutoLogin = useCallback(async () => {
    const api = (window as any).api;
    if (!accountId || !api?.studioAutoLoginMusic) return null;
    setSessionState("checking");
    setStatusMsg("Login otomatis memakai akun Google dari node Flow...");
    try {
      const res = await api.studioAutoLoginMusic(accountId);
      applySession(res);
      return res;
    } catch (err: any) {
      setSessionState("error");
      setLastError(String(err?.message || err));
      setStatusMsg("Login otomatis Flow Music gagal.");
      return null;
    }
  }, [accountId, applySession]);

  const openInBrowserTab = async () => {
    const api = (window as any).api;
    const targetAccount = account || { id: accountId, profileId, groupId: data.groupId };
    if (!api?.browserOpen) {
      setStatusMsg("Fitur buka tab tidak tersedia.");
      return;
    }
    try {
      await api.browserOpen(targetAccount, "https://flowmusic.app/", undefined);
      setStatusMsg("Flow Music dibuka di tab browser dengan akun yang sama.");
    } catch {
      setStatusMsg("Gagal membuka Flow Music di tab browser.");
    }
  };

  const handleReloadMusic = () => {
    const webview = webviewRef.current;
    const stuck = sessionState === "error" && /tidak merespons|belum merespons/i.test(lastError);
    if (stuck) {
      // A guest that never left about:blank cannot be recovered with reload();
      // recreate the <webview> element so Electron attaches a fresh guest.
      setStatusMsg("Membuat ulang webview Flow Music...");
      setWebviewKey((key) => key + 1);
      autoLoginStartedRef.current = true;
      scheduleTimer(() => { void runAutoLogin(); }, 1800);
      return;
    }
    if (!webview) return;
    setStatusMsg("Memuat ulang Flow Music...");
    try {
      webview.reload();
      scheduleTimer(() => { void refreshSession(); }, 2500);
    } catch {}
  };

  useEffect(() => {
    const api = (window as any).api;
    if (!accountId || !api?.studioGetGoogleIdentity) return;
    api.studioGetGoogleIdentity(accountId)
      .then((identity: any) => {
        if (identity?.email) setGoogleEmail(identity.email);
      })
      .catch(() => {});
  }, [accountId]);

  useEffect(() => {
    if (!accountId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (cancelled) return;
      const res = await refreshSession();
      if (cancelled) return;
      const needsLogin = !res || res.state !== "logged-in";
      if (needsLogin && !autoLoginStartedRef.current) {
        autoLoginStartedRef.current = true;
        await runAutoLogin();
      }
    }, 2500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [accountId, refreshSession, runAutoLogin]);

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
          provider: "google_flow_music",
        }).then((result: any) => {
          if (result?.success) {
            setEngineAttached(true);
            setStatusMsg("Node terhubung ke engine otomasi Flow Music.");
          }
        }).catch(() => {});
      } catch {}
    };

    const scheduleRefresh = () => {
      scheduleTimer(() => { void refreshSession(); }, 1200);
    };
    const handleFailLoad = (e: any) => {
      if (e.errorCode === -3) return;
      setSessionState("error");
      setLastError(e.errorDescription || String(e.errorCode));
      setStatusMsg(`Koneksi Flow Music terhambat (${e.errorDescription || e.errorCode}).`);
    };
    const handleCrash = (e: any) => {
      setSessionState("error");
      setStatusMsg(`Webview Flow Music terhenti (${e.reason || "crash"}).`);
    };

    webview.addEventListener("did-fail-load", handleFailLoad);
    webview.addEventListener("render-process-gone", handleCrash);
    webview.addEventListener("dom-ready", registerWebview);
    webview.addEventListener("did-attach", registerWebview);
    webview.addEventListener("did-finish-load", scheduleRefresh);
    registerWebview();
    return () => {
      try {
        webview.removeEventListener("did-fail-load", handleFailLoad);
        webview.removeEventListener("render-process-gone", handleCrash);
        webview.removeEventListener("dom-ready", registerWebview);
        webview.removeEventListener("did-attach", registerWebview);
        webview.removeEventListener("did-finish-load", scheduleRefresh);
      } catch {}
      setEngineAttached(false);
      const unregister = api?.studioUnregisterFlowWebview?.({ accountId, provider: "google_flow_music" });
      unregister?.catch?.(() => {});
    };
    // webviewKey remounts the <webview> element; without it the effect never
    // re-ran, so a reloaded guest was never registered with the automation engine.
  }, [partition, accountId, refreshSession, webviewKey]);

  const sessionTone =
    sessionState === "logged-in"
      ? "border-success/40 bg-success/10 text-success"
      : sessionState === "login-required" || sessionState === "auth-pending"
      ? "border-warning/40 bg-warning/10 text-warning"
      : sessionState === "error"
      ? "border-danger/40 bg-danger/10 text-danger"
      : "border-border bg-surface text-text-muted";

  const sessionLabel =
    sessionState === "logged-in"
      ? "Siap"
      : sessionState === "login-required"
      ? "Perlu Login"
      : sessionState === "auth-pending"
      ? "Login..."
      : sessionState === "error"
      ? "Error"
      : "Memeriksa";

  return (
    <div className="w-[900px] min-w-[900px] rounded-2xl bg-bg-2 border border-border shadow-2xl text-xs text-text-primary transition-colors duration-200 hover:border-accent/60 overflow-hidden">
      <Handle type="target" position={Position.Left} id="music-in" className="!w-3 !h-3 !bg-purple-400 !border-2 !border-bg" />
      <div className="p-3 bg-bg-2 border-b border-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Music size={14} className="text-purple-400 shrink-0" />
          <span className="font-bold text-xs text-text-primary truncate">Google Flow Music (MusicFX)</span>
          {googleEmail && (
            <span className="text-[9px] text-text-muted font-mono truncate max-w-[180px]" title={googleEmail}>
              {googleEmail}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => { autoLoginStartedRef.current = true; void runAutoLogin(); }}
            className="px-2 py-0.5 rounded bg-surface hover:bg-border text-[10px] text-text-muted hover:text-purple-300 border border-border cursor-pointer transition-all"
            title="Login otomatis memakai akun Google yang sedang aktif di node Flow"
          >
            Auto Login
          </button>
          <button
            onClick={handleReloadMusic}
            className="px-2 py-0.5 rounded bg-surface hover:bg-border text-[10px] text-text-muted hover:text-text-primary border border-border cursor-pointer transition-all"
            title="Muat ulang halaman Flow Music"
          >
            Muat Ulang
          </button>
          <button
            onClick={openInBrowserTab}
            className="px-2 py-0.5 rounded bg-surface hover:bg-border text-[10px] text-text-muted hover:text-purple-300 border border-border cursor-pointer transition-all"
            title="Buka Flow Music di tab browser dengan sesi akun yang sama"
          >
            Buka di Tab
          </button>
          <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${sessionTone}`}>
            {sessionLabel}
          </span>
        </div>
      </div>

      {sessionState === "login-required" && (
        <div className="px-3 py-2 bg-warning/10 border-b border-warning/30 flex items-center justify-between gap-2 text-[10px] text-warning">
          <span className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle size={12} className="shrink-0" />
            <span className="truncate">
              Flow Music belum login{googleEmail ? ` sebagai ${googleEmail}` : ""}. Login otomatis memakai akun Google dari node Flow.
            </span>
          </span>
          <button
            onClick={() => { autoLoginStartedRef.current = true; void runAutoLogin(); }}
            className="shrink-0 px-2 py-0.5 rounded bg-warning/20 border border-warning/40 font-bold hover:bg-warning/30"
          >
            Login Sekarang
          </button>
        </div>
      )}

      {sessionState === "error" && (
        <div className="px-3 py-2 bg-danger/10 border-b border-danger/30 flex items-center justify-between gap-2 text-[10px] text-danger">
          <span className="truncate">{lastError || "Flow Music gagal dimuat."}</span>
          <button onClick={handleReloadMusic} className="shrink-0 px-2 py-0.5 rounded bg-danger/20 border border-danger/40 font-bold hover:bg-danger/30">
            Coba Lagi
          </button>
        </div>
      )}

      <div className="h-[520px] bg-[#0E1117] relative border-b border-border flex flex-col overflow-hidden">
        {/* @ts-ignore */}
        <webview
          key={`music_wv_${partition || "default"}_${webviewKey}`}
          ref={webviewRef}
          src="https://flowmusic.app/"
          partition={partition}
          style={{ width: "100%", height: "100%", display: "flex", flex: 1 }}
          {...({ allowpopups: "true" } as any)}
        />
      </div>
      <div className="p-2.5 bg-bg-2 flex items-center justify-between text-xs gap-2">
        <span className="text-[11px] text-text-muted truncate" title={statusMsg}>{statusMsg}</span>
        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${engineAttached ? "border-purple-500/30 bg-purple-500/10 text-purple-300" : "border-border text-text-muted"}`}>
          {data.runState === "running" ? "running" : engineAttached ? "Engine" : "Assisted"}
        </span>
      </div>
      <Handle type="source" position={Position.Right} id="music-out" className="!w-3 !h-3 !bg-purple-400 !border-2 !border-bg" />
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
  /** Omni revision whose duration menu the generated shots must fit. */
  videoModel?: string;
}

function autoPaceScriptToShots(
  script: string,
  config: AutoPaceConfig
): ShotItem[] {
  const clean = script.trim();
  if (!clean) return [];

  const { mode, targetTotalSeconds = 30, customShotSeconds = 6, characterTag, videoModel } = config;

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
        durationSeconds: snapOmniFlashDuration(videoModel, customShotSeconds),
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
  onSelectAccount,
  onOpenAccountTab,
  flowStatus,
  onRefreshFlowStatus,
  isCheckingFlowStatus,
  onOpenTtsSettings,
  onAutoPilotRunningChange,
  isActive = true,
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
  /** Snapshot copies project data deeply: a shallow spread shared every nested
   * shots/edges array with the live project, so a later edit silently rewrote
   * the undo entry too. Projects are plain JSON, so serialization is safe. */
  const cloneProjectSnapshot = (project: StudioProject): StudioProject =>
    JSON.parse(JSON.stringify(project)) as StudioProject;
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
          canvasHistoryRef.current = [
            ...canvasHistoryRef.current.slice(-19),
            cloneProjectSnapshot(current),
          ];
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

  // My Flows bulk selection
  const [isBulkFlowMode, setIsBulkFlowMode] = useState(false);
  const [selectedFlowIds, setSelectedFlowIds] = useState<Set<string>>(new Set());
  const [showBulkFlowDeleteConfirm, setShowBulkFlowDeleteConfirm] = useState(false);
  const selectedFlowCount = projects.filter((p) => selectedFlowIds.has(p.id)).length;

  const toggleFlowSelection = (projectId: string) => {
    setSelectedFlowIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  };

  const handleBulkDeleteFlows = (deleteFiles: boolean) => {
    const ids = Array.from(selectedFlowIds).filter((id) => projects.some((p) => p.id === id));
    if (ids.length === 0) return;
    for (const id of ids) onDeleteProject(id, deleteFiles);
    setSelectedFlowIds(new Set());
    setIsBulkFlowMode(false);
    setShowBulkFlowDeleteConfirm(false);
    notify(
      "success",
      "Hapus Massal Flow",
      `${ids.length} flow dihapus${deleteFiles ? " beserta file cache-nya" : ""}.`
    );
  };
  const [assetTypeFilter, setAssetTypeFilter] = useState<"all" | "video" | "image" | "audio">("all");

  // Asset type filter — lets bulk selection target videos, images or audio separately.
  const filteredAssets = useMemo(
    () =>
      assetTypeFilter === "all"
        ? canonicalAssets
        : canonicalAssets.filter((asset) => asset.type === assetTypeFilter),
    [canonicalAssets, assetTypeFilter]
  );
  const assetTypeCounts = useMemo(() => {
    const counts: Record<string, number> = { all: canonicalAssets.length, video: 0, image: 0, audio: 0 };
    for (const asset of canonicalAssets) {
      if (asset.type in counts) counts[asset.type] += 1;
    }
    return counts;
  }, [canonicalAssets]);
  const allFilteredAssetsSelected =
    filteredAssets.length > 0 && filteredAssets.every((asset) => selectedAssetIds.has(asset.id));

  // Non-blocking in-canvas notifications
  const [canvasNotification, setCanvasNotification] = useState<{
    id: string;
    type: "info" | "warning" | "error" | "success";
    title: string;
    message: string;
  } | null>(null);
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance | null>(null);
  const [musicRebuilding, setMusicRebuilding] = useState(false);

  const notificationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((type: "info" | "warning" | "error" | "success", title: string, message: string) => {
    const id = `notif_${Date.now()}`;
    setCanvasNotification({ id, type, title, message });
    // A toast that never hides covers the canvas controls, so every notification
    // expires on its own (a newer one restarts the timer).
    if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
    notificationTimerRef.current = setTimeout(() => {
      setCanvasNotification((current) => (current?.id === id ? null : current));
      notificationTimerRef.current = null;
    }, 9000);
  }, []);

  useEffect(() => {
    return () => {
      if (notificationTimerRef.current) clearTimeout(notificationTimerRef.current);
    };
  }, []);

  const handleRebuildMusic = useCallback(async () => {
    const current = activeProjectRef.current;
    if (!current) return;
    const accountId = selectedAccountId || current.targetAccountId || availableAccounts[0]?.id;
    if (!accountId) {
      notify("warning", "Musik Otomatis", "Pilih akun Google Flow terlebih dahulu.");
      return;
    }
    const api = (window as any).api;
    if (!api?.studioRebuildMusicCues) {
      notify("error", "Musik Otomatis", "API penyusunan musik belum tersedia. Jalankan ulang aplikasi.");
      return;
    }
    setMusicRebuilding(true);
    try {
      const res = await api.studioRebuildMusicCues(current.id, accountId);
      if (res?.project) {
        onSaveProject(res.project);
        const completed = (res.project.musicCues || []).filter(
          (cue: any) => cue.status === "completed" && cue.audioUrl
        ).length;
        notify(
          "success",
          "Musik Otomatis",
          `${completed} cue musik siap (${res.generated || 0} dibuat, ${res.reused || 0} dari library).`
        );
      }
    } catch (err: any) {
      notify("error", "Gagal Menyusun Musik", err?.message || "Terjadi kesalahan saat menyusun cue musik.");
    } finally {
      setMusicRebuilding(false);
    }
  }, [selectedAccountId, availableAccounts, notify, onSaveProject]);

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
   const [stylePickerOpen, setStylePickerOpen] = useState(false);
   const [styleSearch, setStyleSearch] = useState("");
  const [scriptInput, setScriptInput] = useState("");
  const [autoPaceMode, setAutoPaceMode] = useState<AutoPaceMode>("ai_dynamic");
  const [targetTotalSeconds, setTargetTotalSeconds] = useState<number>(30);
  const [customShotSeconds, setCustomShotSeconds] = useState<number>(6);
  const [selectedCharForPacing, setSelectedCharForPacing] = useState<string>("");
  const [previewShots, setPreviewShots] = useState<ShotItem[]>([]);
  const [autoPaceAppend, setAutoPaceAppend] = useState(false);

  // Full Edge-TTS catalog (300+ voices), fetched once from the main process.
  const [ttsVoices, setTtsVoices] = useState<TtsVoiceOption[]>(FALLBACK_TTS_VOICES);
  const [ttsCatalogCount, setTtsCatalogCount] = useState(0);
  const [elevenLabsStatus, setElevenLabsStatus] = useState<{ configured: boolean; source: string; maskedKey?: string }>({
    configured: false,
    source: "none",
  });
  const [elevenLabsVoices, setElevenLabsVoices] = useState<Array<{ voice_id: string; name: string; category?: string; description?: string; labels?: Record<string, string> }>>([]);
  const [elevenLabsOpen, setElevenLabsOpen] = useState(false);
  const [elevenLabsEditingKey, setElevenLabsEditingKey] = useState(false);
  const [elevenLabsKeyInput, setElevenLabsKeyInput] = useState("");
  const [elevenLabsBusy, setElevenLabsBusy] = useState(false);
  const [elevenLabsMessage, setElevenLabsMessage] = useState("");
  const [cartesiaStatus, setCartesiaStatus] = useState<{ configured: boolean; source: string; maskedKey?: string }>({
    configured: false,
    source: "none",
  });
  const [cartesiaVoices, setCartesiaVoices] = useState<Array<{ id: string; name: string; description?: string; gender?: string; language?: string; accent?: string }>>([]);
  const ttsLanguageGroups = useMemo(
    () =>
      buildTtsLanguageGroups({
        edgeVoices: ttsVoices,
        elevenLabsVoices,
        cartesiaVoices,
      }),
    [ttsVoices, elevenLabsVoices, cartesiaVoices]
  );
  useEffect(() => {
    const api = (window as any).api;
    if (!api?.studioListTtsVoices) return;
    let cancelled = false;
    api
      .studioListTtsVoices()
      .then((voices: TtsVoiceOption[]) => {
        if (cancelled || !Array.isArray(voices) || voices.length === 0) return;
        const allowed = voices.filter((voice) => isAllowedTtsLocale(voice.locale));
        if (allowed.length === 0) return;
        setTtsVoices(allowed);
        setTtsCatalogCount(allowed.length);
      })
      .catch(() => {
        /* Edge-TTS CLI missing: keep the curated fallback list. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const refreshElevenLabs = useCallback(async (silent = false) => {
    const api = (window as any).api;
    if (!api?.studioGetElevenLabsStatus) return;
    try {
      setElevenLabsBusy(true);
      const status = await api.studioGetElevenLabsStatus();
      setElevenLabsStatus(status || { configured: false, source: "none" });
      if (status?.configured) {
        const voices = await api.studioListElevenLabsVoices();
        setElevenLabsVoices(Array.isArray(voices) ? voices : []);
        if (!silent) setElevenLabsMessage("");
      } else {
        setElevenLabsVoices([]);
      }
    } catch (err: any) {
      setElevenLabsMessage(String(err?.message || err));
    } finally {
      setElevenLabsBusy(false);
    }
  }, []);

  useEffect(() => {
    void refreshElevenLabs(true);
    const handleProvidersChanged = () => void refreshElevenLabs(true);
    window.addEventListener("tts-providers-changed", handleProvidersChanged);
    return () => window.removeEventListener("tts-providers-changed", handleProvidersChanged);
  }, [refreshElevenLabs]);

  const refreshCartesia = useCallback(async () => {
    const api = (window as any).api;
    if (!api?.studioGetCartesiaStatus) return;
    try {
      const status = await api.studioGetCartesiaStatus();
      setCartesiaStatus(status || { configured: false, source: "none" });
      if (status?.configured) {
        const voices = await api.studioListCartesiaVoices();
        setCartesiaVoices(Array.isArray(voices) ? voices : []);
      } else {
        setCartesiaVoices([]);
      }
    } catch {
      setCartesiaVoices([]);
    }
  }, []);

  useEffect(() => {
    void refreshCartesia();
    const handleProvidersChanged = () => void refreshCartesia();
    window.addEventListener("tts-providers-changed", handleProvidersChanged);
    return () => window.removeEventListener("tts-providers-changed", handleProvidersChanged);
  }, [refreshCartesia]);

  const saveElevenLabsKey = async () => {
    const api = (window as any).api;
    if (!api?.studioSaveElevenLabsKey) return;
    const key = elevenLabsKeyInput.trim();
    if (!key) {
      setElevenLabsMessage("Masukkan API key ElevenLabs terlebih dahulu.");
      return;
    }
    setElevenLabsBusy(true);
    setElevenLabsMessage("");
    try {
      const res = await api.studioSaveElevenLabsKey(key);
      if (!res?.success) throw new Error(res?.error || "Gagal menyimpan API key.");
      setElevenLabsStatus(res.status);
      setElevenLabsVoices(Array.isArray(res.voices) ? res.voices : []);
      setElevenLabsKeyInput("");
      setElevenLabsEditingKey(false);
      setElevenLabsMessage(`API key tersimpan. ${res.voices?.length || 0} suara ElevenLabs tersedia.`);
    } catch (err: any) {
      setElevenLabsMessage(String(err?.message || err));
    } finally {
      setElevenLabsBusy(false);
    }
  };

  const clearElevenLabsKey = async () => {
    const api = (window as any).api;
    if (!api?.studioClearElevenLabsKey) return;
    setElevenLabsBusy(true);
    try {
      const status = await api.studioClearElevenLabsKey();
      setElevenLabsStatus(status || { configured: false, source: "none" });
      setElevenLabsVoices([]);
      setElevenLabsEditingKey(false);
      setElevenLabsMessage("API key ElevenLabs dihapus. Narasi kembali memakai Edge-TTS.");
    } catch (err: any) {
      setElevenLabsMessage(String(err?.message || err));
    } finally {
      setElevenLabsBusy(false);
    }
  };

  const selectElevenLabsVoice = (voice: { voice_id: string; labels?: Record<string, string> }) => {
    if (!activeProject) return;
    const fallbackVoice = edgeFallbackForLanguage(voice.labels?.language);
    onSaveProject({
      ...activeProject,
      voiceover: {
        ...(activeProject.voiceover || { volume: 1, status: "idle" as const }),
        voiceName: elevenLabsVoiceValue(voice),
        ttsProvider: "elevenlabs" as const,
        fallbackVoice,
      },
      updatedAt: Date.now(),
    });
    setElevenLabsOpen(false);
  };

  // Auto-Pilot execution state
  const [isAutoPiloting, setIsAutoPiloting] = useState(false);
  /** When the current run was requested; the reconciler waits out this window
   * before assuming the main process never registered the execution. */
  const autoPilotStartedAtRef = useRef(0);

  // A running pipeline must survive a tab switch: the parent keeps this canvas
  // mounted while this flag is true.
  useEffect(() => {
    onAutoPilotRunningChange?.(isAutoPiloting);
  }, [isAutoPiloting, onAutoPilotRunningChange]);
  // Lets the user close a finished/failed run without starting a new one.
  const [progressPanelDismissed, setProgressPanelDismissed] = useState(false);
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
      propertyNode: PropertyNodeComponent,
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
          type:
            extra.kind === "text"
              ? "textNode"
              : extra.kind === "property"
              ? "propertyNode"
              : "mediaNode",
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
            videoModel: resolveOmniFlashModel(proj.videoModel).id,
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
          voiceOptions: ttsVoices,
          elevenLabsVoices,
          elevenLabsConfigured: elevenLabsStatus.configured,
          onOpenElevenLabs: () => onOpenTtsSettings?.(),
          cartesiaVoices,
          cartesiaConfigured: cartesiaStatus.configured,
          onOpenTtsSettings,
          musicDisconnected: !graphPlan.musicConnected && Boolean(proj.soundtrack?.prompt),
          musicCueCount: (proj.musicCues || []).filter((cue) => cue.status === "completed" && cue.audioUrl).length,
          musicRebuilding,
          onRebuildMusic: handleRebuildMusic,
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
          account: selectedAccount || null,
          groupId: (selectedAccount as any)?.groupId,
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
    [onSaveProject, availableAccounts, selectedAccountId, handleRemoveCharacter, runNodeStatuses, ttsVoices, elevenLabsVoices, elevenLabsStatus.configured, cartesiaVoices, cartesiaStatus.configured, onOpenTtsSettings, handleRebuildMusic, musicRebuilding]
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
      propertyNode: ["shotNode"],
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
    async (kind: "text" | "image" | "property" | "video") => {
      const project = activeProjectRef.current;
      if (!project) return;
      let mediaUrl: string | undefined;
      let label =
        kind === "text"
          ? "Teks Arahan"
          : kind === "property"
          ? "Properti / Objek"
          : kind === "image"
          ? "Gambar Referensi"
          : "Footage Video";
      if (kind === "image" || kind === "video") {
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

      // Hydrate the saved edge set. A project without a layout gets the
      // generated defaults instead of pruning in-memory edges: pruning left the
      // canvas disconnected whenever the shot list was regenerated.
      setEdges(() => {
        return resolveCanvasEdges(activeProject, activeProject.canvasLayout).map(toFlowEdge);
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
    const createdStamp = Date.now();
    const rawShots = tpl.defaultProject.shots || [];
    const clonedShots: ShotItem[] = rawShots.map((s, idx) => ({
      ...s,
      id: `shot-${createdStamp}-${idx + 1}`,
      shotNumber: idx + 1,
      durationSeconds: s.durationSeconds || 5,
      trimStart: 0,
      trimEnd: s.durationSeconds || 5,
      sourceDuration: s.durationSeconds || 5,
      characters: Array.isArray(s.characters) ? [...s.characters] : [],
      status: "idle",
      progressPercent: 0,
    }));
    // Templates such as Motion Graphics ship their typography as timed text
    // overlays; without this clone the template would only seed plates and the
    // kinetic type would be lost.
    const clonedOverlays: OverlayClip[] = (tpl.defaultProject.overlays || []).map((overlay, index) => ({
      ...overlay,
      id: `ov-${createdStamp}-${index + 1}`,
      textStyle: overlay.textStyle ? { ...overlay.textStyle } : undefined,
    }));

    const templateExamples = TEMPLATE_CANVAS_EXAMPLES[tpl.id] || [];
    const exampleIds = new Map<string, string>();
    const canvasExamples: CanvasExtraNode[] = templateExamples.map((example, index) => {
      const id = `${example.node.id}_${createdStamp.toString(36)}_${index}`;
      exampleIds.set(example.node.id, id);
      return { ...example.node, id };
    });

    const newProj: StudioProject = {
      schemaVersion: 2,
      id: `proj_${createdStamp}`,
      templateId: tpl.id,
      title: `${tpl.title} (Salinan)`,
      createdAt: createdStamp,
      updatedAt: createdStamp,
      aspectRatio: tpl.aspectRatio,
      targetAccountId: availableAccounts[0]?.id || "",
      directorPreset: tpl.badge,
      scriptPayload: tpl.defaultProject.scriptPayload || "",
      characters: tpl.defaultProject.characters ? JSON.parse(JSON.stringify(tpl.defaultProject.characters)) : [],
      shots: clonedShots,
      overlays: clonedOverlays,
      visualStyle: tpl.defaultProject.visualStyle,
      canvasNodes: canvasExamples,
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
        ...(tpl.defaultProject.exportSettings || {}),
      },
    };

    // Hydrate timeline and canvas layout deterministically based on template structure
    newProj.timeline = buildCanonicalTimeline(newProj);
    const positions = defaultCanvasPositions(newProj);
    const exampleStartY = 50 + (newProj.characters || []).length * 260;
    canvasExamples.forEach((node, index) => {
      positions[node.id] = { x: 50, y: exampleStartY + index * 245 };
    });
    const exampleEdges: CanvasEdgeRecord[] = [];
    templateExamples.forEach((example, index) => {
      const nodeId = exampleIds.get(example.node.id);
      if (!nodeId) return;
      const sourceHandle =
        example.node.kind === "text"
          ? "text-out"
          : example.node.kind === "property"
          ? "prop-out"
          : "media-out";
      example.shotNumbers.forEach((shotNumber) => {
        const shot = clonedShots[shotNumber - 1];
        if (!shot) return;
        exampleEdges.push({
          id: `edge-example-${index}-${shot.id}`,
          source: nodeId,
          target: `shot-${shot.id}`,
          sourceHandle,
          targetHandle: "shot-in",
          animated: true,
        });
      });
    });
    newProj.canvasLayout = {
      version: 2,
      positions,
      edges: [...defaultCanvasEdges(newProj), ...exampleEdges],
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
        // A shot added by hand is wired like a generated one: sequence links
        // plus its own edge to Google Flow, so the next Auto-Pilot run renders
        // it without the user connecting it separately.
        edges: addGeneratedShotRecords(nextProjectWithShot, baseLayout.edges, newShot.id),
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
    if (current) canvasRedoRef.current.push(cloneProjectSnapshot(current));
    onSaveProjectProp(previous);
    return true;
  }, [onSaveProjectProp]);

  const redoCanvasChange = useCallback(() => {
    const next = canvasRedoRef.current.pop();
    const current = activeProjectRef.current;
    if (!next) return false;
    if (current) canvasHistoryRef.current.push(cloneProjectSnapshot(current));
    onSaveProjectProp(next);
    return true;
  }, [onSaveProjectProp]);

  const copySelection = useCallback(() => {
    const project = activeProjectRef.current;
    const selected = nodesRef.current.filter((node) => node.selected);
    if (!project || selected.length === 0) return false;
    const selectedIds = new Set(selected.map((node) => node.id));
    // Only edges fully inside the selection travel with the clipboard.
    const edges = resolveCanvasEdges(project, project.canvasLayout).filter(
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
      } else if (node.type === "textNode" || node.type === "mediaNode" || node.type === "propertyNode") {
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
        edges: [...resolveCanvasEdges(project, project.canvasLayout), ...copiedEdges],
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
      } else if (
        (node.type === "textNode" || node.type === "mediaNode" || node.type === "propertyNode") &&
        data?.node?.id
      ) {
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
        edges: resolveCanvasEdges(project, project.canvasLayout).filter(
          (edge) => !deletedNodeIds.has(edge.source) && !deletedNodeIds.has(edge.target)
        ),
      },
      updatedAt: Date.now(),
    };

    onSaveProject(nextProject);
    return true;
  }, [onSaveProject]);

  useEffect(() => {
    // The canvas stays mounted (hidden) during other tabs and Auto-Pilot; its
    // global shortcuts must only act while this tab is the visible one.
    if (!isActive) return;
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
  }, [isActive, undoCanvasChange, redoCanvasChange, copySelection, pasteSelection, deleteSelectedNodes]);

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
    : flowSessionStatus === "LOADING"
    ? "Memuat..."
    : flowSessionStatus === "DISCONNECTED"
    ? "Belum Terhubung"
    : flowSessionStatus === "ERROR" ||
      flowSessionStatus === "PROVIDER_ERROR" ||
      flowSessionStatus === "NAVIGATION_ERROR" ||
      flowSessionStatus === "FLOW_UNAVAILABLE"
    ? "Gagal / Terputus"
    : flowSessionStatus === "NOT_INITIALIZED"
    ? "Belum Diperiksa"
    : "Belum Siap";
  const flowStatusDotClass = flowSessionReady
    ? "bg-success animate-pulse"
    : flowSessionStatus === "AUTH_REQUIRED" || flowSessionStatus === "AUTHENTICATING"
    ? "bg-warning animate-pulse"
    : flowSessionStatus === "LOADING"
    ? "bg-blue-400 animate-pulse"
    : flowSessionStatus === "DISCONNECTED"
    ? "bg-[#64748B]"
    : flowSessionStatus === "ERROR" ||
      flowSessionStatus === "PROVIDER_ERROR" ||
      flowSessionStatus === "NAVIGATION_ERROR" ||
      flowSessionStatus === "FLOW_UNAVAILABLE"
    ? "bg-danger"
    : "bg-text-muted";
  // Text colour for the compact status label next to the dot.
  const flowStatusTextClass = flowSessionReady
    ? "text-success"
    : flowSessionStatus === "AUTH_REQUIRED" || flowSessionStatus === "AUTHENTICATING"
    ? "text-warning"
    : flowSessionStatus === "LOADING"
    ? "text-blue-400"
    : flowSessionStatus === "DISCONNECTED"
    ? "text-slate-400"
    : flowSessionStatus === "ERROR" ||
      flowSessionStatus === "PROVIDER_ERROR" ||
      flowSessionStatus === "NAVIGATION_ERROR" ||
      flowSessionStatus === "FLOW_UNAVAILABLE"
    ? "text-danger"
    : "text-text-muted";
  const flowAccountLabel =
    availableAccounts.find((a) => a.id === (selectedAccountId || activeProject?.targetAccountId))?.name ||
    "Sesi Google One Aktif";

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
      videoModel: activeProject?.videoModel,
    });
    setPreviewShots(generated);
  }, [scriptInput, autoPaceMode, targetTotalSeconds, customShotSeconds, selectedCharForPacing, activeProject?.videoModel]);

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

    const nextProject: StudioProject = {
      ...activeProject,
      scriptPayload: scriptInput,
      shots: autoPaceAppend ? [...existingShots, ...appendedShots] : appendedShots,
      updatedAt: Date.now(),
    };

    if (autoPaceAppend) {
      // Append must not repair the graph the user built: a Shot they
      // deliberately disconnected from Google Flow keeps that state. Only the
      // generated shots receive default wiring. Leaving the layout undefined
      // here used to prune every edge pointing at the replaced shots instead.
      let layout: CanvasLayout = {
        version: 2,
        positions: resolveCanvasPositions(activeProject, activeProject.canvasLayout),
        edges: resolveCanvasEdges(activeProject, activeProject.canvasLayout),
      };
      for (const shot of appendedShots) {
        const position = nextShotPosition(nextProject, layout);
        const positions = { ...layout.positions, [shotNodeId(shot.id)]: position };
        const soundtrackPosition = positions[soundtrackNodeId()];
        if (
          soundtrackPosition &&
          Math.abs(soundtrackPosition.x - position.x) < 300 &&
          Math.abs(soundtrackPosition.y - position.y) < 160
        ) {
          positions[soundtrackNodeId()] = {
            x: position.x + 340,
            y: soundtrackPosition.y,
          };
        }
        layout = {
          version: 2,
          positions,
          edges: addGeneratedShotRecords(nextProject, layout.edges, shot.id),
        };
      }
      nextProject.canvasLayout = layout;
    } else {
      // Replacing every shot changes all IDs at once: rebuild a deterministic
      // layout from the new shot list instead of keeping stale positions/edges.
      nextProject.canvasLayout = {
        version: 2,
        positions: defaultCanvasPositions(nextProject),
        edges: defaultCanvasEdges(nextProject),
      };
    }

    onSaveProject(nextProject);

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
      // The pipeline can be started from the Director handoff too, so the side
      // panel is driven by real progress events instead of the local button.
      setIsAutoPiloting(!(state === "SUCCESS" || failed));
      if (!(state === "SUCCESS" || failed)) setProgressPanelDismissed(false);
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
      setProgressPanelDismissed(false);
      setIsAutoPiloting(false);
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
      setProgressPanelDismissed(false);
      setIsAutoPiloting(false);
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
  // otherwise "Buka di Video Editor" opens the pre-run project and shows a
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
      } else if (["completed", "failed", "cancelled", "blocked"].includes(execution.status)) {
        // Terminal state: free the Auto-Pilot button so another run can be
        // started (or resumed) without dismissing the progress panel first.
        setIsAutoPiloting(false);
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

  // A run can stop without ever emitting a terminal event (main process
  // restart, destroyed webview, aborted automation). While the panel believes a
  // run is still active, confirm with the main process that a live execution
  // exists; otherwise release the button and tell the user it can be resumed.
  useEffect(() => {
    // No executionId requirement: a start that throws before registering an
    // execution used to leave the button disabled forever with no reconciler.
    // The grace window keeps the first poll from racing the start handshake.
    if (!isAutoPiloting) return;
    const api = (window as any).api;
    const projectId = activeProjectRef.current?.id;
    if (!api?.studioGetActiveExecution || !projectId) return;
    let cancelled = false;
    const reconcile = async () => {
      if (Date.now() - autoPilotStartedAtRef.current < 10000) return;
      try {
        const active = await api.studioGetActiveExecution(projectId);
        if (cancelled || active) return;
        setIsAutoPiloting(false);
        setAutoPilotProgress((prev) =>
          prev.completed || prev.error
            ? prev
            : {
                ...prev,
                completed: false,
                error:
                  "Eksekusi Auto-Pilot terputus karena mesin otomasi berhenti. Tekan Auto-Pilot lagi untuk melanjutkan; shot yang sudah selesai dipakai ulang.",
              }
        );
      } catch {}
    };
    const timer = setInterval(() => {
      void reconcile();
    }, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isAutoPiloting]);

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

    // Cost preflight: state what this run will ask Google Flow to generate
    // before it spends credits. Advisory, so a probe failure never blocks a run.
    if (api.studioPreflightExecution) {
      try {
        const preflight = await api.studioPreflightExecution({ project, accountId });
        const estimate = preflight?.estimate;
        if (estimate && Number(estimate.totalProviderGenerations) > 0) {
          const lines = [
            `Auto-Pilot akan meminta ${estimate.videoShots} render video` +
              (estimate.reusedShots ? ` (${estimate.reusedShots} shot memakai footage lama)` : "") +
              (estimate.musicRuns ? ` dan ${estimate.musicRuns} cue musik` : "") +
              ".",
            `Perkiraan ${estimate.estimatedCredits} unit kredit; total durasi shot ${estimate.totalRequestedSeconds}s.`,
            String(estimate.assumptions?.[0] || ""),
            "Lanjutkan?",
          ].filter(Boolean);
          if (!window.confirm(lines.join("\n"))) {
            setProgressPanelDismissed(false);
            setAutoPilotProgress({
              step: 0,
              totalSteps: 4,
              currentAction: "Auto-Pilot dibatalkan pada preflight biaya.",
              completed: false,
              error: "Auto-Pilot dibatalkan sebelum ada kredit terpakai.",
            });
            return;
          }
        }
      } catch {
        // Preflight is advisory; the start handler still gates on readiness.
      }
    }

    setIsAutoPiloting(true);
    autoPilotStartedAtRef.current = Date.now();
    setProgressPanelDismissed(false);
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
        if (["failed", "cancelled", "blocked"].includes(String(execution?.status || ""))) {
          setIsAutoPiloting(false);
          setAutoPilotProgress((prev) => ({
            ...prev,
            completed: false,
            error:
              execution.error ||
              (execution.status === "cancelled"
                ? "Eksekusi dibatalkan."
                : execution.status === "blocked"
                ? "Eksekusi diblokir; periksa pesan pada panel progres."
                : "Workflow gagal."),
          }));
        }
      } catch (err: any) {
        // A rejected start must release the button, otherwise every later run is
        // blocked by a spinner nobody can clear.
        setIsAutoPiloting(false);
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
        setIsAutoPiloting(false);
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
      setIsAutoPiloting(false);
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
      <div className="flex-1 flex flex-col min-h-0 bg-bg text-text-primary overflow-y-auto selection:bg-accent/30 selection:text-white">
        {/* HERO SECTION MATCHING USER'S SCREENSHOT */}
        <div className="relative pt-12 pb-16 px-8 border-b border-[#1E222B] overflow-hidden bg-gradient-to-b from-[#14171E] to-bg">
          {/* Subtle background nodes & connecting glow wires */}
          <div className="absolute inset-0 pointer-events-none opacity-25">
            <div className="absolute top-8 right-24 w-80 h-44 rounded-2xl bg-surface border border-border shadow-2xl p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] text-accent">
                <span className="flex items-center gap-1.5 font-bold">
                  <Film size={12} /> Image Generator 1
                </span>
                <span className="w-2 h-2 rounded-full bg-success"></span>
              </div>
              <div className="h-24 rounded-lg bg-gradient-to-tr from-rose-950 via-slate-900 to-amber-950 flex items-center justify-center border border-white/5">
                <Sparkles size={24} className="text-accent/50" />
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
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-accent/10 text-accent border border-accent/30 font-mono">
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
          <div className="flex items-center gap-8 border-b border-border pb-4 mb-6">
            <button
              onClick={() => setHubTab("flows")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "flows"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-accent after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              My Flows ({projects.length})
            </button>
            <button
              onClick={() => setHubTab("templates")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "templates"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-accent after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              Templates ({STUDIO_TEMPLATES.length})
            </button>
            <button
              onClick={() => setHubTab("assets")}
              className={`text-base font-bold transition-all relative pb-2 ${
                hubTab === "assets"
                  ? "text-text-primary after:absolute after:bottom-[-16px] after:left-0 after:right-0 after:h-0.5 after:bg-accent after:shadow-[0_0_10px_#D4AF37]"
                  : "text-text-muted hover:text-text-secondary"
              }`}
            >
              Asset Manager ({canonicalAssets.length})
            </button>
          </div>

          {/* TAB 1: MY FLOWS */}
          {hubTab === "flows" && (
            <div className="flex-1 flex flex-col space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <span className="text-sm text-text-muted">
                  Total {projects.length} flow tersimpan
                  {isBulkFlowMode && selectedFlowCount > 0 && ` • ${selectedFlowCount} dipilih`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setIsBulkFlowMode((v) => !v);
                      setSelectedFlowIds(new Set());
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                      isBulkFlowMode
                        ? "border-accent text-accent bg-accent/10"
                        : "border-border text-text-muted hover:border-accent hover:text-text-primary"
                    }`}
                    title="Mode pilih massal flow"
                  >
                    <CheckSquare size={12} />
                    <span>{isBulkFlowMode ? "Selesai Pilih" : "Pilih Massal"}</span>
                  </button>
                  {isBulkFlowMode && (
                    <>
                      <button
                        onClick={() => {
                          const allSelected = projects.length > 0 && projects.every((p) => selectedFlowIds.has(p.id));
                          setSelectedFlowIds(allSelected ? new Set() : new Set(projects.map((p) => p.id)));
                        }}
                        className="px-3 py-1.5 rounded-lg border border-border hover:border-accent text-xs text-text-muted hover:text-text-primary flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        {projects.length > 0 && projects.every((p) => selectedFlowIds.has(p.id)) ? "Batal Semua" : "Pilih Semua"}
                      </button>
                      <button
                        onClick={() => setShowBulkFlowDeleteConfirm(true)}
                        disabled={selectedFlowCount === 0}
                        className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-400 hover:bg-red-500/10 text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Trash2 size={12} />
                        <span>Hapus ({selectedFlowCount})</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {/* Dotted + New Flow card matching user reference image */}
              <button
                onClick={handleCreateNewFlow}
                className="group h-56 rounded-2xl border-2 border-dashed border-border hover:border-accent bg-surface hover:bg-[#13161D] p-6 flex flex-col items-center justify-center gap-3 transition-all duration-200 relative overflow-hidden"
                style={{
                  backgroundImage: "radial-gradient(#262B37 1px, transparent 1px)",
                  backgroundSize: "16px 16px",
                }}
              >
                <div className="w-12 h-12 rounded-full bg-surface border border-border group-hover:border-accent group-hover:shadow-[0_0_15px_rgba(212,175,55,0.3)] flex items-center justify-center text-text-muted group-hover:text-accent transition-all">
                  <Plus size={22} />
                </div>
                <div className="text-sm font-bold text-text-primary group-hover:text-accent transition-colors">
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
                    className={`h-56 rounded-2xl bg-bg-2 border p-5 flex flex-col justify-between transition-all duration-200 group relative ${
                      isBulkFlowMode && selectedFlowIds.has(proj.id)
                        ? "border-accent ring-1 ring-accent/40 shadow-lg"
                        : "border-border hover:border-accent/60"
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {isBulkFlowMode && (
                            <input
                              type="checkbox"
                              checked={selectedFlowIds.has(proj.id)}
                              onChange={() => toggleFlowSelection(proj.id)}
                              className="shrink-0 accent-accent cursor-pointer"
                            />
                          )}
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-accent/10 text-accent border border-accent/20 font-bold shrink-0">
                            {proj.aspectRatio}
                          </span>
                        </div>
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
                        onClick={() => (isBulkFlowMode ? toggleFlowSelection(proj.id) : onSelectProject(proj))}
                        className="mt-3 cursor-pointer group-hover:text-accent transition-colors"
                      >
                        <h3 className="font-bold text-sm text-text-primary line-clamp-1">{proj.title}</h3>
                        <p className="text-[11px] text-text-muted mt-1 font-mono">
                          {proj.shots.length} Shot • {proj.characters.length} Karakter • ±{totalDur}s
                        </p>
                      </div>
                    </div>

                    <div className="border-t border-border pt-3 flex items-center justify-between">
                      <div className="text-[10px] text-text-muted">
                        Update {new Date(proj.updatedAt).toLocaleDateString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => onSelectProject(proj)}
                          className="px-3 py-1.5 rounded-lg bg-surface border border-border text-xs font-semibold text-text-primary hover:border-accent hover:text-accent flex items-center gap-1 transition-all"
                        >
                          <Layers size={12} /> Buka Flow
                        </button>
                        <button
                          onClick={() => onOpenEditor(proj)}
                          className="px-2.5 py-1.5 rounded-lg bg-accent/15 border border-accent/40 text-accent text-xs font-semibold hover:bg-accent hover:text-accent-ink flex items-center gap-1 transition-all"
                          title="Buka di Video Editor"
                        >
                          <Film size={12} />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
              </div>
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
                  { id: "motion", label: "Motion Graphic & Control" },
                  { id: "ambience", label: "Musik & Suasana" },
                ].map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setTemplateFilter(cat.id)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                      templateFilter === cat.id
                        ? "bg-accent text-accent-ink shadow-gold-glow"
                        : "bg-surface border border-border text-text-muted hover:text-text-primary hover:border-accent/40"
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
                    className="group rounded-2xl bg-bg-2 border border-border hover:border-accent/60 hover:shadow-2xl overflow-hidden flex flex-col justify-between transition-all duration-300"
                  >
                    {/* Thumbnail Preview Banner */}
                    <div className="relative h-44 w-full bg-bg overflow-hidden">
                      {tpl.thumbnailUrl ? (
                        <img
                          src={tpl.thumbnailUrl}
                          alt={tpl.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
                          loading="lazy"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center bg-gradient-to-tr from-slate-900 to-bg-2">
                          <Film size={28} className="text-accent/30" />
                        </div>
                      )}
                      {/* Gradient Overlay for crisp contrast */}
                      <div className="absolute inset-0 bg-gradient-to-t from-bg-2 via-bg-2/30 to-transparent" />

                      {/* Top Floating Badges */}
                      <div className="absolute top-3 left-3 flex items-center gap-1.5">
                        <span className="text-[10px] font-mono px-2.5 py-0.5 rounded-full bg-bg-2/85 backdrop-blur-md text-accent border border-accent/40 font-bold shadow-md">
                          {tpl.badge}
                        </span>
                      </div>
                      <div className="absolute top-3 right-3">
                        <span className="text-[10px] font-mono text-white/95 bg-bg-2/85 backdrop-blur-md px-2 py-0.5 rounded-full border border-white/10 font-semibold shadow-md">
                          {tpl.aspectRatio} • {tpl.estimatedDuration}
                        </span>
                      </div>
                    </div>

                    <div className="p-5 pt-1 flex-1 flex flex-col justify-between">
                      <div>
                        <h3 className="font-bold text-sm text-text-primary group-hover:text-accent transition-colors">
                          {tpl.title}
                        </h3>
                        <p className="text-xs text-text-muted mt-1.5 leading-relaxed line-clamp-2">
                          {tpl.description}
                        </p>

                        <div className="mt-3.5 p-2 rounded-lg bg-bg border border-border text-[10px] text-text-muted">
                          <span className="text-text-secondary font-medium">BGM: </span>
                          {tpl.defaultProject.soundtrack?.genreOrMood || "Cinematic"} •{" "}
                          {tpl.defaultProject.shots?.length || 0} Shot Siap Pakai
                        </div>
                      </div>

                      <div className="mt-5 pt-3 border-t border-border flex justify-end">
                        <button
                          onClick={() => handleUseTemplate(tpl)}
                          className="w-full py-2.5 rounded-xl gold-btn-gradient text-accent-ink font-bold text-xs shadow-gold-glow flex items-center justify-center gap-1.5 hover:brightness-110 transition-all active:scale-[0.99]"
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
                  Total {canonicalAssets.length} aset media tersimpan di canonical storage
                  {assetTypeFilter !== "all" && ` • ${filteredAssets.length} ${assetTypeFilter} ditampilkan`}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setIsBulkAssetMode((v) => !v);
                      setSelectedAssetIds(new Set());
                    }}
                    className={`px-3 py-1.5 rounded-lg border text-xs flex items-center gap-1.5 transition-all cursor-pointer ${
                      isBulkAssetMode
                        ? "border-accent text-accent bg-accent/10"
                        : "border-border text-text-muted hover:border-accent hover:text-text-primary"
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
                          const visibleIds = filteredAssets.map((a) => a.id);
                          if (allFilteredAssetsSelected) {
                            setSelectedAssetIds((prev) => {
                              const next = new Set(prev);
                              visibleIds.forEach((id) => next.delete(id));
                              return next;
                            });
                          } else {
                            setSelectedAssetIds((prev) => new Set([...prev, ...visibleIds]));
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg border border-border hover:border-accent text-xs text-text-muted hover:text-text-primary flex items-center gap-1.5 transition-all cursor-pointer"
                        title={assetTypeFilter === "all" ? "Pilih semua aset" : `Pilih semua aset ${assetTypeFilter}`}
                      >
                        {allFilteredAssetsSelected ? "Batal Semua" : "Pilih Semua"}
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
                    className="px-3 py-1.5 rounded-lg border border-border hover:border-accent text-xs text-text-muted hover:text-text-primary flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer"
                    title="Segarkan daftar aset"
                  >
                    <RefreshCw size={12} className={isRefreshingAssets ? "animate-spin" : ""} />
                    <span>{isRefreshingAssets ? "Memuat..." : "Segarkan"}</span>
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] text-text-muted mr-1">Filter:</span>
                {(
                  [
                    { id: "all", label: "Semua", icon: <Layers size={12} /> },
                    { id: "video", label: "Video", icon: <Film size={12} /> },
                    { id: "image", label: "Gambar", icon: <ImageIcon size={12} /> },
                    { id: "audio", label: "Audio", icon: <Music size={12} /> },
                  ] as const
                ).map((filter) => {
                  const active = assetTypeFilter === filter.id;
                  const count = assetTypeCounts[filter.id] ?? 0;
                  return (
                    <button
                      key={filter.id}
                      onClick={() => setAssetTypeFilter(filter.id)}
                      className={`px-2.5 py-1 rounded-lg border text-[11px] flex items-center gap-1.5 transition-all cursor-pointer ${
                        active
                          ? "border-accent text-accent bg-accent/10"
                          : "border-border text-text-muted hover:border-accent hover:text-text-primary"
                      }`}
                      title={`Tampilkan aset ${filter.label.toLowerCase()}`}
                    >
                      {filter.icon}
                      <span>{filter.label}</span>
                      <span className="font-mono text-[10px] opacity-70">{count}</span>
                    </button>
                  );
                })}
              </div>

              {canonicalAssets.length === 0 ? (
                <div className="h-64 rounded-2xl border-2 border-dashed border-border bg-surface flex flex-col items-center justify-center gap-2 text-text-muted">
                  <Film size={32} className="opacity-40" />
                  <p className="text-sm">Belum ada aset media terdaftar</p>
                </div>
              ) : filteredAssets.length === 0 ? (
                <div className="h-64 rounded-2xl border-2 border-dashed border-border bg-surface flex flex-col items-center justify-center gap-2 text-text-muted">
                  {assetTypeFilter === "video" ? <Film size={32} className="opacity-40" /> : assetTypeFilter === "image" ? <ImageIcon size={32} className="opacity-40" /> : <Music size={32} className="opacity-40" />}
                  <p className="text-sm">Tidak ada aset {assetTypeFilter} terdaftar</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredAssets.map((asset) => (
                    <div
                      key={asset.id}
                      className="rounded-2xl border border-border bg-surface p-5 flex flex-col justify-between gap-4 transition-all hover:border-accent/50"
                    >
                      <div className="space-y-2">
                                              <div className="flex items-center justify-between gap-2">
                        {isBulkAssetMode && (
                          <input
                            type="checkbox"
                            checked={selectedAssetIds.has(asset.id)}
                            onChange={() => toggleAssetSelection(asset.id)}
                            className="shrink-0 accent-accent cursor-pointer"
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
                      <div className="pt-3 border-t border-border flex items-center justify-between">
                        <span className="text-[10px] text-text-muted flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-border border border-border text-text-secondary font-semibold uppercase">
                            {asset.type === "image" ? "Gambar" : asset.type === "audio" ? "Audio" : asset.type === "subtitle" ? "Subtitle" : "Video"}
                          </span>
                          <span>{asset.provider || "google_flow"}</span>
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => {
                              if ((window as any).api?.showItemInFolder) {
                                (window as any).api.showItemInFolder(asset.filePath);
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg bg-surface hover:bg-border text-xs text-text-muted hover:text-text-primary transition-all cursor-pointer"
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

        {/* BULK DELETE CONFIRMATION MODAL */}
        {showBulkFlowDeleteConfirm && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
            <div className="w-full max-w-md rounded-2xl bg-bg-2 border border-border shadow-2xl p-6 text-text-primary space-y-4">
              <div className="flex items-center gap-3 text-danger">
                <div className="w-10 h-10 rounded-xl bg-danger/10 border border-danger/30 flex items-center justify-center">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-text-primary">Hapus {selectedFlowCount} Flow?</h3>
                  <p className="text-xs text-text-muted mt-0.5">Tindakan ini tidak dapat dibatalkan.</p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-bg border border-border text-xs max-h-32 overflow-y-auto space-y-1">
                {projects
                  .filter((p) => selectedFlowIds.has(p.id))
                  .map((p) => (
                    <div key={p.id} className="text-text-secondary truncate">
                      • {p.title}
                    </div>
                  ))}
              </div>

              <label className="flex items-start gap-2.5 text-xs text-text-secondary cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={purgeCacheFiles}
                  onChange={(e) => setPurgeCacheFiles(e.target.checked)}
                  className="mt-0.5 rounded border-border text-accent focus:ring-0"
                />
                <span>Hapus juga file rekaman clip video dan audio cache dari disk</span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-3">
                <button
                  onClick={() => setShowBulkFlowDeleteConfirm(false)}
                  className="px-4 py-2 rounded-xl bg-surface border border-border text-xs font-semibold text-text-secondary hover:text-text-primary"
                >
                  Batal
                </button>
                <button
                  onClick={() => handleBulkDeleteFlows(purgeCacheFiles)}
                  className="px-4 py-2 rounded-xl bg-danger text-white text-xs font-bold hover:bg-danger/90 transition-colors"
                >
                  Ya, Hapus Semua
                </button>
              </div>
            </div>
          </div>
        )}

        {/* DELETE CONFIRMATION MODAL */}
        {deleteConfirmProj && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4 animate-fadeIn">
            <div className="w-full max-w-md rounded-2xl bg-bg-2 border border-border shadow-2xl p-6 text-text-primary space-y-4">
              <div className="flex items-center gap-3 text-danger">
                <div className="w-10 h-10 rounded-xl bg-danger/10 border border-danger/30 flex items-center justify-center">
                  <AlertTriangle size={20} />
                </div>
                <div>
                  <h3 className="font-bold text-base text-text-primary">Hapus Project Flow?</h3>
                  <p className="text-xs text-text-muted mt-0.5">Tindakan ini tidak dapat dibatalkan.</p>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-bg border border-border text-xs">
                <span className="text-text-muted">Judul: </span>
                <span className="font-semibold text-text-primary">{deleteConfirmProj.title}</span>
              </div>

              {/* Disk cache checkbox requested by user */}
              <label className="flex items-start gap-2.5 text-xs text-text-secondary cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={purgeCacheFiles}
                  onChange={(e) => setPurgeCacheFiles(e.target.checked)}
                  className="mt-0.5 rounded border-border text-accent focus:ring-0"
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
    <div className="flex-1 flex flex-col min-h-0 bg-bg text-text-primary relative overflow-hidden">
      {/* CANVAS SUB-HEADER */}
      <div className="min-h-14 px-3 sm:px-6 py-2 border-b border-border bg-bg-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 shrink-0 z-10">
        <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
          <button
            onClick={() => onSelectProject(null)}
            className="h-8 px-2.5 rounded-lg bg-surface border border-border hover:border-accent text-text-secondary hover:text-accent flex items-center gap-1.5 text-xs font-medium transition-all shrink-0"
            title="Kembali ke Daftar Flow"
          >
            <ArrowLeft size={14} /> Hub
          </button>

          <div className="h-4 w-[1px] bg-border"></div>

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
            className="font-bold text-sm bg-transparent border-b border-transparent hover:border-border focus:border-accent px-1 py-0.5 text-text-primary focus:outline-none min-w-[140px] max-w-[240px] w-[22vw] sm:w-auto sm:min-w-[200px] flex-1 sm:flex-none"
            placeholder="Judul Project..."
          />

          {/* Aspect Ratio Selector */}
          <div className="flex items-center bg-bg border border-border rounded-lg p-0.5 text-[11px] shrink-0">
            {(["16:9", "9:16", "2.39:1", "1:1"] as AspectRatio[]).map((ar) => (
              <button
                key={ar}
                onClick={() => onSaveProject({ ...activeProject, aspectRatio: ar })}
                className={`px-2 py-0.5 rounded font-mono font-bold transition-colors ${
                  activeProject.aspectRatio === ar
                    ? "bg-accent text-accent-ink"
                    : "text-text-muted hover:text-text-primary"
                }`}
              >
                {ar}
              </button>
            ))}
          </div>

          {/* Omni Flash revision: every shot of this project renders with it. */}
          <div className="flex items-center gap-1 bg-bg border border-border rounded-lg px-1.5 py-0.5 text-[11px] shrink-0">
            <Sliders size={11} className="text-accent shrink-0" />
            <select
              value={resolveOmniFlashModel(activeProject.videoModel).id}
              onChange={(event) => onSaveProject(withVideoModel(activeProject, event.target.value))}
              title="Versi Omni Flash untuk semua shot project ini. Durasi shot menyesuaikan menu model (1.1: 4/6/8/10 dtk; 1.2: 3–15 dtk)."
              className="bg-transparent text-text-secondary font-medium focus:outline-none cursor-pointer max-w-[150px]"
            >
              {OMNI_FLASH_MODELS.map((model) => (
                <option key={model.id} value={model.id} className="bg-bg-2">
                  {model.label}
                </option>
              ))}
            </select>
          </div>

          {/* Project-wide visual style: every shot prompt inherits it. */}
          <div className="relative min-w-0 shrink">
            <button
              type="button"
              onClick={() => setStylePickerOpen((open) => !open)}
              className="flex items-center gap-1.5 bg-bg border border-border rounded-lg px-2 py-1 text-[11px] hover:border-accent/60 transition-colors max-w-full"
              title="Gaya visual ini ditambahkan ke prompt setiap shot agar hasil konsisten"
            >
              {(() => {
                const activePreset = VISUAL_STYLE_PRESETS.find((p) => p.value === (activeProject.visualStyle || ""));
                if (activePreset?.thumbnail) {
                  return (
                    <img
                      src={activePreset.thumbnail}
                      alt=""
                      className="w-3.5 h-3.5 rounded object-cover shrink-0 border border-accent/50 shadow-xs"
                    />
                  );
                }
                return <Palette size={12} className="text-accent shrink-0" />;
              })()}
              <span className="text-text-secondary font-medium truncate max-w-[100px] sm:max-w-[150px]">
                {VISUAL_STYLE_PRESETS.find((p) => p.value === (activeProject.visualStyle || ""))?.label || "Gaya visual..."}
              </span>
            </button>
            {stylePickerOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => { setStylePickerOpen(false); setStyleSearch(""); }} />
                <div className="absolute top-full left-0 mt-2 z-50 w-[360px] rounded-xl border border-border bg-bg-2 shadow-2xl overflow-hidden">
                <div className="p-2 border-b border-border">
                  <input
                    type="text"
                    value={styleSearch}
                    onChange={(e) => setStyleSearch(e.target.value)}
                    placeholder="Cari gaya visual..."
                    className="w-full px-2 py-1.5 rounded-lg bg-bg border border-border text-[11px] text-text-secondary focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="max-h-[320px] overflow-y-auto p-2 space-y-1">
                  {VISUAL_STYLE_PRESETS.filter((preset) =>
                    !styleSearch.trim() ||
                    preset.label.toLowerCase().includes(styleSearch.toLowerCase()) ||
                    preset.category.toLowerCase().includes(styleSearch.toLowerCase()) ||
                    preset.description.toLowerCase().includes(styleSearch.toLowerCase())
                  ).map((preset) => (
                    <button
                      key={preset.value || "none"}
                      type="button"
                      onClick={() => {
                        onSaveProject({ ...activeProject, visualStyle: preset.value || undefined, updatedAt: Date.now() });
                        setStylePickerOpen(false);
                        setStyleSearch("");
                      }}
                      className={`w-full flex items-center gap-2.5 p-2 rounded-lg border transition-colors text-left ${
                        (activeProject.visualStyle || "") === preset.value
                          ? "border-accent/60 bg-accent/10"
                          : "border-transparent hover:bg-border"
                      }`}
                    >
                      <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0 shadow-md border border-border/80 bg-bg relative group">
                        {preset.thumbnail ? (
                          <img
                            src={preset.thumbnail}
                            alt={preset.label}
                            className="w-full h-full object-cover transition-transform duration-200"
                            loading="lazy"
                          />
                        ) : (
                          <span className={`w-full h-full block bg-gradient-to-br ${preset.gradient} shadow-inner`} />
                        )}
                      </div>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[11px] font-bold text-text-primary truncate">{preset.label}</span>
                        <span className="block text-[9px] text-text-muted truncate">{preset.category}</span>
                        <span className="block text-[9px] text-text-muted/80 leading-tight line-clamp-2">{preset.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              </>
            )}
          </div>

          {/* Project-wide TTS voice: mirrors the Soundtrack node voice selector. */}
          <div className="flex items-center gap-1.5 bg-bg border border-border rounded-lg px-2 py-1 text-[11px] min-w-0 max-w-[220px] shrink" title="Pilih suara TTS berdasarkan bahasa; tersedia Edge-TTS, Google Translate, Cartesia, dan ElevenLabs">
            <Mic size={12} className="text-accent shrink-0" />
            <select
              value={activeProject.voiceover?.voiceName || "id-ID-ArdiNeural"}
              onChange={(e) =>
                onSaveProject({
                  ...activeProject,
                  voiceover: {
                    ...(activeProject.voiceover || { volume: 1, status: "idle" }),
                    ...voiceSelectionPatch(e.target.value),
                  },
                  updatedAt: Date.now(),
                })
              }
              className="bg-transparent text-text-secondary focus:outline-none min-w-0 max-w-[120px] sm:max-w-[190px] truncate"
            >
              <TtsLanguageOptions groups={ttsLanguageGroups} />
            </select>
            {ttsCatalogCount > 0 && (
              <span className="text-[9px] text-text-muted font-mono">
                {ttsCatalogCount}
              </span>
            )}
          </div>

          {onOpenTtsSettings && (
            <button
              type="button"
              onClick={onOpenTtsSettings}
              className="flex items-center gap-1.5 bg-bg border border-accent/40 rounded-lg px-2 py-1 text-[11px] text-accent hover:bg-accent/10 transition-colors shrink-0"
              title="Buka halaman setelan TTS (ElevenLabs / Cartesia / Edge-TTS)"
            >
              <Mic size={12} className="shrink-0" />
              <span className="font-semibold">TTS</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${cartesiaStatus.configured || elevenLabsStatus.configured ? "bg-success" : "bg-text-muted"}`}
                title={cartesiaStatus.configured || elevenLabsStatus.configured ? "TTS Provider Aktif" : "TTS Provider Belum Dikonfigurasi"}
              />
            </button>
          )}

          <div className="h-4 w-[1px] bg-border hidden sm:block"></div>

          {/* Real-time Total Duration Badge */}
          <div className="flex items-center gap-2 bg-bg border border-border px-3 py-1 rounded-xl text-xs font-mono shrink-0 whitespace-nowrap">
            <Clock size={13} className="text-accent" />
            <span className="text-text-muted hidden sm:inline">Total:</span>
            <span className="font-bold text-accent">{formatDurationDisplay(totalDurationSeconds)}</span>
            <span className="text-text-muted text-[10px] hidden xl:inline">
              ({activeProject.shots.length} Shot • {totalNarrationWords} kata)
            </span>
          </div>
        </div>

        {/* Quick Node Adders */}
        <div className="flex items-center gap-2 shrink-0 flex-wrap justify-end">
          {/* Auto-Pace Script Button */}
          <button
            onClick={() => {
              setScriptInput(activeProject.scriptPayload || "");
              setShowAutoPaceModal(true);
            }}
            className="h-8 px-3 rounded-lg bg-accent/15 border border-accent/40 text-accent hover:bg-accent hover:text-accent-ink text-xs font-bold flex items-center gap-1.5 shadow-sm transition-all"
            title="Pecah naskah cerita jadi shot otomatis berdasarkan tempo bicara"
          >
            <Sparkles size={13} />
            <span className="hidden sm:inline">Auto-Pace Naskah</span>
            <span className="sm:hidden">Auto</span>
          </button>

          <button
            onClick={() => focusCanvasNode(flowBrowserNodeId(), "Google Flow")}
            className="h-8 px-3 rounded-lg bg-surface border border-accent/50 text-accent hover:bg-accent/15 text-xs font-semibold flex items-center gap-1.5 transition-all"
            title="Fokuskan node Google Flow di canvas"
          >
            <Film size={13} />
            <span className="hidden lg:inline">Google Flow</span>
          </button>
          <button
            onClick={() => focusCanvasNode(musicBrowserNodeId(), "Flow Music")}
            className="h-8 px-3 rounded-lg bg-surface border border-purple-500/50 text-purple-300 hover:bg-purple-500/15 text-xs font-semibold flex items-center gap-1.5 transition-all"
            title="Fokuskan node Flow Music di canvas"
          >
            <Music size={13} />
            <span className="hidden lg:inline">Flow Music</span>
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
                : "bg-bg-2/95 border-accent/60 text-text-primary"
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle size={16} className={`shrink-0 mt-0.5 ${
                canvasNotification.type === "error" ? "text-rose-400" : canvasNotification.type === "warning" ? "text-amber-400" : "text-accent"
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
          <div className="absolute top-4 right-4 z-30 w-64 rounded-xl bg-bg-2/95 backdrop-blur-md border border-border shadow-2xl p-3 text-[11px] space-y-2">
            <div className="flex items-center justify-between border-b border-border pb-1.5">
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
                  <div key={shot.id} className="flex items-center justify-between gap-2 rounded bg-bg border border-border px-2 py-1">
                    <span className="truncate text-text-secondary">Shot #{shot.shotNumber}</span>
                    <span className={`font-mono text-[9px] uppercase ${
                      status === "completed" ? "text-success"
                      : status === "failed" || status === "error" || status === "download_failed" || status === "generation_failed" ? "text-danger"
                      : status === "blocked" ? "text-danger"
                      : status === "running" || status === "downloading" ? "text-accent animate-pulse"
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
                  <div key={item.id} className="flex items-center justify-between gap-2 rounded bg-bg border border-border px-2 py-1">
                    <span className="truncate text-text-secondary">{item.label}</span>
                    <span className={`font-mono text-[9px] uppercase ${
                      status === "completed" ? "text-success"
                      : status === "failed" || status === "error" || status === "download_failed" || status === "generation_failed" ? "text-danger"
                      : status === "blocked" ? "text-danger"
                      : status === "running" ? "text-accent animate-pulse"
                      : "text-text-muted"
                    }`}>{status}</span>
                  </div>
                );
              })}
              {executionHistory.length > 0 && (
                <div className="border-t border-border pt-1.5 mt-1 space-y-1">
                  <div className="text-[9px] uppercase tracking-wider text-text-muted">Riwayat Eksekusi</div>
                  {executionHistory.slice(0, 3).map((run) => (
                    <div key={run.executionId} className="flex items-center justify-between gap-2 rounded bg-bg border border-border px-2 py-1">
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
                          className="text-[9px] font-bold text-accent hover:text-amber-300"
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
        <div className="absolute left-4 top-24 z-20 flex flex-col items-center gap-1 p-1.5 rounded-2xl bg-bg-2/95 backdrop-blur-md border border-border shadow-2xl">
          <span className="text-[8px] uppercase tracking-wider text-text-muted pb-0.5">Node</span>
          <div className="relative group">
            <button
              type="button"
              onClick={handleAddCharacter}
              aria-label="Tambah Karakter"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-accent hover:bg-surface transition-colors"
            >
              <User size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Tambah Karakter
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("text")}
              aria-label="Tambah node Teks / Arahan"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-accent hover:bg-surface transition-colors"
            >
              <Type size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Teks / Arahan
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("image")}
              aria-label="Tambah node Gambar Referensi"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-accent hover:bg-surface transition-colors"
            >
              <ImageIcon size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Gambar Referensi / Moodboard
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("property")}
              aria-label="Tambah node Properti / Objek"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-warning hover:bg-surface transition-colors"
            >
              <Package size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Properti / Objek
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={() => addCanvasExtraNode("video")}
              aria-label="Tambah node Footage Video"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-accent hover:bg-surface transition-colors"
            >
              <Film size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
              Footage Video
            </span>
          </div>
          <div className="relative group">
            <button
              type="button"
              onClick={handleAddShot}
              aria-label="Tambah Shot baru"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-text-secondary hover:text-accent hover:bg-surface transition-colors"
            >
              <Plus size={16} />
            </button>
            <span className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2 z-30 whitespace-nowrap rounded-lg bg-bg/98 border border-border px-2.5 py-1 text-[10px] font-medium text-text-primary shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150">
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
          className="bg-bg"
        >
          <Background color="#1E232E" gap={24} size={1.5} />
          <Controls className="!bg-bg-2 !border !border-border !rounded-xl overflow-hidden [&>button]:!bg-bg-2 [&>button]:!border-b [&>button]:!border-border [&>button]:!text-text-secondary hover:[&>button]:!text-accent" />
        </ReactFlow>

        {/* FLOATING BOTTOM ACTION BAR — wraps into stacked rows on narrow windows
            so no label is clipped and the Flow account stays readable. */}
        <div className="absolute bottom-4 left-0 right-0 z-20 flex justify-center px-3 pointer-events-none">
          <div className="pointer-events-auto flex flex-wrap items-stretch justify-center gap-2 p-2 w-full max-w-[820px] rounded-2xl bg-bg-2/95 backdrop-blur-md border border-border shadow-[0_10px_35px_rgba(0,0,0,0.7)]">
            {/* Session status + owning Flow account, in one labelled block */}
            <div
              className="flex items-center gap-2 min-w-0 flex-1 basis-[228px] max-w-[340px] pl-2.5 pr-1.5 py-1.5 rounded-xl bg-bg border border-border"
              title={
                flowSessionReady
                  ? "Google Flow terhubung & siap generasi. Klik untuk periksa ulang status."
                  : flowSessionStatus === "DISCONNECTED"
                  ? `${flowStatus?.details || "Tab Google Flow belum terbuka."} Klik ikon monitor di samping untuk membuka tab.`
                  : flowStatus?.details || "Status kesiapan Google Flow"
              }
            >
              <button
                type="button"
                onClick={() => onRefreshFlowStatus?.()}
                disabled={isCheckingFlowStatus}
                title="Periksa ulang status koneksi Google Flow"
                className="p-0.5 rounded hover:bg-white/5 transition-colors cursor-pointer shrink-0 disabled:cursor-wait"
              >
                <span
                  className={`w-2 h-2 rounded-full block ${
                    isCheckingFlowStatus ? "bg-amber-400 animate-ping" : flowStatusDotClass
                  }`}
                />
              </button>
              <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                <div className="flex items-center gap-1.5 leading-none">
                  <span className="text-[9px] uppercase tracking-[0.08em] text-text-muted">Google Flow</span>
                  <button
                    type="button"
                    onClick={() => onRefreshFlowStatus?.()}
                    disabled={isCheckingFlowStatus}
                    title="Klik untuk periksa ulang status"
                    className="flex items-center gap-1 group text-left outline-none cursor-pointer disabled:cursor-wait"
                  >
                    <span
                      className={`text-[9px] font-semibold group-hover:underline ${
                        isCheckingFlowStatus ? "text-amber-400" : flowStatusTextClass
                      }`}
                    >
                      {isCheckingFlowStatus ? "Memeriksa..." : flowStatusLabel}
                    </span>
                    <RefreshCw
                      size={8}
                      className={`text-text-muted group-hover:text-text-primary transition-all ${
                        isCheckingFlowStatus ? "animate-spin text-amber-400" : "opacity-0 group-hover:opacity-100"
                      }`}
                    />
                  </button>
                </div>
                <div className="flex items-center gap-1 min-w-0">
                  <User size={11} className="text-accent shrink-0" />
                  <select
                    value={selectedAccountId || ""}
                    onChange={(e) => onSelectAccount?.(e.target.value)}
                    disabled={!availableAccounts.length}
                    title={`Akun Google Flow yang dipakai Canvas & Auto-Pilot: ${flowAccountLabel}`}
                    className="bg-transparent min-w-0 flex-1 truncate text-[11.5px] font-semibold text-text-primary outline-none focus:text-accent disabled:cursor-not-allowed disabled:text-text-muted [&>option]:bg-bg-2 [&>option]:text-text-primary"
                  >
                    {availableAccounts.length > 0 ? (
                      availableAccounts.map((acc) => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))
                    ) : (
                      <option value="">Belum ada akun Flow</option>
                    )}
                  </select>
                  {selectedAccountId && onOpenAccountTab && (
                    <button
                      type="button"
                      onClick={() => onOpenAccountTab(selectedAccountId)}
                      className="h-5 w-5 rounded-md text-text-muted hover:text-accent hover:bg-white/5 flex items-center justify-center shrink-0 transition-colors"
                      title="Buka Tab Google Flow langsung di browser app"
                    >
                      <Monitor size={11} />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Actions — kept on one clean row, wrapping as a group when needed */}
            <div className="flex flex-wrap items-center justify-center gap-2 shrink-0">
              <button
                onClick={() => setShowAssetDrawer(!showAssetDrawer)}
                className={`h-9 px-3 rounded-xl border text-[11.5px] font-semibold whitespace-nowrap flex items-center gap-1.5 transition-all ${
                  showAssetDrawer
                    ? "bg-accent/20 border-accent text-accent"
                    : "bg-surface border-border text-text-muted hover:text-text-primary hover:border-border"
                }`}
                title="Buka panel kelola aset & pulihkan video"
              >
                <Film size={13} />
                <span>Aset ({canonicalAssets.length})</span>
              </button>

              <button
                onClick={() => {
                  const project = activeProjectRef.current;
                  if (!project) return;
                  const plan = analyzeCanvasExecution(project);
                  // The canvas validator checks node/port integrity that the
                  // execution planner does not model; run both so Dry Run
                  // reports duplicates, dangling edges and graph cycles too.
                  const graph = validateCanvasGraph(
                    nodesRef.current,
                    edgesRef.current,
                    project,
                    selectedAccountId
                  );
                  const issues = [
                    ...plan.errors,
                    ...graph.errors.map((issue) => issue.message),
                    ...plan.warnings,
                  ];
                  notify(
                    plan.errors.length || graph.errors.length ? "warning" : "info",
                    "Dry Run Auto-Pilot",
                    `Shot diantre: ${plan.queuedShotIds.length}; terputus: ${plan.disconnectedShotIds.length}; musik: ${plan.musicConnected ? "aktif" : "nonaktif"}; ${issues.join(" ") || "Rencana valid."}`
                  );
                }}
                disabled={isAutoPiloting}
                className="h-9 px-3 rounded-xl bg-surface border border-border text-text-muted hover:text-text-primary font-semibold text-[11.5px] whitespace-nowrap"
                title="Periksa rencana eksekusi tanpa menjalankan"
              >
                <span>Dry Run</span>
              </button>

              <button
                onClick={startAutoPilot}
                disabled={isAutoPiloting}
                className="h-9 px-3.5 rounded-xl bg-gradient-to-r from-amber-500 to-yellow-600 text-sidebar font-bold text-[11.5px] whitespace-nowrap shadow-gold-glow hover:brightness-110 transition-all flex items-center gap-1.5 disabled:opacity-50"
                title="Jalankan seluruh pipeline render otomatis"
              >
                <Zap size={13} className="fill-current" />
                <span>1-Click Auto-Pilot</span>
              </button>

              <button
                onClick={() => onOpenEditor(activeProject)}
                className="h-9 px-3.5 rounded-xl bg-surface border border-accent/50 text-accent hover:bg-accent hover:text-accent-ink font-bold text-[11.5px] whitespace-nowrap shadow-md transition-all flex items-center gap-1.5"
              >
                <span>Buka di Video Editor</span>
                <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* AUTO-PILOT PROGRESS PANEL — docks to the right of the canvas instead of covering it */}
      {(isAutoPiloting ||
        autoPilotProgress.completed ||
        Boolean(autoPilotProgress.error) ||
        (autoPilotProgress.progressPercent ?? 0) > 0) &&
        !progressPanelDismissed && (
        <aside
          className="w-[340px] shrink-0 h-full overflow-y-auto border-l border-border bg-[#0F1116] text-text-primary animate-in slide-in-from-right-4 duration-200"
          aria-label="Auto-Pilot progress"
        >
          <div className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-accent font-bold text-base">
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
              <button
                onClick={() => setProgressPanelDismissed(true)}
                className="p-1 rounded hover:bg-surface text-text-muted hover:text-text-primary shrink-0"
                title="Sembunyikan panel proses"
              >
                <X size={12} />
              </button>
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
            <div className="w-full h-2 rounded-full bg-bg border border-border overflow-hidden">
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
              <div className="max-h-28 overflow-y-auto rounded-xl bg-bg border border-border p-2.5 space-y-1">
                {executionLogs.map((entry) => (
                  <div key={entry.id} className="text-[10px] text-text-muted leading-relaxed flex gap-2">
                    <span className="font-mono text-[9px] text-accent shrink-0">
                      {new Date(entry.at).toLocaleTimeString()}
                    </span>
                    <span className="truncate" title={entry.message}>{entry.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Current Action Banner */}
            <div className="p-3.5 rounded-xl bg-bg border border-border flex items-center gap-3">
              {autoPilotProgress.error ? (
                <AlertTriangle size={20} className="text-danger shrink-0" />
              ) : !autoPilotProgress.completed ? (
                <div className="w-5 h-5 border-2 border-accent border-t-transparent rounded-full animate-spin shrink-0"></div>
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
                    className="px-4 py-2.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary hover:border-accent hover:text-accent flex items-center gap-1.5 disabled:opacity-40"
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
                    className="px-4 py-2.5 rounded-xl bg-surface border border-border text-xs font-semibold text-text-primary hover:border-accent hover:text-accent flex items-center gap-1.5"
                  >
                    <Film size={14} /> Buka di Video Editor untuk Edit Detail
                  </button>
                  <button
                    onClick={() => {
                      setIsAutoPiloting(false);
                      setProgressPanelDismissed(true);
                    }}
                    className="px-4 py-2.5 rounded-xl gold-btn-gradient text-accent-ink text-xs font-bold shadow-gold-glow hover:brightness-110"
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
                    onClick={() => {
                      setIsAutoPiloting(false);
                      setProgressPanelDismissed(true);
                    }}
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
                    className="px-4 py-2 rounded-xl bg-accent text-accent-ink text-xs font-bold"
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
        <div className="absolute right-4 top-16 bottom-20 w-96 bg-bg-2/95 backdrop-blur-md border border-border rounded-2xl shadow-2xl z-40 p-4 flex flex-col justify-between animate-fadeIn">
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <div className="flex items-center gap-2">
              <Film size={14} className="text-accent" />
              <span className="font-bold text-xs text-text-primary">Asset Manager</span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-border text-text-muted">{canonicalAssets.length} Berkas</span>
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
                <div key={asset.id} className="p-2.5 rounded-xl bg-bg border border-border text-[11px] space-y-1.5">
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
                        className="flex-1 bg-[#151821] border border-border rounded px-2 py-1 text-[10px] text-text-primary cursor-pointer"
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
                        className="px-2 py-1 rounded bg-surface hover:bg-border text-text-muted hover:text-text-primary text-[10px] cursor-pointer"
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

          <div className="pt-2 border-t border-border flex items-center justify-between text-[11px] text-text-muted">
            <span>Canonical Storage</span>
            <button
              onClick={() => loadAssets(true)}
              disabled={isRefreshingAssets}
              className="flex items-center gap-1.5 text-accent hover:underline disabled:opacity-50 cursor-pointer"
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
          <div className="w-full max-w-xl rounded-2xl bg-bg-2 border border-border shadow-2xl p-6 text-text-primary space-y-5">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <div className="flex items-center gap-2.5 text-accent">
                <div className="w-8 h-8 rounded-lg bg-accent/10 border border-accent/30 flex items-center justify-center">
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
                        ? "bg-accent/15 border-accent text-text-primary shadow-sm"
                        : "bg-bg border-border text-text-muted hover:border-border"
                    }`}
                  >
                    <div className="font-bold text-xs text-text-primary">{m.title}</div>
                    <div className="text-[10px] text-text-muted mt-0.5">{m.sub}</div>
                  </button>
                ))}
              </div>

              {/* Dynamic Sub-Controls Based on Selected Mode */}
              {autoPaceMode === "ai_dynamic" && (
                <div className="p-2.5 rounded-xl bg-accent/10 border border-accent/30 text-xs text-text-secondary flex items-center gap-2">
                  <Sparkles size={14} className="text-accent shrink-0" />
                  <span>
                    <strong>Mode Otomatis Cerdas:</strong> Durasi tiap adegan bervariasi secara alami (3s–15s) sesuai panjang kalimat dan jeda nafas tanda baca.
                  </span>
                </div>
              )}

              {autoPaceMode === "target_total" && (
                <div className="p-3 rounded-xl bg-bg border border-border flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-text-muted">Target Durasi Total Video:</span>
                  <div className="flex items-center gap-2">
                    {[30, 45, 60, 90].map((sec) => (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setTargetTotalSeconds(sec)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all ${
                          targetTotalSeconds === sec
                            ? "bg-accent text-accent-ink"
                            : "bg-bg-2 border border-border text-text-secondary hover:text-text-primary"
                        }`}
                      >
                        {sec}s
                      </button>
                    ))}
                    <div className="flex items-center gap-1 bg-bg-2 border border-border px-2 py-0.5 rounded-lg">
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
                <div className="p-3 rounded-xl bg-bg border border-border flex items-center justify-between gap-4 text-xs">
                  <span className="text-text-muted">Durasi Tiap Shot (Seragam):</span>
                  <div className="flex items-center gap-3 flex-1 max-w-xs">
                    <input
                      type="range"
                      min={3}
                      max={15}
                      step={1}
                      value={customShotSeconds}
                      onChange={(e) => setCustomShotSeconds(Number(e.target.value))}
                      className="flex-1 accent-accent cursor-pointer"
                    />
                    <span className="font-mono font-bold text-accent bg-bg-2 border border-border px-2.5 py-1 rounded-lg min-w-[42px] text-center">
                      {customShotSeconds}s
                    </span>
                  </div>
                </div>
              )}

              {autoPaceMode === "natural_sentence" && (
                <div className="p-2.5 rounded-xl bg-bg border border-border text-xs text-text-muted flex items-center gap-2">
                  <span>✍️ <strong>Jeda Alami:</strong> Setiap tanda baca titik (.), tanda tanya (?), atau tanda seru (!) langsung menjadi batas 1 adegan shot.</span>
                </div>
              )}
            </div>

            {/* Character Association (Optional) */}
            {activeProject.characters.length > 0 && (
              <div className="flex items-center justify-between text-xs bg-bg border border-border p-2.5 rounded-xl">
                <span className="text-text-muted">Kaitkan Karakter Utama ke Visual Prompt:</span>
                <select
                  value={selectedCharForPacing}
                  onChange={(e) => setSelectedCharForPacing(e.target.value)}
                  className="bg-bg-2 border border-border text-text-primary rounded-lg px-2 py-1 text-xs focus:outline-none"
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
                className="w-full px-3 py-2.5 rounded-xl bg-bg border border-border text-xs text-text-secondary focus:border-accent focus:outline-none resize-none leading-relaxed font-sans"
              />
            </div>

            {/* Live Interactive Preview List */}
            {previewShots.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs px-1">
                  <span className="font-semibold text-text-primary flex items-center gap-1.5">
                    <CheckCircle2 size={13} className="text-accent" />
                    Pratinjau Hasil Pembagian ({previewShots.length} Shot):
                  </span>
                  <span className="font-mono text-accent font-bold">
                    Total: {formatDurationDisplay(previewShots.reduce((a, s) => a + s.durationSeconds, 0))}
                  </span>
                </div>

                <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1 border border-border rounded-xl p-2 bg-bg">
                  {previewShots.map((shot, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between gap-3 p-2 rounded-lg bg-bg-2 border border-border text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="font-mono font-bold text-[10px] px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/30 shrink-0">
                          Shot {shot.shotNumber} ({shot.shotType})
                        </span>
                        <span className="text-text-secondary truncate text-[11px]">
                          "{shot.narration}"
                        </span>
                      </div>

                      {/* Stepper to fine tune specific preview shot */}
                      <div className="flex items-center bg-bg border border-border rounded-lg px-1 py-0.5 text-[11px] gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleUpdatePreviewShotDuration(idx, -1)}
                          className="w-4 h-4 rounded hover:bg-surface text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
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
                          className="w-4 h-4 rounded hover:bg-surface text-text-muted hover:text-text-primary flex items-center justify-center font-bold text-xs"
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
                className="mt-0.5 rounded border-border text-accent focus:ring-0"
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
                className="px-5 py-2.5 rounded-xl gold-btn-gradient text-accent-ink font-bold text-xs shadow-gold-glow flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition-all"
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
