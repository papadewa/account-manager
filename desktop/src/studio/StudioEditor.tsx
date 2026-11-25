import React, { useState, useRef, useEffect, useCallback, useMemo } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Scissors,
  Trash2,
  Plus,
  Download,
  Sliders,
  Sparkles,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Film,
  Music,
  Mic,
  Volume1,
  Type,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  ZoomIn,
  ZoomOut,
  Undo2,
  Redo2,
  Copy,
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Magnet,
  Flag,
  Repeat,
  Keyboard,
  Camera,
  LayoutGrid,
  Link2,
  Unlink,
  ArrowLeftRight,
  ArrowUpToLine,
  ArrowDownToLine,
  PanelLeftClose,
  PanelLeftOpen,
  CheckCircle2
} from "lucide-react";
import type { StudioProject, ShotItem, OverlayClip, SfxClip, ClipTransitionType, ExtraTrack, MusicCue } from "./types";
import { buildCanonicalTimeline } from "./timelineHelper";
import { buildComposition, isSoundtrackActive, normalizeTextStyle } from "./composition";
import {
  TRANSITION_DEFAULT_SECONDS,
  TRANSITION_MAX_SECONDS,
  TRANSITION_MIN_SECONDS,
  TRANSITION_OPTIONS,
  normalizeTransition,
  transitionOption,
} from "./transitions";
import { PreviewCompositor } from "./PreviewCompositor";
import { toMediaUrl } from "./previewAudio";
import { composeShotPrompt, SHOT_PROMPT_VERSION } from "../../../shared/shotPrompt";
import { duplicateShotForVideoOnly, splitShotTiming, trimShotTiming } from "./editMath";
import { layoutMusicCueRows, findMusicOverlaps } from "./musicLanes";
import { collectProjectMedia, summarizeMediaHealth, type MediaHealthReport } from "./mediaHealth";
import { buildRenderContract, isRenderContractCurrent } from "./renderContract";
import { ExportModal } from "./ExportModal";
import { ClipThumbnailStrip, ClipWaveform } from "./TimelineVisuals";
import { MediaLibraryPanel, MediaLibraryItem } from "./editor/MediaLibraryPanel";
import {
  EditorHistoryState,
  canRedo,
  canUndo,
  createHistory,
  pushCoalescedHistoryEntry,
  redoHistory,
  undoHistory,
} from "./historyState";
import {
  TrackConfig,
  hydrateTracks,
  isTrackLocked,
  persistSingleTrackState,
  resolveTrackOrder,
  toggleTrack,
} from "./trackState";

const RULER_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];

/** Provider lifecycle shown in AI Tools. Mirrors the persisted job stage. */
const FLOW_LIFECYCLE: Array<{ id: string; label: string; stages: string[] }> = [
  { id: "generating", label: "Generating", stages: ["SUBMITTING", "SUBMITTED", "GENERATING", "WAITING_FOR_RESULT"] },
  { id: "processing", label: "Processing", stages: ["GENERATION_COMPLETED", "RESULT_AVAILABLE", "RESULT_RESOLVED"] },
  { id: "downloading", label: "Downloading", stages: ["DOWNLOADING", "DOWNLOAD_STARTED", "DOWNLOAD_COMPLETED"] },
  { id: "validating", label: "Validating", stages: ["ASSET_VALIDATED", "ASSET_REGISTERED"] },
  { id: "completed", label: "Completed", stages: ["COMPLETED"] },
  { id: "failed", label: "Failed", stages: ["GENERATION_FAILED", "DOWNLOAD_FAILED", "VALIDATION_FAILED", "FAILED"] },
];

function flowLifecycleIndex(stage?: string, status?: string): number {
  const key = String(stage || status || "").toUpperCase();
  const index = FLOW_LIFECYCLE.findIndex((entry) => entry.stages.includes(key));
  if (index >= 0) return index;
  if (key === "FAILED" || key === "NEEDS_USER_ACTION") return FLOW_LIFECYCLE.length - 1;
  return 0;
}

/** Inspector tabs. Each tab jumps to its section in the contextual inspector;
 *  every control stays mounted so no existing capability is hidden away. */
const INSPECTOR_TABS: Array<{
  id: "clip" | "transform" | "effects" | "audio" | "transition" | "ai";
  label: string;
}> = [
  { id: "clip", label: "Clip" },
  { id: "transform", label: "Transform" },
  { id: "effects", label: "Efek" },
  { id: "audio", label: "Audio" },
  { id: "transition", label: "Transisi" },
  { id: "ai", label: "AI Tools" },
];

const ASPECT_VALUES: Record<string, number> = {
  "16:9": 16 / 9,
  "9:16": 9 / 16,
  "2.39:1": 2.39,
  "1:1": 1,
};

function aspectValue(ratio: string): number {
  return ASPECT_VALUES[ratio] || 16 / 9;
}

/** Always-visible shortcut cheatsheet, rendered in the bar under the timeline. */
const SHORTCUT_ITEMS: Array<[string, string]> = [
  ["Space", "Play / Pause"],
  ["J / K / L", "Mundur / Stop / Maju"],
  ["← / →", "Geser 0.2s"],
  ["Shift + ← / →", "Geser 1s"],
  ["Home / End", "Awal / Akhir"],
  ["S", "Split di playhead"],
  ["M", "Marker"],
  ["I / O", "Set In / Out"],
  ["Ctrl + Z / Y", "Undo / Redo"],
  ["Delete", "Hapus strip terpilih"],
  ["Ctrl + A", "Seleksi semua strip V1"],
  ["Ctrl / Shift + Klik", "Seleksi banyak strip"],
  ["+ / -", "Zoom timeline"],
  ["Shift + Z", "Fit timeline"],
  ["Ctrl + Scroll", "Zoom di kursor"],
  ["Alt", "Lepas snap sementara"],
  ["Drag preview", "Geser tampilan"],
  ["Scroll preview", "Zoom tampilan"],
  ["Double-click preview", "Reset tampilan"],
];

function computeRulerStep(pxPerSec: number): number {
  return RULER_STEPS.find((step) => step * pxPerSec >= 64) ?? 120;
}

function formatRulerLabel(sec: number, step: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (step < 1) return `${m}:${s.toFixed(1).padStart(4, "0")}`;
  return `${m}:${Math.floor(s).toString().padStart(2, "0")}`;
}

interface StudioEditorProps {
  project: StudioProject;
  onUpdateProject: (p: StudioProject) => void;
  onBackToCanvas?: () => void;
  selectedAccountId?: string;
  flowStatus?: any;
}

export function StudioEditor({
  project,
  onUpdateProject,
  onBackToCanvas,
  selectedAccountId,
  flowStatus,
}: StudioEditorProps) {
  // Playback state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(12);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [volume, setVolume] = useState<number>(0.85);

  // Multitrack selections & media picker
  const [selectedOverlayId, setSelectedOverlayId] = useState<string | null>(null);
  const [selectedSfxId, setSelectedSfxId] = useState<string | null>(null);
  // A1 narration is its own selection; it must not select the linked V1 clip.
  const [selectedNarrationShotId, setSelectedNarrationShotId] = useState<string | null>(null);
  const [mediaPicker, setMediaPicker] = useState<string | null>(null);
  const [addTrackMenuOpen, setAddTrackMenuOpen] = useState(false);
  const [draggedTrackId, setDraggedTrackId] = useState<string | null>(null);
  const [pickerAssets, setPickerAssets] = useState<any[]>([]);

  // Timeline Navigation & Zoom
  const [pxPerSec, setPxPerSec] = useState<number>(45); // Zoom scale
  const pxPerSecRef = useRef<number>(pxPerSec);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const headerListRef = useRef<HTMLDivElement>(null);
  const lanesScrollRef = useRef<HTMLDivElement>(null);
  const [snapEnabled, setSnapEnabled] = useState<boolean>(true);
  // Ripple delete: closing the gap left by a removed overlay/SFX clip.
  const [rippleEnabled, setRippleEnabled] = useState<boolean>(true);
  const snapEnabledRef = useRef<boolean>(true);
  const altKeyRef = useRef<boolean>(false);
  const [autoFollow, setAutoFollow] = useState<boolean>(true);
  const [rulerHoverTime, setRulerHoverTime] = useState<number | null>(null);
  const [inPoint, setInPoint] = useState<number | null>(null);
  const [outPoint, setOutPoint] = useState<number | null>(null);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(false);

  // Preview viewport transform (zoom/pan). Presentation only: it never touches
  // the canonical composition, preview render or export.
  const [previewView, setPreviewView] = useState<{ scale: number; x: number; y: number }>({
    scale: 1,
    x: 0,
    y: 0,
  });
  const previewPaneRef = useRef<HTMLDivElement>(null);
  // Draggable splitter height for the multitrack area.
  const [timelineHeight, setTimelineHeight] = useState<number>(360);

  // Presentation-only workspace chrome: panel visibility, media library width
  // and the active inspector tab. None of this touches project data.
  const [libraryOpen, setLibraryOpen] = useState<boolean>(true);
  const [libraryWidth, setLibraryWidth] = useState<number>(264);
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [inspectorTab, setInspectorTab] = useState<
    "clip" | "transform" | "effects" | "audio" | "transition" | "ai"
  >("clip");
  const inspectorScrollRef = useRef<HTMLDivElement | null>(null);
  // Monitor overlays: safe-area guides and a rule-of-thirds grid made visible.
  const [showSafeArea, setShowSafeArea] = useState<boolean>(false);
  const [showPreviewGrid, setShowPreviewGrid] = useState<boolean>(false);
  const [previewFullscreen, setPreviewFullscreen] = useState<boolean>(false);
  // Snapshot of the composited preview frame (copied to the clipboard).
  const [snapshotRequest, setSnapshotRequest] = useState<number>(0);
  const [snapshotNotice, setSnapshotNotice] = useState<string | null>(null);
  // Latest Google Flow job for the selected shot, read from the persisted queue.
  const [shotFlowJob, setShotFlowJob] = useState<any | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(true);
  // Per-track row height (presentation only, persisted as a UI preference).
  const [trackHeights, setTrackHeights] = useState<Record<string, number>>(() => ({
    ...((project.trackHeights || {}) as Record<string, number>),
  }));
  const trackHeightsHydratedRef = useRef(false);
  const trackHeight = useCallback(
    (id: string) => trackHeights[id] ?? 44,
    [trackHeights]
  );
  const num = (value: any, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  // Double-clicking a caption strip jumps straight into its text field.
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const [textFocusRequest, setTextFocusRequest] = useState(0);
  useEffect(() => {
    if (!textFocusRequest) return;
    const el = textInputRef.current;
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.focus();
    el.select();
  }, [textFocusRequest]);
  // Marker label editor.
  const [markerEdit, setMarkerEdit] = useState<{ time: number; label: string } | null>(null);

  // Selection & Tools
  const [selectedShotId, setSelectedShotId] = useState<string>(project.shots[0]?.id || "shot-1");
  // Multi-selection for V1 strips (Ctrl/Shift + click, Ctrl+A).
  const [selectedShotIds, setSelectedShotIds] = useState<string[]>(() =>
    project.shots[0] ? [project.shots[0].id] : []
  );
  const selectAllShots = useCallback(() => {
    setSelectedShotIds(project.shots.map((s) => s.id));
  }, [project.shots]);
  const [isExportOpen, setIsExportOpen] = useState<boolean>(false);
  const [showMasterPreview, setShowMasterPreview] = useState<boolean>(false);
  const [telemetryOpen, setTelemetryOpen] = useState<boolean>(false);
  const [flowJobs, setFlowJobs] = useState<any[]>([]);

  // Track config is hydrated from project.trackStates on mount/remount. Local
  // state is UI-only; the project remains the source of truth for preview/export.
  const [tracks, setTracks] = useState<TrackConfig[]>(() => hydrateTracks(project));
  const pickerTrackType = mediaPicker ? tracks.find((t) => t.id === mediaPicker)?.type : undefined;
  const pickerIsAudio = pickerTrackType === "audio";
  // CSS order keeps the hard-coded lane markup aligned with the movable headers.
  const laneOrder = (id: string) => {
    const index = tracks.findIndex((track) => track.id === id);
    return index < 0 ? 999 : index;
  };

  // Atomic undo/redo history. Entries and index always move together.
  const [historyState, setHistoryState] = useState<EditorHistoryState>(() =>
    createHistory(project)
  );
  const historyRef = useRef<EditorHistoryState>(historyState);
  const setAtomicHistory = useCallback((next: EditorHistoryState) => {
    historyRef.current = next;
    setHistoryState(next);
  }, []);

  useEffect(() => {
    setTracks(hydrateTracks(project));
    setShowMasterPreview(false);
    setCurrentTime(0);
    setIsPlaying(false);
    setPreviewView({ scale: 1, x: 0, y: 0 });
    setTrackHeights({ ...((project.trackHeights || {}) as Record<string, number>) });
    trackHeightsHydratedRef.current = false;
    if (project.shots[0]) {
      setSelectedShotId(project.shots[0].id);
      setSelectedShotIds([project.shots[0].id]);
    }
    const fresh = createHistory(project);
    historyRef.current = fresh;
    setHistoryState(fresh);
    // Only reset when a different project is mounted; ordinary edits flow
    // through pushHistory and must not reset the undo stack.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // Undo/redo or project reload can change the optional lane list.
  useEffect(() => {
    setTracks(hydrateTracks(project));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.extraTracks, project.trackOrder]);

  // Persist row heights (presentation-only) so they survive an editor remount.
  useEffect(() => {
    if (!trackHeightsHydratedRef.current) {
      trackHeightsHydratedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      const current = project.trackHeights || {};
      const changed = Object.keys(trackHeights).some((id) => current[id as keyof typeof current] !== trackHeights[id]);
      if (!changed) return;
      onUpdateProject({ ...project, trackHeights, updatedAt: Date.now() });
    }, 300);
    return () => clearTimeout(timer);
    // project is intentionally not a dep: only a height change should save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackHeights]);

  const syncProject = useCallback((next: StudioProject): StudioProject => {
    return {
      ...next,
      timeline: buildCanonicalTimeline(next),
      timelineRevision: (next.timelineRevision || 0) + 1,
      renderState: next.renderState?.masterVideoPath
        ? { ...next.renderState, status: "outdated" }
        : next.renderState,
      updatedAt: Date.now(),
    };
  }, []);

  /**
   * `coalesceKey` turns a stream of continuous input events (slider drag,
   * on-canvas drag) into one undo step. Discrete edits pass no key and always
   * push a new entry.
   */
  const pushHistory = useCallback(
    (newProject: StudioProject, coalesceKey?: string): boolean => {
      if (!newProject || typeof newProject.id !== "string" || !newProject.id) {
        console.error("[StudioEditor] Refused invalid project snapshot");
        return false;
      }
      const syncdProject = syncProject(newProject);
      const next = pushCoalescedHistoryEntry(
        historyRef.current,
        syncdProject,
        coalesceKey || ""
      );
      setAtomicHistory(next);
      onUpdateProject(syncdProject);
      return true;
    },
    [onUpdateProject, setAtomicHistory, syncProject]
  );

  const handleUndo = useCallback(() => {
    const result = undoHistory(historyRef.current);
    if (!result) return;
    setAtomicHistory({ ...result.state, lastKey: undefined, lastAt: undefined });
    onUpdateProject(result.project);
  }, [onUpdateProject, setAtomicHistory]);

  const handleRedo = useCallback(() => {
    const result = redoHistory(historyRef.current);
    if (!result) return;
    setAtomicHistory({ ...result.state, lastKey: undefined, lastAt: undefined });
    onUpdateProject(result.project);
  }, [onUpdateProject, setAtomicHistory]);

  useEffect(() => {
    pxPerSecRef.current = pxPerSec;
  }, [pxPerSec]);

  useEffect(() => {
    snapEnabledRef.current = snapEnabled;
  }, [snapEnabled]);

  // Alt is the standard temporary snap bypass while dragging.
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.altKey) altKeyRef.current = true;
    };
    const up = (e: KeyboardEvent) => {
      if (!e.altKey) altKeyRef.current = false;
    };
    const blur = () => {
      altKeyRef.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  const shouldSnap = useCallback(() => {
    return snapEnabledRef.current && !altKeyRef.current;
  }, []);

  // Zoom while keeping a timeline anchor fixed under the cursor/playhead.
  const applyZoomAt = useCallback((nextRaw: number, anchorSec: number, offsetPx: number) => {
    const next = Math.max(10, Math.min(240, nextRaw));
    setPxPerSec(next);
    pxPerSecRef.current = next;
    requestAnimationFrame(() => {
      const node = timelineScrollRef.current;
      if (!node) return;
      node.scrollLeft = Math.max(0, anchorSec * next - offsetPx);
    });
  }, []);

  const zoomTo = useCallback((nextRaw: number, anchorSec: number = currentTime) => {
    const el = timelineScrollRef.current;
    const scale = pxPerSecRef.current;
    let offsetPx = el ? el.clientWidth / 2 : 0;
    if (el) {
      const candidate = anchorSec * scale - el.scrollLeft;
      if (candidate >= 0 && candidate <= el.clientWidth) offsetPx = candidate;
    }
    applyZoomAt(nextRaw, anchorSec, offsetPx);
  }, [applyZoomAt, currentTime]);

  const fitTimeline = useCallback(() => {
    const el = timelineScrollRef.current;
    if (!el || duration <= 0) return;
    const next = Math.max(10, Math.min(240, Math.floor(el.clientWidth / Math.max(1, duration + 1))));
    setPxPerSec(next);
    pxPerSecRef.current = next;
    requestAnimationFrame(() => {
      const node = timelineScrollRef.current;
      if (node) node.scrollLeft = 0;
    });
  }, [duration]);

  const maybeAutoScroll = useCallback((clientX: number) => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const edge = 56;
    if (clientX < rect.left + edge) {
      el.scrollLeft = Math.max(0, el.scrollLeft - 14);
    } else if (clientX > rect.right - edge) {
      el.scrollLeft = el.scrollLeft + 14;
    }
  }, []);

  const addMarkerAtPlayhead = useCallback(() => {
    const t = Number(currentTime.toFixed(2));
    const existing = project.timelineMarkers || [];
    const near = existing.find((marker) => Math.abs(marker - t) < 0.05);
    const next = near !== undefined
      ? existing.filter((marker) => marker !== near)
      : [...existing, t].sort((a, b) => a - b);
    const labels = { ...(project.timelineMarkerLabels || {}) };
    if (near !== undefined) delete labels[near.toFixed(2)];
    pushHistory({ ...project, timelineMarkers: next, timelineMarkerLabels: labels });
  }, [currentTime, project, pushHistory]);

  const saveMarkerLabel = useCallback(() => {
    if (!markerEdit) return;
    const key = markerEdit.time.toFixed(2);
    const labels = { ...(project.timelineMarkerLabels || {}) };
    if (markerEdit.label.trim()) labels[key] = markerEdit.label.trim();
    else delete labels[key];
    pushHistory({ ...project, timelineMarkerLabels: labels });
    setMarkerEdit(null);
  }, [markerEdit, project, pushHistory]);

  const startTrackResize = useCallback(
    (event: React.MouseEvent, trackId: string) => {
      event.preventDefault();
      event.stopPropagation();
      const startY = event.clientY;
      const startHeight = trackHeight(trackId);
      const handleMove = (moveEv: MouseEvent) => {
        const next = Math.max(32, Math.min(140, startHeight + (moveEv.clientY - startY)));
        setTrackHeights((prev) => ({ ...prev, [trackId]: Math.round(next) }));
      };
      const handleUp = () => {
        window.removeEventListener("mousemove", handleMove);
        window.removeEventListener("mouseup", handleUp);
      };
      window.addEventListener("mousemove", handleMove);
      window.addEventListener("mouseup", handleUp);
    },
    [trackHeight]
  );

  // Mouse wheel: Ctrl/Cmd zoom at cursor, Shift/horizontal pan, vertical pan.
  useEffect(() => {
    const el = timelineScrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const rect = el.getBoundingClientRect();
        const offsetPx = event.clientX - rect.left;
        const anchorSec = (el.scrollLeft + offsetPx) / Math.max(1, pxPerSecRef.current);
        const factor = event.deltaY > 0 ? 0.9 : 1.1;
        applyZoomAt(pxPerSecRef.current * factor, anchorSec, offsetPx);
      } else if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        event.preventDefault();
        el.scrollLeft += event.deltaX || event.deltaY;
      } else {
        const lanes = lanesScrollRef.current;
        const canScrollY = Boolean(lanes && lanes.scrollHeight > lanes.clientHeight + 1);
        event.preventDefault();
        if (canScrollY && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
          lanes!.scrollTop += event.deltaY;
        } else {
          el.scrollLeft += event.deltaY;
        }
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [applyZoomAt]);

  // Keep the playhead visible while playing, without fighting a manual pause.
  useEffect(() => {
    if (!isPlaying || !autoFollow) return;
    const el = timelineScrollRef.current;
    if (!el) return;
    const x = currentTime * pxPerSec;
    const pad = Math.min(120, el.clientWidth * 0.2);
    if (x < el.scrollLeft + pad || x > el.scrollLeft + el.clientWidth - pad) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.35);
    }
  }, [currentTime, isPlaying, autoFollow, pxPerSec]);

  // Keyboard Shortcuts (Space for Play/Pause, Delete for Remove, Ctrl+Z, Ctrl+Y, S for Split)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (e.code === "Space") {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === "KeyS" && !mod) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (e.code === "KeyM" && !mod) {
        e.preventDefault();
        addMarkerAtPlayhead();
      } else if (e.code === "KeyI" && !mod) {
        e.preventDefault();
        setInPoint(Number(currentTime.toFixed(2)));
      } else if (e.code === "KeyO" && !mod) {
        e.preventDefault();
        setOutPoint(Number(currentTime.toFixed(2)));
      } else if (e.code === "KeyJ" && !mod) {
        e.preventDefault();
        setIsPlaying(false);
        setCurrentTime((t) => Math.max(0, Number((t - 1).toFixed(2))));
      } else if (e.code === "KeyK" && !mod) {
        e.preventDefault();
        setIsPlaying(false);
      } else if (e.code === "KeyL" && !mod) {
        e.preventDefault();
        setIsPlaying(true);
      } else if (e.code === "Home") {
        e.preventDefault();
        setCurrentTime(0);
      } else if (e.code === "End") {
        e.preventDefault();
        setCurrentTime(duration);
      } else if ((e.code === "Equal" || e.code === "NumpadAdd") && !mod) {
        e.preventDefault();
        zoomTo(pxPerSecRef.current * 1.25);
      } else if ((e.code === "Minus" || e.code === "NumpadSubtract") && !mod) {
        e.preventDefault();
        zoomTo(pxPerSecRef.current / 1.25);
      } else if (e.code === "KeyZ" && e.shiftKey && !mod) {
        e.preventDefault();
        fitTimeline();
      } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyA") {
        e.preventDefault();
        selectAllShots();
      } else if (e.code === "Escape") {
        setSelectedShotIds([selectedShotId]);
      } else if (e.code === "Delete" || e.code === "Backspace") {
        e.preventDefault();
        handleDeleteSelectedShot();
      } else if (e.ctrlKey && e.code === "KeyZ" && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey && e.code === "KeyY") || (e.ctrlKey && e.shiftKey && e.code === "KeyZ")) {
        e.preventDefault();
        handleRedo();
      } else if (e.code === "ArrowLeft") {
        e.preventDefault();
        setCurrentTime((t) => Math.max(0, Number((t - (e.shiftKey ? 1 : 0.2)).toFixed(2))));
      } else if (e.code === "ArrowRight") {
        e.preventDefault();
        setCurrentTime((t) => Math.min(duration, Number((t + (e.shiftKey ? 1 : 0.2)).toFixed(2))));
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    duration,
    handleUndo,
    handleRedo,
    addMarkerAtPlayhead,
    currentTime,
    zoomTo,
    fitTimeline,
    selectAllShots,
    selectedShotId,
    selectedShotIds,
    project,
  ]);

  // Fetch real Google Flow jobs for telemetry
  useEffect(() => {
    let active = true;
    const fetchJobs = async () => {
      if ((window as any).api?.studioListFlowJobs) {
        try {
          const list = await (window as any).api.studioListFlowJobs(project.id);
          if (active && Array.isArray(list)) {
            setFlowJobs(list);
          }
        } catch (e) {}
      }
    };
    fetchJobs();
    const interval = setInterval(fetchJobs, 4000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [project.id]);

  // Single canonical composition (frame-based) shared with preview and export.
  const composition = useMemo(() => buildComposition(project), [project]);
  // A generated/imported soundtrack is the active A3 bed. Automatic mood cues
  // only take over when there is no single bed; otherwise the editor showed an
  // old library cue while the timeline already stored the new Flow Music file.
  const soundtrackIsActive = isSoundtrackActive(project);
  const totalTrackHeight = useMemo(
    () => tracks.reduce((sum, track) => sum + trackHeight(track.id), 0),
    [tracks, trackHeight]
  );
  useEffect(() => {
    setDuration(composition.durationSeconds);
  }, [composition.durationSeconds]);

  // Active clip based on playhead or selection. Ranges come from the canonical
  // composition (same source as preview/export), so trimmed source lengths and
  // shots excluded by the canvas gate match the rendered master exactly.
  const shotById = useMemo(
    () => new Map(project.shots.map((shot) => [shot.id, shot])),
    [project.shots]
  );
  const clipRanges = useMemo(() => {
    const fps = composition.fps;
    return composition.visuals
      .filter((clip) => clip.trackId === "v1" && Boolean(clip.shotId))
      .sort((a, b) => a.startFrame - b.startFrame)
      .flatMap((clip) => {
        const shot = shotById.get(clip.shotId!);
        if (!shot) return [];
        const start = clip.startFrame / fps;
        const dur = clip.durationFrames / fps;
        return [{ shot, start, end: start + dur, dur }];
      });
  }, [composition, shotById]);

  const selectedShot = project.shots.find((s) => s.id === selectedShotId) || project.shots[0];
  const selectedNarrationShot = project.shots.find((s) => s.id === selectedNarrationShotId) || null;

  // The exact text the next submission will send. Showing the composed prompt
  // (not the raw visual prompt) makes character/style/anti-BGM additions
  // reviewable before they reach Flow.
  const selectedShotPrompt = useMemo(() => {
    if (!selectedShot) return null;
    return composeShotPrompt({
      shot: selectedShot,
      characters: project.characters,
      edges: project.canvasLayout?.edges,
      canvasNodes: project.canvasNodes,
      style: project.visualStyle,
    });
  }, [
    selectedShot,
    project.characters,
    project.canvasLayout?.edges,
    project.canvasNodes,
    project.visualStyle,
  ]);

  // Undo/redo can remove the shot that was selected (for example the clone
  // created by Duplicate). Reconcile the raw selection id so Move/Delete do not
  // silently operate on a stale identifier that no longer exists.
  useEffect(() => {
    if (!project.shots.some((s) => s.id === selectedShotId)) {
      if (project.shots[0]) setSelectedShotId(project.shots[0].id);
    }
  }, [project.shots, selectedShotId]);

  // Programmatic primary-selection changes (split, duplicate, drop, undo) mean
  // "select just this strip"; Ctrl/Shift clicks only grow the multi-selection and
  // leave the primary untouched, so this effect does not fire for them.
  useEffect(() => {
    if (
      project.shots.some((s) => s.id === selectedShotId) &&
      !selectedShotIds.includes(selectedShotId)
    ) {
      setSelectedShotIds([selectedShotId]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedShotId]);

  // Drop ids that no longer exist after a delete/undo.
  useEffect(() => {
    setSelectedShotIds((ids) => {
      const valid = ids.filter((id) => project.shots.some((s) => s.id === id));
      return valid.length === ids.length ? ids : valid;
    });
  }, [project.shots]);

  const v1Locked = isTrackLocked(tracks, "v1");
  const v2Locked = isTrackLocked(tracks, "v2");
  const t1Locked = isTrackLocked(tracks, "t1");
  const a2Locked = isTrackLocked(tracks, "a2");
  const requireV1Unlocked = (message: string): boolean => {
    if (!isTrackLocked(tracks, "v1")) return true;
    alert(message);
    return false;
  };

  // Format timecode (00:04.2 / 00:12.0)
  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    const ms = Math.floor((secs % 1) * 10);
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}.${ms}`;
  };

  // ---------------------------------------------------------------------------
  // PROFESSIONAL EDITING OPERATIONS
  // ---------------------------------------------------------------------------

  // 1. SPLIT AT PLAYHEAD (scoped to the selected strip, never a neighbour)
  const handleSplitAtPlayhead = () => {
    const splitAt = Number(currentTime.toFixed(2));

    // V2 / T1: split the selected overlay, including its source trim.
    if (selectedOverlayId) {
      const target = (project.overlays || []).find((overlay) => overlay.id === selectedOverlayId);
      if (!target) return;
      const lane = target.trackId || (target.kind === "text" ? "t1" : "v2");
      if (isTrackLocked(tracks, lane)) {
        alert(`Track ${lane.toUpperCase()} terkunci. Buka kunci track untuk memotong strip.`);
        return;
      }
      const start = Math.max(0, num(target.startTime, 0));
      const end = start + Math.max(0.3, num(target.duration, 3));
      if (splitAt <= start + 0.05 || splitAt >= end - 0.05) {
        alert("Letakkan playhead di dalam strip yang dipilih (bukan di tepinya).");
        return;
      }
      const firstDuration = Number((splitAt - start).toFixed(2));
      const secondDuration = Number((end - splitAt).toFixed(2));
      const first = { ...target, duration: firstDuration };
      const second = {
        ...target,
        id: `ov_${Date.now()}`,
        title: `${target.title} (2)`,
        startTime: splitAt,
        duration: secondDuration,
        trimStart:
          target.kind === "video"
            ? Number((num(target.trimStart, 0) + firstDuration).toFixed(2))
            : num(target.trimStart, 0),
      };
      pushHistory({
        ...project,
        overlays: (project.overlays || []).flatMap((overlay) =>
          overlay.id === target.id ? [first, second] : [overlay]
        ),
        updatedAt: Date.now(),
      });
      setSelectedOverlayId(second.id);
      return;
    }

    // A2 / optional audio lanes: split the selected SFX clip.
    if (selectedSfxId) {
      const target = (project.sfxClips || []).find((clip) => clip.id === selectedSfxId);
      if (!target) return;
      if (isTrackLocked(tracks, target.trackId || "a2")) {
        alert(`Track ${(target.trackId || "a2").toUpperCase()} terkunci. Buka kunci track untuk memotong strip.`);
        return;
      }
      const start = Math.max(0, num(target.startTime, 0));
      const end = start + Math.max(0.3, num(target.duration, 2));
      if (splitAt <= start + 0.05 || splitAt >= end - 0.05) {
        alert("Letakkan playhead di dalam strip yang dipilih (bukan di tepinya).");
        return;
      }
      const firstDuration = Number((splitAt - start).toFixed(2));
      const secondDuration = Number((end - splitAt).toFixed(2));
      const first = { ...target, duration: firstDuration };
      const second = {
        ...target,
        id: `sfx_${Date.now()}`,
        title: `${target.title} (2)`,
        startTime: splitAt,
        duration: secondDuration,
        trimStart: Number((num(target.trimStart, 0) + firstDuration).toFixed(2)),
      };
      pushHistory({
        ...project,
        sfxClips: (project.sfxClips || []).flatMap((clip) =>
          clip.id === target.id ? [first, second] : [clip]
        ),
        updatedAt: Date.now(),
      });
      setSelectedSfxId(second.id);
      return;
    }

    // Music cues split into two cues that keep playing from their own in-point.
    if (bgmSelected) {
      const cue = selectedCueId
        ? (project.musicCues || []).find((candidate) => candidate.id === selectedCueId)
        : null;
      if (cue) {
        const lane = cue.trackId || "a3";
        if (isTrackLocked(tracks, lane)) {
          alert(`Track ${lane.toUpperCase()} terkunci. Buka kunci track untuk memotong strip.`);
          return;
        }
        const start = Math.max(0, num(cue.startTime, 0));
        const end = start + Math.max(0.3, num(cue.duration, duration));
        if (splitAt <= start + 0.05 || splitAt >= end - 0.05) {
          alert("Letakkan playhead di dalam strip musik yang dipilih (bukan di tepinya).");
          return;
        }
        const firstDuration = Number((splitAt - start).toFixed(2));
        const secondDuration = Number((end - splitAt).toFixed(2));
        const trimStart = Math.max(0, num(cue.trimStart, 0));
        const first: MusicCue = { ...cue, duration: firstDuration };
        const second: MusicCue = {
          ...cue,
          id: `cue_${Date.now()}`,
          startTime: splitAt,
          duration: secondDuration,
          trimStart: Number((trimStart + firstDuration).toFixed(2)),
          updatedAt: Date.now(),
        };
        pushHistory({
          ...project,
          musicCues: (project.musicCues || []).flatMap((candidate) =>
            candidate.id === cue.id ? [first, second] : [candidate]
          ),
          updatedAt: Date.now(),
        });
        setSelectedCueId(second.id);
        return;
      }

      // The single soundtrack bed becomes two cues when split, so each half
      // keeps its own in-point instead of replaying the bed.
      const bed = project.soundtrack;
      if (!bed?.audioUrl) return;
      const bedLane = bed.trackId || "a3";
      if (isTrackLocked(tracks, bedLane)) {
        alert(`Track ${bedLane.toUpperCase()} terkunci. Buka kunci track untuk memotong strip.`);
        return;
      }
      const start = Math.max(0, num(bed.startTime, 0));
      const end = start + Math.max(0.3, num(bed.duration, duration));
      if (splitAt <= start + 0.05 || splitAt >= end - 0.05) {
        alert("Letakkan playhead di dalam strip BGM yang dipilih (bukan di tepinya).");
        return;
      }
      const firstDuration = Number((splitAt - start).toFixed(2));
      const secondDuration = Number((end - splitAt).toFixed(2));
      const trimStart = Math.max(0, num(bed.trimStart, 0));
      const base = {
        mood: bed.genreOrMood || "Musik",
        prompt: bed.prompt || "Soundtrack",
        audioUrl: bed.audioUrl,
        status: "completed" as const,
        source: "manual" as const,
        volume: bed.volume,
        trackId: bed.trackId,
        fadeIn: bed.fadeIn,
        fadeOut: bed.fadeOut,
        updatedAt: Date.now(),
      };
      const stamp = Date.now();
      const cues: MusicCue[] = [
        { ...base, id: `cue_${stamp}_a`, startTime: start, duration: firstDuration, trimStart },
        {
          ...base,
          id: `cue_${stamp}_b`,
          startTime: splitAt,
          duration: secondDuration,
          trimStart: Number((trimStart + firstDuration).toFixed(2)),
        },
      ];
      pushHistory({
        ...project,
        soundtrack: { ...bed, excludedFromRender: true },
        musicCues: [...(project.musicCues || []), ...cues],
        updatedAt: Date.now(),
      });
      setSelectedCueId(cues[1].id);
      return;
    }

    // A shot owns at most one narration, so splitting a voice strip detaches it
    // into two free clips on A1 instead of silently doing nothing.
    if (selectedNarrationShotId) {
      const shot = project.shots.find((s) => s.id === selectedNarrationShotId);
      const range = clipRanges.find((r) => r.shot.id === selectedNarrationShotId);
      if (!shot || !range) return;
      if (v1Locked) {
        alert("Track V1 terkunci. Buka kunci track untuk memotong narasi.");
        return;
      }
      const start = range.start + num(shot.narrationStartOffset, 0);
      const voiceDuration = Math.max(
        0.1,
        num(shot.narrationDuration, num(shot.ttsDuration, range.dur))
      );
      const end = start + voiceDuration;
      if (splitAt <= start + 0.05 || splitAt >= end - 0.05) {
        alert("Letakkan playhead di dalam strip narasi yang dipilih (bukan di tepinya).");
        return;
      }
      const firstDuration = Number((splitAt - start).toFixed(2));
      const secondDuration = Number((end - splitAt).toFixed(2));
      const trimStart = num(shot.narrationTrimStart, shot.ttsTrimStart || 0);
      const stamp = Date.now();
      const baseClip = {
        trackId: "a1",
        title: (shot.narration || "Voiceover").slice(0, 40),
        mediaUrl: shot.ttsAudioPath || "",
        sourceDuration: num(shot.ttsDuration, voiceDuration),
        gain: num(shot.narrationGain, 1),
        fadeIn: Math.max(0, num(shot.narrationFadeIn, num(project.voiceover?.fadeIn, 0))),
        fadeOut: Math.max(0, num(shot.narrationFadeOut, num(project.voiceover?.fadeOut, 0))),
        enabled: true,
      };
      const clips: SfxClip[] = [
        {
          ...baseClip,
          id: `sfx_${stamp}_a`,
          startTime: Number(start.toFixed(2)),
          duration: firstDuration,
          trimStart,
        },
        {
          ...baseClip,
          id: `sfx_${stamp}_b`,
          startTime: splitAt,
          duration: secondDuration,
          trimStart: Number((trimStart + firstDuration).toFixed(2)),
        },
      ];
      pushHistory({
        ...project,
        shots: project.shots.map((s) =>
          s.id === shot.id
            ? {
                ...s,
                narration: "",
                ttsAudioPath: undefined,
                ttsDuration: undefined,
                ttsTrimStart: 0,
              }
            : s
        ),
        sfxClips: [...(project.sfxClips || []), ...clips],
        updatedAt: Date.now(),
      });
      setSelectedNarrationShotId(null);
      setSelectedSfxId(clips[1].id);
      return;
    }

    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk memotong klip.")) {
      return;
    }

    // Only the selected V1 shot is split. Splitting whatever happens to sit
    // under the playhead is what made an unrelated strip get cut.
    const range = clipRanges.find((candidate) => candidate.shot.id === selectedShotId);
    if (!range || splitAt <= range.start + 0.05 || splitAt >= range.end - 0.05) {
      alert("Pilih strip V1 dan letakkan playhead di dalam strip tersebut.");
      return;
    }
    const split = splitShotTiming(range.shot, splitAt - range.start);
    if (!split) {
      alert("Posisi playhead terlalu dekat dengan batas klip atau sisa durasi sumber terlalu pendek.");
      return;
    }

    const shotIndex = project.shots.findIndex((s) => s.id === range.shot.id);
    if (shotIndex === -1) return;

    const firstShot: ShotItem = { ...split.first };
    const secondShot: ShotItem = {
      ...split.second,
      id: `shot-${Date.now()}`,
      shotNumber: project.shots.length + 1,
      visualPrompt: `${range.shot.visualPrompt} (Part 2)`,
    };

    const newShots = [...project.shots];
    newShots.splice(shotIndex, 1, firstShot, secondShot);
    const reindexed = newShots.map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

    pushHistory({
      ...project,
      shots: reindexed,
      updatedAt: Date.now(),
    });
    setSelectedShotId(secondShot.id);
  };

  // 2. TRIM DURATION (one gesture = one history entry)
  const trimSessionRef = useRef<{
    shotId: string;
    edge: "left" | "right";
    startX: number;
    startScrollLeft: number;
    baseProject: StudioProject;
    lastProject: StudioProject | null;
    moved: boolean;
  } | null>(null);

  const beginTrim = (shotId: string, edge: "left" | "right", startX: number) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk trim.")) return;
    trimSessionRef.current = {
      shotId,
      edge,
      startX,
      startScrollLeft: timelineScrollRef.current?.scrollLeft || 0,
      baseProject: project,
      lastProject: null,
      moved: false,
    };
  };

  const updateTrim = (clientX: number) => {
    const session = trimSessionRef.current;
    if (!session) return;
    maybeAutoScroll(clientX);
    const scrollDelta = (timelineScrollRef.current?.scrollLeft || 0) - session.startScrollLeft;
    const delta = (clientX - session.startX + scrollDelta) / Math.max(1, pxPerSec);
    if (Math.abs(delta) < 0.02) return;
    const baseShot = session.baseProject.shots.find((s) => s.id === session.shotId);
    if (!baseShot) return;
    const trimmed = trimShotTiming(baseShot, delta, session.edge);

    // Magnetic playhead snap check for trimming
    const snapThresholdSec = 8 / Math.max(1, pxPerSec);
    const shotIdx = session.baseProject.shots.findIndex((s) => s.id === session.shotId);
    let runningStart = 0;
    for (let i = 0; i < shotIdx; i++) {
      runningStart += session.baseProject.shots[i].durationSeconds || 4;
    }
    const currentEdgeTime = session.edge === "left"
      ? runningStart
      : runningStart + trimmed.durationSeconds;

    if (shouldSnap() && Math.abs(currentEdgeTime - currentTime) <= snapThresholdSec) {
      setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
    } else {
      setSnapIndicator(null);
    }

    const next: StudioProject = {
      ...session.baseProject,
      shots: session.baseProject.shots.map((s) =>
        s.id === session.shotId ? trimmed : s
      ),
    };
    const synced: StudioProject = {
      ...next,
      timeline: buildCanonicalTimeline(next),
    };
    session.lastProject = synced;
    session.moved = true;
    onUpdateProject(synced);
  };

  const finishTrim = () => {
    setSnapIndicator(null);
    const session = trimSessionRef.current;
    trimSessionRef.current = null;
    if (!session || !session.moved || !session.lastProject) return;
    // One commit for the whole gesture; Undo returns to the pre-drag snapshot.
    pushHistory(session.lastProject);
  };

  const startTrimDrag = (
    event: React.MouseEvent,
    shotId: string,
    edge: "left" | "right"
  ) => {
    event.stopPropagation();
    beginTrim(shotId, edge, event.clientX);
    const handleMouseMove = (moveEv: MouseEvent) => updateTrim(moveEv.clientX);
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      finishTrim();
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Move clip left or right on timeline
  const handleMoveClip = (shotId: string, direction: "left" | "right") => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk memindahkan klip.")) return;

    const idx = project.shots.findIndex((s) => s.id === shotId);
    if (idx === -1) return;
    const targetIdx = direction === "left" ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= project.shots.length) return;

    const newShots = [...project.shots];
    const [moved] = newShots.splice(idx, 1);
    newShots.splice(targetIdx, 0, moved);

    const reindexed = newShots.map((s, i) => ({ ...s, shotNumber: i + 1 }));
    pushHistory({
      ...project,
      shots: reindexed,
    });
  };

  // --- V1 transitions (palette, strip handles, inspector) ---
  const transitionEdgeFor = (shot: ShotItem, edge: "in" | "out") => {
    const preview =
      transitionPreview && transitionPreview.shotId === shot.id && transitionPreview.edge === edge
        ? transitionPreview
        : null;
    const persisted = normalizeTransition(edge === "in" ? shot.transitionIn : shot.transitionOut);
    return preview ? { type: preview.type, durationSeconds: preview.durationSeconds } : persisted;
  };

  const applyTransitionToShot = (
    shotId: string,
    edge: "in" | "out",
    type: ClipTransitionType,
    durationSeconds?: number
  ) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengubah transisi.")) return;
    const shot = project.shots.find((s) => s.id === shotId);
    if (!shot) return;
    const current = normalizeTransition(edge === "in" ? shot.transitionIn : shot.transitionOut);
    const duration =
      durationSeconds ?? (current.type !== "cut" ? current.durationSeconds : TRANSITION_DEFAULT_SECONDS);
    const next = type === "cut" ? undefined : normalizeTransition({ type, durationSeconds: duration });
    const shotIndex = project.shots.findIndex((s) => s.id === shotId);
    setTransitionPreview(null);
    pushHistory({
      ...project,
      shots: project.shots.map((s, index) => {
        // A boundary has one owner. Setting an entering transition clears the
        // previous clip's outgoing one (and vice versa) so the inspector value
        // is the value that actually renders.
        if (edge === "in" && type !== "cut" && index === shotIndex - 1) {
          return { ...s, transitionOut: undefined };
        }
        if (edge === "out" && type !== "cut" && index === shotIndex + 1) {
          return { ...s, transitionIn: undefined };
        }
        return s.id === shotId
          ? edge === "in"
            ? { ...s, transitionIn: next }
            : { ...s, transitionOut: next }
          : s;
      }),
      updatedAt: Date.now(),
    });
    setSelectedShotId(shotId);
  };

  const startTransitionResize = (event: React.MouseEvent, shotId: string, edge: "in" | "out") => {
    event.stopPropagation();
    event.preventDefault();
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengubah transisi.")) return;
    const shot = project.shots.find((s) => s.id === shotId);
    if (!shot) return;
    const current = normalizeTransition(edge === "in" ? shot.transitionIn : shot.transitionOut);
    if (current.type === "cut") return;
    const startX = event.clientX;
    const startDuration = current.durationSeconds;
    transitionDragRef.current = false;
    const maxDuration = Math.min(
      TRANSITION_MAX_SECONDS,
      Math.max(TRANSITION_MIN_SECONDS, shot.durationSeconds || 2)
    );
    let last = startDuration;

    const handleMove = (moveEv: MouseEvent) => {
      const delta = (moveEv.clientX - startX) / Math.max(1, pxPerSecRef.current);
      const requested = edge === "in" ? startDuration + delta : startDuration - delta;
      last = Math.max(TRANSITION_MIN_SECONDS, Math.min(maxDuration, Number(requested.toFixed(2))));
      if (Math.abs(last - startDuration) >= 0.01) transitionDragRef.current = true;
      setTransitionPreview({ shotId, edge, type: current.type, durationSeconds: last });
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      setTransitionPreview(null);
      if (Math.abs(last - startDuration) >= 0.01) {
        applyTransitionToShot(shotId, edge, current.type, last);
      }
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  // The band is a passive visual (never steals clicks from the trim handles);
  // the chip in the clip row is the interactive control: click opens the type
  // picker, horizontal drag retunes the duration, double-click clears it.
  const renderTransitionBand = (shot: ShotItem, dur: number, edge: "in" | "out") => {
    const current = transitionEdgeFor(shot, edge);
    if (current.type === "cut") return null;
    const width = Math.max(6, Math.min(dur, current.durationSeconds) * pxPerSec);
    return (
      <div
        key={`band-${edge}`}
        data-transition-band={`${shot.id}:${edge}`}
        className={`absolute inset-y-0 z-0 pointer-events-none ${
          edge === "in" ? "left-0 border-r" : "right-0 border-l"
        } border-accent/50`}
        style={{ width }}
      >
        <div
          className={`absolute inset-0 ${
            edge === "in"
              ? "bg-gradient-to-r from-accent/45 via-accent/12 to-transparent"
              : "bg-gradient-to-l from-accent/45 via-accent/12 to-transparent"
          }`}
        />
      </div>
    );
  };

  const renderTransitionChip = (shot: ShotItem, edge: "in" | "out") => {
    const current = transitionEdgeFor(shot, edge);
    if (current.type === "cut") return null;
    const option = transitionOption(current.type);
    return (
      <button
        key={`chip-${edge}`}
        data-transition-chip-edge={`${shot.id}:${edge}`}
        draggable={false}
        onMouseDown={(e) => startTransitionResize(e, shot.id, edge)}
        onClick={(e) => {
          e.stopPropagation();
          if (transitionDragRef.current) {
            transitionDragRef.current = false;
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          setTransitionPopover({
            shotId: shot.id,
            edge,
            x: Math.max(8, Math.min(rect.left, window.innerWidth - 280)),
            y: Math.min(rect.bottom + 6, window.innerHeight - 240),
          });
        }}
        title={`Transisi ${edge === "in" ? "masuk" : "keluar"}: ${
          option.label
        } ${current.durationSeconds.toFixed(1)}s — klik untuk atur jenis/durasi, tarik kiri/kanan untuk ubah durasi`}
        className="relative z-30 shrink-0 flex items-center gap-0.5 px-1 py-0.5 rounded bg-black/60 border border-accent/60 text-[9px] font-mono text-accent cursor-ew-resize hover:bg-accent/20"
      >
        <span className="opacity-60">{edge === "in" ? "IN" : "OUT"}</span>
        <span className="leading-none">{option.glyph}</span>
        <span>{current.durationSeconds.toFixed(1)}s</span>
      </button>
    );
  };

  // CapCut-style Clip Drag-and-Drop & Reordering
  const [draggedShotId, setDraggedShotId] = useState<string | null>(null);
  const [dragTargetIndex, setDragTargetIndex] = useState<number | null>(null);
  const [dragTargetTrack, setDragTargetTrack] = useState<"v1" | "v2">("v1");
  const [dropIndicatorX, setDropIndicatorX] = useState<number | null>(null);
  const [snapIndicator, setSnapIndicator] = useState<{ x: number; label: string } | null>(null);
  const [clipContextMenu, setClipContextMenu] = useState<{
    x: number;
    y: number;
    shotId: string;
  } | null>(null);
  const [overlayContextMenu, setOverlayContextMenu] = useState<{
    x: number;
    y: number;
    overlayId: string;
  } | null>(null);
  const [draggedOverlayId, setDraggedOverlayId] = useState<string | null>(null);
  /** Lane under the pointer while a strip is dragged vertically. */
  const [dragLaneTarget, setDragLaneTarget] = useState<string | null>(null);

  // V1 transitions: a draggable palette plus on-strip editing. `transitionPreview`
  // shows an uncommitted duration while a strip handle or slider is being dragged
  // so the timeline follows the pointer without flooding the undo history.
  const transitionDragRef = useRef(false);
  const [transitionDragType, setTransitionDragType] = useState<ClipTransitionType | null>(null);
  const [transitionDropShotId, setTransitionDropShotId] = useState<string | null>(null);
  const [transitionPreview, setTransitionPreview] = useState<{
    shotId: string;
    edge: "in" | "out";
    type: ClipTransitionType;
    durationSeconds: number;
  } | null>(null);
  const [transitionPopover, setTransitionPopover] = useState<{
    shotId: string;
    edge: "in" | "out";
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    const handleCloseMenu = () => {
      setClipContextMenu(null);
      setOverlayContextMenu(null);
      setTransitionPopover(null);
    };
    window.addEventListener("click", handleCloseMenu);
    return () => window.removeEventListener("click", handleCloseMenu);
  }, []);

  // Compute magnetic snap points across all track boundaries & playhead
  const getSnapPoints = useCallback((includePlayhead = true): number[] => {
    const points = new Set<number>();
    points.add(0);
    points.add(Number(duration.toFixed(2)));
    if (includePlayhead) points.add(currentTime);
    if (inPoint !== null) points.add(inPoint);
    if (outPoint !== null) points.add(outPoint);
    for (const marker of project.timelineMarkers || []) points.add(marker);
    for (const r of clipRanges) {
      points.add(Number(r.start.toFixed(2)));
      points.add(Number(r.end.toFixed(2)));
    }
    for (const ov of project.overlays || []) {
      points.add(Number(ov.startTime.toFixed(2)));
      points.add(Number((ov.startTime + ov.duration).toFixed(2)));
    }
    for (const sfx of project.sfxClips || []) {
      points.add(Number(sfx.startTime.toFixed(2)));
      points.add(Number((sfx.startTime + sfx.duration).toFixed(2)));
    }
    // A1 narration strips follow their shot start + offset.
    for (const r of clipRanges) {
      const shot = r.shot;
      if (shot.ttsAudioPath) {
        const offset = num(shot.narrationStartOffset, 0);
        const dur = num(shot.narrationDuration, num(shot.ttsDuration, r.dur));
        points.add(Number((r.start + offset).toFixed(2)));
        points.add(Number((r.start + offset + dur).toFixed(2)));
      }
    }
    // A3 BGM strips: automatic mood cues, or the single fallback bed. Hidden
    // cues must not leave invisible snap targets on the ruler.
    if (!soundtrackIsActive) {
      for (const cue of project.musicCues || []) {
        if (!cue.audioUrl || cue.excludedFromRender || cue.status === "failed") continue;
        points.add(Number(num(cue.startTime, 0).toFixed(2)));
        points.add(Number((num(cue.startTime, 0) + num(cue.duration, duration)).toFixed(2)));
      }
    }
    if (project.soundtrack?.audioUrl && !project.soundtrack?.excludedFromRender) {
      const bgmStart = num(project.soundtrack.startTime, 0);
      const bgmDur = num(project.soundtrack.duration, duration);
      points.add(Number(bgmStart.toFixed(2)));
      points.add(Number((bgmStart + bgmDur).toFixed(2)));
    }
    return Array.from(points);
  }, [currentTime, clipRanges, project.overlays, project.sfxClips, project.musicCues, project.soundtrack, project.timelineMarkers, inPoint, outPoint, duration, soundtrackIsActive]);

  const [clipDragOffsetX, setClipDragOffsetX] = useState<number>(0);
  const [overlayDragPreview, setOverlayDragPreview] = useState<{
    id: string;
    startTime: number;
  } | null>(null);
  const [overlayTrimPreview, setOverlayTrimPreview] = useState<{
    id: string;
    startTime: number;
    duration: number;
    trimStart: number;
  } | null>(null);
  const [sfxDragPreview, setSfxDragPreview] = useState<{
    id: string;
    startTime: number;
  } | null>(null);
  const [sfxTrimPreview, setSfxTrimPreview] = useState<{
    id: string;
    trimStart: number;
    duration: number;
    startTime: number;
  } | null>(null);
  const [a1DragPreview, setA1DragPreview] = useState<{ shotId: string; offset: number } | null>(null);
  const [a1TrimPreview, setA1TrimPreview] = useState<{
    shotId: string;
    trimStart: number;
    duration: number;
    offset: number;
  } | null>(null);
  const [bgmDragPreview, setBgmDragPreview] = useState<number | null>(null);
  const [bgmTrimPreview, setBgmTrimPreview] = useState<{
    startTime: number;
    duration: number;
    trimStart: number;
  } | null>(null);
  const [cueTrimPreview, setCueTrimPreview] = useState<{
    id: string;
    startTime: number;
    duration: number;
  } | null>(null);
  const [bgmSelected, setBgmSelected] = useState(false);
  /** Selected music cue (auto-scored or split bed) for the BGM inspector. */
  const [selectedCueId, setSelectedCueId] = useState<string | null>(null);
  /** Flow Music re-roll for one BGM track (cue or the single bed). */
  const [bgmRegenerating, setBgmRegenerating] = useState(false);
  const [bgmRegenError, setBgmRegenError] = useState<string | null>(null);
  /** ElevenLabs SFX generation for the selected shot's SFX tag. */
  const [sfxGenerating, setSfxGenerating] = useState(false);
  const [sfxGenError, setSfxGenError] = useState<string | null>(null);
  /** Clipboard for V1 transforms (Copy on one shot, Paste on another). */
  const [transformClipboard, setTransformClipboard] = useState<NonNullable<ShotItem["transform"]> | null>(null);
  const [mediaReport, setMediaReport] = useState<MediaHealthReport | null>(null);
  const [mediaChecking, setMediaChecking] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [proxyMode, setProxyMode] = useState(false);
  const [proxyPaths, setProxyPaths] = useState<Record<string, string>>({});
  const [proxyBusy, setProxyBusy] = useState(false);
  const [previewPerf, setPreviewPerf] = useState<{ avgMs: number; dropped: number } | null>(null);
  const [bgmProbe, setBgmProbe] = useState<{
    state: "idle" | "running" | "done" | "error";
    meanDb?: number | null;
    likelyBgm?: boolean;
    note?: string;
  }>({ state: "idle" });
  const [jobPruneNotice, setJobPruneNotice] = useState<string | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);

  const musicOverlapWarnings = useMemo(() => {
    const activeCues = soundtrackIsActive
      ? []
      : (project.musicCues || []).filter(
          (cue) => Boolean(cue.audioUrl) && cue.status !== "failed" && !cue.excludedFromRender
        );
    return findMusicOverlaps(
      activeCues.map((cue) => ({ id: cue.id, startTime: cue.startTime, duration: cue.duration }))
    );
  }, [project.musicCues, soundtrackIsActive]);

  /** Reusable SFX already imported into this project, one entry per file. */
  const sfxLibrary = useMemo(() => {
    const byPath = new Map<string, SfxClip>();
    for (const clip of project.sfxClips || []) {
      if (!clip.mediaUrl || byPath.has(clip.mediaUrl)) continue;
      byPath.set(clip.mediaUrl, clip);
    }
    return [...byPath.values()];
  }, [project.sfxClips]);

  const audioMixSummary = useMemo(() => {
    const frame = Math.round(currentTime * composition.fps);
    const active = composition.audios.filter(
      (clip) => clip.enabled && frame >= clip.startFrame && frame < clip.startFrame + clip.durationFrames
    );
    const byTrack = new Map<string, { gain: number; count: number }>();
    for (const clip of active) {
      const trackVolume = composition.tracks[clip.trackId]?.volume ?? 1;
      const entry = byTrack.get(clip.trackId) || { gain: 0, count: 0 };
      entry.gain += Math.max(0, clip.gain) * Math.max(0, trackVolume);
      entry.count += 1;
      byTrack.set(clip.trackId, entry);
    }
    const estimatedPeak = [...byTrack.values()].reduce((sum, entry) => sum + entry.gain, 0);
    return {
      activeCount: active.length,
      tracks: [...byTrack.entries()].map(([id, entry]) => ({ id, ...entry })),
      estimatedPeak,
      clippingRisk: estimatedPeak > 1.05,
    };
  }, [composition, currentTime]);

  // Proxy mode swaps only the preview sources; composition timing, transforms,
  // audio and the master render still use the original files.
  const renderContractCurrent = useMemo(
    () =>
      project.renderState?.contract
        ? isRenderContractCurrent(project.renderState.contract, project)
        : null,
    [project.renderState?.contract, project]
  );

  const previewComposition = useMemo(() => {
    if (!proxyMode) return composition;
    return buildComposition({
      ...project,
      shots: project.shots.map((shot) =>
        shot.videoUrl && proxyPaths[shot.videoUrl]
          ? { ...shot, videoUrl: proxyPaths[shot.videoUrl] }
          : shot
      ),
    });
  }, [proxyMode, proxyPaths, project, composition]);

  const clipInspectorVisible =
    !selectedOverlayId && !selectedSfxId && !bgmSelected && !selectedNarrationShotId;

  // Media Library contents: derived from the active project only. No demo or
  // cross-project assets are ever created here.
  const mediaLibraryItems = useMemo<MediaLibraryItem[]>(() => {
    const fileName = (path?: string) => (path ? path.split(/[\\/]/).pop() || path : "");
    const shotStarts = new Map(clipRanges.map((range) => [range.shot.id, range.start]));
    const items: MediaLibraryItem[] = [];

    for (const shot of project.shots) {
      items.push({
        id: `shot:${shot.id}`,
        entity: "shot",
        entityId: shot.id,
        name: fileName(shot.videoUrl) || `Shot ${shot.shotNumber}`,
        kind: "video",
        category: shot.status === "completed" && shot.videoUrl ? "generated" : "footage",
        duration: shot.durationSeconds,
        startTime: shotStarts.get(shot.id),
        mediaUrl: shot.videoUrl ? toMediaUrl(shot.videoUrl) : undefined,
        subtitle: `V1 • Shot ${shot.shotNumber}`,
        used: Boolean(shot.videoUrl),
        status: shot.status,
      });
      if (shot.ttsAudioPath) {
        items.push({
          id: `narration:${shot.id}`,
          entity: "narration",
          entityId: shot.id,
          name: fileName(shot.ttsAudioPath) || `Narasi ${shot.shotNumber}`,
          kind: "audio",
          category: "audio",
          duration: shot.ttsDuration ?? shot.durationSeconds,
          startTime: shotStarts.get(shot.id),
          mediaUrl: toMediaUrl(shot.ttsAudioPath),
          subtitle: `A1 • Narasi shot ${shot.shotNumber}`,
          used: true,
        });
      }
      // Only real transitions are listed: a hard cut has no controls to open.
      for (const edge of ["in", "out"] as const) {
        const transition = normalizeTransition(edge === "in" ? shot.transitionIn : shot.transitionOut);
        if (transition.type === "cut") continue;
        items.push({
          id: `transition:${shot.id}:${edge}`,
          entity: "shot",
          entityId: shot.id,
          name: transitionOption(transition.type).label,
          kind: "video",
          category: "transition",
          duration: transition.durationSeconds,
          startTime: shotStarts.get(shot.id),
          subtitle: `Shot #${shot.shotNumber} • Transisi ${edge === "in" ? "masuk" : "keluar"}`,
          used: true,
          inspectorTab: "transition",
        });
      }
    }

    for (const overlay of project.overlays || []) {
      const isText = overlay.kind === "text";
      items.push({
        id: `overlay:${overlay.id}`,
        entity: "overlay",
        entityId: overlay.id,
        name: overlay.title || (isText ? overlay.text || "Teks" : "Overlay"),
        kind: isText ? "text" : overlay.kind,
        category: isText ? "text" : "image",
        duration: overlay.duration,
        startTime: overlay.startTime,
        mediaUrl: !isText && overlay.mediaUrl ? toMediaUrl(overlay.mediaUrl) : undefined,
        subtitle: overlay.trackId ? `Track ${overlay.trackId}` : isText ? "T1 • Teks" : "V2 • Overlay",
        used: overlay.enabled !== false,
        inspectorTab: isText ? "effects" : "transform",
      });
      // Text style is a real, persisted effect: list it under Efek so the
      // inspector can be opened straight on its controls.
      if (isText) {
        const st = normalizeTextStyle(overlay.textStyle);
        items.push({
          id: `effect:${overlay.id}`,
          entity: "overlay",
          entityId: overlay.id,
          name: `Efek teks • ${overlay.title || overlay.text || "Teks"}`.slice(0, 60),
          kind: "text",
          category: "effect",
          duration: overlay.duration,
          startTime: overlay.startTime,
          subtitle: `T1 • warna ${st.color} • outline ${st.outlineWidth}px`,
          used: overlay.enabled !== false,
          inspectorTab: "effects",
        });
      }
    }

    for (const sfx of project.sfxClips || []) {
      items.push({
        id: `sfx:${sfx.id}`,
        entity: "sfx",
        entityId: sfx.id,
        name: sfx.title || fileName(sfx.mediaUrl),
        kind: "audio",
        category: "sfx",
        duration: sfx.duration,
        startTime: sfx.startTime,
        mediaUrl: sfx.mediaUrl ? toMediaUrl(sfx.mediaUrl) : undefined,
        subtitle: sfx.trackId ? `Track ${sfx.trackId}` : "A2 • SFX",
        used: sfx.enabled !== false,
      });
    }

    for (const cue of project.musicCues || []) {
      if (!cue.audioUrl) continue;
      items.push({
        id: `music:${cue.id}`,
        entity: "music",
        entityId: cue.id,
        name: fileName(cue.audioUrl) || cue.mood || "Musik",
        kind: "audio",
        category: "music",
        duration: typeof cue.duration === "number" ? cue.duration : undefined,
        startTime: num(cue.startTime, 0),
        mediaUrl: toMediaUrl(cue.audioUrl),
        subtitle: `A3 • Musik ${cue.mood || ""}`.trim(),
        used: cue.excludedFromRender !== true,
      });
    }

    if (project.soundtrack?.audioUrl) {
      items.push({
        id: "music:soundtrack",
        entity: "music",
        entityId: "soundtrack",
        name: fileName(project.soundtrack.audioUrl) || "Soundtrack",
        kind: "audio",
        category: "music",
        duration: project.soundtrack.duration ?? duration,
        startTime: num(project.soundtrack.startTime, 0),
        mediaUrl: toMediaUrl(project.soundtrack.audioUrl),
        subtitle: `A3 • ${project.soundtrack.genreOrMood || "BGM"}`,
        used: project.soundtrack.excludedFromRender !== true,
      });
    }

    return items;
  }, [project.shots, project.overlays, project.sfxClips, project.musicCues, project.soundtrack, clipRanges, duration]);

  const activeMediaId = useMemo(() => {
    if (selectedOverlayId) return `overlay:${selectedOverlayId}`;
    if (selectedSfxId) return `sfx:${selectedSfxId}`;
    if (selectedNarrationShotId) return `narration:${selectedNarrationShotId}`;
    if (bgmSelected) return project.soundtrack?.audioUrl ? "music:soundtrack" : null;
    return selectedShotId ? `shot:${selectedShotId}` : null;
  }, [selectedOverlayId, selectedSfxId, selectedNarrationShotId, bgmSelected, selectedShotId, project.soundtrack?.audioUrl]);

  const selectMediaItem = (item: MediaLibraryItem) => {
    setInspectorTab(item.inspectorTab || "clip");
    if (typeof item.startTime === "number") setCurrentTime(item.startTime);
    setSelectedOverlayId(item.entity === "overlay" ? item.entityId : null);
    setSelectedSfxId(item.entity === "sfx" ? item.entityId : null);
    setSelectedNarrationShotId(item.entity === "narration" ? item.entityId : null);
    if (item.entity === "music") {
      setBgmSelected(true);
      setSelectedCueId(item.entityId === "soundtrack" ? null : item.entityId);
      setSelectedShotIds([]);
    } else {
      setBgmSelected(false);
      setSelectedCueId(null);
      if (item.entity === "shot") {
        setSelectedShotId(item.entityId);
        setSelectedShotIds([item.entityId]);
      } else {
        setSelectedShotIds([]);
      }
    }
  };

  const focusInspectorTab = (tab: typeof inspectorTab) => {
    setInspectorTab(tab);
    setInspectorOpen(true);
    requestAnimationFrame(() => {
      const container = inspectorScrollRef.current;
      if (!container) return;
      if (tab === "clip") {
        container.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const target = container.querySelector(`[data-inspector-region="${tab}"]`);
      target?.scrollIntoView({ block: "start", behavior: "smooth" });
    });
  };

  const startLibraryResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = libraryWidth;
    const onMove = (moveEvent: MouseEvent) => {
      const next = Math.max(212, Math.min(440, startWidth + (moveEvent.clientX - startX)));
      setLibraryWidth(next);
    };
    const onUp = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  };
  const [sfxFadePreview, setSfxFadePreview] = useState<{
    id: string;
    edge: "in" | "out";
    value: number;
  } | null>(null);

  const handleClipMouseDown = (
    event: React.MouseEvent,
    shotId: string,
    shotIndex: number
  ) => {
    if (event.button !== 0) return;
    // Selecting a V1 clip clears every other lane selection.
    setSelectedOverlayId(null);
    setSelectedSfxId(null);
    setBgmSelected(false);
    setSelectedNarrationShotId(null);
    const additive = event.shiftKey || event.ctrlKey || event.metaKey;
    if (event.ctrlKey || event.metaKey) {
      setSelectedShotIds((ids) =>
        ids.includes(shotId) ? ids.filter((id) => id !== shotId) : [...ids, shotId]
      );
    } else if (event.shiftKey) {
      // Range select from the current primary clip to the clicked one.
      const anchorIndex = project.shots.findIndex((s) => s.id === selectedShotId);
      const from = anchorIndex === -1 ? shotIndex : anchorIndex;
      const [start, end] = from <= shotIndex ? [from, shotIndex] : [shotIndex, from];
      setSelectedShotIds(project.shots.slice(start, end + 1).map((s) => s.id));
    } else if (!selectedShotIds.includes(shotId) || selectedShotIds.length > 1) {
      setSelectedShotIds([shotId]);
    }
    if (v1Locked) {
      if (!additive) setSelectedShotId(shotId);
      return;
    }
    startClipDrag(event, shotId, shotIndex, additive);
  };

  const startClipDrag = (
    event: React.MouseEvent,
    shotId: string,
    shotIndex: number,
    additive: boolean = false
  ) => {
    if (event.button !== 0) return;
    if (v1Locked) return;
    // Keep the browser from starting a text selection on the strip.
    event.preventDefault();

    const startX = event.clientX;
    const startY = event.clientY;
    let isDragging = false;
    let currentTargetTrack: "v1" | "v2" = "v1";

    const handleMouseMove = (moveEv: MouseEvent) => {
      const deltaX = moveEv.clientX - startX;
      const deltaY = moveEv.clientY - startY;

      if (!isDragging && (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3)) {
        isDragging = true;
        setDraggedShotId(shotId);
      }

      if (isDragging) setClipDragOffsetX(deltaX);

      if (isDragging && timelineScrollRef.current) {
        maybeAutoScroll(moveEv.clientX);
        const scrollRect = timelineScrollRef.current.getBoundingClientRect();
        const mouseXInTimeline = moveEv.clientX - scrollRect.left + timelineScrollRef.current.scrollLeft;
        const hoverTime = Math.max(0, mouseXInTimeline / Math.max(1, pxPerSec));

        // Determine the hovered lane from the DOM so variable track heights work.
        const hoveredLane = document
          .elementFromPoint(moveEv.clientX, moveEv.clientY)
          ?.closest?.("[data-track-lane]");
        const laneId = hoveredLane?.getAttribute("data-track-lane");
        currentTargetTrack = laneId === "v2" ? "v2" : "v1";
        setDragTargetTrack(currentTargetTrack);

        if (currentTargetTrack === "v1") {
          // Canonical clip ranges (trim-aware) decide where the strip lands.
          const ranges = clipRanges;
          let targetIdx = ranges.length;
          for (let i = 0; i < ranges.length; i++) {
            const midPoint = ranges[i].start + ranges[i].dur / 2;
            if (hoverTime < midPoint) {
              targetIdx = i;
              break;
            }
          }

          setDragTargetIndex(targetIdx);

          const indicatorTime =
            targetIdx < ranges.length
              ? ranges[targetIdx].start
              : ranges[ranges.length - 1]?.end || 0;
          setDropIndicatorX(indicatorTime * pxPerSec);
        } else {
          // Hovering on Track V2
          setDragTargetIndex(null);
          setDropIndicatorX(hoverTime * pxPerSec);
        }
      }
    };

    const handleMouseUp = (upEv: MouseEvent) => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);

      if (isDragging) {
        if (currentTargetTrack === "v2") {
          // Cross-track move: V1 shot -> V2 overlay
          if (project.shots.length <= 1) {
            alert("Project harus memiliki minimal 1 shot pada track V1.");
          } else {
            const movedShot = project.shots[shotIndex];
            const remainingShots = project.shots
              .filter((_, idx) => idx !== shotIndex)
              .map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

            const scrollRect = timelineScrollRef.current?.getBoundingClientRect();
            const mouseXInTimeline = scrollRect
              ? upEv.clientX - scrollRect.left + (timelineScrollRef.current?.scrollLeft || 0)
              : 0;
            const dropTime = Math.max(0, Number((mouseXInTimeline / Math.max(1, pxPerSec)).toFixed(2)));

            const newOverlay: OverlayClip = {
              id: `ov_${Date.now()}`,
              kind: "video",
              title: movedShot.visualPrompt || "Video Overlay",
              mediaUrl: movedShot.videoUrl,
              startTime: dropTime,
              duration: movedShot.durationSeconds || 4,
              sourceDuration: movedShot.sourceDuration || movedShot.durationSeconds || 4,
              trimStart: movedShot.trimStart || 0,
              x: 0,
              y: 0,
              scale: 0.5,
              rotation: 0,
              opacity: 1,
              enabled: true,
            };

            pushHistory({
              ...project,
              shots: remainingShots,
              overlays: [...(project.overlays || []), newOverlay],
              updatedAt: Date.now(),
            });
            setSelectedOverlayId(newOverlay.id);
          }
        } else if (dragTargetIndex !== null && dragTargetIndex !== shotIndex) {
          const newShots = [...project.shots];
          const [moved] = newShots.splice(shotIndex, 1);
          const insertIdx = dragTargetIndex > shotIndex ? dragTargetIndex - 1 : dragTargetIndex;
          newShots.splice(insertIdx, 0, moved);
          const reindexed = newShots.map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

          pushHistory({
            ...project,
            shots: reindexed,
            updatedAt: Date.now(),
          });
          setSelectedShotId(moved.id);
        }
      } else if (!additive) {
        setSelectedShotId(shotId);
      }

      setDraggedShotId(null);
      setClipDragOffsetX(0);
      setDragTargetIndex(null);
      setDropIndicatorX(null);
      setDragTargetTrack("v1");
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Move shot to V2 overlay programmatically via Context Menu
  const handleMoveShotToV2 = (shotId: string) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk memindahkan klip.")) return;
    if (project.shots.length <= 1) {
      alert("Project harus memiliki minimal 1 shot pada track V1.");
      return;
    }
    const shotIdx = project.shots.findIndex((s) => s.id === shotId);
    if (shotIdx === -1) return;
    const targetShot = project.shots[shotIdx];
    const shotStart = clipRanges.find((range) => range.shot.id === shotId)?.start || 0;

    const remainingShots = project.shots
      .filter((s) => s.id !== shotId)
      .map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

    const newOverlay: OverlayClip = {
      id: `ov_${Date.now()}`,
      kind: "video",
      title: targetShot.visualPrompt || "Video Overlay",
      mediaUrl: targetShot.videoUrl,
      startTime: shotStart,
      duration: targetShot.durationSeconds || 4,
      sourceDuration: targetShot.sourceDuration || targetShot.durationSeconds || 4,
      trimStart: targetShot.trimStart || 0,
      x: 0,
      y: 0,
      scale: 0.5,
      rotation: 0,
      opacity: 1,
      enabled: true,
    };

    pushHistory({
      ...project,
      shots: remainingShots,
      overlays: [...(project.overlays || []), newOverlay],
      updatedAt: Date.now(),
    });
    setSelectedOverlayId(newOverlay.id);
  };

  // Move V2 overlay back to V1 main shot programmatically via Context Menu
  const handleMoveOverlayToV1 = (overlayId: string) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk memindahkan klip.")) return;
    const ov = (project.overlays || []).find((o) => o.id === overlayId);
    if (!ov) return;

    const newShot: ShotItem = {
      id: `shot-${Date.now()}`,
      shotNumber: project.shots.length + 1,
      shotType: "Medium",
      characters: [],
      visualPrompt: ov.title || "Klip dari overlay V2",
      videoUrl: ov.mediaUrl,
      durationSeconds: Math.max(0.5, ov.duration || 4),
      sourceDuration: ov.sourceDuration || ov.duration || 4,
      trimStart: ov.trimStart || 0,
      trimEnd: (ov.trimStart || 0) + (ov.duration || 4),
      status: "completed",
    };

    pushHistory({
      ...project,
      shots: [...project.shots, newShot],
      overlays: (project.overlays || []).filter((o) => o.id !== overlayId),
      updatedAt: Date.now(),
    });
    setSelectedShotId(newShot.id);
    setSelectedOverlayId(null);
  };

  // Group / Ungroup: detach a shot's voiceover into a standalone SFX clip on A2.
  /**
   * A narration strip is owned by its shot, so giving it lane freedom means
   * turning it into a free audio clip on that lane (same model as A2 strips).
   * That is what makes a voice strip movable and splittable.
   */
  const handleUngroupVoiceover = (
    shotId: string,
    lane: string = "a2",
    startTimeOverride?: number
  ) => {
    const shot = project.shots.find((s) => s.id === shotId);
    if (!shot || !(shot.narration?.trim() || shot.ttsAudioPath)) return;
    const shotRange = clipRanges.find((r) => r.shot.id === shotId);
    const shotStart = shotRange?.start || 0;
    const voiceDur = Math.max(
      0.05,
      Number.isFinite(shot.ttsDuration) && (shot.ttsDuration || 0) > 0
        ? Math.min(shot.durationSeconds || 4, (shot.ttsDuration || 0) - (shot.ttsTrimStart || 0))
        : shot.durationSeconds || 4
    );
    const narrationDuration = Math.max(0.05, num(shot.narrationDuration, voiceDur));
    const newSfx: SfxClip = {
      id: `sfx_${Date.now()}`,
      trackId: lane === "a2" ? undefined : lane,
      title: (shot.narration || "Voiceover").slice(0, 40),
      mediaUrl: shot.ttsAudioPath || "",
      startTime: Number(
        (startTimeOverride ?? shotStart + num(shot.narrationStartOffset, 0)).toFixed(2)
      ),
      duration: narrationDuration,
      sourceDuration: num(shot.ttsDuration, voiceDur),
      trimStart: num(shot.narrationTrimStart, shot.ttsTrimStart || 0),
      gain: num(shot.narrationGain, 1),
      fadeIn: Math.max(0, num(shot.narrationFadeIn, num(project.voiceover?.fadeIn, 0))),
      fadeOut: Math.max(0, num(shot.narrationFadeOut, num(project.voiceover?.fadeOut, 0))),
      enabled: true,
    };
    const newShots = project.shots.map((s) =>
      s.id === shotId
        ? { ...s, narration: "", ttsAudioPath: undefined, ttsDuration: undefined, ttsTrimStart: 0 }
        : s
    );
    pushHistory({
      ...project,
      shots: newShots,
      sfxClips: [...(project.sfxClips || []), newSfx],
      updatedAt: Date.now(),
    });
    setSelectedSfxId(newSfx.id);
    setSelectedNarrationShotId(null);
  };

  // Group / Ungroup: attach a selected SFX clip to the selected V1 shot as voiceover.
  const handleGroupSfxToShot = (shotId: string) => {
    if (!selectedSfxId) return;
    const sfx = (project.sfxClips || []).find((s) => s.id === selectedSfxId);
    const shot = project.shots.find((s) => s.id === shotId);
    if (!sfx || !shot) return;
    const newShots = project.shots.map((s) =>
      s.id === shotId
        ? {
            ...s,
            narration: sfx.title || shot.narration || "Voiceover",
            ttsAudioPath: sfx.mediaUrl,
            ttsDuration: sfx.sourceDuration || sfx.duration,
            ttsTrimStart: sfx.trimStart || 0,
          }
        : s
    );
    pushHistory({
      ...project,
      shots: newShots,
      sfxClips: (project.sfxClips || []).filter((s) => s.id !== selectedSfxId),
      updatedAt: Date.now(),
    });
    setSelectedSfxId(null);
  };

  // Direct Drag-and-Drop Replacement from OS / Explorer
  const handleDirectFileReplace = async (shotId: string, file: File) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengganti media.")) return;
    const targetShot = project.shots.find((s) => s.id === shotId);
    if (!targetShot) return;

    const electronPath = (file as any).path;
    const filename = file.name || "video_replacement.mp4";
    const validExts = [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"];
    const isVideo = validExts.some((ext) => filename.toLowerCase().endsWith(ext));
    if (!isVideo && !file.type.startsWith("video/")) {
      alert("Berkas yang dijatuhkan bukan berkas video yang didukung (.mp4, .mov, .webm).");
      return;
    }

    let finalPath = electronPath || targetShot.videoUrl;
    let finalDur = targetShot.durationSeconds || 4;

    if (electronPath && (window as any).api?.studioImportMedia) {
      try {
        const res = await (window as any).api.studioImportMedia("video", electronPath);
        if (res?.asset?.filePath) {
          finalPath = res.asset.filePath;
          finalDur = Number(res.asset.duration) || finalDur;
        }
      } catch {}
    }

    const updatedShot: ShotItem = {
      ...targetShot,
      visualPrompt: filename.replace(/\.[^/.]+$/, ""),
      videoUrl: finalPath,
      sourceDuration: finalDur,
      durationSeconds: Math.min(targetShot.durationSeconds || 4, finalDur),
      trimStart: 0,
      trimEnd: Math.min(targetShot.durationSeconds || 4, finalDur),
      status: "completed",
    };

    pushHistory({
      ...project,
      shots: project.shots.map((s) => (s.id === shotId ? updatedShot : s)),
      updatedAt: Date.now(),
    });
    setSelectedShotId(shotId);
  };

  // Footage Replacement (Preserves position, duration where compatible, track, settings)
  const handleReplaceFootage = async (shotId: string) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengganti media.")) return;
    const targetShot = project.shots.find((s) => s.id === shotId);
    if (!targetShot) return;

    try {
      const result = await (window as any).api?.studioImportMedia?.("video");
      if (!result) {
        alert("Fitur impor media tidak tersedia di lingkungan ini.");
        return;
      }
      if (result.canceled) return;
      const asset = result.asset;
      if (!asset?.filePath || asset.isValid === false) {
        alert(
          "Berkas video pengganti tidak valid: " +
            (asset?.validationError || "file tidak dapat dibaca atau tidak didukung.")
        );
        return;
      }

      const newSourceDur = Math.max(0.5, Number(asset.duration) || 4);
      const currentDur = targetShot.durationSeconds || 4;
      const finalDur = Math.min(currentDur, newSourceDur);

      const updatedShot: ShotItem = {
        ...targetShot,
        visualPrompt: targetShot.visualPrompt || asset.filename || "Video pengganti",
        videoUrl: asset.filePath,
        assetId: asset.id,
        sourceDuration: newSourceDur,
        durationSeconds: finalDur,
        trimStart: 0,
        trimEnd: finalDur,
        status: "completed",
      };

      const updatedShots = project.shots.map((s) => (s.id === shotId ? updatedShot : s));
      const committed = pushHistory({
        ...project,
        shots: updatedShots,
        updatedAt: Date.now(),
      });
      if (committed) setSelectedShotId(shotId);
    } catch (err: any) {
      alert("Gagal mengganti media: " + (err?.message || err));
    }
  };

  // V2 Overlay Horizontal Dragging with Magnetic Snapping
  /**
   * A strip can be dragged into another lane of the same kind (V2 ↔ extra video,
   * T1 ↔ extra text, A2/A3 ↔ extra audio). The lane is read from the DOM under
   * the pointer so trim handles and nested spans still report their lane.
   */
  const laneTargetFor = (
    clientX: number,
    clientY: number,
    category: "video" | "text" | "audio",
    currentLane: string,
    /** Music beds may return to the A3 lane; free strips cannot live there. */
    allowMusicLane = false
  ): string | null => {
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const laneEl = el?.closest?.("[data-track-lane]") as HTMLElement | null;
    const laneId = laneEl?.getAttribute("data-track-lane");
    if (!laneId || laneId === currentLane) return null;
    // V1 holds the shot sequence and A1 is the per-shot narration lane; neither
    // accepts strips from another lane.
    if (laneId === "v1" || laneId === "a1") return null;
    if (laneId === "a3" && !allowMusicLane) return null;
    const lane = tracks.find((track) => track.id === laneId);
    if (!lane || lane.type !== category || lane.isLocked) return null;
    return laneId;
  };

  const startOverlayDrag = (event: React.MouseEvent, overlayId: string, currentStartTime: number) => {
    if (event.button !== 0) return;
    const draggedOverlay = (project.overlays || []).find((o) => o.id === overlayId);
    // Captions belong to T1, media to V2, and optional lanes lock themselves.
    const overlayLane = draggedOverlay?.trackId || (draggedOverlay?.kind === "text" ? "t1" : "v2");
    if (isTrackLocked(tracks, overlayLane)) return;
    const overlayCategory: "video" | "text" = draggedOverlay?.kind === "text" ? "text" : "video";
    let lastLane = overlayLane;
    event.stopPropagation();

    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    let lastStartTime = currentStartTime;
    const targetOverlay = (project.overlays || []).find((o) => o.id === overlayId);
    const ovDuration = targetOverlay?.duration || 3;

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX +
        ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      // A vertical move alone must start the drag too: dropping a strip on
      // another lane is a mostly-vertical gesture.
      if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(moveEv.clientY - startY) > 4)) {
        isDragging = true;
        setDraggedOverlayId(overlayId);
      }

      if (isDragging) {
        const deltaSec = deltaX / Math.max(1, pxPerSec);
        let candidateTime = Math.max(0, Math.round((currentStartTime + deltaSec) * 20) / 20);

        // Magnetic snap against other clip boundaries, markers & playhead
        if (shouldSnap()) {
          const snapThresholdSec = 8 / Math.max(1, pxPerSec);
          const snapPoints = getSnapPoints();
          let snapHit: number | null = null;

          for (const pt of snapPoints) {
            // Snap start boundary
            if (Math.abs(candidateTime - pt) <= snapThresholdSec) {
              candidateTime = pt;
              snapHit = pt;
              break;
            }
            // Snap end boundary
            if (Math.abs(candidateTime + ovDuration - pt) <= snapThresholdSec) {
              candidateTime = Math.max(0, Number((pt - ovDuration).toFixed(2)));
              snapHit = pt;
              break;
            }
          }

          if (snapHit !== null) {
            setSnapIndicator({ x: snapHit * pxPerSec, label: `Snap: ${formatTime(snapHit)}` });
          } else {
            setSnapIndicator(null);
          }
        } else {
          setSnapIndicator(null);
        }

        lastStartTime = candidateTime;
        const laneId = laneTargetFor(moveEv.clientX, moveEv.clientY, overlayCategory, lastLane);
        if (laneId) lastLane = laneId;
        setDragLaneTarget(lastLane !== overlayLane ? lastLane : null);
        // Live preview of the strip position while dragging.
        setOverlayDragPreview({ id: overlayId, startTime: candidateTime });
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        const curOverlays = project.overlays || [];
        pushHistory({
          ...project,
          overlays: curOverlays.map((o) =>
            o.id === overlayId
              ? { ...o, startTime: lastStartTime, ...(lastLane !== overlayLane ? { trackId: lastLane } : {}) }
              : o
          ),
          updatedAt: Date.now(),
        });
      }
      setDraggedOverlayId(null);
      setOverlayDragPreview(null);
      setDragLaneTarget(null);
      setSnapIndicator(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Trim handles for V2/T1 strips: text duration is free, video is clamped to
  // the remaining source, and images can be held for any duration.
  const startOverlayTrimDrag = (
    event: React.MouseEvent,
    overlayId: string,
    edge: "left" | "right"
  ) => {
    if (event.button !== 0) return;
    const target = overlays.find((o) => o.id === overlayId);
    if (!target) return;
    const lane = target.trackId || (target.kind === "text" ? "t1" : "v2");
    if (isTrackLocked(tracks, lane)) return;
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    const baseStart = Math.max(0, num(target.startTime, 0));
    const baseDuration = Math.max(0.3, num(target.duration, 3));
    const baseTrim = Math.max(0, num(target.trimStart, 0));
    const sourceDuration = Math.max(0.3, num(target.sourceDuration, baseDuration));
    let isDragging = false;
    let last = { startTime: baseStart, duration: baseDuration, trimStart: baseTrim };

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && Math.abs(deltaX) > 4) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);

      if (edge === "left") {
        const minDelta = target.kind === "video" ? -baseTrim : -baseStart;
        const actual = Math.max(minDelta, Math.min(baseDuration - 0.3, deltaSec));
        last = {
          startTime: Number((baseStart + actual).toFixed(2)),
          duration: Number((baseDuration - actual).toFixed(2)),
          trimStart:
            target.kind === "video" ? Number((baseTrim + actual).toFixed(2)) : baseTrim,
        };
      } else {
        const maxDuration =
          target.kind === "video" ? Math.max(0.3, sourceDuration - baseTrim) : Number.POSITIVE_INFINITY;
        last = {
          startTime: baseStart,
          duration: Number(Math.max(0.3, Math.min(maxDuration, baseDuration + deltaSec)).toFixed(2)),
          trimStart: baseTrim,
        };
      }
      setOverlayTrimPreview({ id: overlayId, ...last });
      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const edgeTime = edge === "left" ? last.startTime : last.startTime + last.duration;
        if (Math.abs(edgeTime - currentTime) <= snapThresholdSec) {
          setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        pushHistory({
          ...project,
          overlays: (project.overlays || []).map((overlay) =>
            overlay.id === overlayId
              ? {
                  ...overlay,
                  startTime: last.startTime,
                  duration: last.duration,
                  trimStart: last.trimStart,
                }
              : overlay
          ),
          updatedAt: Date.now(),
        });
      }
      setOverlayTrimPreview(null);
      setSnapIndicator(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Selected V1 strips (multi-selection aware, always non-empty).
  const activeSelectionIds = selectedShotIds.length ? selectedShotIds : [selectedShotId];

  // 3. DELETE / RIPPLE DELETE (deletes every selected strip at once)
  const handleDeleteSelectedShot = () => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track terlebih dahulu.")) return;

    const targetIds = activeSelectionIds;
    const updated = project.shots.filter((s) => !targetIds.includes(s.id));

    if (!updated.length) {
      alert("Project harus memiliki minimal 1 shot klip.");
      return;
    }

    const reindexed = updated.map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

    pushHistory({
      ...project,
      shots: reindexed,
      updatedAt: Date.now(),
    });
    if (reindexed[0]) {
      setSelectedShotIds([reindexed[0].id]);
      setSelectedShotId(reindexed[0].id);
    }
  };

  // 4. DUPLICATE SELECTED CLIP(S)
  const handleDuplicateClip = () => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk menduplikasi klip.")) return;
    if (!selectedShot) return;
    const targetIds = activeSelectionIds;
    const clonedIds: string[] = [];
    const newShots: ShotItem[] = [];
    project.shots.forEach((shot) => {
      newShots.push(shot);
      if (!targetIds.includes(shot.id)) return;
      const clone: ShotItem = {
        ...duplicateShotForVideoOnly(shot),
        id: `shot-${Date.now()}-${clonedIds.length}`,
        shotNumber: 0,
      };
      clonedIds.push(clone.id);
      newShots.push(clone);
    });

    const reindexed = newShots.map((s, idx) => ({ ...s, shotNumber: idx + 1 }));

    pushHistory({
      ...project,
      shots: reindexed,
      updatedAt: Date.now(),
    });
    if (clonedIds.length) {
      setSelectedShotIds(clonedIds);
      setSelectedShotId(clonedIds[0]);
    }
  };

  // 5. IMPORT REAL FOOTAGE (cancel/invalid never creates a completed shot)
  const handleAddManualShot = async () => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk menambah klip.")) return;
    try {
      const result = await (window as any).api?.studioImportMedia?.("video");
      if (!result) {
        alert("Fitur impor media tidak tersedia di lingkungan ini.");
        return;
      }
      if (result.canceled) return;
      const asset = result.asset;
      if (!asset?.filePath || asset.isValid === false) {
        alert(
          "Berkas video tidak valid: " +
            (asset?.validationError || "file tidak dapat dibaca atau tidak didukung.")
        );
        return;
      }
      const sourceDuration = Math.max(0.5, Number(asset.duration) || 4);
      const newShot: ShotItem = {
        id: `shot-${Date.now()}`,
        shotNumber: project.shots.length + 1,
        shotType: "Medium",
        characters: [],
        visualPrompt: asset.filename || "Klip video impor",
        narration: "",
        durationSeconds: sourceDuration,
        trimStart: 0,
        trimEnd: sourceDuration,
        sourceDuration,
        assetId: asset.id,
        videoUrl: asset.filePath,
        status: "completed",
      };
      const committed = pushHistory({
        ...project,
        shots: [...project.shots, newShot],
        updatedAt: Date.now(),
      });
      if (committed) setSelectedShotId(newShot.id);
    } catch (err: any) {
      alert("Gagal mengimpor video: " + (err?.message || err));
    }
  };

  // 6. TOGGLE TRACK LOCK, MUTE, VISIBILITY
  // Only the affected track is written; other tracks keep their persisted state.
  const toggleTrackProperty = (
    trackId: string,
    prop: "isLocked" | "isMuted" | "isSolo" | "isVisible"
  ) => {
    const next = toggleTrack(tracks, trackId, prop);
    const changed = next.find((track) => track.id === trackId);
    setTracks(next);
    if (!changed) return;
    pushHistory({
      ...project,
      trackStates: persistSingleTrackState(project, changed),
    });
  };

  // ---------------------------------------------------------------------------
  // V2 OVERLAYS & A2 SFX (canonical multitrack editing)
  // ---------------------------------------------------------------------------
  const overlays = project.overlays || [];
  const sfxClips = project.sfxClips || [];
  const musicCues = soundtrackIsActive
    ? []
    : (project.musicCues || []).filter(
        (cue) =>
          Boolean(cue.audioUrl) &&
          cue.status !== "failed" &&
          !cue.excludedFromRender &&
          project.soundtrack?.excludedFromRender !== true
      );
  const selectedOverlay = overlays.find((o) => o.id === selectedOverlayId) || null;
  const selectedSfx = sfxClips.find((s) => s.id === selectedSfxId) || null;

  // The tab bar filters the inspector instead of only scrolling it. Every tab
  // that has no control for the current selection says so instead of rendering
  // an empty panel.
  const inspectorTabHasContent: Record<typeof inspectorTab, boolean> = {
    clip: clipInspectorVisible,
    transform: Boolean(selectedOverlay || selectedShot),
    effects: Boolean(selectedOverlay && selectedOverlay.kind === "text"),
    audio: true,
    transition: clipInspectorVisible && Boolean(selectedShot),
    ai: clipInspectorVisible && Boolean(selectedShot),
  };
  const inspectorTabClass = (tab: typeof inspectorTab) => (inspectorTab === tab ? "" : "hidden");
  const inspectorTabLabel = INSPECTOR_TABS.find((tab) => tab.id === inspectorTab)?.label || inspectorTab;

  // Selecting a different kind of clip switches to the tab that owns its
  // controls, so a filter never hides the fields the user just clicked.
  const selectionKey = selectedOverlayId
    ? `overlay:${selectedOverlayId}:${selectedOverlay?.kind || ""}`
    : selectedSfxId
    ? `sfx:${selectedSfxId}`
    : selectedNarrationShotId
    ? `narration:${selectedNarrationShotId}`
    : bgmSelected
    ? "bgm"
    : `shot:${selectedShotId}`;
  const lastSelectionKeyRef = useRef(selectionKey);
  useEffect(() => {
    if (lastSelectionKeyRef.current === selectionKey) return;
    lastSelectionKeyRef.current = selectionKey;
    if (selectedOverlayId) {
      setInspectorTab(selectedOverlay?.kind === "text" ? "effects" : "transform");
    } else if (selectedSfxId || selectedNarrationShotId || bgmSelected) {
      setInspectorTab("audio");
    } else {
      setInspectorTab("clip");
    }
  }, [selectionKey, selectedOverlayId, selectedSfxId, selectedNarrationShotId, bgmSelected, selectedOverlay?.kind]);

  // AI Tools reads the persisted Flow job for the selected shot; the lifecycle
  // reflects the real provider stage instead of a static label.
  useEffect(() => {
    const api = (window as any).api;
    if (inspectorTab !== "ai" || !selectedShot || !api?.studioListFlowJobs) {
      setShotFlowJob(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await api.studioListFlowJobs(project.id);
        const jobs: any[] = Array.isArray(res) ? res : Array.isArray(res?.jobs) ? res.jobs : [];
        const mine = jobs
          .filter((job) => job?.shotId === selectedShot.id && (!job.projectId || job.projectId === project.id))
          .sort(
            (a, b) =>
              Number(b.startedAt || b.updatedAt || 0) - Number(a.startedAt || a.updatedAt || 0)
          )[0];
        if (!cancelled) setShotFlowJob(mine || null);
      } catch {
        if (!cancelled) setShotFlowJob(null);
      }
    })();
    const unsubscribe = api.onStudioFlowJobUpdated?.((job: any) => {
      if (cancelled || !job || job.shotId !== selectedShot.id) return;
      setShotFlowJob(job);
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [inspectorTab, selectedShot?.id, project.id]);

  useEffect(() => {
    const onChange = () => setPreviewFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Re-rolls one BGM track through Flow Music. The main process owns the
  // generation and hands back only the produced asset, so the live project
  // (with its unsaved edits) is patched here instead of being replaced by a
  // stale copy read from disk.
  const regenerateBgmTrack = useCallback(
    async (cueId: string, mood?: string) => {
      const api = (window as any).api;
      if (!api?.studioRegenerateMusicCue) {
        setBgmRegenError("API Flow Music belum tersedia. Jalankan ulang aplikasi.");
        return;
      }
      const effectiveAccountId = selectedAccountId || project.targetAccountId;
      if (!effectiveAccountId) {
        setBgmRegenError("Pilih akun Google Flow pada bilah atas terlebih dahulu.");
        return;
      }
      setBgmRegenerating(true);
      setBgmRegenError(null);
      try {
        const res = await api.studioRegenerateMusicCue({
          projectId: project.id,
          cueId,
          accountId: effectiveAccountId,
          mood,
          project,
        });
        if (!res?.success) throw new Error(res?.error || "Gagal membuat ulang BGM.");
        if (cueId === "soundtrack") {
          pushHistory({
            ...project,
            soundtrack: {
              ...project.soundtrack,
              prompt: res.prompt || project.soundtrack.prompt,
              audioUrl: res.audioUrl,
              assetId: res.assetId || project.soundtrack.assetId,
              durationSeconds: res.durationSeconds || project.soundtrack.durationSeconds,
              status: "completed",
              excludedFromRender: false,
              updatedAt: Date.now(),
            },
            updatedAt: Date.now(),
          });
        } else if (res.cue) {
          const nextCue: MusicCue = res.cue;
          if (nextCue.status === "failed") {
            // Keep the cue that already works: persisting the failed attempt
            // would drop it from the timeline and lose the playable audio.
            setBgmRegenError(nextCue.error || "Flow Music gagal membuat ulang cue ini.");
          } else {
            pushHistory({
              ...project,
              musicCues: (project.musicCues || []).map((candidate) =>
                candidate.id === nextCue.id ? { ...candidate, ...nextCue } : candidate
              ),
              updatedAt: Date.now(),
            });
          }
        }
      } catch (err: any) {
        setBgmRegenError(err?.message || String(err));
      } finally {
        setBgmRegenerating(false);
      }
    },
    [project, selectedAccountId, pushHistory]
  );

  // ElevenLabs is used for narration/TTS only. A shot's SFX tag is a label; the
  // sound file itself is imported from disk and placed at the shot start on A2.
  const importShotSfx = useCallback(
    async (shot: ShotItem) => {
      const api = (window as any).api;
      if (!api?.studioImportMedia) {
        setSfxGenError("Fitur impor media tidak tersedia. Jalankan ulang aplikasi.");
        return;
      }
      setSfxGenerating(true);
      setSfxGenError(null);
      try {
        const res = await api.studioImportMedia("audio");
        if (!res) throw new Error("Fitur impor media tidak tersedia.");
        if (res.canceled) return;
        const asset = res.asset;
        if (!asset?.filePath || asset.isValid === false) {
          throw new Error("Berkas audio tidak valid: " + (asset?.validationError || "file tidak dapat dibaca."));
        }
        const shotStart = clipRanges.find((range) => range.shot.id === shot.id)?.start ?? 0;
        const sourceDuration = Math.max(0.3, num(asset.duration, num(shot.durationSeconds, 3)));
        const length = Math.min(sourceDuration, Math.max(0.3, num(shot.durationSeconds, 3)));
        const clip: SfxClip = {
          id: `sfx_${Date.now()}`,
          title: (shot.sfx || asset.filename || "SFX").slice(0, 40),
          mediaUrl: asset.filePath,
          startTime: Number(shotStart.toFixed(2)),
          duration: length,
          sourceDuration,
          trimStart: 0,
          gain: 0.8,
          fadeIn: 0.05,
          fadeOut: Math.min(0.3, length / 4),
          enabled: true,
        };
        pushHistory({
          ...project,
          sfxClips: [...(project.sfxClips || []), clip],
          updatedAt: Date.now(),
        });
        setSelectedSfxId(clip.id);
        setSelectedNarrationShotId(null);
        setBgmSelected(false);
      } catch (err: any) {
        setSfxGenError(err?.message || String(err));
      } finally {
        setSfxGenerating(false);
      }
    },
    [project, clipRanges, pushHistory]
  );

  // Swaps the audio file of the BGM bed or one cue for an imported file while
  // keeping placement, fades and volume.
  const replaceBgmAudio = useCallback(
    async (target: "soundtrack" | string) => {
      const api = (window as any).api;
      const lane =
        target === "soundtrack"
          ? project.soundtrack?.trackId || "a3"
          : (project.musicCues || []).find((cue) => cue.id === target)?.trackId || "a3";
      if (isTrackLocked(tracks, lane)) {
        alert("Track BGM terkunci. Buka kunci track untuk mengganti file audio.");
        return;
      }
      try {
        const result = await api?.studioImportMedia?.("audio");
        if (!result) {
          alert("Fitur impor media tidak tersedia di lingkungan ini.");
          return;
        }
        if (result.canceled) return;
        const asset = result.asset;
        if (!asset?.filePath || asset.isValid === false) {
          alert("Berkas audio tidak valid: " + (asset?.validationError || "file tidak dapat dibaca."));
          return;
        }
        const length = Math.max(0.3, Number(asset.duration) || 1);
        if (target === "soundtrack") {
          pushHistory({
            ...project,
            soundtrack: {
              ...project.soundtrack,
              audioUrl: asset.filePath,
              assetId: asset.id,
              durationSeconds: length,
              duration: length,
              trimStart: 0,
              status: "completed",
              excludedFromRender: false,
              updatedAt: Date.now(),
            },
            updatedAt: Date.now(),
          });
        } else {
          pushHistory({
            ...project,
            musicCues: (project.musicCues || []).map((cue) =>
              cue.id === target
                ? {
                    ...cue,
                    audioUrl: asset.filePath,
                    assetId: asset.id,
                    duration: length,
                    trimStart: 0,
                    source: "manual",
                    status: "completed",
                    error: undefined,
                    updatedAt: Date.now(),
                  }
                : cue
            ),
            updatedAt: Date.now(),
          });
        }
      } catch (err: any) {
        alert("Gagal mengganti file BGM: " + (err?.message || err));
      }
    },
    [project, tracks, pushHistory]
  );

  const togglePreviewFullscreen = () => {
    const el = previewPaneRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
      return;
    }
    const request = (el as any).requestFullscreen;
    if (typeof request === "function") {
      const pending = request.call(el);
      if (pending && typeof pending.catch === "function") pending.catch(() => {});
    }
  };

  const handlePreviewSnapshot = useCallback(async (dataUrl: string) => {
    if (!dataUrl) return;
    try {
      const blob = await (await fetch(dataUrl)).blob();
      const ClipboardItemCtor = (window as any).ClipboardItem;
      if (!navigator.clipboard || !ClipboardItemCtor) throw new Error("clipboard unavailable");
      await navigator.clipboard.write([new ClipboardItemCtor({ "image/png": blob })]);
      setSnapshotNotice("Snapshot disalin ke clipboard.");
    } catch {
      // Fallback: keep the snapshot as a PNG file so it is never lost.
      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = `snapshot-${Math.round(currentTime * 24)}.png`;
      link.click();
      setSnapshotNotice("Snapshot diunduh sebagai PNG.");
    }
  }, [currentTime]);

  useEffect(() => {
    if (!snapshotNotice) return;
    const timer = setTimeout(() => setSnapshotNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [snapshotNotice]);
  /** Audio lanes a strip can be moved to (base lanes + added audio tracks). */
  const audioLaneOptions = tracks
    .filter((track) => track.type === "audio")
    .map((track) => ({ id: track.id, name: track.name }));

  const checkMediaHealth = useCallback(async () => {
    const api = (window as any).api;
    const refs = collectProjectMedia(project);
    if (!api?.studioCheckMedia || refs.length === 0) {
      setMediaReport(summarizeMediaHealth(refs, {}));
      return;
    }
    setMediaChecking(true);
    setMediaNotice(null);
    try {
      const stats = await api.studioCheckMedia(refs.map((ref) => ref.path));
      const report = summarizeMediaHealth(refs, stats || {});
      setMediaReport(report);
      setMediaNotice(
        report.missing.length === 0
          ? `Semua ${report.total} berkas media ditemukan.`
          : `${report.missing.length} dari ${report.total} berkas media hilang.`
      );
    } catch (err: any) {
      setMediaNotice(`Gagal memeriksa media: ${err?.message || err}`);
    } finally {
      setMediaChecking(false);
    }
  }, [project]);

  const relinkMedia = useCallback(
    async (entry: MediaHealthReport["missing"][number]) => {
      const api = (window as any).api;
      if (!api?.studioImportMedia) return;
      const kind: "video" | "audio" | "image" =
        entry.entity === "shot" || entry.entity === "overlay"
          ? /\\.(png|jpe?g|webp)$/i.test(entry.path)
            ? "image"
            : "video"
          : entry.entity === "reference"
          ? "image"
          : "audio";
      try {
        const res = await api.studioImportMedia(kind, entry.path);
        const replacement = res?.asset?.filePath;
        if (res?.canceled || !replacement) return;
        let next: StudioProject = project;
        if (entry.entity === "shot") {
          next = {
            ...project,
            shots: project.shots.map((shot) =>
              shot.id === entry.entityId ? { ...shot, videoUrl: replacement } : shot
            ),
          };
        } else if (entry.entity === "narration") {
          next = {
            ...project,
            shots: project.shots.map((shot) =>
              shot.id === entry.entityId ? { ...shot, ttsAudioPath: replacement } : shot
            ),
          };
        } else if (entry.entity === "reference") {
          next = {
            ...project,
            shots: project.shots.map((shot) =>
              shot.id === entry.entityId ? { ...shot, referenceImage: replacement } : shot
            ),
          };
        } else if (entry.entity === "soundtrack") {
          next = { ...project, soundtrack: { ...project.soundtrack, audioUrl: replacement } };
        } else if (entry.entity === "cue") {
          next = {
            ...project,
            musicCues: (project.musicCues || []).map((cue) =>
              cue.id === entry.entityId ? { ...cue, audioUrl: replacement } : cue
            ),
          };
        } else if (entry.entity === "sfx") {
          next = {
            ...project,
            sfxClips: (project.sfxClips || []).map((clip) =>
              clip.id === entry.entityId ? { ...clip, mediaUrl: replacement } : clip
            ),
          };
        } else if (entry.entity === "overlay") {
          next = {
            ...project,
            overlays: (project.overlays || []).map((overlay) =>
              overlay.id === entry.entityId ? { ...overlay, mediaUrl: replacement } : overlay
            ),
          };
        }
        pushHistory(next);
        setMediaNotice(`Relink berhasil: ${replacement.split(/[\\/]/).pop()}`);
        setMediaReport(null);
      } catch (err: any) {
        setMediaNotice(`Relink gagal: ${err?.message || err}`);
      }
    },
    [project, pushHistory]
  );

  // Preview proxies are generated on demand and cached by path+size+mtime.
  useEffect(() => {
    if (!proxyMode) return;
    const api = (window as any).api;
    if (!api?.studioBuildProxy) return;
    let cancelled = false;
    const paths = [...new Set(project.shots.map((shot) => shot.videoUrl).filter(Boolean) as string[])];
    if (paths.length === 0) return;
    setProxyBusy(true);
    void Promise.all(
      paths.map(async (source) => {
        try {
          const result = await api.studioBuildProxy(source);
          return [source, result?.success ? result.path : ""] as const;
        } catch {
          return [source, ""] as const;
        }
      })
    ).then((results) => {
      if (cancelled) return;
      const patch: Record<string, string> = {};
      for (const [source, proxy] of results) if (proxy) patch[source] = proxy;
      if (Object.keys(patch).length > 0) setProxyPaths((prev) => ({ ...prev, ...patch }));
      setProxyBusy(false);
    });
    return () => {
      cancelled = true;
    };
  }, [proxyMode, project.shots]);

  // Preview performance evidence: average callback interval and dropped frames.
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      const perf = (window as any).__studioPreviewPerf;
      if (perf) setPreviewPerf({ avgMs: Number(perf.avgMs) || 0, dropped: Number(perf.dropped) || 0 });
    }, 500);
    return () => clearInterval(timer);
  }, [isPlaying]);

  const pruneOldJobs = useCallback(async () => {
    const api = (window as any).api;
    if (!api?.studioPruneJobs) return;
    try {
      const result = await api.studioPruneJobs(7);
      setJobPruneNotice(
        result?.deleted > 0
          ? `${result.deleted} job lama dibersihkan; ${result.keptActive} job aktif dipertahankan.`
          : `Tidak ada job terminal lebih dari 7 hari. ${result?.keptActive ?? 0} job aktif.`
      );
    } catch (err: any) {
      setJobPruneNotice(`Gagal membersihkan job: ${err?.message || err}`);
    }
  }, []);

  useEffect(() => {
    setBgmProbe({ state: "idle" });
  }, [selectedShot?.id]);

  const updateOverlay = (id: string, patch: Partial<OverlayClip>, coalesceKey?: string) => {
    pushHistory(
      { ...project, overlays: overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)) },
      coalesceKey ? `overlay:${id}:${coalesceKey}` : undefined
    );
  };
  const updateShotTransform = (
    shotId: string,
    patch: Partial<NonNullable<ShotItem["transform"]>>,
    coalesceKey?: string
  ) => {
    if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengubah transform.")) return;
    pushHistory({

      ...project,
      shots: project.shots.map((shot) =>
        shot.id === shotId
          ? {
              ...shot,
              transform: {
                x: 0,
                y: 0,
                scale: 1,
                rotation: 0,
                opacity: 1,
                ...shot.transform,
                ...patch,
              },
            }
          : shot
      ),
      updatedAt: Date.now(),
    }, coalesceKey ? `v1-transform:${shotId}:${coalesceKey}` : undefined);
  };
  const deleteOverlay = (id: string) => {
    const target = overlays.find((o) => o.id === id);
    if (!target) return;
    const remaining = overlays.filter((o) => o.id !== id);
    const nextOverlays = rippleEnabled
      ? remaining.map((o) =>
          o.startTime > target.startTime
            ? { ...o, startTime: Math.max(0, Number((o.startTime - target.duration).toFixed(2))) }
            : o
        )
      : remaining;
    pushHistory({ ...project, overlays: nextOverlays });
    setSelectedOverlayId(null);
  };

  // Layer order is the overlay array order; composition maps it to zIndex.
  const moveOverlayOrder = (id: string, direction: "front" | "back") => {
    const list = [...(project.overlays || [])];
    const index = list.findIndex((o) => o.id === id);
    if (index === -1) return;
    const [item] = list.splice(index, 1);
    if (direction === "front") list.push(item);
    else list.unshift(item);
    pushHistory({ ...project, overlays: list, updatedAt: Date.now() });
  };
  const addTextOverlay = (trackId?: string) => {
    const clip: OverlayClip = {
      id: `ov_${Date.now()}`,
      trackId,
      kind: "text",
      title: "Judul Overlay",
      text: "Teks Overlay",
      startTime: Number(currentTime.toFixed(2)),
      duration: Math.max(1, Math.min(3, duration - currentTime || 3)),
      sourceDuration: 3,
      trimStart: 0,
      x: 0,
      y: -0.28,
      scale: 1,
      rotation: 0,
      opacity: 1,
      enabled: true,
    };
    pushHistory({ ...project, overlays: [...overlays, clip] });
    setSelectedOverlayId(clip.id);
    setSelectedSfxId(null);
    setBgmSelected(false);
    setSelectedNarrationShotId(null);
    setSelectedShotIds([]);
  };

  const updateSfx = (id: string, patch: Partial<SfxClip>) => {
    pushHistory({ ...project, sfxClips: sfxClips.map((s) => (s.id === id ? { ...s, ...patch } : s)) });
  };
  const deleteSfx = (id: string) => {
    const target = sfxClips.find((s) => s.id === id);
    if (!target) return;
    const remaining = sfxClips.filter((s) => s.id !== id);
    const nextSfx = rippleEnabled
      ? remaining.map((s) =>
          s.startTime > target.startTime
            ? { ...s, startTime: Math.max(0, Number((s.startTime - target.duration).toFixed(2))) }
            : s
        )
      : remaining;
    pushHistory({ ...project, sfxClips: nextSfx });
    setSelectedSfxId(null);
  };

  // Drag an SFX strip horizontally (single history entry per drag).
  const startSfxDrag = (event: React.MouseEvent, sfxId: string, currentStartTime: number) => {
    if (event.button !== 0) return;
    const target = (project.sfxClips || []).find((s) => s.id === sfxId);
    const sfxLane = target?.trackId || "a2";
    if (isTrackLocked(tracks, sfxLane)) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    let lastStartTime = currentStartTime;
    let lastLane = sfxLane;
    const sfxDuration = target?.duration || 1;

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX +
        ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(moveEv.clientY - startY) > 4)) {
        isDragging = true;
        setDraggedOverlayId(null);
      }
            if (isDragging) {
        const deltaSec = deltaX / Math.max(1, pxPerSec);
        let candidateTime = Math.max(0, Math.round((currentStartTime + deltaSec) * 20) / 20);

        // Magnetic snap against clip boundaries, markers & playhead.
        if (shouldSnap()) {
          const snapThresholdSec = 8 / Math.max(1, pxPerSec);
          const snapPoints = getSnapPoints();
          let snapHit: number | null = null;
          for (const pt of snapPoints) {
            if (Math.abs(candidateTime - pt) <= snapThresholdSec) {
              candidateTime = pt;
              snapHit = pt;
              break;
            }
            if (Math.abs(candidateTime + sfxDuration - pt) <= snapThresholdSec) {
              candidateTime = Math.max(0, Number((pt - sfxDuration).toFixed(2)));
              snapHit = pt;
              break;
            }
          }
          if (snapHit !== null) {
            setSnapIndicator({ x: snapHit * pxPerSec, label: `Snap: ${formatTime(snapHit)}` });
          } else {
            setSnapIndicator(null);
          }
        } else {
          setSnapIndicator(null);
        }

        lastStartTime = candidateTime;
        const laneId = laneTargetFor(moveEv.clientX, moveEv.clientY, "audio", lastLane);
        if (laneId) lastLane = laneId;
        setDragLaneTarget(lastLane !== sfxLane ? lastLane : null);
        setSfxDragPreview({ id: sfxId, startTime: candidateTime });
      }
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        const cur = project.sfxClips || [];
        pushHistory({
          ...project,
          sfxClips: cur.map((s) =>
            s.id === sfxId
              ? { ...s, startTime: lastStartTime, ...(lastLane !== sfxLane ? { trackId: lastLane } : {}) }
              : s
          ),
          updatedAt: Date.now(),
        });
      }
      setSfxDragPreview(null);
      setDragLaneTarget(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Trim handles on the SFX strip (single history entry per drag).
  const startSfxTrimDrag = (
    event: React.MouseEvent,
    sfxId: string,
    edge: "left" | "right"
  ) => {
    if (event.button !== 0) return;
    const target = (project.sfxClips || []).find((s) => s.id === sfxId);
    if (!target) return;
    if (isTrackLocked(tracks, target.trackId || "a2")) return;
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    let last = {
      trimStart: target.trimStart,
      duration: target.duration,
      startTime: target.startTime,
    };

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX +
        ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && Math.abs(deltaX) > 4) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      if (edge === "left") {
        const newTrimStart = Math.max(
          0,
          Math.min(target.sourceDuration - 0.3, target.trimStart + deltaSec)
        );
        const deltaTrim = newTrimStart - target.trimStart;
        const newDuration = Math.max(0.3, target.duration - deltaTrim);
        const newStartTime = Math.max(0, target.startTime + deltaTrim);
        last = {
          trimStart: Number(newTrimStart.toFixed(2)),
          duration: Number(newDuration.toFixed(2)),
          startTime: Number(newStartTime.toFixed(2)),
        };
      } else {
        const newDuration = Math.max(
          0.3,
          Math.min(target.sourceDuration - target.trimStart, target.duration + deltaSec)
        );
        last = {
          trimStart: target.trimStart,
          duration: Number(newDuration.toFixed(2)),
          startTime: target.startTime,
        };
      }
      setSfxTrimPreview({ id: sfxId, ...last });
      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const edgeTime = edge === "left" ? last.startTime : last.startTime + last.duration;
        if (Math.abs(edgeTime - currentTime) <= snapThresholdSec) {
          setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        const cur = project.sfxClips || [];
        pushHistory({
          ...project,
          sfxClips: cur.map((s) =>
            s.id === sfxId
              ? { ...s, trimStart: last.trimStart, duration: last.duration, startTime: last.startTime }
              : s
          ),
          updatedAt: Date.now(),
        });
      }
      setSfxTrimPreview(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Drag/trim narration (A1) independently from its shot.
  const startA1Drag = (event: React.MouseEvent, shot: any, shotStart: number) => {
    if (event.button !== 0) return;
    if (v1Locked) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    const currentOffset = num(shot.narrationStartOffset, 0);
    const a1Duration = num(shot.narrationDuration, num(shot.ttsDuration, num(shot.durationSeconds, 1)));
    let lastOffset = currentOffset;
    // Dropping the strip on another audio lane detaches it from the shot so it
    // can live (and be split) on that lane as a normal voice clip.
    let lastLane = "a1";
    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX = moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(moveEv.clientY - startY) > 4)) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      let candidateStart = Math.max(0, shotStart + currentOffset + deltaSec);
      candidateStart = Math.round(candidateStart * 20) / 20;

      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const snapPoints = getSnapPoints();
        let snapHit: number | null = null;
        for (const pt of snapPoints) {
          if (Math.abs(candidateStart - pt) <= snapThresholdSec) {
            candidateStart = pt;
            snapHit = pt;
            break;
          }
          if (Math.abs(candidateStart + a1Duration - pt) <= snapThresholdSec) {
            candidateStart = Math.max(0, Number((pt - a1Duration).toFixed(2)));
            snapHit = pt;
            break;
          }
        }
        if (snapHit !== null) {
          setSnapIndicator({ x: snapHit * pxPerSec, label: `Snap: ${formatTime(snapHit)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }

      lastOffset = Number((candidateStart - shotStart).toFixed(2));
      const laneId = laneTargetFor(moveEv.clientX, moveEv.clientY, "audio", lastLane);
      if (laneId) lastLane = laneId;
      setDragLaneTarget(lastLane !== "a1" ? lastLane : null);
      setA1DragPreview({ shotId: shot.id, offset: lastOffset });
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        if (lastLane !== "a1") {
          handleUngroupVoiceover(shot.id, lastLane, shotStart + lastOffset);
        } else {
          const updated = project.shots.map((s) =>
            s.id === shot.id ? { ...s, narrationStartOffset: lastOffset } : s
          );
          pushHistory({ ...project, shots: updated, updatedAt: Date.now() });
        }
      }
      setA1DragPreview(null);
      setDragLaneTarget(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const startA1TrimDrag = (event: React.MouseEvent, shot: any, edge: "left" | "right") => {
    if (event.button !== 0) return;
    if (v1Locked) return;
    event.stopPropagation();
    event.preventDefault();
    const shotStart = clipRanges.find((r) => r.shot.id === shot.id)?.start || 0;
    const startX = event.clientX;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    const currentTrimStart = num(shot.narrationTrimStart, num(shot.ttsTrimStart, 0));
    const currentDuration = num(shot.narrationDuration, num(shot.ttsDuration, num(shot.durationSeconds, 1)));
    const currentOffset = num(shot.narrationStartOffset, 0);
    const sourceDuration = num(shot.ttsDuration, num(shot.durationSeconds, 1));
    let last = { trimStart: currentTrimStart, duration: currentDuration, offset: currentOffset };
    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX = moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && Math.abs(deltaX) > 4) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      if (edge === "left") {
        const newTrimStart = Math.max(0, Math.min(sourceDuration - 0.3, currentTrimStart + deltaSec));
        const deltaTrim = newTrimStart - currentTrimStart;
        const newDuration = Math.max(0.3, currentDuration - deltaTrim);
        const newOffset = currentOffset + deltaTrim;
        last = { trimStart: Number(newTrimStart.toFixed(2)), duration: Number(newDuration.toFixed(2)), offset: Number(newOffset.toFixed(2)) };
      } else {
        const newDuration = Math.max(0.3, Math.min(sourceDuration - currentTrimStart, currentDuration + deltaSec));
        last = { trimStart: currentTrimStart, duration: Number(newDuration.toFixed(2)), offset: currentOffset };
      }
      setA1TrimPreview({ shotId: shot.id, ...last });
      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const edgeTime = edge === "left" ? shotStart + last.offset : shotStart + last.offset + last.duration;
        if (Math.abs(edgeTime - currentTime) <= snapThresholdSec) {
          setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        const updated = project.shots.map((s) =>
          s.id === shot.id
            ? {
                ...s,
                narrationTrimStart: last.trimStart,
                narrationDuration: last.duration,
                narrationStartOffset: last.offset,
              }
            : s
        );
        pushHistory({ ...project, shots: updated, updatedAt: Date.now() });
      }
      setA1TrimPreview(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Drag/trim BGM (A3) independently.
  const startBgmDrag = (event: React.MouseEvent) => {
    if (event.button !== 0) return;
    const bgmLane = project.soundtrack?.trackId || "a3";
    if (isTrackLocked(tracks, bgmLane)) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    const currentStart = num(project.soundtrack?.startTime, 0);
    const bgmDuration = num(project.soundtrack?.duration, duration);
    let lastStart = currentStart;
    let lastLane = bgmLane;
    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX = moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(moveEv.clientY - startY) > 4)) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      let candidateStart = Math.max(0, currentStart + deltaSec);
      candidateStart = Math.round(candidateStart * 20) / 20;

      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const snapPoints = getSnapPoints();
        let snapHit: number | null = null;
        for (const pt of snapPoints) {
          if (Math.abs(candidateStart - pt) <= snapThresholdSec) {
            candidateStart = pt;
            snapHit = pt;
            break;
          }
          if (Math.abs(candidateStart + bgmDuration - pt) <= snapThresholdSec) {
            candidateStart = Math.max(0, Number((pt - bgmDuration).toFixed(2)));
            snapHit = pt;
            break;
          }
        }
        if (snapHit !== null) {
          setSnapIndicator({ x: snapHit * pxPerSec, label: `Snap: ${formatTime(snapHit)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }

      lastStart = Number(candidateStart.toFixed(2));
      const laneId = laneTargetFor(moveEv.clientX, moveEv.clientY, "audio", lastLane, true);
      if (laneId) lastLane = laneId;
      setDragLaneTarget(lastLane !== bgmLane ? lastLane : null);
      setBgmDragPreview(lastStart);
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        pushHistory({
          ...project,
          soundtrack: {
            ...project.soundtrack,
            startTime: lastStart,
            trackId: lastLane === "a3" ? undefined : lastLane,
          },
          updatedAt: Date.now(),
        });
      }
      setBgmDragPreview(null);
      setDragLaneTarget(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  /** Moves a music cue in time and, when dropped on another audio lane, across
   *  lanes as well, so an added BGM track can host it. */
  const startCueDrag = (event: React.MouseEvent, cue: MusicCue) => {
    if (event.button !== 0) return;
    const cueLane = cue.trackId || "a3";
    if (isTrackLocked(tracks, cueLane)) return;
    event.stopPropagation();
    const startX = event.clientX;
    const startY = event.clientY;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    const baseStart = Math.max(0, num(cue.startTime, 0));
    const cueDuration = Math.max(0.3, num(cue.duration, duration));
    let isDragging = false;
    let lastStart = baseStart;
    let lastLane = cueLane;

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && (Math.abs(deltaX) > 4 || Math.abs(moveEv.clientY - startY) > 4)) isDragging = true;
      if (!isDragging) return;
      let candidateStart = Math.max(0, baseStart + deltaX / Math.max(1, pxPerSec));
      candidateStart = Math.round(candidateStart * 20) / 20;

      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        let snapHit: number | null = null;
        for (const pt of getSnapPoints()) {
          if (Math.abs(candidateStart - pt) <= snapThresholdSec) {
            candidateStart = pt;
            snapHit = pt;
            break;
          }
          if (Math.abs(candidateStart + cueDuration - pt) <= snapThresholdSec) {
            candidateStart = Math.max(0, Number((pt - cueDuration).toFixed(2)));
            snapHit = pt;
            break;
          }
        }
        setSnapIndicator(
          snapHit !== null ? { x: snapHit * pxPerSec, label: `Snap: ${formatTime(snapHit)}` } : null
        );
      } else {
        setSnapIndicator(null);
      }

      lastStart = Number(candidateStart.toFixed(2));
      const laneId = laneTargetFor(moveEv.clientX, moveEv.clientY, "audio", lastLane, true);
      if (laneId) lastLane = laneId;
      setDragLaneTarget(lastLane !== cueLane ? lastLane : null);
      setCueTrimPreview({ id: cue.id, startTime: lastStart, duration: cueDuration });
    };

    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        pushHistory({
          ...project,
          musicCues: (project.musicCues || []).map((candidate) =>
            candidate.id === cue.id
              ? {
                  ...candidate,
                  startTime: lastStart,
                  trackId: lastLane === "a3" ? undefined : lastLane,
                }
              : candidate
          ),
          updatedAt: Date.now(),
        });
      }
      setCueTrimPreview(null);
      setDragLaneTarget(null);
      setSnapIndicator(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Mood cues need the same trim affordance as the single soundtrack bed;
  // without handles a long auto-scored strip could not be shortened at all.
  const startCueTrimDrag = (event: React.MouseEvent, cue: MusicCue, edge: "left" | "right") => {
    if (event.button !== 0) return;
    if (isTrackLocked(tracks, cue.trackId || "a3")) return;
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    const baseStart = Math.max(0, num(cue.startTime, 0));
    const baseDuration = Math.max(0.3, num(cue.duration, duration));
    let isDragging = false;
    let last = { startTime: baseStart, duration: baseDuration };

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX =
        moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && Math.abs(deltaX) > 4) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      if (edge === "left") {
        const newStart = Math.max(0, baseStart + deltaSec);
        last = {
          startTime: Number(newStart.toFixed(2)),
          duration: Number(Math.max(0.3, baseDuration - (newStart - baseStart)).toFixed(2)),
        };
      } else {
        last = {
          startTime: baseStart,
          duration: Number(Math.max(0.3, baseDuration + deltaSec).toFixed(2)),
        };
      }
      setCueTrimPreview({ id: cue.id, ...last });
      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const edgeTime = edge === "left" ? last.startTime : last.startTime + last.duration;
        if (Math.abs(edgeTime - currentTime) <= snapThresholdSec) {
          setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        pushHistory({
          ...project,
          musicCues: (project.musicCues || []).map((candidate) =>
            candidate.id === cue.id
              ? { ...candidate, startTime: last.startTime, duration: last.duration }
              : candidate
          ),
          updatedAt: Date.now(),
        });
      }
      setCueTrimPreview(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  const startBgmTrimDrag = (event: React.MouseEvent, edge: "left" | "right") => {
    if (event.button !== 0) return;
    if (isTrackLocked(tracks, "a3")) return;
    event.stopPropagation();
    event.preventDefault();
    const startX = event.clientX;
    const startScrollLeft = timelineScrollRef.current?.scrollLeft || 0;
    let isDragging = false;
    const currentStart = num(project.soundtrack?.startTime, 0);
    const currentDuration = num(project.soundtrack?.duration, duration);
    const currentTrimStart = num(project.soundtrack?.trimStart, 0);
    const sourceDuration = num(project.soundtrack?.durationSeconds, duration);
    let last = { startTime: currentStart, duration: currentDuration, trimStart: currentTrimStart };
    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      const deltaX = moveEv.clientX - startX + ((timelineScrollRef.current?.scrollLeft || 0) - startScrollLeft);
      if (!isDragging && Math.abs(deltaX) > 4) isDragging = true;
      if (!isDragging) return;
      const deltaSec = deltaX / Math.max(1, pxPerSec);
      if (edge === "left") {
        const newStart = Math.max(0, currentStart + deltaSec);
        const delta = newStart - currentStart;
        const newDuration = Math.max(0.3, currentDuration - delta);
        const newTrimStart = Math.max(0, currentTrimStart + delta);
        last = { startTime: Number(newStart.toFixed(2)), duration: Number(newDuration.toFixed(2)), trimStart: Number(newTrimStart.toFixed(2)) };
      } else {
        const newDuration = Math.max(0.3, Math.min(sourceDuration - currentTrimStart, currentDuration + deltaSec));
        last = { startTime: currentStart, duration: Number(newDuration.toFixed(2)), trimStart: currentTrimStart };
      }
      setBgmTrimPreview(last);
      if (shouldSnap()) {
        const snapThresholdSec = 8 / Math.max(1, pxPerSec);
        const edgeTime = edge === "left" ? last.startTime : last.startTime + last.duration;
        if (Math.abs(edgeTime - currentTime) <= snapThresholdSec) {
          setSnapIndicator({ x: currentTime * pxPerSec, label: `Snap Playhead: ${formatTime(currentTime)}` });
        } else {
          setSnapIndicator(null);
        }
      } else {
        setSnapIndicator(null);
      }
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      if (isDragging) {
        pushHistory({
          ...project,
          soundtrack: {
            ...project.soundtrack,
            startTime: last.startTime,
            duration: last.duration,
            trimStart: last.trimStart,
          },
          updatedAt: Date.now(),
        });
      }
      setBgmTrimPreview(null);
      setSnapIndicator(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // Fade-in/out handles on the SFX strip (single history entry per drag).
  const startSfxFadeDrag = (
    event: React.MouseEvent,
    id: string,
    edge: "in" | "out"
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const target = sfxClips.find((s) => s.id === id);
    if (!target) return;
    if (isTrackLocked(tracks, target.trackId || "a2")) return;
    const startX = event.clientX;
    const startValue = edge === "in" ? target.fadeIn || 0 : target.fadeOut || 0;
    let latest = startValue;
    const handleMove = (moveEv: MouseEvent) => {
      const delta = (moveEv.clientX - startX) / Math.max(1, pxPerSec);
      const next = Math.max(
        0,
        Math.min(target.duration, startValue + (edge === "in" ? delta : -delta))
      );
      latest = Number(next.toFixed(2));
      setSfxFadePreview({ id, edge, value: latest });
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      setSfxFadePreview(null);
      pushHistory({
        ...project,
        sfxClips: sfxClips.map((s) =>
          s.id === id ? { ...s, [edge === "in" ? "fadeIn" : "fadeOut"]: latest } : s
        ),
      });
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const addExtraTrack = (type: ExtraTrack["type"], role?: ExtraTrack["role"]) => {
    const prefix = type === "video" ? "v" : type === "text" ? "t" : "a";
    let n = type === "video" ? 3 : type === "text" ? 2 : 4;
    const used = new Set(tracks.map((track) => track.id));
    while (used.has(`${prefix}${n}`)) n += 1;
    const id = `${prefix}${n}`;
    const roleLabel =
      role === "voice" ? "Voice Tambahan" : role === "bgm" ? "BGM Tambahan" : role === "sfx" ? "SFX Tambahan" : "Audio Tambahan";
    const track: ExtraTrack = {
      id,
      type,
      role,
      name:
        type === "video"
          ? `V${n} • Video Tambahan`
          : type === "text"
          ? `T${n} • Teks Tambahan`
          : `A${n} • ${roleLabel}`,
    };
    // Insert immediately above the matching base lane so same-kind tracks stay
    // grouped (new BGM above A3, new text above T1, new video above V2, ...).
    const anchorId =
      role === "voice"
        ? "a1"
        : role === "sfx"
        ? "a2"
        : role === "bgm"
        ? "a3"
        : type === "video"
        ? "v2"
        : type === "text"
        ? "t1"
        : "a1";
    const order = resolveTrackOrder(project);
    const anchorIndex = order.indexOf(anchorId);
    const nextOrder = [...order];
    nextOrder.splice(anchorIndex >= 0 ? anchorIndex : nextOrder.length, 0, id);
    const next: StudioProject = {
      ...project,
      extraTracks: [...(project.extraTracks || []), track],
      trackOrder: nextOrder,
      trackStates: { ...(project.trackStates || {}), [id]: { visible: true, muted: false, solo: false, locked: false } },
      trackHeights: { ...(project.trackHeights || {}), [id]: 44 },
      updatedAt: Date.now(),
    };
    pushHistory(next);
    setTracks(hydrateTracks(next));
    setAddTrackMenuOpen(false);
  };

  const removeExtraTrack = (trackId: string) => {
    const next: StudioProject = {
      ...project,
      extraTracks: (project.extraTracks || []).filter((track) => track.id !== trackId),
      trackOrder: resolveTrackOrder(project).filter((id) => id !== trackId),
      overlays: (project.overlays || []).filter((clip) => (clip.trackId || (clip.kind === "text" ? "t1" : "v2")) !== trackId),
      sfxClips: (project.sfxClips || []).filter((clip) => (clip.trackId || "a2") !== trackId),
      updatedAt: Date.now(),
    };
    pushHistory(next);
    setTracks(hydrateTracks(next));
    if (selectedOverlay && (selectedOverlay.trackId || (selectedOverlay.kind === "text" ? "t1" : "v2")) === trackId) {
      setSelectedOverlayId(null);
    }
    if (selectedSfx && (selectedSfx.trackId || "a2") === trackId) setSelectedSfxId(null);
  };

  const moveTrack = (trackId: string, direction: "up" | "down") => {
    const order = resolveTrackOrder(project);
    const index = order.indexOf(trackId);
    const target = direction === "up" ? index - 1 : index + 1;
    if (index < 0 || target < 0 || target >= order.length) return;
    const nextOrder = [...order];
    [nextOrder[index], nextOrder[target]] = [nextOrder[target], nextOrder[index]];
    const next: StudioProject = { ...project, trackOrder: nextOrder, updatedAt: Date.now() };
    pushHistory(next);
    setTracks(hydrateTracks(next));
  };

  const reorderTrackBefore = (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    const order = resolveTrackOrder(project);
    const from = order.indexOf(sourceId);
    const to = order.indexOf(targetId);
    if (from < 0 || to < 0) return;
    const nextOrder = [...order];
    const [moved] = nextOrder.splice(from, 1);
    const insertAt = nextOrder.indexOf(targetId);
    nextOrder.splice(insertAt, 0, moved);
    const next: StudioProject = { ...project, trackOrder: nextOrder, updatedAt: Date.now() };
    pushHistory(next);
    setTracks(hydrateTracks(next));
  };

  const openMediaPicker = async (trackId: string) => {
    setMediaPicker(trackId);
    try {
      const list = await (window as any).api?.studioListAssets?.(project.id);
      setPickerAssets(Array.isArray(list) ? list : []);
    } catch {
      setPickerAssets([]);
    }
  };

  const importMediaForPicker = async (trackId: string) => {
    try {
      const pickerTrack = tracks.find((t) => t.id === trackId);
      const type = pickerTrack?.type === "audio" ? "audio" : "video";
      const res = await (window as any).api?.studioImportMedia?.(type);
      if (res && res.asset) {
        setPickerAssets((prev) => [res.asset, ...prev]);
      }
    } catch (e: any) {
      alert("Gagal mengimpor media: " + (e?.message || e));
    }
  };

  const pickAsset = (asset: any) => {
    const mediaUrl = asset?.filePath;
    if (!mediaUrl || !mediaPicker) return;
    const pickerTrack = tracks.find((t) => t.id === mediaPicker);
    if (pickerTrack?.type !== "audio") {
      const kind = asset.type === "video" ? "video" : "image";
      const clip: OverlayClip = {
        id: `ov_${Date.now()}`,
        trackId: mediaPicker === "v2" ? undefined : mediaPicker,
        kind,
        title: asset.filename || "Overlay",
        mediaUrl,
        startTime: Number(currentTime.toFixed(2)),
        duration: Math.max(1, Math.min(Number(asset.duration) || 3, Math.max(1, duration - currentTime))),
        sourceDuration: Number(asset.duration) || 3,
        trimStart: 0,
        x: 0,
        y: 0,
        scale: kind === "image" ? 0.6 : 0.45,
        rotation: 0,
        opacity: 1,
        enabled: true,
      };
      pushHistory({ ...project, overlays: [...overlays, clip] });
      setSelectedOverlayId(clip.id);
      setSelectedSfxId(null);
    } else {
      const clip: SfxClip = {
        id: `sfx_${Date.now()}`,
        title: asset.filename || "SFX",
        mediaUrl,
        startTime: Number(currentTime.toFixed(2)),
        duration: Math.max(0.5, Math.min(Number(asset.duration) || 2, Math.max(0.5, duration - currentTime))),
        sourceDuration: Number(asset.duration) || 2,
        trimStart: 0,
        trackId: mediaPicker === "a2" ? undefined : mediaPicker,
        gain: 0.8,
        fadeIn: 0,
        fadeOut: 0.15,
        enabled: true,
      };
      pushHistory({ ...project, sfxClips: [...sfxClips, clip] });
      setSelectedSfxId(clip.id);
      setSelectedOverlayId(null);
    }
    setMediaPicker(null);
  };

  // 7. SEEK & SCRUB VIA RULER / PLAYHEAD DRAG
  const loopValid = inPoint !== null && outPoint !== null && outPoint > inPoint;
  const rulerStep = computeRulerStep(pxPerSec);
  const rulerMinorStep = rulerStep / 5;

  const timeFromClientX = useCallback((clientX: number) => {
    const ruler = rulerRef.current;
    if (!ruler) return 0;
    const rect = ruler.getBoundingClientRect();
    return Math.max(0, Math.min(duration, (clientX - rect.left) / Math.max(1, pxPerSecRef.current)));
  }, [duration]);

  const snapPlayheadTime = useCallback((time: number) => {
    if (!shouldSnap()) return { time, snapped: false };
    const threshold = 8 / Math.max(1, pxPerSecRef.current);
    let best = time;
    let distance = threshold;
    let snapped = false;
    for (const point of getSnapPoints(false)) {
      const d = Math.abs(time - point);
      if (d < distance) {
        distance = d;
        best = point;
        snapped = true;
      }
    }
    return { time: Math.max(0, Math.min(duration, best)), snapped };
  }, [duration, getSnapPoints, shouldSnap]);

  const seekFromClientX = useCallback((clientX: number) => {
    const raw = timeFromClientX(clientX);
    const result = snapPlayheadTime(raw);
    setCurrentTime(Number(result.time.toFixed(2)));
    if (result.snapped) {
      setSnapIndicator({ x: result.time * pxPerSecRef.current, label: `Snap: ${formatTime(result.time)}` });
    } else {
      setSnapIndicator(null);
    }
  }, [formatTime, snapPlayheadTime, timeFromClientX]);

  const startPlayheadScrub = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setIsPlaying(false);
    seekFromClientX(e.clientX);

    const handleMouseMove = (moveEv: MouseEvent) => {
      maybeAutoScroll(moveEv.clientX);
      seekFromClientX(moveEv.clientX);
    };
    const handleMouseUp = () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      setSnapIndicator(null);
      setRulerHoverTime(null);
    };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
  };

  // ---------------------------------------------------------------------------
  // PREVIEW VIEWPORT & LAYOUT
  // ---------------------------------------------------------------------------
  const resetPreviewView = () => setPreviewView({ scale: 1, x: 0, y: 0 });

  const nudgePreviewZoom = (factor: number) => {
    setPreviewView((view) => ({
      ...view,
      scale: Math.max(0.25, Math.min(4, Number((view.scale * factor).toFixed(3)))),
    }));
  };

  // Drag inside the monitor to pan the picture, like a viewer transform.
  const startPreviewPan = (event: React.MouseEvent) => {
    if (event.button !== 0 && event.button !== 1) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest("button, input, select, textarea")) return;
    event.preventDefault();
    const origin = previewView;
    const startX = event.clientX;
    const startY = event.clientY;
    const handleMove = (moveEv: MouseEvent) => {
      setPreviewView({
        scale: origin.scale,
        x: origin.x + (moveEv.clientX - startX),
        y: origin.y + (moveEv.clientY - startY),
      });
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  // Native non-passive wheel listener: React's onWheel cannot preventDefault.
  useEffect(() => {
    const el = previewPaneRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, select, textarea")) return;
      event.preventDefault();
      const factor = event.deltaY > 0 ? 0.92 : 1.08;
      setPreviewView((view) => ({
        ...view,
        scale: Math.max(0.25, Math.min(4, Number((view.scale * factor).toFixed(3)))),
      }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const startTimelineResize = (event: React.MouseEvent) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = timelineHeight;
    const handleMove = (moveEv: MouseEvent) => {
      const next = startHeight - (moveEv.clientY - startY);
      setTimelineHeight(Math.max(160, Math.min(Math.max(220, window.innerHeight - 240), next)));
    };
    const handleUp = () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  // ---------------------------------------------------------------------------
  // PER-TRACK "+" ACTIONS (one insert button per track header)
  // ---------------------------------------------------------------------------
  const handleAddVoiceoverStrip = async () => {
    if (isTrackLocked(tracks, "a1")) {
      alert("Track A1 terkunci. Buka kunci track untuk menambah voiceover.");
      return;
    }
    if (!selectedShot) return;
    try {
      const result = await (window as any).api?.studioImportMedia?.("audio");
      if (!result) {
        alert("Fitur impor media tidak tersedia di lingkungan ini.");
        return;
      }
      if (result.canceled) return;
      const asset = result.asset;
      if (!asset?.filePath || asset.isValid === false) {
        alert("Berkas audio tidak valid: " + (asset?.validationError || "file tidak dapat dibaca."));
        return;
      }
      const voiceDuration = Math.max(0.3, Number(asset.duration) || 1);
      // A1 audio is only composed when the shot has narration text, so keep the
      // imported strip audible by seeding the text from the file name.
      const narrationFallback = (asset.filename || "Voiceover").replace(/\.[^/.]+$/, "");
      pushHistory({
        ...project,
        shots: project.shots.map((s) =>
          s.id === selectedShot.id
            ? {
                ...s,
                narration: (s.narration || "").trim() ? s.narration : narrationFallback,
                ttsAudioPath: asset.filePath,
                ttsAssetId: asset.id,
                ttsDuration: voiceDuration,
                ttsTrimStart: 0,
              }
            : s
        ),
        updatedAt: Date.now(),
      });
    } catch (err: any) {
      alert("Gagal mengimpor voiceover: " + (err?.message || err));
    }
  };

  const handleAddMusicStrip = async () => {
    if (isTrackLocked(tracks, "a3")) {
      alert("Track A3 terkunci. Buka kunci track untuk mengganti musik.");
      return;
    }
    try {
      const result = await (window as any).api?.studioImportMedia?.("audio");
      if (!result) {
        alert("Fitur impor media tidak tersedia di lingkungan ini.");
        return;
      }
      if (result.canceled) return;
      const asset = result.asset;
      if (!asset?.filePath || asset.isValid === false) {
        alert("Berkas audio tidak valid: " + (asset?.validationError || "file tidak dapat dibaca."));
        return;
      }
      pushHistory({
        ...project,
        soundtrack: {
          prompt: asset.filename || "Musik impor",
          genreOrMood: project.soundtrack?.genreOrMood || "Imported",
          durationSeconds: Math.max(0.5, Number(asset.duration) || duration),
          audioUrl: asset.filePath,
          assetId: asset.id,
          status: "completed",
          updatedAt: Date.now(),
          volume: project.soundtrack?.volume ?? 0.35,
          excludedFromRender: false,
        },
        updatedAt: Date.now(),
      });
    } catch (err: any) {
      alert("Gagal mengimpor musik: " + (err?.message || err));
    }
  };

  const TRACK_ADD_TITLES: Record<string, string> = {
    v1: "Tambah klip video ke track V1",
    v2: "Tambah overlay (video/gambar) ke track V2",
    t1: "Tambah strip teks ke track T1",
    a1: "Tambah audio voiceover untuk shot terpilih",
    a2: "Tambah efek suara (SFX) ke track A2",
    a3: "Impor musik untuk track A3",
  };

  const handleTrackAdd = async (trackId: string) => {
    const extra = (project.extraTracks || []).find((track) => track.id === trackId);
    if (trackId === "v1") await handleAddManualShot();
    else if (trackId === "v2") await openMediaPicker("v2");
    else if (trackId === "t1") addTextOverlay();
    else if (trackId === "a1") await handleAddVoiceoverStrip();
    else if (trackId === "a2") await openMediaPicker("a2");
    else if (trackId === "a3") await handleAddMusicStrip();
    else if (extra?.type === "text") addTextOverlay(extra.id);
    else if (extra) await openMediaPicker(extra.id);
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-bg text-text-primary select-none font-sans">
      {/* Top Workspace Bar */}
      <div className="h-12 border-b border-border bg-surface px-4 flex items-center justify-between shrink-0 z-20">
        <div className="flex items-center gap-3 min-w-0">
          {onBackToCanvas && (
            <button
              onClick={onBackToCanvas}
              className="px-2.5 py-1 rounded-lg bg-surface border border-border text-text-muted hover:text-accent text-xs flex items-center gap-1.5 transition-colors shrink-0"
            >
              <span>← Ke Canvas Node</span>
            </button>
          )}
          <div className="h-4 w-[1px] bg-border shrink-0" />
          <div className="font-semibold text-sm flex items-center gap-2 min-w-0">
            <span className="text-text-muted shrink-0">Proyek:</span>
            <span className="text-text-primary font-bold truncate max-w-[260px]" title={project.title}>
              {project.title}
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-accent/10 border border-accent/30 text-accent shrink-0">
              {project.aspectRatio}
            </span>
            <span
              className="hidden xl:flex items-center gap-1 text-[10px] text-emerald-300/90 shrink-0"
              title="Perubahan timeline disimpan otomatis ke proyek aktif"
            >
              <CheckCircle2 size={11} />
              <span>
                {project.updatedAt
                  ? `Tersimpan ${new Date(project.updatedAt).toLocaleTimeString("id-ID", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}`
                  : "Tersimpan otomatis"}
              </span>
            </span>
          </div>
        </div>

        {/* Global Action Toolbar */}
        <div className="flex items-center gap-2 shrink-0">
          <label
            className="hidden md:flex items-center gap-1.5 h-8 px-2 rounded-lg bg-surface border border-border text-[11px] text-text-muted"
            title="Rasio video proyek"
          >
            <span className="shrink-0">Rasio</span>
            <select
              value={project.aspectRatio}
              onChange={(e) =>
                onUpdateProject({
                  ...project,
                  aspectRatio: e.target.value as StudioProject["aspectRatio"],
                  updatedAt: Date.now(),
                })
              }
              className="bg-transparent text-accent font-mono text-[11px] focus:outline-none cursor-pointer"
            >
              {["9:16", "16:9", "1:1"].map((ratio) => (
                <option key={ratio} value={ratio} className="bg-surface">
                  {ratio}
                </option>
              ))}
              {!["9:16", "16:9", "1:1"].includes(project.aspectRatio) && (
                <option value={project.aspectRatio} className="bg-surface">
                  {project.aspectRatio}
                </option>
              )}
            </select>
          </label>

          <div className="flex items-center bg-surface rounded-lg border border-border p-0.5 text-xs">
            <button
              onClick={handleUndo}
              disabled={!canUndo(historyState)}
              title="Undo (Ctrl+Z)"
              className="p-1.5 rounded text-text-secondary hover:text-text-primary disabled:opacity-30 disabled:hover:text-text-secondary"
            >
              <Undo2 size={13} />
            </button>
            <button
              onClick={handleRedo}
              disabled={!canRedo(historyState)}
              title="Redo (Ctrl+Y)"
              className="p-1.5 rounded text-text-secondary hover:text-text-primary disabled:opacity-30 disabled:hover:text-text-secondary"
            >
              <Redo2 size={13} />
            </button>
          </div>

          <button
            onClick={() => setIsExportOpen(true)}
            className="h-8 px-4 rounded-lg bg-accent text-accent-ink font-bold text-xs flex items-center gap-1.5 hover:brightness-110 shadow-[0_0_15px_rgba(212,175,55,0.3)] cursor-pointer transition-all"
          >
            <Download size={14} />
            <span>Export Master Video</span>
          </button>
        </div>
      </div>

      {/* Main Workspace: Media Library | Monitor + Inspector / Multitrack Timeline */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {libraryOpen ? (
          <>
            <MediaLibraryPanel
              items={mediaLibraryItems}
              activeId={activeMediaId}
              onSelectItem={selectMediaItem}
              onImportMedia={() => void handleAddManualShot()}
              onAddText={() => addTextOverlay()}
              onCollapse={() => setLibraryOpen(false)}
              width={libraryWidth}
            />
            <div
              onMouseDown={startLibraryResize}
              onDoubleClick={() => setLibraryWidth(264)}
              className="w-1 shrink-0 cursor-col-resize bg-border hover:bg-accent/60 transition-colors"
              title="Tarik untuk mengubah lebar Media Library • Double-click untuk reset"
            />
          </>
        ) : (
          <div className="w-10 shrink-0 bg-surface border-r border-border flex flex-col items-center gap-1.5 py-2">
            <button
              onClick={() => setLibraryOpen(true)}
              className="p-1.5 rounded-md text-text-muted hover:text-accent hover:bg-surface transition-colors cursor-pointer"
              title="Tampilkan Media Library"
              aria-label="Tampilkan Media Library"
            >
              <PanelLeftOpen size={15} />
            </button>
            <div className="w-5 h-[1px] bg-border" />
            <button
              onClick={() => void handleAddManualShot()}
              className="p-1.5 rounded-md text-text-muted hover:text-accent hover:bg-surface transition-colors cursor-pointer"
              title="Impor media"
            >
              <Plus size={15} />
            </button>
            <button
              onClick={() => addTextOverlay()}
              className="p-1.5 rounded-md text-text-muted hover:text-accent hover:bg-surface transition-colors cursor-pointer"
              title="Tambah teks"
            >
              <Type size={15} />
            </button>
          </div>
        )}

        <div className="flex-1 flex flex-col min-h-0 min-w-0">
        {/* TOP SECTION: Monitor & Inspector */}
        <div className="flex-1 flex min-h-0 border-b border-border">
          {/* Video Preview Monitor — always fits the app window */}
          <div
            ref={previewPaneRef}
            className="flex-1 min-w-0 min-h-0 bg-bg flex flex-col p-3 relative border-r border-border"
          >
            {/* Monitor Panel Header */}
            <div className="shrink-0 flex items-center justify-between gap-2 pb-2 mb-2 border-b border-surface">
              <div className="flex items-center gap-2 min-w-0 text-[11px] text-text-muted">
                <Film size={12} className="text-accent shrink-0" />
                <span className="font-semibold text-text-secondary shrink-0">Preview</span>
                <span className="px-1.5 py-0.5 rounded bg-surface border border-border font-mono text-[10px] shrink-0">
                  Fit
                </span>
                <button
                  onClick={() => setShowPreviewGrid((value) => !value)}
                  className={`p-1 rounded border transition-colors cursor-pointer ${showPreviewGrid ? "text-accent border-accent/60 bg-accent/10" : "text-text-muted border-border hover:text-text-primary"}`}
                  title="Tampilkan/sembunyikan grid rule-of-thirds"
                  aria-pressed={showPreviewGrid}
                >
                  <LayoutGrid size={11} />
                </button>
                <button
                  onClick={() => setShowSafeArea((value) => !value)}
                  className={`p-1 rounded border transition-colors cursor-pointer ${showSafeArea ? "text-accent border-accent/60 bg-accent/10" : "text-text-muted border-border hover:text-text-primary"}`}
                  title="Tampilkan/sembunyikan safe area"
                  aria-pressed={showSafeArea}
                >
                  <Eye size={11} />
                </button>
                <button
                  onClick={togglePreviewFullscreen}
                  className={`p-1 rounded border transition-colors cursor-pointer ${previewFullscreen ? "text-accent border-accent/60 bg-accent/10" : "text-text-muted border-border hover:text-text-primary"}`}
                  title={previewFullscreen ? "Keluar fullscreen (Esc)" : "Fullscreen preview"}
                  aria-pressed={previewFullscreen}
                >
                  <Maximize2 size={11} />
                </button>
                <button
                  onClick={() => setSnapshotRequest((value) => value + 1)}
                  className="p-1 rounded border border-border text-text-muted hover:text-accent hover:border-accent/60 transition-colors cursor-pointer"
                  title="Snapshot frame preview (salin ke clipboard)"
                >
                  <Camera size={11} />
                </button>
                <button
                  onClick={() => setProxyMode((value) => !value)}
                  className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors cursor-pointer ${
                    proxyMode
                      ? "bg-sky-500/15 border-sky-400/50 text-sky-300"
                      : "border-border text-text-muted hover:text-text-primary"
                  }`}
                  title="Mode Proxy: preview memakai salinan 540p; render master tetap memakai berkas asli"
                  aria-pressed={proxyMode}
                >
                  {proxyBusy ? "Proxy…" : "Proxy"}
                </button>
                {previewPerf && isPlaying && (
                  <span
                    className="px-1.5 py-0.5 rounded border border-border font-mono text-[10px] text-text-muted"
                    title="Rata-rata interval frame preview dan jumlah frame >34ms"
                  >
                    {previewPerf.avgMs.toFixed(0)}ms • {previewPerf.dropped} drop
                  </span>
                )}
                <button
                  onClick={() => void checkMediaHealth()}
                  disabled={mediaChecking}
                  className={`px-1.5 py-0.5 rounded border text-[10px] transition-colors cursor-pointer disabled:opacity-50 ${
                    mediaReport && mediaReport.missing.length > 0
                      ? "bg-red-500/15 border-red-400/50 text-red-300"
                      : "border-border text-text-muted hover:text-text-primary"
                  }`}
                  title={mediaNotice || "Periksa semua berkas media proyek"}
                >
                  {mediaChecking
                    ? "Media…"
                    : mediaReport
                    ? `Media ${mediaReport.present.length}/${mediaReport.total}`
                    : "Media"}
                </button>
                {project.renderState?.status === "outdated" && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 border border-amber-500/40 text-amber-300 shrink-0"
                    title={
                      renderContractCurrent === false
                        ? "Kontrak render (revisi timeline / prompt / media) berubah sejak master dibuat"
                        : "Timeline berubah sejak master dibuat"
                    }
                  >
                    Render outdated
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0 text-[10px] text-text-muted">
                {project.renderState?.masterVideoPath && (
                  <button
                    onClick={() => setShowMasterPreview((value) => !value)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors cursor-pointer ${
                      showMasterPreview
                        ? "bg-accent text-accent-ink border-accent"
                        : "bg-surface text-accent border-accent/40 hover:bg-accent/10"
                    }`}
                    title="Beralih antara preview timeline live dan master video hasil render"
                  >
                    {showMasterPreview ? "Timeline Preview" : "Master Video"}
                  </button>
                )}
                <span className="font-mono">{project.aspectRatio}</span>
                <span className="text-text-muted/60">•</span>
                <span>{project.renderState?.masterVideoPath ? "Master siap" : "Timeline Live"}</span>
              </div>
            </div>
            {/* Stage sizes itself against the available height (container units)
                so the frame keeps its aspect ratio at any window size. */}
            <div
              className="flex-1 min-h-0 min-w-0 w-full flex items-center justify-center overflow-hidden"
              style={{ containerType: "size" } as React.CSSProperties}
            >
            {/* Monitor Frame */}
            <div
              onMouseDown={startPreviewPan}
              onDoubleClick={resetPreviewView}
              title="Tarik untuk menggeser tampilan • Scroll untuk zoom • Double-click untuk reset"
              className="relative bg-black rounded-xl overflow-hidden shadow-2xl border border-border flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing"
              style={{
                width: `min(100%, calc(100cqh * ${aspectValue(project.aspectRatio)}))`,
                aspectRatio: String(aspectValue(project.aspectRatio)),
                transform: `translate(${previewView.x}px, ${previewView.y}px) scale(${previewView.scale})`,
              }}
            >
              {/* Continuous composited preview (V1 + V2) shared with export */}
              {showMasterPreview && project.renderState?.masterVideoPath ? (
                <video
                  key={`${project.id}_${project.renderState.masterVideoPath}`}
                  src={toMediaUrl(project.renderState.masterVideoPath)}
                  controls
                  autoPlay
                  playsInline
                  className="absolute inset-0 w-full h-full object-contain bg-black"
                />
              ) : (
                <PreviewCompositor
                  composition={previewComposition}
                  currentTime={currentTime}
                  isPlaying={isPlaying}
                  muted={isMuted}
                  v1Muted={Boolean(tracks.find((t) => t.id === "v1")?.isMuted)}
                  volume={volume}
                  onTimeUpdate={setCurrentTime}
                  onEnded={() => setIsPlaying(false)}
                  loopRange={loopEnabled && loopValid && inPoint !== null && outPoint !== null
                    ? { start: inPoint, end: outPoint }
                    : undefined}
                  selectedOverlayId={selectedOverlayId}
                  onSelectOverlay={(id) => {
                    setSelectedOverlayId(id);
                    setSelectedSfxId(null);
                    setBgmSelected(false);
                    setSelectedNarrationShotId(null);
                    setSelectedShotIds([]);
                  }}
                  onOverlayTransform={(id, patch) => updateOverlay(id, patch, "canvas")}
                  v1TransformEnabled={inspectorTab === "transform" && !selectedOverlayId}
                  v1TransformShotId={selectedShot?.id || null}
                  onV1Transform={(id, patch) => updateShotTransform(id, patch, "canvas")}
                  snapshotRequest={snapshotRequest}
                  onSnapshot={(dataUrl) => void handlePreviewSnapshot(dataUrl)}
                />
              )}

              {showPreviewGrid && (
                <div className="absolute inset-0 pointer-events-none z-20" aria-hidden>
                  <div className="absolute left-1/3 top-0 bottom-0 w-px bg-white/35" />
                  <div className="absolute left-2/3 top-0 bottom-0 w-px bg-white/35" />
                  <div className="absolute top-1/3 left-0 right-0 h-px bg-white/35" />
                  <div className="absolute top-2/3 left-0 right-0 h-px bg-white/35" />
                </div>
              )}
              {showSafeArea && (
                <div className="absolute inset-[5%] border border-white/70 pointer-events-none z-20" aria-hidden>
                  <div className="absolute inset-[7.4%] border border-dashed border-white/40" />
                </div>
              )}
              {snapshotNotice && (
                <div className="absolute bottom-3 left-3 px-2 py-1 rounded bg-black/85 text-[10px] text-emerald-300 border border-emerald-500/40 z-30">
                  {snapshotNotice}
                </div>
              )}

              {/* Timecode Top-Right Badge */}
              <div className="absolute top-3 right-3 px-2 py-1 rounded bg-black/80 backdrop-blur-sm text-[11px] font-mono text-accent border border-accent/30 shadow">
                {formatTime(currentTime)} / {formatTime(duration)}
              </div>

            </div>
            </div>

            {/* Transport Controls Bar */}
            <div className="w-full mt-2 flex items-center justify-between px-1 gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsPlaying(!isPlaying)}
                  className="w-8 h-8 rounded-full bg-accent text-accent-ink flex items-center justify-center font-bold hover:brightness-110 shadow-[0_0_12px_rgba(212,175,55,0.4)] transition-all cursor-pointer"
                  title="Play / Pause (Space)"
                >
                  {isPlaying ? <Pause size={14} className="fill-current" /> : <Play size={14} className="fill-current ml-0.5" />}
                </button>
                <button
                  onClick={() => setCurrentTime(0)}
                  className="w-7 h-7 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary flex items-center justify-center"
                  title="Kembali ke Awal"
                >
                  <RotateCcw size={12} />
                </button>
                <button
                  onClick={() => setCurrentTime((t) => Math.max(0, Number((t - 0.2).toFixed(2))))}
                  className="w-7 h-7 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary flex items-center justify-center"
                  title="Mundur 1 Frame (Arrow Left)"
                >
                  <ChevronLeft size={13} />
                </button>
                <button
                  onClick={() => setCurrentTime((t) => Math.min(duration, Number((t + 0.2).toFixed(2))))}
                  className="w-7 h-7 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary flex items-center justify-center"
                  title="Maju 1 Frame (Arrow Right)"
                >
                  <ChevronRight size={13} />
                </button>

                <span className="text-xs font-mono text-text-primary ml-2">
                  {formatTime(currentTime)} <span className="text-text-muted">/ {formatTime(duration)}</span>
                </span>
              </div>

              {/* Preview view transform (zoom / pan / reset) */}
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => nudgePreviewZoom(1 / 1.15)}
                  className="w-7 h-7 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary flex items-center justify-center"
                  title="Perkecil tampilan preview (Scroll ke bawah pada preview)"
                >
                  <ZoomOut size={12} />
                </button>
                <button
                  onClick={resetPreviewView}
                  className="px-2 h-7 rounded-lg bg-surface border border-border text-[10px] font-mono text-text-primary hover:text-accent cursor-pointer"
                  title="Reset zoom & posisi preview (double-click preview)"
                >
                  {Math.round(previewView.scale * 100)}%
                </button>
                <button
                  onClick={() => nudgePreviewZoom(1.15)}
                  className="w-7 h-7 rounded-lg bg-surface border border-border text-text-muted hover:text-text-primary flex items-center justify-center"
                  title="Perbesar tampilan preview (Scroll ke atas pada preview)"
                >
                  <ZoomIn size={12} />
                </button>
              </div>

              {/* Master Volume */}
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setIsMuted(!isMuted)}
                  className="text-text-muted hover:text-text-primary"
                  title={isMuted ? "Unmute" : "Mute"}
                >
                  {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
                </button>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={isMuted ? 0 : volume}
                  onChange={(e) => {
                    setVolume(Number(e.target.value));
                    setIsMuted(false);
                  }}
                  className="w-20 accent-accent cursor-pointer"
                />
              </div>
            </div>
          </div>

          {/* Right Panel — Contextual Inspector */}
          {inspectorOpen ? (
          <div
            ref={inspectorScrollRef}
            className="w-[340px] shrink-0 bg-surface p-3 flex flex-col justify-between overflow-y-auto"
          >
            <div className="space-y-4">
              <div className="border-b border-border pb-2.5">
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <span className="text-[10px] uppercase tracking-widest text-text-muted font-semibold flex items-center gap-1.5">
                    <Sliders size={12} className="text-accent" /> Inspector
                  </span>
                  <button
                    onClick={() => setInspectorOpen(false)}
                    className="p-1 rounded text-text-muted hover:text-accent hover:bg-surface transition-colors cursor-pointer"
                    title="Sembunyikan Inspector"
                    aria-label="Sembunyikan Inspector"
                  >
                    <PanelLeftClose size={14} />
                  </button>
                </div>
                <div className="flex items-center gap-0.5 overflow-x-auto pb-1">
                  {INSPECTOR_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => focusInspectorTab(tab.id)}
                      aria-selected={inspectorTab === tab.id}
                      className={`px-2 py-1 rounded-md text-[11px] whitespace-nowrap border transition-colors cursor-pointer ${
                        inspectorTab === tab.id
                          ? "bg-accent/15 text-accent border-accent/45"
                          : "text-text-muted border-transparent hover:text-text-primary hover:bg-surface"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
                {!inspectorTabHasContent[inspectorTab] && (
                  <div className="mt-2 p-2.5 rounded-lg bg-surface border border-border text-[11px] text-text-muted">
                    Tidak ada kontrol "{inspectorTabLabel}" untuk selection ini.
                  </div>
                )}
                <div className="flex items-center justify-between mt-1.5">
                <div className="font-semibold text-xs tracking-wider text-text-muted flex items-center gap-2">
                  <Sliders size={14} className="text-accent" />
                  <span>
                    {selectedNarrationShot
                      ? "VOICE INSPECTOR"
                      : bgmSelected
                      ? "BGM INSPECTOR"
                      : selectedOverlay
                      ? selectedOverlay.kind === "text"
                        ? "TEXT INSPECTOR"
                        : "OVERLAY INSPECTOR"
                      : selectedSfx
                      ? "SFX INSPECTOR"
                      : "CLIP INSPECTOR"}
                  </span>
                </div>
                                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-surface border border-border text-accent">
                  {selectedNarrationShot
                    ? "Voice A1"
                    : bgmSelected
                    ? "BGM A3"
                    : selectedOverlay
                    ? selectedOverlay.kind === "text"
                      ? "Teks T1"
                      : "Overlay V2"
                    : selectedSfx
                    ? "SFX A2"
                    : `Shot #${selectedShot?.shotNumber}`}
                </span>
                </div>
              </div>

              {clipInspectorVisible && (
                <>
              {/* Shot Details Box */}
              <div
                className={`p-3 bg-surface rounded-xl border border-border space-y-2.5 text-xs ${
                  inspectorTab === "clip" || inspectorTab === "transition" ? "" : "hidden"
                }`}
              >
                <div className={inspectorTabClass("clip") + " space-y-2.5"}>
                <div>
                  <span className="text-text-muted text-[11px]">Visual Prompt:</span>
                  <div className="text-text-primary font-medium mt-0.5 leading-relaxed">{selectedShot?.visualPrompt}</div>
                </div>
                <div>
                  <span className="text-text-muted text-[11px]">Durasi Shot:</span>
                  <div className="flex items-center gap-2 mt-1">
                    <input
                      type="number"
                      min={1}
                      max={30}
                      step={0.5}
                      value={selectedShot?.durationSeconds || 4}
                      disabled={v1Locked}
                      title={v1Locked ? "Track V1 terkunci. Buka kunci untuk mengubah durasi." : undefined}
                      onChange={(e) => {
                        if (!requireV1Unlocked("Track V1 terkunci. Buka kunci track untuk mengubah durasi.")) return;
                        const val = Math.max(1, Math.min(30, Number(e.target.value)));
                        const updated = project.shots.map((s) =>
                          s.id === selectedShot?.id ? { ...s, durationSeconds: val } : s
                        );
                        pushHistory({ ...project, shots: updated });
                      }}
                      className="w-20 px-2 py-1 rounded bg-bg border border-border text-xs font-mono text-accent disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                    <span className="text-text-muted text-xs">detik</span>
                    {v1Locked && (
                      <span className="text-[10px] text-warning flex items-center gap-1">
                        <Lock size={10} /> Terkunci
                      </span>
                    )}
                  </div>
                </div>
                </div>

                <div className={inspectorTabClass("transition") + " space-y-2"}>
                <div data-inspector-region="transition" className="text-[10px] uppercase tracking-wider text-text-muted">
                  Transisi
                </div>
                {(["in", "out"] as const).map((edge) => {
                  const current = selectedShot ? transitionEdgeFor(selectedShot, edge) : normalizeTransition(null);
                  return (
                    <div key={edge} className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted mb-1">
                          {edge === "in" ? "Transisi Masuk" : "Transisi Keluar"}
                        </div>
                        <select
                          value={current.type}
                          disabled={v1Locked || !selectedShot}
                          data-transition-select={edge}
                          onChange={(e) =>
                            selectedShot &&
                            applyTransitionToShot(selectedShot.id, edge, e.target.value as ClipTransitionType)
                          }
                          className="w-full h-7 px-2 rounded bg-bg border border-border text-[11px] text-accent disabled:opacity-40"
                        >
                          {TRANSITION_OPTIONS.map((option) => (
                            <option key={option.type} value={option.type}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted mb-1">Durasi (s)</div>
                        <input
                          type="number"
                          min={0.1}
                          max={2}
                          step={0.1}
                          disabled={v1Locked || !selectedShot || current.type === "cut"}
                          value={current.type === "cut" ? TRANSITION_DEFAULT_SECONDS : current.durationSeconds}
                          onChange={(e) =>
                            selectedShot &&
                            applyTransitionToShot(selectedShot.id, edge, current.type, Number(e.target.value))
                          }
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-accent disabled:opacity-40"
                        />
                      </div>
                    </div>
                  );
                })}
                </div>

                {/* Media Replacement & File Status */}
                <div className={`pt-2 border-t border-border flex items-center justify-between gap-2 ${inspectorTabClass("clip")}`}>
                  <div className="flex flex-col min-w-0">
                    <span className="text-[10px] text-text-muted">Berkas Media:</span>
                    <span
                      className="text-[11px] font-mono text-text-secondary truncate max-w-[150px]"
                      title={selectedShot?.videoUrl || "Belum ada file video"}
                    >
                      {selectedShot?.videoUrl ? selectedShot.videoUrl.split(/[\\/]/).pop() : "Belum diimpor"}
                    </span>
                  </div>
                  <button
                    onClick={() => selectedShot?.id && handleReplaceFootage(selectedShot.id)}
                    disabled={v1Locked}
                    className="px-2.5 py-1 rounded bg-accent/15 hover:bg-accent/25 text-accent border border-accent/40 text-xs font-semibold flex items-center gap-1 transition-all disabled:opacity-40 shrink-0"
                    title="Pilih berkas video baru untuk menggantikan footage shot ini"
                  >
                    <RefreshCw size={12} />
                    <span>Ganti Media</span>
                  </button>
                </div>

                {/* Media health: every project file, not just this shot, so a
                    missing BGM/SFX is visible before a render fails. */}
                <div className={`pt-2 border-t border-border space-y-1.5 ${inspectorTabClass("clip")}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] uppercase tracking-wider text-text-muted">Kesehatan Media</span>
                    <button
                      onClick={() => void checkMediaHealth()}
                      disabled={mediaChecking}
                      className="text-[10px] text-accent hover:underline disabled:opacity-40"
                    >
                      {mediaChecking ? "Memeriksa..." : "Periksa"}
                    </button>
                  </div>
                  {mediaNotice && <div className="text-[10px] text-text-muted leading-relaxed">{mediaNotice}</div>}
                  {mediaReport && mediaReport.missing.length > 0 && (
                    <div className="space-y-1 max-h-32 overflow-y-auto">
                      {mediaReport.missing.map((entry) => (
                        <div key={entry.id} className="flex items-center gap-1.5 text-[10px]">
                          <span className="flex-1 truncate text-red-300" title={entry.path}>
                            {entry.label}
                          </span>
                          <button
                            onClick={() => void relinkMedia(entry)}
                            className="shrink-0 px-1.5 py-0.5 rounded border border-accent/40 text-accent hover:bg-accent/10"
                          >
                            Relink
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {mediaReport && mediaReport.missing.length === 0 && (
                    <div className="text-[10px] text-emerald-300">
                      {mediaReport.present.length} berkas ditemukan.
                    </div>
                  )}
                </div>
              </div>
                </>
              )}

              {/* A1 narration inspector — independent from its V1 shot */}
              {selectedNarrationShot && inspectorTab === "audio" && (() => {
                const shot = selectedNarrationShot;
                const patchShot = (patch: Partial<ShotItem>) =>
                  pushHistory({
                    ...project,
                    shots: project.shots.map((s) => (s.id === shot.id ? { ...s, ...patch } : s)),
                    updatedAt: Date.now(),
                  });
                const sourceDuration = num(shot.ttsDuration, num(shot.durationSeconds, 1));
                const trimStart = num(shot.narrationTrimStart, num(shot.ttsTrimStart, 0));
                const durationValue = num(shot.narrationDuration, num(shot.ttsDuration, num(shot.durationSeconds, 1)));
                return (
                  <div className="p-3 bg-surface rounded-xl border border-emerald-500/30 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-emerald-300 truncate">
                        Voice A1 • Shot #{shot.shotNumber}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => handleUngroupVoiceover(shot.id)}
                          className="text-[11px] text-text-muted hover:text-emerald-300"
                          title="Lepas voiceover dari klip V1 menjadi SFX mandiri di A2"
                        >
                          Unlink
                        </button>
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] text-text-muted">Track / Lane</div>
                      <select
                        value="a1"
                        onChange={(e) => {
                          if (e.target.value !== "a1") handleUngroupVoiceover(shot.id, e.target.value);
                        }}
                        className="w-full h-7 px-1.5 rounded bg-bg border border-border text-[11px] text-emerald-300"
                        title="Pilih lane lain untuk memindahkan narasi menjadi klip voice bebas di lane itu"
                      >
                        <option value="a1">A1 • Voiceover (default)</option>
                        {audioLaneOptions
                          .filter((lane) => !["a1", "a2", "a3"].includes(lane.id))
                          .map((lane) => (
                            <option key={lane.id} value={lane.id}>
                              {lane.name}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div className="text-[11px] text-text-muted">Teks Narasi</div>
                    <textarea
                      value={shot.narration || ""}
                      onChange={(e) => patchShot({ narration: e.target.value })}
                      rows={3}
                      className="w-full px-2 py-1.5 rounded bg-bg border border-border text-text-primary text-xs resize-y"
                      placeholder="Teks voiceover…"
                    />

                    <div className="flex items-center justify-between text-[10px] text-text-muted gap-2">
                      <span className="truncate" title={shot.ttsAudioPath || "Belum ada berkas audio"}>
                        {shot.ttsAudioPath ? shot.ttsAudioPath.split(/[\\/]/).pop() : "Belum ada berkas audio"}
                      </span>
                      <span className="font-mono text-emerald-300 shrink-0">{sourceDuration.toFixed(2)}s source</span>
                    </div>

                    <div className="text-[11px] text-text-muted">
                      Gain ({((shot.narrationGain ?? 1) * 100).toFixed(0)}%)
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2}
                      step={0.01}
                      value={shot.narrationGain ?? 1}
                      onChange={(e) => patchShot({ narrationGain: Number(e.target.value) })}
                      className="w-full accent-emerald-400 cursor-pointer"
                    />

                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted">Offset (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          value={num(shot.narrationStartOffset, 0)}
                          onChange={(e) => patchShot({ narrationStartOffset: Number(e.target.value) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Durasi (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          min={0.3}
                          value={durationValue}
                          onChange={(e) => patchShot({ narrationDuration: Math.max(0.3, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Trim (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          max={Math.max(0, sourceDuration - 0.3)}
                          value={trimStart}
                          onChange={(e) =>
                            patchShot({
                              narrationTrimStart: Math.max(0, Math.min(sourceDuration - 0.3, Number(e.target.value))),
                            })
                          }
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted">Fade In (s)</div>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={num(shot.narrationFadeIn, num(project.voiceover?.fadeIn, 0))}
                          onChange={(e) => patchShot({ narrationFadeIn: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Fade Out (s)</div>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={num(shot.narrationFadeOut, num(project.voiceover?.fadeOut, 0))}
                          onChange={(e) => patchShot({ narrationFadeOut: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        />
                      </div>
                    </div>

                    <button
                      onClick={() =>
                        patchShot({
                          narrationStartOffset: 0,
                          narrationDuration: undefined,
                          narrationTrimStart: 0,
                          narrationGain: 1,
                          narrationFadeIn: undefined,
                          narrationFadeOut: undefined,
                        })
                      }
                      className="w-full h-7 rounded border border-emerald-500/40 bg-emerald-500/10 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                    >
                      Reset Penempatan Audio
                    </button>
                  </div>
                );
              })()}

              {/* A3 BGM inspector */}
              {bgmSelected && inspectorTab === "audio" && soundtrackIsActive && project.soundtrack?.audioUrl && (
                <div className="p-3 bg-surface rounded-xl border border-purple-500/30 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-purple-300 truncate">
                      BGM • {project.soundtrack.genreOrMood || "Musik"}
                    </span>
                    <button
                      onClick={() =>
                        pushHistory({
                          ...project,
                          soundtrack: {
                            ...project.soundtrack,
                            excludedFromRender: !project.soundtrack.excludedFromRender,
                          },
                        })
                      }
                      className={`flex items-center gap-1 text-[11px] ${project.soundtrack.excludedFromRender ? "text-danger" : "text-text-muted hover:text-text-primary"}`}
                      title={project.soundtrack.excludedFromRender ? "Aktifkan BGM" : "Nonaktifkan BGM"}
                    >
                      {project.soundtrack.excludedFromRender ? <EyeOff size={12} /> : <Eye size={12} />}
                      <span>{project.soundtrack.excludedFromRender ? "Nonaktif" : "Aktif"}</span>
                    </button>
                  </div>
                  <div>
                    <div className="text-[11px] text-text-muted">Track / Lane</div>
                    <select
                      value={project.soundtrack.trackId || "a3"}
                      onChange={(e) =>
                        pushHistory({
                          ...project,
                          soundtrack: {
                            ...project.soundtrack,
                            trackId: e.target.value === "a3" ? undefined : e.target.value,
                          },
                        })
                      }
                      className="w-full h-7 px-1.5 rounded bg-bg border border-border text-[11px] text-purple-300"
                    >
                      {audioLaneOptions.map((lane) => (
                        <option key={lane.id} value={lane.id}>
                          {lane.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-[11px] text-text-muted">Volume ({(project.soundtrack.volume * 100).toFixed(0)}%)</div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={project.soundtrack.volume}
                    onChange={(e) =>
                      pushHistory({ ...project, soundtrack: { ...project.soundtrack, volume: Number(e.target.value) } })
                    }
                    className="w-full accent-purple-400 cursor-pointer"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Mulai (s)</div>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        value={project.soundtrack.startTime ?? 0}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, startTime: Math.max(0, Number(e.target.value)) },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Durasi (s)</div>
                      <input
                        type="number"
                        step={0.1}
                        min={0.3}
                        value={project.soundtrack.duration ?? duration}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, duration: Math.max(0.3, Number(e.target.value)) },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Trim (s)</div>
                      <input
                        type="number"
                        step={0.1}
                        min={0}
                        value={project.soundtrack.trimStart ?? 0}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, trimStart: Math.max(0, Number(e.target.value)) },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Fade In (s)</div>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={project.soundtrack.fadeIn ?? 0.75}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, fadeIn: Math.max(0, Number(e.target.value)) },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                      />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Fade Out (s)</div>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={project.soundtrack.fadeOut ?? 0.75}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, fadeOut: Math.max(0, Number(e.target.value)) },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                      />
                    </div>
                  </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex items-center gap-1.5 h-7 px-2 rounded bg-bg border border-border text-[11px] text-purple-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={project.soundtrack.duck !== false}
                          onChange={(e) =>
                            pushHistory({
                              ...project,
                              soundtrack: { ...project.soundtrack, duck: e.target.checked },
                            })
                          }
                          className="accent-purple-400"
                        />
                        <span>Duck saat narasi</span>
                      </label>
                      <button
                        onClick={() => void replaceBgmAudio("soundtrack")}
                        className="h-7 rounded border border-purple-500/40 bg-purple-500/10 text-[11px] text-purple-300 hover:bg-purple-500/20"
                        title="Ganti file audio BGM dengan berkas impor"
                      >
                        Ganti File…
                      </button>
                    </div>
                  <button
                    onClick={() =>
                      pushHistory({
                        ...project,
                        soundtrack: {
                          ...project.soundtrack,
                          startTime: 0,
                          duration: undefined,
                          trimStart: 0,
                        },
                      })
                    }
                    className="w-full h-7 rounded border border-purple-500/40 bg-purple-500/10 text-[11px] text-purple-300 hover:bg-purple-500/20"
                  >
                    Reset Penempatan BGM
                  </button>
                  <div className="pt-2 border-t border-border space-y-2">
                    <div>
                      <div className="text-[11px] text-text-muted mb-1">Prompt Musik</div>
                      <input
                        value={project.soundtrack.prompt || ""}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: { ...project.soundtrack, prompt: e.target.value },
                          })
                        }
                        placeholder="mis. cinematic tension, slow strings"
                        className="w-full h-7 px-2 rounded bg-bg border border-border text-[11px] text-purple-300"
                      />
                    </div>
                    <button
                      onClick={() => regenerateBgmTrack("soundtrack")}
                      disabled={bgmRegenerating}
                      className="w-full h-8 px-3 rounded-lg bg-surface border border-accent/40 text-accent font-semibold text-xs flex items-center justify-center gap-2 hover:bg-accent/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      title="Buat ulang audio BGM lewat Google Flow Music"
                    >
                      <RefreshCw size={12} className={bgmRegenerating ? "animate-spin" : ""} />
                      <span>{bgmRegenerating ? "Membuat ulang BGM..." : "Regenerate BGM"}</span>
                    </button>
                    {bgmRegenError && (
                      <div className="text-[10px] text-danger leading-relaxed">{bgmRegenError}</div>
                    )}
                  </div>
                </div>
              )}

              {/* Music cue inspector: lane, trim, fades and split for cues that
                  were auto-scored or produced by splitting the bed. */}
              {bgmSelected && inspectorTab === "audio" && selectedCueId && (() => {
                const cue = (project.musicCues || []).find((candidate) => candidate.id === selectedCueId);
                if (!cue) return null;
                const patchCue = (patch: Partial<MusicCue>) =>
                  pushHistory({
                    ...project,
                    musicCues: (project.musicCues || []).map((candidate) =>
                      candidate.id === cue.id ? { ...candidate, ...patch, updatedAt: Date.now() } : candidate
                    ),
                    updatedAt: Date.now(),
                  });
                const deleteCue = () => {
                  pushHistory({
                    ...project,
                    musicCues: (project.musicCues || []).filter((candidate) => candidate.id !== cue.id),
                    updatedAt: Date.now(),
                  });
                  setSelectedCueId(null);
                  setBgmSelected(false);
                };
                return (
                  <div className="p-3 bg-surface rounded-xl border border-purple-500/30 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-purple-300 truncate">Musik • {cue.mood}</span>
                      <button onClick={deleteCue} className="text-danger text-[11px] hover:underline">
                        Hapus
                      </button>
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Track / Lane</div>
                      <select
                        value={cue.trackId || "a3"}
                        onChange={(e) =>
                          patchCue({ trackId: e.target.value === "a3" ? undefined : e.target.value })
                        }
                        className="w-full h-7 px-1.5 rounded bg-bg border border-border text-[11px] text-purple-300"
                      >
                        {audioLaneOptions.map((lane) => (
                          <option key={lane.id} value={lane.id}>
                            {lane.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted">Mulai (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          value={num(cue.startTime, 0)}
                          onChange={(e) => patchCue({ startTime: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Durasi (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          min={0.3}
                          value={num(cue.duration, duration)}
                          onChange={(e) => patchCue({ duration: Math.max(0.3, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted">Trim (s)</div>
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          value={num(cue.trimStart, 0)}
                          onChange={(e) => patchCue({ trimStart: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Fade In (s)</div>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={num(cue.fadeIn, 0)}
                          onChange={(e) => patchCue({ fadeIn: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Fade Out (s)</div>
                        <input
                          type="number"
                          step={0.05}
                          min={0}
                          value={num(cue.fadeOut, 0)}
                          onChange={(e) => patchCue({ fadeOut: Math.max(0, Number(e.target.value)) })}
                          className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        />
                      </div>
                    </div>
                    <div className="text-[11px] text-text-muted">
                      Volume ({((num(cue.volume, 0.35)) * 100).toFixed(0)}%)
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={num(cue.volume, 0.35)}
                      onChange={(e) => patchCue({ volume: Number(e.target.value) })}
                      className="w-full accent-purple-400 cursor-pointer"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <label className="flex items-center gap-1.5 h-7 px-2 rounded bg-bg border border-border text-[11px] text-purple-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cue.duck !== false}
                          onChange={(e) => patchCue({ duck: e.target.checked })}
                          className="accent-purple-400"
                        />
                        <span>Duck saat narasi</span>
                      </label>
                      <button
                        onClick={() => void replaceBgmAudio(cue.id)}
                        className="h-7 rounded border border-purple-500/40 bg-purple-500/10 text-[11px] text-purple-300 hover:bg-purple-500/20"
                        title="Ganti file audio cue ini dengan berkas impor"
                      >
                        Ganti File…
                      </button>
                    </div>
                    <button
                      onClick={handleSplitAtPlayhead}
                      className="w-full h-7 rounded border border-purple-500/40 bg-purple-500/10 text-[11px] text-purple-300 hover:bg-purple-500/20"
                      title="Split cue ini pada playhead (S)"
                    >
                      Split di Playhead
                    </button>
                    <div className="pt-2 border-t border-border space-y-2">
                      <div>
                        <div className="text-[11px] text-text-muted mb-1">Mood / Genre</div>
                        <input
                          value={cue.mood || ""}
                          onChange={(e) => patchCue({ mood: e.target.value })}
                          placeholder="mis. tense, epic, calm"
                          className="w-full h-7 px-2 rounded bg-bg border border-border text-[11px] text-purple-300"
                        />
                      </div>
                      <button
                        onClick={() => regenerateBgmTrack(cue.id, cue.mood)}
                        disabled={bgmRegenerating}
                        className="w-full h-8 px-3 rounded-lg bg-surface border border-accent/40 text-accent font-semibold text-xs flex items-center justify-center gap-2 hover:bg-accent/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                        title="Buat ulang audio BGM cue ini lewat Google Flow Music"
                      >
                        <RefreshCw size={12} className={bgmRegenerating ? "animate-spin" : ""} />
                        <span>{bgmRegenerating ? "Membuat ulang BGM..." : "Regenerate BGM"}</span>
                      </button>
                      {bgmRegenError && (
                        <div className="text-[10px] text-danger leading-relaxed">{bgmRegenError}</div>
                      )}
                      {cue.status === "failed" && cue.error && cue.error !== bgmRegenError && (
                        <div className="text-[10px] text-danger leading-relaxed">{cue.error}</div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* V2 overlay inspector */}
              {selectedOverlay && (inspectorTab === "effects" || inspectorTab === "transform") && (
                <div className="p-3 bg-surface rounded-xl border border-sky-500/30 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sky-300">
                      {selectedOverlay.kind === "text" ? "Teks (T1)" : "Overlay V2"}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => updateOverlay(selectedOverlay.id, { enabled: !(selectedOverlay.enabled !== false) })}
                        className={`flex items-center gap-1 text-[11px] ${selectedOverlay.enabled === false ? "text-danger" : "text-text-muted hover:text-text-primary"}`}
                        title={selectedOverlay.enabled === false ? "Tampilkan klip ini" : "Sembunyikan klip ini"}
                      >
                        {selectedOverlay.enabled === false ? <EyeOff size={12} /> : <Eye size={12} />}
                        <span>{selectedOverlay.enabled === false ? "Tersembunyi" : "Tampil"}</span>
                      </button>
                      <button onClick={() => deleteOverlay(selectedOverlay.id)} className="text-danger text-[11px] hover:underline">
                        Hapus
                      </button>
                    </div>
                  </div>
                  <div className={inspectorTabClass("effects") + " space-y-2.5"}>
                  <div data-inspector-region="effects" className="text-[10px] uppercase tracking-wider text-text-muted">
                    Teks & Efek
                  </div>
                  {selectedOverlay.kind === "text" && (() => {
                    const st = normalizeTextStyle(selectedOverlay.textStyle);
                    const patchStyle = (next: Partial<typeof st>) =>
                      updateOverlay(selectedOverlay.id, { textStyle: { ...st, ...next } });
                    return (
                      <>
                        <input
                          ref={textInputRef}
                          value={selectedOverlay.text || ""}
                          onChange={(e) => updateOverlay(selectedOverlay.id, { text: e.target.value })}
                          className="w-full h-8 px-2 rounded bg-bg border border-border text-text-primary text-xs"
                          placeholder="Teks overlay"
                        />

                        <div className="flex items-center justify-between text-[11px] text-text-muted">
                          <span>Ukuran Teks ({(st.fontScale * 100).toFixed(1)}%)</span>
                        </div>
                        <input
                          type="range"
                          min={0.02}
                          max={0.14}
                          step={0.001}
                          value={st.fontScale}
                          onChange={(e) => patchStyle({ fontScale: Number(e.target.value) })}
                          className="w-full accent-sky-400 cursor-pointer"
                        />

                        <div className="grid grid-cols-2 gap-2 items-end">
                          <div>
                            <div className="text-[11px] text-text-muted mb-1">Warna Teks</div>
                            <input
                              type="color"
                              value={st.color}
                              onChange={(e) => patchStyle({ color: e.target.value })}
                              className="w-full h-7 rounded bg-bg border border-border cursor-pointer"
                            />
                          </div>
                          <div>
                            <div className="text-[11px] text-text-muted mb-1">Warna Outline</div>
                            <input
                              type="color"
                              value={st.outlineColor}
                              onChange={(e) => patchStyle({ outlineColor: e.target.value })}
                              className="w-full h-7 rounded bg-bg border border-border cursor-pointer"
                            />
                          </div>
                        </div>

                        <div className="text-[11px] text-text-muted">
                          Ketebalan Outline ({st.outlineWidth.toFixed(1)}px)
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={8}
                          step={0.5}
                          value={st.outlineWidth}
                          onChange={(e) => patchStyle({ outlineWidth: Number(e.target.value) })}
                          className="w-full accent-sky-400 cursor-pointer"
                        />

                        <div className="text-[11px] text-text-muted">Perataan</div>
                        <div className="grid grid-cols-3 gap-1">
                          {(["left", "center", "right"] as const).map((align) => (
                            <button
                              key={align}
                              onClick={() => patchStyle({ align })}
                              className={`h-6 rounded border text-[10px] capitalize ${
                                st.align === align
                                  ? "bg-sky-500/25 border-sky-400 text-sky-200"
                                  : "bg-bg border-border text-text-muted hover:text-text-primary"
                              }`}
                            >
                              {align === "left" ? "Kiri" : align === "center" ? "Tengah" : "Kanan"}
                            </button>
                          ))}
                        </div>

                        <div className="text-[11px] text-text-muted">Ketebalan Teks</div>
                        <div className="grid grid-cols-2 gap-1">
                          {([
                            { value: true, label: "Tebal" },
                            { value: false, label: "Normal" },
                          ] as const).map((option) => (
                            <button
                              key={option.label}
                              onClick={() => patchStyle({ bold: option.value })}
                              className={`h-6 rounded border text-[10px] ${
                                (st.bold !== false) === option.value
                                  ? "bg-sky-500/25 border-sky-400 text-sky-200"
                                  : "bg-bg border-border text-text-muted hover:text-text-primary"
                              }`}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-text-muted">
                          <span>Latar Teks ({(st.backgroundOpacity * 100).toFixed(0)}%)</span>
                          <input
                            type="color"
                            value={st.background}
                            onChange={(e) => patchStyle({ background: e.target.value })}
                            className="w-10 h-6 rounded bg-bg border border-border cursor-pointer"
                          />
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={st.backgroundOpacity}
                          onChange={(e) => patchStyle({ backgroundOpacity: Number(e.target.value) })}
                          className="w-full accent-sky-400 cursor-pointer"
                        />
                      </>
                    );
                  })()}
                  </div>
                  <div className={inspectorTabClass("transform") + " space-y-2.5"}>
                  <div data-inspector-region="transform" className="text-[10px] uppercase tracking-wider text-text-muted">
                    Transform
                  </div>
                  <div className="text-[11px] text-text-muted">Opasitas</div>
                  <input type="range" min={0} max={1} step={0.01} value={selectedOverlay.opacity}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { opacity: Number(e.target.value) }, "opacity")}
                    className="w-full accent-sky-400 cursor-pointer" />
                  <div className="text-[11px] text-text-muted">Skala</div>
                  <input type="range" min={0.05} max={2} step={0.01} value={selectedOverlay.scale}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { scale: Number(e.target.value) }, "scale")}
                    className="w-full accent-sky-400 cursor-pointer" />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Posisi X</div>
                      <input type="range" min={-0.45} max={0.45} step={0.01} value={selectedOverlay.x}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { x: Number(e.target.value) }, "x")}
                        className="w-full accent-sky-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Posisi Y</div>
                      <input type="range" min={-0.45} max={0.45} step={0.01} value={selectedOverlay.y}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { y: Number(e.target.value) }, "y")}
                        className="w-full accent-sky-400 cursor-pointer" />
                    </div>
                  </div>
                  <div className="text-[11px] text-text-muted">Rotasi ({selectedOverlay.rotation}°)</div>
                  <input type="range" min={-180} max={180} step={1} value={selectedOverlay.rotation}
                    onChange={(e) => updateOverlay(selectedOverlay.id, { rotation: Number(e.target.value) }, "rotation")}
                    className="w-full accent-sky-400 cursor-pointer" />
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Mulai (s)</div>
                      <input type="number" step={0.1} min={0} max={Math.max(0, duration - 0.5)} value={selectedOverlay.startTime}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { startTime: Math.max(0, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-sky-300" />
                    </div>
                    {/* Timing is part of Transform so the tab owns every positional control. */}
                    <div>
                      <div className="text-[11px] text-text-muted">Durasi (s)</div>
                      <input type="number" step={0.1} min={0.5} value={selectedOverlay.duration}
                        onChange={(e) => updateOverlay(selectedOverlay.id, { duration: Math.max(0.5, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-sky-300" />
                    </div>
                  </div>
                  </div>
                </div>
              )}

              {/* V1 picture transform. Kept in the same inspector tab as V2 so a
                  video strip no longer opens an empty Transform section. */}
              {!selectedOverlay && selectedShot && inspectorTab === "transform" && (() => {
                const tf = {
                  x: 0,
                  y: 0,
                  scale: 1,
                  rotation: 0,
                  opacity: 1,
                  ...selectedShot.transform,
                };
                return (
                  <div className="p-3 bg-surface rounded-xl border border-accent/30 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-accent">
                        Transform V1 • Shot #{selectedShot.shotNumber}
                      </span>
                      <button
                        onClick={() =>
                          updateShotTransform(selectedShot.id, {
                            x: 0,
                            y: 0,
                            scale: 1,
                            rotation: 0,
                            opacity: 1,
                          })
                        }
                        disabled={v1Locked}
                        className="text-[10px] text-text-muted hover:text-text-primary disabled:opacity-40"
                        title="Kembalikan transform shot ini ke nilai awal"
                      >
                        Reset
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setTransformClipboard(tf)}
                        className="flex-1 h-6 rounded border border-border text-[10px] text-text-secondary hover:text-accent hover:border-accent/50"
                        title="Salin transform shot ini"
                      >
                        Copy
                      </button>
                      <button
                        onClick={() => transformClipboard && updateShotTransform(selectedShot.id, transformClipboard)}
                        disabled={!transformClipboard || v1Locked}
                        className="flex-1 h-6 rounded border border-border text-[10px] text-text-secondary hover:text-accent hover:border-accent/50 disabled:opacity-35"
                        title="Tempel transform yang disalin ke shot ini"
                      >
                        Paste
                      </button>
                    </div>
                    <div className="text-[11px] text-text-muted">Opasitas ({(tf.opacity * 100).toFixed(0)}%)</div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={tf.opacity}
                      disabled={v1Locked}
                      onChange={(e) => updateShotTransform(selectedShot.id, { opacity: Number(e.target.value) }, "opacity")}
                      className="w-full accent-accent cursor-pointer disabled:opacity-40"
                    />
                    <div className="text-[11px] text-text-muted">Skala ({tf.scale.toFixed(2)}×)</div>
                    <input
                      type="range"
                      min={0.05}
                      max={2}
                      step={0.01}
                      value={tf.scale}
                      disabled={v1Locked}
                      onChange={(e) => updateShotTransform(selectedShot.id, { scale: Number(e.target.value) }, "scale")}
                      className="w-full accent-accent cursor-pointer disabled:opacity-40"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="text-[11px] text-text-muted">Posisi X ({(tf.x * 100).toFixed(0)}%)</div>
                        <input
                          type="range"
                          min={-0.45}
                          max={0.45}
                          step={0.01}
                          value={tf.x}
                          disabled={v1Locked}
                          onChange={(e) => updateShotTransform(selectedShot.id, { x: Number(e.target.value) }, "x")}
                          className="w-full accent-accent cursor-pointer disabled:opacity-40"
                        />
                      </div>
                      <div>
                        <div className="text-[11px] text-text-muted">Posisi Y ({(tf.y * 100).toFixed(0)}%)</div>
                        <input
                          type="range"
                          min={-0.45}
                          max={0.45}
                          step={0.01}
                          value={tf.y}
                          disabled={v1Locked}
                          onChange={(e) => updateShotTransform(selectedShot.id, { y: Number(e.target.value) }, "y")}
                          className="w-full accent-accent cursor-pointer disabled:opacity-40"
                        />
                      </div>
                    </div>
                    <div className="text-[11px] text-text-muted">Rotasi ({Math.round(tf.rotation)}°)</div>
                    <input
                      type="range"
                      min={-180}
                      max={180}
                      step={1}
                      value={tf.rotation}
                      disabled={v1Locked}
                      onChange={(e) => updateShotTransform(selectedShot.id, { rotation: Number(e.target.value) }, "rotation")}
                      className="w-full accent-accent cursor-pointer disabled:opacity-40"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      {([
                        ["X", "x", -1, 1, 0.01],
                        ["Y", "y", -1, 1, 0.01],
                        ["Skala", "scale", 0.02, 2, 0.01],
                        ["Rotasi", "rotation", -180, 180, 1],
                        ["Opasitas", "opacity", 0, 1, 0.01],
                      ] as const).map(([label, key, min, max, step]) => (
                        <label key={key} className="block">
                          <span className="text-[9px] text-text-muted">{label}</span>
                          <input
                            type="number"
                            min={min}
                            max={max}
                            step={step}
                            value={Number(tf[key].toFixed(3))}
                            disabled={v1Locked}
                            onChange={(e) => {
                              const value = Number(e.target.value);
                              if (!Number.isFinite(value)) return;
                              updateShotTransform(selectedShot.id, {
                                [key]: Math.max(min, Math.min(max, value)),
                              });
                            }}
                            className="w-full h-6 px-1.5 rounded bg-bg border border-border font-mono text-[10px] text-accent disabled:opacity-40"
                          />
                        </label>
                      ))}
                    </div>
                    <div className="text-[10px] text-text-muted leading-relaxed">
                      Transform ini dipakai oleh preview, snapshot, dan render master. Saat tab
                      Transform aktif, tarik langsung di monitor untuk menggeser; handle kanan bawah
                      untuk skala.
                    </div>
                  </div>
                );
              })()}

              {/* A2 SFX inspector */}
              {selectedSfx && inspectorTab === "audio" && (
                <div className="p-3 bg-surface rounded-xl border border-amber-500/30 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-amber-300 truncate">{selectedSfx.title}</span>
                    <button onClick={() => deleteSfx(selectedSfx.id)} className="text-danger text-[11px] hover:underline">
                      Hapus
                    </button>
                  </div>
                  <div>
                    <div className="text-[11px] text-text-muted">Track / Lane</div>
                    <select
                      value={selectedSfx.trackId || "a2"}
                      onChange={(e) =>
                        updateSfx(selectedSfx.id, {
                          trackId: e.target.value === "a2" ? undefined : e.target.value,
                        })
                      }
                      className="w-full h-7 px-1.5 rounded bg-bg border border-border text-[11px] text-amber-300"
                    >
                      {audioLaneOptions
                        .filter((lane) => lane.id !== "a3")
                        .map((lane) => (
                          <option key={lane.id} value={lane.id}>
                            {lane.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="text-[11px] text-text-muted">Gain ({(selectedSfx.gain * 100).toFixed(0)}%)</div>
                  <input type="range" min={0} max={2} step={0.01} value={selectedSfx.gain}
                    onChange={(e) => updateSfx(selectedSfx.id, { gain: Number(e.target.value) })}
                    className="w-full accent-amber-400 cursor-pointer" />
                  <button
                    onClick={handleSplitAtPlayhead}
                    className="w-full h-7 rounded border border-amber-500/40 bg-amber-500/10 text-[11px] text-amber-300 hover:bg-amber-500/20"
                    title="Split strip audio ini pada playhead (S)"
                  >
                    Split di Playhead
                  </button>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Mulai (s)</div>
                      <input type="number" step={0.1} min={0} max={Math.max(0, duration - 0.5)} value={selectedSfx.startTime}
                        onChange={(e) => updateSfx(selectedSfx.id, { startTime: Math.max(0, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-amber-300" />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Durasi (s)</div>
                      <input type="number" step={0.1} min={0.3} value={selectedSfx.duration}
                        onChange={(e) => updateSfx(selectedSfx.id, { duration: Math.max(0.3, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-amber-300" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="text-[11px] text-text-muted">Fade In (s)</div>
                      <input type="number" step={0.05} min={0} value={selectedSfx.fadeIn}
                        onChange={(e) => updateSfx(selectedSfx.id, { fadeIn: Math.max(0, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-amber-300" />
                    </div>
                    <div>
                      <div className="text-[11px] text-text-muted">Fade Out (s)</div>
                      <input type="number" step={0.05} min={0} value={selectedSfx.fadeOut}
                        onChange={(e) => updateSfx(selectedSfx.id, { fadeOut: Math.max(0, Number(e.target.value)) })}
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-amber-300" />
                    </div>
                  </div>
                  <button
                    onClick={() => handleGroupSfxToShot(selectedShotId)}
                    disabled={!selectedShotId}
                    className="w-full px-2 py-1.5 rounded bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 text-[11px] flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    title="Link: jadikan SFX ini voiceover untuk klip V1 terpilih"
                  >
                    <Link2 size={11} />
                    <span>
                      Link ke Klip #{project.shots.find((s) => s.id === selectedShotId)?.shotNumber ?? "-"}
                    </span>
                  </button>
                </div>
              )}

              {/* Re-Roll / Regenerate Button via Google Flow */}
              <div data-inspector-region="ai" />
              {clipInspectorVisible && inspectorTab === "ai" && (
              <div className="p-3 bg-surface rounded-xl border border-[#8B5CF6]/40 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <div className="text-[10px] uppercase tracking-wider text-[#C4B5FD]">AI Tools</div>
                  <span className="text-[9px] font-mono text-text-muted">prompt v{SHOT_PROMPT_VERSION}</span>
                </div>

                {/* Prompt Inspector: the exact composed text, including the
                    character/style/anti-BGM blocks, before it is submitted. */}
                {selectedShotPrompt && (
                  <div className="rounded border border-border bg-bg/70 p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold text-[#C4B5FD]">Prompt yang akan dikirim</span>
                      <button
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(selectedShotPrompt.prompt);
                            setPromptCopied(true);
                            setTimeout(() => setPromptCopied(false), 1500);
                          } catch {}
                        }}
                        className="text-[10px] text-accent hover:underline shrink-0"
                      >
                        {promptCopied ? "Tersalin" : "Salin"}
                      </button>
                    </div>
                    <textarea
                      readOnly
                      value={selectedShotPrompt.prompt}
                      rows={6}
                      className="w-full resize-y px-2 py-1.5 rounded bg-[#080A0F] border border-border text-[10px] font-mono text-text-secondary leading-relaxed"
                    />
                    <div className="text-[9px] text-text-muted font-mono">
                      {selectedShotPrompt.characterNames.length} karakter •{" "}
                      {selectedShotPrompt.referenceImages?.length || 0} referensi • anti-BGM aktif
                    </div>
                  </div>
                )}

                <div>
                  <div className="text-[11px] text-text-muted mb-1">SFX Tag</div>
                  <input
                    value={selectedShot?.sfx || ""}
                    onChange={(e) => {
                      const value = e.target.value;
                      const updated = project.shots.map((s) =>
                        s.id === selectedShot?.id ? { ...s, sfx: value.trim() ? value : undefined } : s
                      );
                      pushHistory({ ...project, shots: updated });
                    }}
                    placeholder="mis. gebrakan meja, hujan deras..."
                    className="w-full h-7 px-2 rounded bg-bg border border-border text-[11px] text-text-primary"
                  />
                  <div className="text-[10px] text-text-muted mt-1">
                    Penanda SFX shot. ElevenLabs dipakai untuk narasi/TTS saja; berkas
                    efek suara diimpor dari disk ke lane A2.
                  </div>
                  <button
                    onClick={() => selectedShot && importShotSfx(selectedShot)}
                    disabled={sfxGenerating || !selectedShot}
                    className="mt-1.5 w-full h-7 rounded border border-[#8B5CF6]/40 bg-[#8B5CF6]/10 text-[11px] text-[#C4B5FD] hover:bg-[#8B5CF6]/20 flex items-center justify-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    title="Impor berkas audio SFX dari disk, lalu letakkan di lane A2 pada awal shot"
                  >
                    <RefreshCw size={11} className={sfxGenerating ? "animate-spin" : ""} />
                    <span>{sfxGenerating ? "Mengimpor SFX..." : "Impor SFX (A2)"}</span>
                  </button>
                  {sfxGenError && (
                    <div className="text-[10px] text-danger mt-1 leading-relaxed">{sfxGenError}</div>
                  )}
                </div>

                {sfxLibrary.length > 0 && (
                  <div className="pt-2 border-t border-border space-y-1.5">
                    <div className="text-[11px] text-text-muted">Pustaka SFX proyek</div>
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {sfxLibrary.map((clip) => (
                        <div key={clip.mediaUrl} className="flex items-center gap-1.5 text-[10px]">
                          <span className="flex-1 truncate text-text-secondary" title={clip.mediaUrl}>
                            {clip.title}
                          </span>
                          <button
                            onClick={() => {
                              const remaining = Math.max(0.2, composition.durationSeconds - currentTime);
                              const nextClip: SfxClip = {
                                ...clip,
                                id: `sfx_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                                startTime: Number(currentTime.toFixed(2)),
                                duration: Math.min(clip.duration, remaining),
                                trimStart: 0,
                                trackId: undefined,
                              };
                              pushHistory({ ...project, sfxClips: [...(project.sfxClips || []), nextClip] });
                              setSelectedSfxId(nextClip.id);
                            }}
                            className="shrink-0 px-1.5 py-0.5 rounded border border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                            title="Tambah salinan SFX ini di playhead pada lane A2"
                          >
                            Pakai
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-border space-y-1.5">
                  <div className="text-[11px] text-text-muted">Cek kontaminasi BGM hasil Flow</div>
                  <button
                    onClick={async () => {
                      if (!selectedShot?.videoUrl) return;
                      setBgmProbe({ state: "running" });
                      try {
                        const result = await (window as any).api?.studioDetectBgm?.(selectedShot.videoUrl);
                        if (!result?.success) throw new Error(result?.error || "Analisis gagal");
                        setBgmProbe({
                          state: "done",
                          meanDb: result.meanDb,
                          likelyBgm: Boolean(result.likelyBgm),
                          note: result.note,
                        });
                      } catch (err: any) {
                        setBgmProbe({ state: "error", note: err?.message || String(err) });
                      }
                    }}
                    disabled={!selectedShot?.videoUrl || bgmProbe.state === "running"}
                    className="w-full h-7 rounded border border-accent/40 bg-accent/10 text-[11px] text-sky-300 hover:bg-accent/20 disabled:opacity-40 disabled:cursor-not-allowed"
                    title="Menganalisis level audio program; bukan pengganti pendengaran manusia"
                  >
                    {bgmProbe.state === "running" ? "Menganalisis..." : "Analisis Audio Shot"}
                  </button>
                  {bgmProbe.state === "done" && (
                    <div className={`text-[10px] leading-relaxed ${bgmProbe.likelyBgm ? "text-amber-300" : "text-emerald-300"}`}>
                      Mean {bgmProbe.meanDb ?? "?"} dB •{" "}
                      {bgmProbe.likelyBgm
                        ? "audio padat/kontinu, periksa apakah ada BGM dari model"
                        : "tidak menunjukkan audio program kontinu"}
                    </div>
                  )}
                  {bgmProbe.state === "error" && (
                    <div className="text-[10px] text-danger leading-relaxed">{bgmProbe.note}</div>
                  )}
                  {bgmProbe.state === "idle" && !selectedShot?.videoUrl && (
                    <div className="text-[10px] text-text-muted">Shot ini belum punya berkas video.</div>
                  )}
                </div>

                <div className="pt-2 border-t border-border space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-text-muted">Antrean job</span>
                    <button
                      onClick={() => void pruneOldJobs()}
                      className="text-[10px] text-accent hover:underline"
                      title="Hapus job selesai/gagal yang lebih tua dari 7 hari; job aktif tidak disentuh"
                    >
                      Bersihkan job lama
                    </button>
                  </div>
                  {jobPruneNotice && (
                    <div className="text-[10px] text-text-muted leading-relaxed">{jobPruneNotice}</div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11px]">
                  <div>
                    <div className="text-text-muted">Provider</div>
                    <div className="font-mono text-text-secondary truncate" title={selectedAccountId || project.targetAccountId || ""}>
                      {selectedAccountId || project.targetAccountId ? "Google Flow" : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-text-muted">Akun</div>
                    <div className="font-mono text-text-secondary truncate" title={selectedAccountId || project.targetAccountId || ""}>
                      {selectedAccountId || project.targetAccountId || "belum dipilih"}
                    </div>
                  </div>
                </div>
                {(() => {
                  const stage = String(shotFlowJob?.stage || shotFlowJob?.status || "").toUpperCase();
                  const activeIndex = shotFlowJob ? flowLifecycleIndex(shotFlowJob.stage, shotFlowJob.status) : -1;
                  return (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1">
                        {FLOW_LIFECYCLE.map((step, index) => (
                          <span
                            key={step.id}
                            className={`flex-1 text-center text-[9px] px-1 py-0.5 rounded border ${
                              activeIndex === index
                                ? "border-[#8B5CF6] bg-[#8B5CF6]/20 text-[#C4B5FD]"
                                : activeIndex > index
                                ? "border-emerald-500/40 text-emerald-300"
                                : "border-border text-text-muted"
                            }`}
                          >
                            {step.label}
                          </span>
                        ))}
                      </div>
                      <div className="text-[10px] text-text-muted font-mono">
                        {shotFlowJob
                          ? `${stage || "PENDING"}${
                              Number.isFinite(Number(shotFlowJob.progressPercent))
                                ? ` • ${Number(shotFlowJob.progressPercent)}%`
                                : ""
                            }`
                          : "Belum ada job Flow untuk shot ini."}
                      </div>
                      {shotFlowJob?.errorMessage && (
                        <div className="text-[10px] text-danger leading-relaxed">{shotFlowJob.errorMessage}</div>
                      )}
                    </div>
                  );
                })()}
              </div>
              )}

              {/* Re-Roll / Regenerate Button via Google Flow. Kept outside the
                  AI Tools tab so it stays reachable from every inspector tab. */}
              {clipInspectorVisible && selectedShot && (
              <div className="p-3 bg-surface rounded-xl border border-[#8B5CF6]/40 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <div className="text-[10px] uppercase tracking-wider text-[#C4B5FD]">Regenerate Shot</div>
                  <span className="text-[10px] font-mono text-text-muted">#{selectedShot.shotNumber}</span>
                </div>
              <button
                onClick={async () => {
                  if (!selectedShot) return;
                  const effectiveAccountId = selectedAccountId || project.targetAccountId;
                  if (!effectiveAccountId) {
                    alert("Silakan pilih akun Google Flow pada bilah atas terlebih dahulu.");
                    return;
                  }
                  try {
                    const updatedShots = project.shots.map((s) =>
                      s.id === selectedShot.id ? { ...s, status: "rendering" as const } : s
                    );
                    onUpdateProject({ ...project, shots: updatedShots });

                    if ((window as any).api?.studioSubmitFlowGeneration) {
                      // The editor regenerates through the same composition path as
                      // Auto-Pilot: character cards, canvas references, style and
                      // dialogue wired to the shot must reach Flow, not just the
                      // raw visualPrompt.
                      const composed = composeShotPrompt({
                        shot: selectedShot,
                        characters: project.characters,
                        edges: project.canvasLayout?.edges,
                        canvasNodes: project.canvasNodes,
                        style: project.visualStyle,
                      });
                      const res = await (window as any).api.studioSubmitFlowGeneration({
                        projectId: project.id,
                        shotId: selectedShot.id,
                        nodeId: `shot-${selectedShot.id}`,
                        accountId: effectiveAccountId,
                        prompt: composed.prompt,
                        promptVersion: composed.promptVersion,
                        aspectRatio: project.aspectRatio === "9:16" ? "9:16" : "16:9",
                        durationSeconds: selectedShot.durationSeconds,
                        shotNumber: selectedShot.shotNumber,
                        referenceImagePath: composed.referenceImage,
                        referenceImagePaths: composed.referenceImages,
                      });

                      if (!res || !res.success) {
                        throw new Error(res?.error || "Gagal submit ke Google Flow");
                      }
                    }
                  } catch (err: any) {
                    alert("Gagal regenerate shot: " + (err.message || err));
                    const reverted = project.shots.map((s) =>
                      s.id === selectedShot.id ? { ...s, status: "error" as const } : s
                    );
                    onUpdateProject({ ...project, shots: reverted });
                  }
                }}
                className="w-full h-8 px-3 rounded-lg bg-surface border border-accent/40 text-accent font-semibold text-xs flex items-center justify-center gap-2 hover:bg-accent/10 transition-colors cursor-pointer"
              >
                <RefreshCw size={12} className={selectedShot?.status === "rendering" ? "animate-spin" : ""} />
                <span>
                  {selectedShot?.status === "rendering" ? "Sedang Render di Flow..." : "Regenerate Shot via Flow"}
                </span>
              </button>
              </div>
              )}

              {/* Audio Mixer Deck */}
              <div data-inspector-region="audio" className={`space-y-2 pt-2 border-t border-border ${inspectorTabClass("audio")}`}>
                <div className="text-[11px] font-semibold text-text-muted uppercase tracking-wider">
                  Audio Ducking & BGM
                </div>
                <div className="p-2.5 bg-surface rounded-xl border border-border space-y-1.5 text-[10px]">
                  <div className="flex items-center justify-between">
                    <span className="text-text-muted">Mix di playhead</span>
                    <span className={`font-mono ${audioMixSummary.clippingRisk ? "text-amber-300" : "text-emerald-300"}`}>
                      {audioMixSummary.activeCount} klip • peak ≈ {audioMixSummary.estimatedPeak.toFixed(2)}
                    </span>
                  </div>
                  {audioMixSummary.tracks.length === 0 && (
                    <div className="text-text-muted">Tidak ada audio aktif pada posisi ini.</div>
                  )}
                  {audioMixSummary.tracks.map((track) => (
                    <div key={track.id} className="flex items-center gap-2">
                      <span className="w-7 font-mono uppercase text-text-muted">{track.id}</span>
                      <div className="flex-1 h-1.5 rounded bg-bg overflow-hidden">
                        <div
                          className={`h-full ${track.gain > 0.8 ? "bg-amber-400" : "bg-emerald-400"}`}
                          style={{ width: `${Math.min(100, track.gain * 100)}%` }}
                        />
                      </div>
                      <span className="w-8 text-right font-mono text-text-muted">{track.gain.toFixed(2)}</span>
                    </div>
                  ))}
                  {audioMixSummary.clippingRisk && (
                    <div className="text-amber-300 leading-relaxed">
                      Jumlah gain melewati 1.0; turunkan BGM/SFX atau aktifkan ducking.
                    </div>
                  )}
                </div>
                <div className="p-3 bg-surface rounded-xl border border-border space-y-3 text-xs">
                  <div>
                    <div className="flex justify-between text-text-muted mb-1 text-[11px]">
                      <span>Auto-Ducking Musik</span>
                      <span className="text-accent font-mono">{project.autoDuckingDb} dB</span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={0}
                      value={project.autoDuckingDb}
                      onChange={(e) =>
                        onUpdateProject({ ...project, autoDuckingDb: Number(e.target.value) })
                      }
                      className="w-full accent-accent cursor-pointer"
                    />
                  </div>

                  <div className="pt-2 border-t border-border space-y-2">
                    <div className="text-[10px] text-text-muted flex items-center justify-between">
                      <span>Fade Narasi (A1)</span>
                      <span className="font-mono text-emerald-300">
                        {(project.voiceover?.fadeIn ?? 0).toFixed(2)}s / {(project.voiceover?.fadeOut ?? 0).toFixed(2)}s
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={2}
                        value={project.voiceover?.fadeIn ?? 0}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            voiceover: {
                              ...project.voiceover,
                              fadeIn: Math.max(0, Math.min(2, Number(e.target.value))),
                            },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        title="Fade in narasi (detik)"
                      />
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={2}
                        value={project.voiceover?.fadeOut ?? 0}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            voiceover: {
                              ...project.voiceover,
                              fadeOut: Math.max(0, Math.min(2, Number(e.target.value))),
                            },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-emerald-300"
                        title="Fade out narasi (detik)"
                      />
                    </div>

                    <div className="text-[10px] text-text-muted flex items-center justify-between pt-1">
                      <span>Fade Musik (A3)</span>
                      <span className="font-mono text-purple-300">
                        {(project.soundtrack?.fadeIn ?? 0.75).toFixed(2)}s / {(project.soundtrack?.fadeOut ?? 0.75).toFixed(2)}s
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={10}
                        value={project.soundtrack?.fadeIn ?? 0.75}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: {
                              ...project.soundtrack,
                              fadeIn: Math.max(0, Math.min(10, Number(e.target.value))),
                            },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        title="Fade in musik (detik)"
                      />
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={10}
                        value={project.soundtrack?.fadeOut ?? 0.75}
                        onChange={(e) =>
                          pushHistory({
                            ...project,
                            soundtrack: {
                              ...project.soundtrack,
                              fadeOut: Math.max(0, Math.min(10, Number(e.target.value))),
                            },
                          })
                        }
                        className="w-full h-7 px-2 rounded bg-bg border border-border font-mono text-[11px] text-purple-300"
                        title="Fade out musik (detik)"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Project Info */}
            <div className="pt-3 border-t border-border flex justify-between items-center text-[11px] text-text-muted">
              <span>Total Shots: {project.shots.length}</span>
              <span className="font-mono text-accent">Est: {formatTime(duration)}</span>
            </div>
          </div>
          ) : (
            <div className="w-9 shrink-0 bg-surface border-l border-border flex flex-col items-center gap-2 py-2">
              <button
                onClick={() => setInspectorOpen(true)}
                className="p-1.5 rounded-md text-text-muted hover:text-accent hover:bg-surface transition-colors cursor-pointer"
                title="Tampilkan Inspector"
                aria-label="Tampilkan Inspector"
              >
                <PanelLeftOpen size={15} />
              </button>
            </div>
          )}
        </div>

        {/* Draggable splitter: give the timeline more/less room as needed */}
        <div
          onMouseDown={startTimelineResize}
          onDoubleClick={() => setTimelineHeight(360)}
          className="h-1.5 shrink-0 bg-border hover:bg-accent/70 cursor-row-resize transition-colors"
          title="Tarik untuk mengubah tinggi timeline • Double-click untuk reset"
        />

        {/* BOTTOM SECTION: PROFESSIONAL MULTITRACK TIMELINE */}
        <div
          className="bg-bg flex flex-col shrink-0 border-t border-border"
          style={{ height: `${timelineHeight}px` }}
        >
          {/* Timeline Action Toolbar */}
          <div className="min-h-9 px-4 py-1.5 border-b border-border bg-surface flex flex-wrap items-center justify-between gap-2 z-10">
            {/* Edit Tools */}
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <button
                onClick={handleSplitAtPlayhead}
                title="Split Klip pada Playhead (Tombol S)"
                className="px-2.5 py-1 rounded bg-surface hover:bg-accent/20 border border-border hover:border-accent text-text-primary text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Scissors size={13} className="text-accent" />
                <span className="font-medium">Split (S)</span>
              </button>

              <button
                onClick={handleDuplicateClip}
                title="Duplikat Klip Terpilih"
                className="px-2.5 py-1 rounded bg-surface hover:bg-accent/20 border border-border hover:border-accent text-text-primary text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Copy size={13} className="text-accent" />
                <span className="font-medium">Duplicate</span>
              </button>

              <button
                onClick={handleDeleteSelectedShot}
                title="Hapus semua strip terpilih (Delete / Backspace)"
                className="px-2.5 py-1 rounded bg-surface hover:bg-danger/20 border border-border hover:border-danger text-text-muted hover:text-danger text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Trash2 size={13} />
                <span>Delete</span>
              </button>

              <button
                onClick={selectAllShots}
                title="Seleksi semua strip pada track V1 (Ctrl+A)"
                className="px-2.5 py-1 rounded bg-surface hover:bg-accent/20 border border-border hover:border-accent text-text-primary text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span className="font-medium">Pilih Semua</span>
                <span className="text-[10px] font-mono text-text-muted">
                  {selectedShotIds.length}/{project.shots.length}
                </span>
              </button>

              <div className="h-4 w-[1px] bg-border mx-1" />

              <button
                onClick={() => selectedShotId && handleMoveClip(selectedShotId, "left")}
                disabled={!selectedShotId}
                title="Pindah Urutan Klip ke Kiri"
                className="px-2 py-1 rounded bg-surface hover:bg-accent/20 border border-border hover:border-accent text-text-primary text-xs flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <ChevronLeft size={13} className="text-accent" />
                <span className="font-medium text-[11px]">Geser Kiri</span>
              </button>

              <button
                onClick={() => selectedShotId && handleMoveClip(selectedShotId, "right")}
                disabled={!selectedShotId}
                title="Pindah Urutan Klip ke Kanan"
                className="px-2 py-1 rounded bg-surface hover:bg-accent/20 border border-border hover:border-accent text-text-primary text-xs flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <span className="font-medium text-[11px]">Geser Kanan</span>
                <ChevronRight size={13} className="text-accent" />
              </button>

              <div className="h-4 w-[1px] bg-border mx-1" />

              <button
                onClick={handleAddManualShot}
                title="Tambah Footage Baru ke Track Video"
                className="px-2.5 py-1 rounded bg-surface hover:border-accent text-text-secondary hover:text-accent border border-border text-xs flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 whitespace-nowrap"
              >
                <Plus size={13} />
                <span>Tambah Klip Video</span>
              </button>

              <button
                onClick={() => selectedShotId && handleReplaceFootage(selectedShotId)}
                disabled={!selectedShotId}
                title="Ganti Berkas Video untuk Klip Terpilih"
                className="px-2.5 py-1 rounded bg-surface hover:border-accent text-text-secondary hover:text-accent border border-border text-xs flex items-center gap-1.5 transition-colors disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
              >
                <RefreshCw size={13} className="text-accent" />
                <span>Ganti Media</span>
              </button>
            </div>

            {/* Zoom Controls */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs shrink-0 ml-auto">
              <button
                onClick={() => setSnapEnabled((value) => !value)}
                className={`p-1.5 rounded border transition-colors ${
                  snapEnabled
                    ? "text-accent border-accent/60 bg-accent/10"
                    : "text-text-muted border-border hover:text-text-primary"
                }`}
                title={`Snap ${snapEnabled ? "aktif" : "nonaktif"} (Alt = sementara mati)`}
              >
                <Magnet size={13} />
              </button>

              <button
                onClick={() => setRippleEnabled((value) => !value)}
                className={`p-1.5 rounded border transition-colors ${
                  rippleEnabled
                    ? "text-accent border-accent/60 bg-accent/10"
                    : "text-text-muted border-border hover:text-text-primary"
                }`}
                title={`Ripple delete ${rippleEnabled ? "aktif — strip setelahnya ikut merapat" : "nonaktif — gap dibiarkan"}`}
              >
                <ArrowLeftRight size={13} />
              </button>

              <button
                onClick={() => setAutoFollow((value) => !value)}
                className={`p-1.5 rounded border transition-colors ${
                  autoFollow
                    ? "text-accent border-accent/60 bg-accent/10"
                    : "text-text-muted border-border hover:text-text-primary"
                }`}
                title={`Follow playhead saat playback ${autoFollow ? "aktif" : "nonaktif"}`}
              >
                <Maximize2 size={13} />
              </button>

              <div className="relative">
                <button
                  onClick={() => setAddTrackMenuOpen((open) => !open)}
                  className={`p-1.5 rounded border transition-colors ${
                    addTrackMenuOpen
                      ? "text-accent border-accent/60 bg-accent/10"
                      : "text-text-muted border-border hover:text-accent hover:border-accent/60"
                  }`}
                  title="Tambah track opsional"
                >
                  <Plus size={13} />
                </button>
                {addTrackMenuOpen && (
                  <div className="absolute right-0 top-full mt-1 w-44 rounded-lg border border-border bg-surface shadow-2xl p-1 z-50">
                    <div className="px-2 py-1 text-[10px] uppercase tracking-wider text-text-muted">Tambah Track</div>
                    {([
                      { label: "Video Overlay", type: "video" as const },
                      { label: "Teks", type: "text" as const },
                      { label: "Audio Voice", type: "audio" as const, role: "voice" as const },
                      { label: "Audio SFX", type: "audio" as const, role: "sfx" as const },
                      { label: "Audio BGM", type: "audio" as const, role: "bgm" as const },
                    ]).map((option) => (
                      <button
                        key={option.label}
                        onClick={() => addExtraTrack(option.type, option.role)}
                        className="w-full text-left px-2 py-1.5 rounded text-[11px] text-text-secondary hover:bg-surface hover:text-accent"
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                onClick={addMarkerAtPlayhead}
                className="p-1.5 rounded border border-border text-text-muted hover:text-accent hover:border-accent/60 transition-colors"
                title="Tambah/hapus marker di playhead (M)"
              >
                <Flag size={13} />
              </button>

              <button
                onClick={() => setLoopEnabled((value) => !value)}
                disabled={!loopValid}
                className={`p-1.5 rounded border transition-colors disabled:opacity-35 ${
                  loopEnabled && loopValid
                    ? "text-accent border-accent/60 bg-accent/10"
                    : "text-text-muted border-border hover:text-text-primary"
                }`}
                title="Loop rentang In/Out (I/O)"
              >
                <Repeat size={13} />
              </button>

              <div className="h-4 w-[1px] bg-border mx-1" />

              <button
                onClick={() => zoomTo(pxPerSecRef.current / 1.25)}
                className="p-1 rounded bg-surface hover:bg-border text-text-muted hover:text-text-primary"
                title="Zoom Out (-)"
              >
                <ZoomOut size={13} />
              </button>

              <input
                type="range"
                min={10}
                max={240}
                value={pxPerSec}
                onChange={(e) => zoomTo(Number(e.target.value))}
                className="w-20 xl:w-24 accent-accent cursor-pointer h-1"
                title="Zoom Timeline (Ctrl/Cmd + scroll)"
              />

              <button
                onClick={() => zoomTo(pxPerSecRef.current * 1.25)}
                className="p-1 rounded bg-surface hover:bg-border text-text-muted hover:text-text-primary"
                title="Zoom In (+)"
              >
                <ZoomIn size={13} />
              </button>

              <span
                className="px-2 py-0.5 rounded bg-surface border border-border text-[10px] font-mono text-accent"
                title="Durasi total timeline"
              >
                {formatTime(duration)}
              </span>

              <button
                onClick={fitTimeline}
                className="px-2 py-0.5 rounded bg-surface border border-border text-[10px] text-text-muted hover:text-text-primary font-mono"
                title="Fit to Timeline (Shift+Z)"
              >
                Fit
              </button>
            </div>
          </div>

          {/* Transition palette: drag a card onto a V1 clip, or click to apply to
              the selected clip. Keeps every transition one gesture away. */}
          <div className="px-3 py-1.5 border-b border-border bg-[#0D1016] flex items-center gap-2 overflow-x-auto shrink-0">
            <span
              className="text-[10px] font-mono text-text-muted flex items-center gap-1 shrink-0"
              title="Tarik kartu transisi ke klip V1, atau klik untuk menerapkan ke klip terpilih"
            >
              <Sparkles size={11} className="text-accent" /> TRANSISI
            </span>
            {TRANSITION_OPTIONS.map((option) => (
              <button
                key={option.type}
                draggable
                data-transition-chip={option.type}
                onDragStart={(e) => {
                  e.dataTransfer.setData("application/x-studio-transition", option.type);
                  e.dataTransfer.effectAllowed = "copy";
                  setTransitionDragType(option.type);
                }}
                onDragEnd={() => {
                  setTransitionDragType(null);
                  setTransitionDropShotId(null);
                }}
                onClick={() => {
                  if (!selectedShot) return;
                  applyTransitionToShot(selectedShot.id, "in", option.type);
                }}
                title={`${option.hint} — tarik ke klip V1 atau klik untuk klip terpilih`}
                className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 shrink-0 cursor-grab active:cursor-grabbing transition-colors ${
                  transitionDragType === option.type
                    ? "border-accent bg-accent/25 text-accent"
                    : "border-border text-text-secondary hover:border-accent/70 hover:text-accent"
                }`}
              >
                <span className="font-mono text-[11px] leading-none">{option.glyph}</span>
                <span className="font-medium">{option.label}</span>
              </button>
            ))}
            <span className="ml-auto text-[10px] text-text-muted shrink-0 hidden lg:block">
              Tarik ke klip · klik untuk klip terpilih
            </span>
          </div>

          {/* Timecode Ruler & Track Lanes Container */}
          <div className="flex-1 flex overflow-hidden relative">
            {/* LEFT TRACK HEADERS (Fixed 180px width) */}
            <div className="w-48 bg-bg-2 border-r border-border flex flex-col shrink-0 select-none z-10">
              {/* Ruler Corner Spacer */}
              <div className="h-6 border-b border-border bg-surface px-3 flex items-center justify-between text-[10px] font-mono text-text-muted">
                <span>TRACKS</span>
                <span>VOL / MUTE</span>
              </div>

              {/* Track Headers */}
              <div
                ref={headerListRef}
                className="flex-1 overflow-y-auto"
                onScroll={(e) => {
                  const lanes = lanesScrollRef.current;
                  if (lanes && Math.abs(lanes.scrollTop - e.currentTarget.scrollTop) > 1) {
                    lanes.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
              >
                {tracks.map((track) => (
                  <React.Fragment key={track.id}>
                  <div
                    onDragOver={(e) => {
                      if (draggedTrackId) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const sourceId = e.dataTransfer.getData("application/x-studio-track") || draggedTrackId;
                      if (sourceId) reorderTrackBefore(sourceId, track.id);
                      setDraggedTrackId(null);
                    }}
                    className={`relative px-3 flex items-center justify-between text-xs border-b border-[#1D212A] transition-colors ${
                      track.isLocked ? "bg-black/30 opacity-75" : "bg-bg-2 hover:bg-[#151922]"
                    } ${draggedTrackId === track.id ? "ring-1 ring-inset ring-accent/70" : ""}`}
                    style={{ height: trackHeight(track.id) }}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        draggable
                        onDragStart={(e) => {
                          setDraggedTrackId(track.id);
                          e.dataTransfer.setData("application/x-studio-track", track.id);
                          e.dataTransfer.effectAllowed = "move";
                        }}
                        onDragEnd={() => setDraggedTrackId(null)}
                        className="cursor-grab active:cursor-grabbing text-text-muted hover:text-accent text-[13px] leading-none shrink-0"
                        title="Tarik untuk memindahkan urutan track"
                      >
                        ⠿
                      </span>
                      {track.type === "text" ? (
                        <Type size={13} className="text-violet-300 shrink-0" />
                      ) : track.type === "video" ? (
                        <Film size={13} className="text-accent shrink-0" />
                      ) : track.id === "a1" ? (
                        <Mic size={13} className="text-emerald-400 shrink-0" />
                      ) : track.id === "a2" ? (
                        <Volume1 size={13} className="text-amber-400 shrink-0" />
                      ) : (
                        <Music size={13} className="text-purple-400 shrink-0" />
                      )}
                      <span className="font-semibold text-[11px] truncate">{track.name}</span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 text-text-muted">
                      {/* Per-track add button: inserts a strip of this track's kind */}
                      <button
                        onClick={() => void handleTrackAdd(track.id)}
                        disabled={track.isLocked}
                        className="w-5 h-5 rounded border border-border text-accent hover:bg-accent/20 hover:border-accent/60 flex items-center justify-center text-xs leading-none shrink-0 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
                        title={
                          track.isLocked
                            ? "Track terkunci — buka kunci untuk menambah strip"
                            : TRACK_ADD_TITLES[track.id] || "Tambah strip"
                        }
                      >
                        +
                      </button>
                      <div className="flex flex-col -my-1">
                        <button
                          onClick={() => moveTrack(track.id, "up")}
                          className="text-text-muted hover:text-accent leading-none"
                          title="Pindahkan track ke atas"
                        >
                          <ChevronUp size={10} />
                        </button>
                        <button
                          onClick={() => moveTrack(track.id, "down")}
                          className="text-text-muted hover:text-accent leading-none"
                          title="Pindahkan track ke bawah"
                        >
                          <ChevronDown size={10} />
                        </button>
                      </div>
                      {(project.extraTracks || []).some((extra) => extra.id === track.id) && (
                        <button
                          onClick={() => removeExtraTrack(track.id)}
                          className="text-text-muted hover:text-danger"
                          title="Hapus track tambahan beserta isinya"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                      <button
                        onClick={() => toggleTrackProperty(track.id, "isVisible")}
                        className={`hover:text-text-primary ${track.isVisible ? "text-text-muted" : "text-danger"}`}
                        title={track.isVisible ? "Sembunyikan Track" : "Tampilkan Track"}
                      >
                        {track.isVisible ? <Eye size={12} /> : <EyeOff size={12} />}
                      </button>

                      {track.type !== "text" && (
                        <button
                          onClick={() => toggleTrackProperty(track.id, "isMuted")}
                          className={`hover:text-text-primary ${track.isMuted ? "text-danger" : "text-text-muted"}`}
                          title={track.isMuted ? "Unmute Track" : "Mute Track"}
                        >
                          {track.isMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                        </button>
                      )}

                      {track.type !== "text" && (
                        <button
                          onClick={() => toggleTrackProperty(track.id, "isSolo")}
                          className={`w-3.5 h-3.5 rounded text-[9px] font-bold flex items-center justify-center border ${track.isSolo ? "border-amber-400 text-amber-300 bg-amber-400/10" : "border-transparent text-text-muted hover:text-text-primary"}`}
                          title={track.isSolo ? "Matikan Solo Track" : "Solo Track (dengarkan lane ini saja)"}
                        >
                          S
                        </button>
                      )}

                      <button
                        onClick={() => toggleTrackProperty(track.id, "isLocked")}
                        className={`hover:text-text-primary ${track.isLocked ? "text-warning" : "text-text-muted"}`}
                        title={track.isLocked ? "Buka Kunci Track" : "Kunci Track dari Perubahan"}
                      >
                        {track.isLocked ? <Lock size={12} /> : <Unlock size={12} />}
                      </button>
                    </div>
                    <div
                      onMouseDown={(e) => startTrackResize(e, track.id)}
                      onDoubleClick={() => setTrackHeights((prev) => ({ ...prev, [track.id]: 44 }))}
                      className="absolute bottom-0 left-0 right-0 h-1 cursor-row-resize hover:bg-accent/50 transition-colors"
                      title="Tarik untuk mengubah tinggi track (double-click = reset)"
                    />
                  </div>
                  </React.Fragment>
                ))}
              </div>
            </div>

            {/* RIGHT SCROLLABLE TIMELINE CANVAS (Ruler + Multitrack Lanes) */}
            <div ref={timelineScrollRef} className="flex-1 flex flex-col overflow-x-auto relative">
              {/* TIMECODE RULER */}
              <div
                ref={rulerRef}
                onMouseDown={startPlayheadScrub}
                onMouseMove={(e) => setRulerHoverTime(timeFromClientX(e.clientX))}
                onMouseLeave={() => setRulerHoverTime(null)}
                className="h-6 border-b border-border bg-surface relative cursor-ew-resize select-none"
                style={{ width: `${Math.max(1200, (duration + 5) * pxPerSec)}px` }}
                title="Klik atau tarik untuk menggeser playhead"
              >
                {/* In/Out loop region */}
                {loopValid && inPoint !== null && outPoint !== null && (
                  <div
                    className="absolute inset-y-0 bg-accent/10 border-x border-accent/40 pointer-events-none"
                    style={{ left: `${inPoint * pxPerSec}px`, width: `${(outPoint - inPoint) * pxPerSec}px` }}
                  />
                )}

                {/* Minor ticks */}
                {Array.from({ length: Math.ceil((duration + 4) / rulerMinorStep) + 1 }).map((_, index) => {
                  const sec = index * rulerMinorStep;
                  if (sec > duration + 4) return null;
                  const ratio = sec / rulerStep;
                  if (Math.abs(ratio - Math.round(ratio)) < 0.001) return null;
                  return (
                    <div
                      key={`minor-${index}`}
                      className="absolute bottom-0 h-1.5 border-l border-border/40 pointer-events-none"
                      style={{ left: `${sec * pxPerSec}px` }}
                    />
                  );
                })}

                {/* Major ticks with adaptive labels */}
                {Array.from({ length: Math.ceil((duration + 4) / rulerStep) + 1 }).map((_, index) => {
                  const sec = index * rulerStep;
                  if (sec > duration + 4) return null;
                  return (
                    <div
                      key={`major-${index}`}
                      className="absolute top-0 bottom-0 border-l border-border/70 flex items-end pl-1 pb-0.5 text-[9px] font-mono text-text-muted pointer-events-none"
                      style={{ left: `${sec * pxPerSec}px` }}
                    >
                      <span>{formatRulerLabel(sec, rulerStep)}</span>
                    </div>
                  );
                })}

                {/* In / Out markers */}
                {inPoint !== null && (
                  <div
                    className="absolute inset-y-0 w-[1px] bg-emerald-400/80 pointer-events-none"
                    style={{ left: `${inPoint * pxPerSec}px` }}
                  />
                )}
                {outPoint !== null && (
                  <div
                    className="absolute inset-y-0 w-[1px] bg-rose-400/80 pointer-events-none"
                    style={{ left: `${outPoint * pxPerSec}px` }}
                  />
                )}

                {/* Timeline markers */}
                {(project.timelineMarkers || []).map((marker, index) => {
                  const label = project.timelineMarkerLabels?.[marker.toFixed(2)] || "";
                  return (
                    <div
                      key={`marker-${marker}-${index}`}
                      className="absolute top-0 z-20 -translate-x-1/2"
                      style={{ left: `${marker * pxPerSec}px` }}
                    >
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setCurrentTime(marker);
                        }}
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setMarkerEdit({ time: marker, label });
                        }}
                        className="text-accent hover:text-white"
                        title={`Marker ${formatTime(marker)} — klik untuk lompat, double-click untuk label`}
                      >
                        <Flag size={9} className="drop-shadow" />
                      </button>
                      {label && (
                        <span className="absolute left-1 top-3 whitespace-nowrap px-1 py-0.5 rounded bg-black/85 border border-accent/40 text-[8px] font-mono text-accent pointer-events-none max-w-[120px] truncate">
                          {label}
                        </span>
                      )}
                    </div>
                  );
                })}

                {/* Hover timecode */}
                {rulerHoverTime !== null && (
                  <div
                    className="absolute inset-y-0 w-[1px] bg-white/20 pointer-events-none z-10"
                    style={{ left: `${rulerHoverTime * pxPerSec}px` }}
                  >
                    <div className="absolute top-0 left-1 px-1 py-0.5 rounded bg-black/90 border border-white/20 text-[9px] font-mono text-white whitespace-nowrap">
                      {formatTime(rulerHoverTime)}
                    </div>
                  </div>
                )}

                {/* PLAYHEAD PIN ON RULER */}
                <div
                  onMouseDown={startPlayheadScrub}
                  className="absolute top-0 w-3 h-3 bg-accent rotate-45 -translate-x-1.5 -translate-y-1 shadow cursor-ew-resize pointer-events-auto z-30"
                  style={{ left: `${currentTime * pxPerSec}px` }}
                  title="Tarik playhead untuk scrub"
                />
              </div>

              {/* MULTITRACK LANES CONTAINER */}
              <div
                ref={lanesScrollRef}
                data-track-lanes
                className="flex-1 relative overflow-y-auto flex flex-col"
                style={{ width: `${Math.max(1200, (duration + 5) * pxPerSec)}px` }}
                onScroll={(e) => {
                  const headers = headerListRef.current;
                  if (headers && Math.abs(headers.scrollTop - e.currentTarget.scrollTop) > 1) {
                    headers.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
              >
                {/* GLOBAL PLAYHEAD VERTICAL LINE */}
                <div
                  className="absolute top-0 w-[2px] bg-accent shadow-[0_0_8px_#D4AF37] pointer-events-none z-30"
                  style={{ left: `${currentTime * pxPerSec}px`, height: totalTrackHeight }}
                />

                {/* Magnetic Snap Visual Indicator */}
                {snapIndicator && (
                  <div
                    className="absolute top-0 w-[2px] bg-cyan-400 shadow-[0_0_10px_#22d3ee] pointer-events-none z-40 animate-pulse"
                    style={{ left: `${snapIndicator.x}px`, height: totalTrackHeight }}
                  >
                    <div className="absolute top-0.5 left-1.5 px-1.5 py-0.5 rounded bg-cyan-950/95 border border-cyan-400 text-[9px] font-mono text-cyan-200 whitespace-nowrap shadow-lg">
                      {snapIndicator.label}
                    </div>
                  </div>
                )}

                {/* TRACK 1: V1 VIDEO TRACK */}
                <div data-track-lane="v1" className="relative flex items-center bg-[#0F1218]/40 border-b border-surface shrink-0" style={{ height: trackHeight("v1"), order: laneOrder("v1") }}>
                  {/* Drop Target Indicator Line (CapCut-style visual insertion marker) */}
                  {dragTargetTrack === "v1" && dropIndicatorX !== null && (
                    <div
                      className="absolute top-0 bottom-0 w-[3px] bg-accent shadow-[0_0_10px_#D4AF37] z-30 pointer-events-none animate-pulse"
                      style={{ left: `${dropIndicatorX}px` }}
                    />
                  )}
                  {clipRanges.map(({ shot, start, dur }, idx) => {
                    const isSelected = selectedShotIds.includes(shot.id);
                    const isDraggingThis = shot.id === draggedShotId;
                    return (
                      <div
                        key={shot.id}
                        onMouseDown={(e) => handleClipMouseDown(e, shot.id, idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.dataTransfer.dropEffect = "copy";
                          const isTransitionDrag = Array.from(e.dataTransfer.types || []).includes(
                            "application/x-studio-transition"
                          );
                          if (isTransitionDrag) {
                            setTransitionDropShotId(shot.id);
                            setDragTargetTrack("v1");
                            setDropIndicatorX(start * pxPerSec);
                          }
                        }}
                        onDragLeave={() => {
                          setTransitionDropShotId((current) => (current === shot.id ? null : current));
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          const transitionType = e.dataTransfer.getData("application/x-studio-transition");
                          setTransitionDropShotId(null);
                          setDropIndicatorX(null);
                          if (transitionType) {
                            applyTransitionToShot(shot.id, "in", transitionType as ClipTransitionType);
                            return;
                          }
                          const f = e.dataTransfer.files?.[0];
                          if (f) void handleDirectFileReplace(shot.id, f);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          setSelectedShotId(shot.id);
                          setSelectedOverlayId(null);
                          setSelectedSfxId(null);
                          setBgmSelected(false);
                          setSelectedNarrationShotId(null);
                          setClipContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            shotId: shot.id,
                          });
                        }}
                        className={`absolute rounded-lg border group cursor-grab active:cursor-grabbing flex items-center justify-between px-2 overflow-hidden shadow-sm select-none ${
                          isDraggingThis
                            ? "opacity-70 border-accent shadow-xl z-20"
                            : isSelected
                            ? "bg-accent/25 border-accent text-accent shadow-[0_0_10px_rgba(212,175,55,0.2)] z-10"
                            : "bg-surface border-border text-text-secondary hover:border-accent/60"
                        } ${transitionDropShotId === shot.id ? "ring-2 ring-inset ring-accent" : ""}`}
                        style={{
                          left: `${start * pxPerSec}px`,
                          width: `${dur * pxPerSec}px`,
                          top: Math.max(3, (trackHeight("v1") - Math.max(18, trackHeight("v1") - 12)) / 2),
                          height: Math.max(18, trackHeight("v1") - 12),
                          // Crossfades overlap two strips; keep the selected one on
                          // top so its transition chips and trim handles stay usable.
                          zIndex: isDraggingThis ? 25 : isSelected ? 15 : 1 + idx,
                          transform: isDraggingThis ? `translateX(${clipDragOffsetX}px)` : undefined,
                        }}
                      >
                        {/* Presentation-only thumbnail strip */}
                        <ClipThumbnailStrip mediaPath={shot.videoUrl} duration={dur} />

                        {/* Entering transition band (matches the export filter) */}
                        {renderTransitionBand(shot, dur, "in")}

                        {/* Left Trim Handle */}
                        <div
                          onMouseDown={(e) => startTrimDrag(e, shot.id, "left")}
                          className={`absolute left-0 top-0 bottom-0 w-3 hover:bg-accent opacity-0 group-hover:opacity-100 transition-opacity z-20 ${
                            v1Locked ? "cursor-not-allowed" : "cursor-ew-resize"
                          }`}
                          title={v1Locked ? "Track V1 terkunci" : "Tarik untuk Trim Awal Klip"}
                        />

                        {/* Clip Label */}
                        <div className="relative z-20 flex items-center gap-1.5 min-w-0 pr-2 py-0.5 rounded bg-black/40 backdrop-blur-[1px]">
                          <span className="font-mono font-bold text-[10px] px-1 rounded bg-black/40">
                            #{shot.shotNumber}
                          </span>
                          <span className="text-[11px] font-semibold truncate">
                            {shot.shotType} • {shot.visualPrompt}
                          </span>
                        </div>

                        {/* Render status badge */}
                        <span
                          className={`relative z-10 w-1.5 h-1.5 rounded-full shrink-0 ${
                            shot.status === "completed"
                              ? "bg-emerald-400"
                              : shot.status === "rendering"
                              ? "bg-amber-400 animate-pulse"
                              : shot.status === "queued"
                              ? "bg-sky-400"
                              : shot.status === "error"
                              ? "bg-red-500"
                              : "bg-text-muted"
                          }`}
                          title={`Status klip: ${shot.status}`}
                        />

                        {/* Leaving transition band + interactive chips */}
                        {renderTransitionBand(shot, dur, "out")}
                        {renderTransitionChip(shot, "in")}
                        {renderTransitionChip(shot, "out")}
                        <span className="relative z-20 text-[10px] font-mono opacity-90 shrink-0 px-1 rounded bg-black/40">
                          {dur.toFixed(1)}s
                        </span>

                        {/* Right Trim Handle */}
                        <div
                          onMouseDown={(e) => startTrimDrag(e, shot.id, "right")}
                          className={`absolute right-0 top-0 bottom-0 w-3 hover:bg-accent opacity-0 group-hover:opacity-100 transition-opacity z-20 ${
                            v1Locked ? "cursor-not-allowed" : "cursor-ew-resize"
                          }`}
                          title={v1Locked ? "Track V1 terkunci" : "Tarik untuk Trim Akhir Klip"}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* TRACK 2: V2 OVERLAY & JUDUL */}
                <div data-track-lane="v2" className={`relative flex items-center bg-bg/30 border-b border-surface shrink-0 ${dragLaneTarget === "v2" ? "ring-1 ring-inset ring-accent/70" : ""}`} style={{ height: trackHeight("v2"), order: laneOrder("v2") }}>
                  {/* Cross-track V2 Drop Target Preview */}
                  {dragTargetTrack === "v2" && dropIndicatorX !== null && (
                    <div
                      className="absolute top-1 bottom-1 rounded-lg border-2 border-dashed border-sky-400 bg-sky-500/20 z-30 pointer-events-none flex items-center justify-center text-[10px] font-mono font-bold text-sky-200 animate-pulse px-3 shadow-[0_0_12px_rgba(56,189,248,0.4)]"
                      style={{ left: `${dropIndicatorX}px`, width: "120px" }}
                    >
                      + Pindah ke V2
                    </div>
                  )}
                  {overlays
                    .filter((o) => o.kind !== "text" && (o.trackId || "v2") === "v2")
                    .map((ov) => (
                    <div
                      key={ov.id}
                      onMouseDown={(e) => startOverlayDrag(e, ov.id, ov.startTime)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedOverlayId(ov.id);
                        setSelectedSfxId(null);
                        setBgmSelected(false);
                        setSelectedNarrationShotId(null);
                        setSelectedShotIds([]);
                        setOverlayContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          overlayId: ov.id,
                        });
                      }}
                      onClick={() => {
                        setSelectedOverlayId(ov.id);
                        setSelectedSfxId(null);
                        setBgmSelected(false);
                        setSelectedNarrationShotId(null);
                        setSelectedShotIds([]);
                      }}
                      className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] cursor-grab active:cursor-grabbing select-none overflow-hidden transition-shadow ${
                        selectedOverlayId === ov.id
                          ? "bg-sky-500/25 border-sky-400 text-sky-200 shadow-[0_0_8px_rgba(56,189,248,0.3)]"
                          : "bg-sky-950/40 border-sky-500/30 text-sky-300"
                      }`}
                      style={{
                        left: `${(overlayDragPreview?.id === ov.id
                          ? overlayDragPreview.startTime
                          : overlayTrimPreview?.id === ov.id
                          ? overlayTrimPreview.startTime
                          : ov.startTime) * pxPerSec}px`,
                        width: `${Math.max(
                          24,
                          (overlayTrimPreview?.id === ov.id ? overlayTrimPreview.duration : ov.duration) * pxPerSec
                        )}px`,
                        top: Math.max(3, (trackHeight("v2") - Math.max(18, trackHeight("v2") - 14)) / 2),
                        height: Math.max(18, trackHeight("v2") - 14),
                        zIndex: overlayDragPreview?.id === ov.id ? 20 : undefined,
                      }}
                      title={`${ov.title} • opasitas ${(ov.opacity * 100).toFixed(0)}% (Tarik untuk geser waktu mulai, klik kanan untuk opsi)`}
                    >
                      <div
                        onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "left")}
                        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-200/70 z-30"
                        title="Trim kiri V2"
                      />
                      <span className="truncate font-mono">
                        {ov.kind === "text" ? "T" : ov.kind === "image" ? "IMG" : "VID"} • {ov.title}
                      </span>
                      <span className="opacity-70 shrink-0">{(ov.opacity * 100).toFixed(0)}%</span>
                      <div
                        onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "right")}
                        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-200/70 z-30"
                        title="Trim kanan V2"
                      />
                    </div>
                  ))}
                  {overlays.filter((o) => o.kind !== "text" && (o.trackId || "v2") === "v2").length === 0 && (
                    <span className="absolute left-3 text-[10px] text-text-muted">
                      Belum ada overlay media — tambahkan video/gambar pada V2.
                    </span>
                  )}
                  <div className="absolute right-1 flex items-center gap-1">
                    <button
                      onClick={() => addTextOverlay()}
                      className="h-6 px-2 rounded bg-surface border border-border text-[10px] text-sky-300 hover:border-sky-400"
                      title="Tambah overlay teks"
                    >
                      + Teks
                    </button>
                    <button
                      onClick={() => void openMediaPicker("v2")}
                      className="h-6 px-2 rounded bg-surface border border-border text-[10px] text-text-muted hover:text-accent"
                      title="Tambah overlay dari aset terdaftar"
                    >
                      + Overlay
                    </button>
                  </div>
                </div>

                {/* TRACK 2b: T1 TEXT & SUBTITLE */}
                <div data-track-lane="t1" className={`relative flex items-center bg-bg-2/40 border-b border-surface shrink-0 ${dragLaneTarget === "t1" ? "ring-1 ring-inset ring-accent/70" : ""}`} style={{ height: trackHeight("t1"), order: laneOrder("t1") }}>
                  {overlays
                    .filter((o) => o.kind === "text" && (o.trackId || "t1") === "t1")
                    .map((ov) => (
                      <div
                        key={ov.id}
                        onMouseDown={(e) => startOverlayDrag(e, ov.id, ov.startTime)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedOverlayId(ov.id);
                          setSelectedSfxId(null);
                          setBgmSelected(false);
                          setSelectedNarrationShotId(null);
                          setSelectedShotIds([]);
                          setOverlayContextMenu({
                            x: e.clientX,
                            y: e.clientY,
                            overlayId: ov.id,
                          });
                        }}
                        onClick={() => {
                          setSelectedOverlayId(ov.id);
                          setSelectedSfxId(null);
                          setBgmSelected(false);
                          setSelectedNarrationShotId(null);
                          setSelectedShotIds([]);
                        }}
                        onDoubleClick={() => {
                          setSelectedOverlayId(ov.id);
                          setSelectedSfxId(null);
                          setBgmSelected(false);
                          setSelectedNarrationShotId(null);
                          setSelectedShotIds([]);
                          setTextFocusRequest((n) => n + 1);
                        }}
                        className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] cursor-grab active:cursor-grabbing select-none overflow-hidden transition-shadow ${
                          selectedOverlayId === ov.id
                            ? "bg-violet-500/25 border-violet-400 text-violet-200 shadow-[0_0_8px_rgba(139,92,246,0.3)]"
                            : "bg-violet-950/40 border-violet-500/30 text-violet-300"
                        } ${ov.enabled === false ? "opacity-40" : ""}`}
                        style={{
                          left: `${(overlayDragPreview?.id === ov.id
                            ? overlayDragPreview.startTime
                            : overlayTrimPreview?.id === ov.id
                            ? overlayTrimPreview.startTime
                            : ov.startTime) * pxPerSec}px`,
                          width: `${Math.max(
                            40,
                            (overlayTrimPreview?.id === ov.id ? overlayTrimPreview.duration : ov.duration) * pxPerSec
                          )}px`,
                          top: Math.max(3, (trackHeight("t1") - Math.max(18, trackHeight("t1") - 14)) / 2),
                          height: Math.max(18, trackHeight("t1") - 14),
                          zIndex: overlayDragPreview?.id === ov.id ? 20 : undefined,
                        }}
                        title={`${ov.title} • ${ov.text || ""} (Tarik untuk geser waktu mulai, double-click untuk mengubah teks)`}
                      >
                        <div
                          onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "left")}
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-violet-200/70 z-30"
                          title="Trim kiri teks"
                        />
                        <span className="truncate font-mono">T • {ov.text || ov.title}</span>
                        <span className="opacity-70 shrink-0">
                          {(overlayTrimPreview?.id === ov.id ? overlayTrimPreview.duration : ov.duration).toFixed(1)}s
                        </span>
                        <div
                          onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "right")}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-violet-200/70 z-30"
                          title="Trim kanan teks"
                        />
                      </div>
                    ))}
                  {overlays.filter((o) => o.kind === "text" && (o.trackId || "t1") === "t1").length === 0 && (
                    <span className="absolute left-3 text-[10px] text-text-muted">
                      Belum ada teks — tambahkan strip teks.
                    </span>
                  )}
                  <div className="absolute right-1 flex items-center gap-1">
                    <button
                      onClick={() => addTextOverlay()}
                      className="h-6 px-2 rounded bg-surface border border-border text-[10px] text-violet-300 hover:border-violet-400"
                      title="Tambah strip teks"
                    >
                      + Teks
                    </button>
                  </div>
                </div>

                {/* TRACK 3: A1 VOICEOVER TTS */}
                <div data-track-lane="a1" className="relative flex items-center bg-[#0E1513]/40 border-b border-surface shrink-0" style={{ height: trackHeight("a1"), order: laneOrder("a1") }}>
                  {clipRanges.map(({ shot, start, dur }) => {
                    const ttsStart = Math.max(0, shot.ttsTrimStart || 0);
                    const ttsDuration = Number(shot.ttsDuration);
                    const voiceDuration = Number.isFinite(ttsDuration) && ttsDuration > 0
                      ? Math.max(0.05, Math.min(dur, ttsDuration - ttsStart))
                      : dur;
                    return (
                      <div
                        key={`voice-${shot.id}`}
                        onClick={() => {
                          setSelectedNarrationShotId(shot.id);
                          setSelectedShotIds([]);
                          setSelectedOverlayId(null);
                          setSelectedSfxId(null);
                          setBgmSelected(false);
                        }}
                        onMouseDown={(e) => startA1Drag(e, shot, start)}
                        className={`absolute rounded border px-2 flex items-center justify-between text-[10px] font-mono truncate overflow-hidden cursor-grab active:cursor-grabbing transition-colors ${
                          selectedNarrationShotId === shot.id
                            ? "bg-emerald-500/25 border-emerald-400 text-emerald-200 shadow-[0_0_8px_rgba(16,185,129,0.3)]"
                            : "bg-emerald-950/40 border-emerald-500/30 text-emerald-400 hover:border-emerald-400/60"
                        } ${v1Locked ? "opacity-60 cursor-not-allowed" : ""}`}
                        style={{
                          left: `${
                            (start +
                              (a1DragPreview?.shotId === shot.id
                                ? a1DragPreview.offset
                                : a1TrimPreview?.shotId === shot.id
                                ? a1TrimPreview.offset
                                : num(shot.narrationStartOffset, 0))) *
                            pxPerSec
                          }px`,
                          width: `${Math.max(
                            24,
                            (a1TrimPreview?.shotId === shot.id
                              ? a1TrimPreview.duration
                              : num(shot.narrationDuration, num(shot.ttsDuration, voiceDuration))) * pxPerSec
                          )}px`,
                          top: Math.max(3, (trackHeight("a1") - Math.max(18, trackHeight("a1") - 14)) / 2),
                          height: Math.max(18, trackHeight("a1") - 14),
                        }}
                        title={
                          shot.ttsAudioPath
                            ? `Audio source in ${ttsStart.toFixed(2)}s`
                            : "Belum ada berkas TTS; teks narasi tetap disimpan"
                        }
                      >
                        <div onMouseDown={(e) => { e.stopPropagation(); startA1TrimDrag(e, shot, "left"); }} className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-emerald-200/70 z-30" title="Trim kiri narasi" />
                        <ClipWaveform mediaPath={shot.ttsAudioPath} />
                        <div onMouseDown={(e) => { e.stopPropagation(); startA1TrimDrag(e, shot, "right"); }} className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-emerald-200/70 z-30" title="Trim kanan narasi" />
                        <div className="relative z-10 flex items-center gap-1.5 truncate">
                          <span>🎙️</span>
                          <span className="truncate">{shot.narration || "(Hening / Tanpa Voiceover)"}</span>
                        </div>
                        <button
                          onMouseDown={(e) => e.stopPropagation()}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleUngroupVoiceover(shot.id);
                          }}
                          className="relative z-10 p-0.5 rounded hover:bg-emerald-500/30 text-emerald-300/80 hover:text-emerald-200 shrink-0"
                          title="Unlink: lepas voiceover ini dari klip V1 menjadi SFX mandiri di A2"
                        >
                          <Unlink size={10} />
                        </button>
                        <span className="relative z-10 opacity-75">{voiceDuration.toFixed(1)}s</span>
                      </div>
                    );
                  })}
                  {/* Voice clips detached from their shot share the A1 lane. */}
                  {sfxClips.filter((sfx) => sfx.trackId === "a1").map((sfx) => (
                    <div
                      key={sfx.id}
                      onClick={() => {
                        setSelectedSfxId(sfx.id);
                        setSelectedNarrationShotId(null);
                        setSelectedOverlayId(null);
                        setBgmSelected(false);
                        setSelectedCueId(null);
                      }}
                      onMouseDown={(e) => startSfxDrag(e, sfx.id, sfx.startTime)}
                      className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] font-mono cursor-grab active:cursor-grabbing overflow-hidden ${
                        selectedSfxId === sfx.id
                          ? "bg-emerald-500/25 border-emerald-400 text-emerald-200"
                          : "bg-emerald-950/40 border-emerald-500/30 text-emerald-300"
                      } ${isTrackLocked(tracks, "a1") ? "opacity-60 cursor-not-allowed" : ""}`}
                      style={{
                        left: `${(sfxDragPreview?.id === sfx.id ? sfxDragPreview.startTime : sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.startTime : sfx.startTime) * pxPerSec}px`,
                        width: `${Math.max(24, (sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.duration : sfx.duration) * pxPerSec)}px`,
                        top: Math.max(3, (trackHeight("a1") - Math.max(18, trackHeight("a1") - 14)) / 2),
                        height: Math.max(18, trackHeight("a1") - 14),
                      }}
                      title={`${sfx.title} • voice lepas dari shot (bisa dipindah & di-split)`}
                    >
                      <ClipWaveform mediaPath={sfx.mediaUrl} />
                      <div onMouseDown={(e) => { e.stopPropagation(); startSfxTrimDrag(e, sfx.id, "left"); }} className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-emerald-200/70 z-30" title="Trim kiri" />
                      <span className="relative z-10 truncate">🎙️ {sfx.title}</span>
                      <div onMouseDown={(e) => { e.stopPropagation(); startSfxTrimDrag(e, sfx.id, "right"); }} className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-emerald-200/70 z-30" title="Trim kanan" />
                    </div>
                  ))}
                </div>

                {/* TRACK 4: A2 SFX FOLEY */}
                <div data-track-lane="a2" className={`relative flex items-center bg-[#15120E]/40 border-b border-surface shrink-0 ${dragLaneTarget === "a2" ? "ring-1 ring-inset ring-accent/70" : ""}`} style={{ height: trackHeight("a2"), order: laneOrder("a2") }}>
                  {sfxClips.filter((sfx) => (sfx.trackId || "a2") === "a2").map((sfx) => (
                    <div
                      key={sfx.id}
                      onClick={() => {
                        setSelectedSfxId(sfx.id);
                        setSelectedOverlayId(null);
                        setBgmSelected(false);
                        setSelectedNarrationShotId(null);
                        setSelectedShotIds([]);
                      }}
                      onMouseDown={(e) => startSfxDrag(e, sfx.id, sfx.startTime)}
                      className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] font-mono cursor-grab active:cursor-grabbing overflow-hidden ${
                        selectedSfxId === sfx.id
                          ? "bg-amber-500/25 border-amber-400 text-amber-200"
                          : "bg-amber-950/40 border-amber-500/30 text-amber-300"
                      } ${a2Locked ? "opacity-60 cursor-not-allowed" : ""}`}
                      style={{
                        left: `${
                          (sfxDragPreview?.id === sfx.id
                            ? sfxDragPreview.startTime
                            : sfxTrimPreview?.id === sfx.id
                            ? sfxTrimPreview.startTime
                            : sfx.startTime) * pxPerSec
                        }px`,
                        width: `${Math.max(
                          24,
                          (sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.duration : sfx.duration) * pxPerSec
                        )}px`,
                        top: Math.max(3, (trackHeight("a2") - Math.max(18, trackHeight("a2") - 14)) / 2),
                        height: Math.max(18, trackHeight("a2") - 14),
                      }}
                      title={`${sfx.title} • gain ${(sfx.gain * 100).toFixed(0)}%`}
                    >
                      <ClipWaveform mediaPath={sfx.mediaUrl} />
                      {(() => {
                        const fadeIn =
                          sfxFadePreview?.id === sfx.id && sfxFadePreview.edge === "in"
                            ? sfxFadePreview.value
                            : sfx.fadeIn || 0;
                        const fadeOut =
                          sfxFadePreview?.id === sfx.id && sfxFadePreview.edge === "out"
                            ? sfxFadePreview.value
                            : sfx.fadeOut || 0;
                        return (
                          <>
                            {fadeIn > 0 && (
                              <div
                                className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-black/75 to-transparent pointer-events-none z-10"
                                style={{ width: `${fadeIn * pxPerSec}px` }}
                              />
                            )}
                            {fadeOut > 0 && (
                              <div
                                className="absolute right-0 top-0 bottom-0 bg-gradient-to-l from-black/75 to-transparent pointer-events-none z-10"
                                style={{ width: `${fadeOut * pxPerSec}px` }}
                              />
                            )}
                            <div
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startSfxTrimDrag(e, sfx.id, "left");
                              }}
                              className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-200/70 z-30"
                              title={`Trim kiri ${ (sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.trimStart : sfx.trimStart).toFixed(2)}s`}
                            />
                            <div
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startSfxFadeDrag(e, sfx.id, "in");
                              }}
                              className="absolute left-2 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-300/50 z-20"
                              title={`Fade In ${fadeIn.toFixed(2)}s — tarik untuk ubah`}
                            />
                            <div
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startSfxFadeDrag(e, sfx.id, "out");
                              }}
                              className="absolute right-2 top-0 bottom-0 w-2 cursor-ew-resize hover:bg-amber-300/50 z-20"
                              title={`Fade Out ${fadeOut.toFixed(2)}s — tarik untuk ubah`}
                            />
                            <div
                              onMouseDown={(e) => {
                                e.stopPropagation();
                                startSfxTrimDrag(e, sfx.id, "right");
                              }}
                              className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-200/70 z-30"
                              title="Trim kanan"
                            />
                          </>
                        );
                      })()}
                      <span className="relative z-10 truncate">🔔 {sfx.title}</span>
                      <span className="relative z-10 opacity-70 shrink-0">
                        {(sfx.gain * 100).toFixed(0)}%
                      </span>
                    </div>
                  ))}
                  {sfxClips.filter((sfx) => (sfx.trackId || "a2") === "a2").length === 0 && (
                    <span className="absolute left-3 text-[10px] text-text-muted">
                      Belum ada efek suara — impor berkas audio pada A2.
                    </span>
                  )}
                  <button
                    onClick={() => void openMediaPicker("a2")}
                    className="absolute right-1 h-6 px-2 rounded bg-surface border border-border text-[10px] text-amber-300 hover:border-amber-400"
                    title="Tambah SFX dari aset terdaftar"
                  >
                    + SFX
                  </button>
                </div>

                {/* TRACK 5: A3 FLOW MUSIC */}
                <div data-track-lane="a3" className={`relative flex items-center bg-[#140E1A]/40 border-b border-surface shrink-0 ${dragLaneTarget === "a3" ? "ring-1 ring-inset ring-accent/70" : ""}`} style={{ height: trackHeight("a3"), order: laneOrder("a3") }}>
                  {musicOverlapWarnings.length > 0 && (
                    <span
                      className="absolute right-1 top-0.5 z-40 px-1 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-[8px] font-mono text-amber-300"
                      title={`${musicOverlapWarnings.length} tumpang tindih BGM; fade silang otomatis diterapkan di preview dan render`}
                    >
                      xfade {musicOverlapWarnings.length}
                    </span>
                  )}
                  {(() => {
                    const laneCues = musicCues.filter((cue) => (cue.trackId || "a3") === "a3");
                    const layout = layoutMusicCueRows(laneCues);
                    const laneHeight = trackHeight("a3");
                    const gap = 2;
                    const stacked = layout.rowCount > 1;
                    const rowHeight = stacked
                      ? Math.max(12, (laneHeight - gap * (layout.rowCount + 1)) / layout.rowCount)
                      : Math.max(18, laneHeight - 14);
                    return laneCues.map((cue) => {
                    const trim = cueTrimPreview?.id === cue.id ? cueTrimPreview : null;
                    const cueStart = trim?.startTime ?? num(cue.startTime, 0);
                    const cueDuration = Math.max(0.5, trim?.duration ?? num(cue.duration, duration));
                    const row = layout.rows.get(cue.id) ?? 0;
                    return (
                      <div
                        key={cue.id}
                        onMouseDown={(e) => startCueDrag(e, cue)}
                        onClick={() => {
                          setBgmSelected(true);
                          setSelectedCueId(cue.id);
                          setSelectedNarrationShotId(null);
                          setSelectedShotIds([]);
                          setSelectedOverlayId(null);
                          setSelectedSfxId(null);
                        }}
                        className={`absolute rounded border px-2 flex items-center justify-between text-[10px] font-mono text-purple-200 overflow-hidden cursor-pointer ${
                          stacked && row === 1 ? "bg-purple-900/65" : "bg-purple-950/50"
                        } ${
                          bgmSelected
                            ? "border-purple-400 shadow-[0_0_8px_rgba(168,85,247,0.3)]"
                            : "border-purple-500/40 hover:border-purple-400/70"
                        }`}
                        style={{
                          left: `${cueStart * pxPerSec}px`,
                          width: `${Math.max(28, cueDuration * pxPerSec)}px`,
                          top: stacked
                            ? gap + row * (rowHeight + gap)
                            : Math.max(3, (laneHeight - rowHeight) / 2),
                          height: rowHeight,
                        }}
                        title={`${cue.mood} • ${cue.prompt}\n${cue.source === "library" ? "Dipakai ulang dari library" : "Dibuat Flow Music"}`}
                      >
                        <div
                          onMouseDown={(e) => startCueTrimDrag(e, cue, "left")}
                          className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-purple-200/70 z-30"
                          title="Trim kiri cue"
                        />
                        <ClipWaveform mediaPath={cue.audioUrl} />
                        <div className="relative z-10 flex items-center gap-1.5 truncate">
                          <span>🎵</span>
                          <span className="font-semibold truncate capitalize">{cue.mood}</span>
                        </div>
                        <span className="relative z-10 text-[9px] opacity-75 shrink-0">
                          {cue.source === "library" ? "LIB" : "AUTO"}
                        </span>
                        <div
                          onMouseDown={(e) => startCueTrimDrag(e, cue, "right")}
                          className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-purple-200/70 z-30"
                          title="Trim kanan cue"
                        />
                      </div>
                    );
                    });
                  })()}
                  {musicCues.filter((cue) => (cue.trackId || "a3") === "a3").length === 0 &&
                    project.soundtrack?.audioUrl &&
                    (project.soundtrack.trackId || "a3") === "a3" && (
                  <div
                    onClick={() => {
                      setBgmSelected(true);
                      setSelectedCueId(null);
                      setSelectedNarrationShotId(null);
                      setSelectedShotIds([]);
                      setSelectedOverlayId(null);
                      setSelectedSfxId(null);
                    }}
                    onMouseDown={(e) => startBgmDrag(e)}
                    className={`absolute rounded bg-purple-950/40 border px-3 flex items-center justify-between text-[11px] font-mono text-purple-300 overflow-hidden cursor-grab active:cursor-grabbing ${
                      bgmSelected ? "border-purple-400 shadow-[0_0_8px_rgba(168,85,247,0.3)]" : "border-purple-500/30"
                    } ${isTrackLocked(tracks, "a3") ? "opacity-60 cursor-not-allowed" : ""}`}
                    style={{
                      left: `${
                        (bgmDragPreview !== null
                          ? bgmDragPreview
                          : bgmTrimPreview !== null
                          ? bgmTrimPreview.startTime
                          : num(project.soundtrack?.startTime, 0)) * pxPerSec
                      }px`,
                      width: `${Math.max(
                        24,
                        (bgmTrimPreview !== null ? bgmTrimPreview.duration : num(project.soundtrack?.duration, duration)) * pxPerSec
                      )}px`,
                      top: Math.max(3, (trackHeight("a3") - Math.max(18, trackHeight("a3") - 14)) / 2),
                      height: Math.max(18, trackHeight("a3") - 14),
                    }}
                  >
                    <div onMouseDown={(e) => { e.stopPropagation(); startBgmTrimDrag(e, "left"); }} className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-purple-200/70 z-30" title="Trim kiri BGM" />
                    <ClipWaveform mediaPath={project.soundtrack?.audioUrl} />
                    <div onMouseDown={(e) => { e.stopPropagation(); startBgmTrimDrag(e, "right"); }} className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-purple-200/70 z-30" title="Trim kanan BGM" />
                    <div className="relative z-10 flex items-center gap-2 truncate">
                      <span>🎵</span>
                      <span className="font-semibold truncate">
                        {project.soundtrack?.prompt || "Soundtrack Orisinal Flow Music"}
                      </span>
                    </div>
                    <span className="relative z-10 text-[10px] opacity-75 shrink-0">
                      {project.soundtrack?.genreOrMood || "Cinematic Ambient"} • {num(project.soundtrack?.duration, duration).toFixed(1)}s
                    </span>
                  </div>
                  )}
                </div>

                {/* OPTIONAL USER TRACKS (added from + Track) */}
                {(project.extraTracks || []).map((extra) => {
                  const laneTrack = tracks.find((t) => t.id === extra.id);
                  const laneLocked = Boolean(laneTrack?.isLocked);
                  const visualClips = extra.type === "audio"
                    ? []
                    : overlays.filter((ov) => (ov.trackId || (ov.kind === "text" ? "t1" : "v2")) === extra.id);
                  const audioClips = extra.type === "audio"
                    ? sfxClips.filter((sfx) => (sfx.trackId || "a2") === extra.id)
                    : [];
                  // Music beds (cues or the single soundtrack) can now live on
                  // an added BGM lane as well.
                  const laneCues = extra.type === "audio"
                    ? musicCues.filter((cue) => (cue.trackId || "a3") === extra.id)
                    : [];
                  const laneSoundtrack =
                    extra.type === "audio" &&
                    soundtrackIsActive &&
                    project.soundtrack?.audioUrl &&
                    (project.soundtrack.trackId || "a3") === extra.id
                      ? project.soundtrack
                      : null;
                  const empty =
                    visualClips.length === 0 &&
                    audioClips.length === 0 &&
                    laneCues.length === 0 &&
                    !laneSoundtrack;
                  return (
                    <div
                      key={extra.id}
                      data-track-lane={extra.id}
                      className={`relative flex items-center border-b border-surface shrink-0 ${
                        extra.type === "video" ? "bg-bg/30" : extra.type === "text" ? "bg-bg-2/40" : "bg-[#15120E]/40"
                      } ${dragLaneTarget === extra.id ? "ring-1 ring-inset ring-accent/70" : ""}`}
                      style={{ height: trackHeight(extra.id), order: laneOrder(extra.id) }}
                    >
                      {visualClips.map((ov) => (
                        <div
                          key={ov.id}
                          onMouseDown={(e) => startOverlayDrag(e, ov.id, ov.startTime)}
                          onClick={() => {
                            setSelectedOverlayId(ov.id);
                            setSelectedSfxId(null);
                            setBgmSelected(false);
                            setSelectedNarrationShotId(null);
                            setSelectedShotIds([]);
                          }}
                          className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] cursor-grab active:cursor-grabbing select-none overflow-hidden ${
                            selectedOverlayId === ov.id
                              ? "bg-sky-500/25 border-sky-400 text-sky-200"
                              : ov.kind === "text"
                              ? "bg-violet-950/40 border-violet-500/30 text-violet-300"
                              : "bg-sky-950/40 border-sky-500/30 text-sky-300"
                          } ${ov.enabled === false ? "opacity-40" : ""} ${laneLocked ? "cursor-not-allowed opacity-60" : ""}`}
                          style={{
                            left: `${(overlayDragPreview?.id === ov.id
                              ? overlayDragPreview.startTime
                              : overlayTrimPreview?.id === ov.id
                              ? overlayTrimPreview.startTime
                              : ov.startTime) * pxPerSec}px`,
                            width: `${Math.max(
                              32,
                              (overlayTrimPreview?.id === ov.id ? overlayTrimPreview.duration : ov.duration) * pxPerSec
                            )}px`,
                            top: Math.max(3, (trackHeight(extra.id) - Math.max(18, trackHeight(extra.id) - 14)) / 2),
                            height: Math.max(18, trackHeight(extra.id) - 14),
                          }}
                          title={`${ov.title} • geser untuk ubah waktu`}
                        >
                          <div
                            onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "left")}
                            className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-200/70 z-30"
                            title="Trim kiri overlay"
                          />
                          <span className="truncate font-mono">
                            {ov.kind === "text" ? `T • ${ov.text || ov.title}` : `${ov.kind === "image" ? "IMG" : "VID"} • ${ov.title}`}
                          </span>
                          <span className="opacity-70 shrink-0">{ov.duration.toFixed(1)}s</span>
                          <div
                            onMouseDown={(e) => startOverlayTrimDrag(e, ov.id, "right")}
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-sky-200/70 z-30"
                            title="Trim kanan overlay"
                          />
                        </div>
                      ))}
                      {audioClips.map((sfx) => (
                        <div
                          key={sfx.id}
                          onClick={() => {
                            setSelectedSfxId(sfx.id);
                            setSelectedOverlayId(null);
                            setBgmSelected(false);
                            setSelectedNarrationShotId(null);
                            setSelectedShotIds([]);
                          }}
                          onMouseDown={(e) => startSfxDrag(e, sfx.id, sfx.startTime)}
                          className={`absolute rounded border px-2 flex items-center justify-between gap-2 text-[10px] font-mono cursor-grab active:cursor-grabbing overflow-hidden ${
                            selectedSfxId === sfx.id
                              ? "bg-amber-500/25 border-amber-400 text-amber-200"
                              : "bg-amber-950/40 border-amber-500/30 text-amber-300"
                          } ${laneLocked ? "cursor-not-allowed opacity-60" : ""}`}
                          style={{
                            left: `${(sfxDragPreview?.id === sfx.id ? sfxDragPreview.startTime : sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.startTime : sfx.startTime) * pxPerSec}px`,
                            width: `${Math.max(24, (sfxTrimPreview?.id === sfx.id ? sfxTrimPreview.duration : sfx.duration) * pxPerSec)}px`,
                            top: Math.max(3, (trackHeight(extra.id) - Math.max(18, trackHeight(extra.id) - 14)) / 2),
                            height: Math.max(18, trackHeight(extra.id) - 14),
                          }}
                          title={`${sfx.title} • gain ${(sfx.gain * 100).toFixed(0)}%`}
                        >
                          <ClipWaveform mediaPath={sfx.mediaUrl} />
                          <div
                            onMouseDown={(e) => { e.stopPropagation(); startSfxTrimDrag(e, sfx.id, "left"); }}
                            className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-200/70 z-30"
                            title="Trim kiri"
                          />
                          <div
                            onMouseDown={(e) => { e.stopPropagation(); startSfxTrimDrag(e, sfx.id, "right"); }}
                            className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-amber-200/70 z-30"
                            title="Trim kanan"
                          />
                          <span className="relative z-10 truncate">🎧 {sfx.title}</span>
                          <span className="relative z-10 opacity-70 shrink-0">{(sfx.gain * 100).toFixed(0)}%</span>
                        </div>
                      ))}
                      {(() => {
                        const layout = layoutMusicCueRows(laneCues);
                        const laneHeight = trackHeight(extra.id);
                        const gap = 2;
                        const stacked = layout.rowCount > 1;
                        const rowHeight = stacked
                          ? Math.max(12, (laneHeight - gap * (layout.rowCount + 1)) / layout.rowCount)
                          : Math.max(18, laneHeight - 14);
                        return laneCues.map((cue) => {
                        const trim = cueTrimPreview?.id === cue.id ? cueTrimPreview : null;
                        const cueStart = trim?.startTime ?? num(cue.startTime, 0);
                        const cueDuration = Math.max(0.5, trim?.duration ?? num(cue.duration, duration));
                        const row = layout.rows.get(cue.id) ?? 0;
                        return (
                          <div
                            key={cue.id}
                            onMouseDown={(e) => startCueDrag(e, cue)}
                            onClick={() => {
                              setBgmSelected(true);
                              setSelectedCueId(cue.id);
                              setSelectedOverlayId(null);
                              setSelectedSfxId(null);
                              setSelectedNarrationShotId(null);
                              setSelectedShotIds([]);
                            }}
                            className={`absolute rounded border px-2 flex items-center justify-between text-[10px] font-mono text-purple-200 overflow-hidden cursor-grab active:cursor-grabbing ${
                              stacked && row === 1 ? "bg-purple-900/65" : "bg-purple-950/50"
                            } ${
                              bgmSelected && selectedCueId === cue.id
                                ? "border-purple-400 shadow-[0_0_8px_rgba(168,85,247,0.3)]"
                                : "border-purple-500/40 hover:border-purple-400/70"
                            } ${laneLocked ? "cursor-not-allowed opacity-60" : ""}`}
                            style={{
                              left: `${cueStart * pxPerSec}px`,
                              width: `${Math.max(28, cueDuration * pxPerSec)}px`,
                              top: stacked
                                ? gap + row * (rowHeight + gap)
                                : Math.max(3, (laneHeight - rowHeight) / 2),
                              height: rowHeight,
                            }}
                            title={`${cue.mood} • ${cue.prompt}`}
                          >
                            <ClipWaveform mediaPath={cue.audioUrl} />
                            <span className="relative z-10 truncate">🎵 {cue.mood}</span>
                          </div>
                        );
                        });
                      })()}
                      {laneSoundtrack && (
                        <div
                          onMouseDown={(e) => startBgmDrag(e)}
                          onClick={() => {
                            setBgmSelected(true);
                            setSelectedCueId(null);
                            setSelectedOverlayId(null);
                            setSelectedSfxId(null);
                            setSelectedNarrationShotId(null);
                            setSelectedShotIds([]);
                          }}
                          className={`absolute rounded bg-purple-950/40 border px-3 flex items-center justify-between text-[10px] font-mono text-purple-300 overflow-hidden cursor-grab active:cursor-grabbing ${
                            bgmSelected && !selectedCueId ? "border-purple-400" : "border-purple-500/30"
                          } ${laneLocked ? "cursor-not-allowed opacity-60" : ""}`}
                          style={{
                            left: `${(bgmDragPreview !== null ? bgmDragPreview : num(laneSoundtrack.startTime, 0)) * pxPerSec}px`,
                            width: `${Math.max(24, num(laneSoundtrack.duration, duration) * pxPerSec)}px`,
                            top: Math.max(3, (trackHeight(extra.id) - Math.max(18, trackHeight(extra.id) - 14)) / 2),
                            height: Math.max(18, trackHeight(extra.id) - 14),
                          }}
                          title={`${laneSoundtrack.prompt || "Soundtrack"} • BGM`}
                        >
                          <ClipWaveform mediaPath={laneSoundtrack.audioUrl} />
                          <span className="relative z-10 truncate">🎵 {laneSoundtrack.prompt || "Soundtrack"}</span>
                        </div>
                      )}
                      {empty && (
                        <span className="absolute left-3 text-[10px] text-text-muted">
                          Track tambahan kosong — klik + untuk menambah isi.
                        </span>
                      )}
                      <div className="absolute right-1 flex items-center gap-1">
                        <button
                          onClick={() => void handleTrackAdd(extra.id)}
                          className="h-6 px-2 rounded bg-surface border border-border text-[10px] text-text-secondary hover:border-accent"
                          title={`Tambah isi ke ${extra.name}`}
                        >
                          + {extra.type === "text" ? "Teks" : extra.type === "video" ? "Media" : "Audio"}
                        </button>
                        <button
                          onClick={() => removeExtraTrack(extra.id)}
                          className="h-6 px-1.5 rounded border border-border text-[10px] text-text-muted hover:border-danger hover:text-danger"
                          title={`Hapus track ${extra.name} beserta isinya`}
                        >
                          Hapus
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
        </div>
      </div>

      {/* Keyboard shortcut reference bar */}
      <div className="border-t border-border bg-bg shrink-0">
        <button
          onClick={() => setShortcutsOpen((open) => !open)}
          className="w-full h-6 px-4 flex items-center justify-between text-[10px] font-mono text-text-muted hover:text-accent transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-1.5">
            <Keyboard size={11} />
            Shortcut Keyboard Editor
          </span>
          <span className="flex items-center gap-1">
            {shortcutsOpen ? "Sembunyikan" : "Tampilkan"}
            {shortcutsOpen ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
          </span>
        </button>
        {shortcutsOpen && (
          <div className="px-4 pb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-text-muted">
            {SHORTCUT_ITEMS.map(([keys, label]) => (
              <span key={`${keys}-${label}`} className="flex items-center gap-1">
                <kbd className="px-1 py-0.5 rounded bg-surface border border-border text-accent text-[9px] font-mono">
                  {keys}
                </kbd>
                <span>{label}</span>
              </span>
            ))}
          </div>
        )}
      </div>


      {/* Marker label editor */}
      {markerEdit && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setMarkerEdit(null)}
        >
          <div
            className="w-full max-w-sm bg-surface border border-border rounded-xl p-4 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-sm font-semibold text-text-primary">
              Label Marker {formatTime(markerEdit.time)}
            </div>
            <input
              autoFocus
              value={markerEdit.label}
              onChange={(e) => setMarkerEdit({ ...markerEdit, label: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === "Enter") saveMarkerLabel();
                if (e.key === "Escape") setMarkerEdit(null);
              }}
              className="w-full px-3 py-2 rounded bg-bg border border-border text-sm text-text-primary"
              placeholder="mis. Hook, CTA, Beat drop"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setMarkerEdit(null)}
                className="px-3 py-1.5 rounded border border-border text-xs text-text-muted hover:text-text-primary"
              >
                Batal
              </button>
              <button
                onClick={saveMarkerLabel}
                className="px-3 py-1.5 rounded bg-accent text-accent-ink text-xs font-semibold"
              >
                Simpan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Registered asset picker for V2 / A2 */}
      {mediaPicker && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div>
                <div className="font-semibold text-sm text-text-primary">
                  {pickerIsAudio ? "Pilih Aset Audio" : "Pilih Aset Overlay"}
                </div>
                <div className="text-[11px] text-text-muted">
                  {pickerIsAudio ? "Hanya aset audio terdaftar." : "Hanya aset gambar/video terdaftar."}
                </div>
              </div>
              <button onClick={() => setMediaPicker(null)} className="text-text-muted hover:text-text-primary text-xs px-2 py-1 rounded border border-border">
                Tutup
              </button>
            </div>
            <div className="p-4 space-y-2 max-h-80 overflow-y-auto">
              {pickerAssets
                .filter((a) => (pickerIsAudio ? a.type === "audio" : a.type === "image" || a.type === "video"))
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => pickAsset(a)}
                    className="w-full text-left px-3 py-2 rounded-lg bg-surface border border-border hover:border-accent text-xs"
                  >
                    <div className="font-mono text-text-primary truncate">{a.filename}</div>
                    <div className="text-text-muted text-[10px]">
                      {a.type} • {a.duration ? `${Number(a.duration).toFixed(2)}s` : "-"}
                    </div>
                  </button>
                ))}
              {pickerAssets.filter((a) => (pickerIsAudio ? a.type === "audio" : a.type === "image" || a.type === "video"))
                .length === 0 && (
                <div className="text-xs text-text-muted italic p-2">Belum ada aset terdaftar untuk tipe ini. Impor berkas di bawah.</div>
              )}
            </div>
            <div className="px-4 py-3 border-t border-border flex justify-end">
              <button
                onClick={() => void importMediaForPicker(mediaPicker)}
                className="px-3 py-1.5 rounded-lg bg-surface border border-accent/40 text-accent text-xs font-semibold"
              >
                {pickerIsAudio ? "Impor Berkas Audio" : "Impor Video Overlay"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export Modal Dialog */}
      <ExportModal
        project={project}
        isOpen={isExportOpen}
        onClose={() => setIsExportOpen(false)}
        onStartExport={async (settings) => {
          if ((window as any).api?.studioRenderMaster) {
            const result = await (window as any).api.studioRenderMaster({
              project,
              settings,
            });
            if (result?.success && result.filePath) {
              const timelineRevision = project.timelineRevision || 0;
              const renderedAt = Date.now();
              onUpdateProject({
                ...project,
                renderState: {
                  status: "completed",
                  masterVideoPath: result.filePath,
                  timelineRevision,
                  executionId: project.renderState?.executionId,
                  renderedAt,
                  // The contract records exactly which timeline/prompt/media
                  // produced this master, so a later edit can mark it outdated
                  // for the right reason instead of only by timestamp.
                  contract: buildRenderContract(project, { at: renderedAt }),
                  history: [
                    ...(project.renderState?.history || []),
                    {
                      executionId: project.renderState?.executionId || `manual_${Date.now()}`,
                      path: result.filePath,
                      timelineRevision,
                      renderedAt: Date.now(),
                      valid: true,
                    },
                  ],
                },
              });
            }
            return result;
          }
          return null;
        }}
      />

      {/* On-strip transition editor: opened by clicking a transition band. */}
      {transitionPopover &&
        (() => {
          const shot = project.shots.find((s) => s.id === transitionPopover.shotId);
          if (!shot) return null;
          const edge = transitionPopover.edge;
          const current = transitionEdgeFor(shot, edge);
          const maxDuration = Math.min(TRANSITION_MAX_SECONDS, Math.max(TRANSITION_MIN_SECONDS, shot.durationSeconds || 2));
          return (
            <div
              data-transition-popover
              className="fixed z-50 w-64 bg-surface border border-border rounded-xl shadow-2xl p-2.5 text-text-primary backdrop-blur-md"
              style={{ left: `${transitionPopover.x}px`, top: `${transitionPopover.y}px` }}
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-mono text-text-muted">
                  {edge === "in" ? "TRANSISI MASUK" : "TRANSISI KELUAR"} • #{shot.shotNumber}
                </span>
                <button
                  onClick={() => setTransitionPopover(null)}
                  className="text-text-muted hover:text-text-primary text-[11px] leading-none"
                  title="Tutup"
                >
                  ✕
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                {TRANSITION_OPTIONS.map((option) => (
                  <button
                    key={option.type}
                    onClick={() => applyTransitionToShot(shot.id, edge, option.type)}
                    title={option.hint}
                    data-transition-option={option.type}
                    className={`px-1 py-1 rounded border text-[10px] flex flex-col items-center gap-0.5 transition-colors ${
                      current.type === option.type
                        ? "border-accent bg-accent/20 text-accent"
                        : "border-border text-text-secondary hover:border-accent/60"
                    }`}
                  >
                    <span className="font-mono text-[12px] leading-none">{option.glyph}</span>
                    <span className="truncate w-full text-center">{option.label}</span>
                  </button>
                ))}
              </div>
              <div className="mt-2 pt-2 border-t border-border">
                <div className="flex items-center justify-between text-[10px] text-text-muted mb-1">
                  <span>Durasi transisi</span>
                  <span className="font-mono text-accent">{current.durationSeconds.toFixed(1)}s</span>
                </div>
                <input
                  type="range"
                  min={TRANSITION_MIN_SECONDS}
                  max={maxDuration}
                  step={0.1}
                  value={current.type === "cut" ? TRANSITION_DEFAULT_SECONDS : current.durationSeconds}
                  disabled={current.type === "cut"}
                  onChange={(e) => {
                    if (current.type === "cut") return;
                    setTransitionPreview({
                      shotId: shot.id,
                      edge,
                      type: current.type,
                      durationSeconds: Number(e.target.value),
                    });
                  }}
                  onMouseUp={(e) => {
                    if (current.type === "cut") return;
                    applyTransitionToShot(shot.id, edge, current.type, Number((e.target as HTMLInputElement).value));
                  }}
                  className="w-full accent-accent disabled:opacity-40"
                  title="Geser untuk mengubah durasi transisi"
                />
              </div>
            </div>
          );
        })()}

      {/* Floating Right-Click Context Menu for Timeline Clips */}
      {clipContextMenu && (
        <div
          className="fixed z-50 bg-surface border border-border rounded-xl shadow-2xl py-1 w-52 text-xs text-text-primary backdrop-blur-md animate-in fade-in zoom-in-95"
          style={{ left: `${clipContextMenu.x}px`, top: `${clipContextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1.5 border-b border-border text-[10px] font-mono text-text-muted">
            Opsi Klip #{project.shots.find((s) => s.id === clipContextMenu.shotId)?.shotNumber || ""}
          </div>
          <button
            onClick={() => {
              const shotId = clipContextMenu.shotId;
              setClipContextMenu(null);
              handleReplaceFootage(shotId);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-accent/20 hover:text-accent flex items-center gap-2 transition-colors cursor-pointer"
          >
            <RefreshCw size={13} className="text-accent" />
            <span>Ganti Media (Replace)</span>
          </button>
          <button
            onClick={() => {
              setClipContextMenu(null);
              handleSplitAtPlayhead();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface hover:text-accent flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Scissors size={13} />
            <span>Split pada Playhead (S)</span>
          </button>
          <button
            onClick={() => {
              setClipContextMenu(null);
              handleDuplicateClip();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface hover:text-accent flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Copy size={13} />
            <span>Duplikat Klip</span>
          </button>
          <div className="h-[1px] bg-border my-1" />
          <button
            onClick={() => {
              const shotId = clipContextMenu.shotId;
              setClipContextMenu(null);
              handleMoveClip(shotId, "left");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ChevronLeft size={13} />
            <span>Geser ke Kiri</span>
          </button>
          <button
            onClick={() => {
              const shotId = clipContextMenu.shotId;
              setClipContextMenu(null);
              handleMoveClip(shotId, "right");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ChevronRight size={13} />
            <span>Geser ke Kanan</span>
          </button>
          {project.shots.find((s) => s.id === clipContextMenu.shotId)?.narration?.trim() && (
            <button
              onClick={() => {
                const shotId = clipContextMenu.shotId;
                setClipContextMenu(null);
                handleUngroupVoiceover(shotId);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-emerald-500/20 text-emerald-400 flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Mic size={13} />
              <span>Lepas Voiceover ke A2 (Ungroup)</span>
            </button>
          )}
          {selectedSfxId && (
            <button
              onClick={() => {
                const shotId = clipContextMenu.shotId;
                setClipContextMenu(null);
                handleGroupSfxToShot(shotId);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-emerald-500/20 text-emerald-400 flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Mic size={13} />
              <span>Gabungkan SFX terpilih ke Klip (Group)</span>
            </button>
          )}
          <button
            onClick={() => {
              const shotId = clipContextMenu.shotId;
              setClipContextMenu(null);
              handleMoveShotToV2(shotId);
            }}
            disabled={project.shots.length <= 1}
            className="w-full px-3 py-1.5 text-left hover:bg-sky-500/20 text-sky-400 flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-40"
          >
            <Film size={13} />
            <span>Pindahkan ke Track V2 (Overlay)</span>
          </button>
          <div className="h-[1px] bg-border my-1" />
          <button
            onClick={() => {
              setClipContextMenu(null);
              handleDeleteSelectedShot();
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-danger/20 text-danger flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Trash2 size={13} />
            <span>Hapus Klip (Delete)</span>
          </button>
        </div>
      )}

      {/* Floating Right-Click Context Menu for Track V2 Overlays */}
      {overlayContextMenu && (
        <div
          className="fixed z-50 bg-surface border border-border rounded-xl shadow-2xl py-1 w-56 text-xs text-text-primary backdrop-blur-md animate-in fade-in zoom-in-95"
          style={{ left: `${overlayContextMenu.x}px`, top: `${overlayContextMenu.y}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="px-3 py-1.5 border-b border-border text-[10px] font-mono text-sky-300">
            Opsi Overlay / Teks
          </div>
          <button
            onClick={() => {
              const ovId = overlayContextMenu.overlayId;
              setOverlayContextMenu(null);
              handleMoveOverlayToV1(ovId);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-accent/20 hover:text-accent flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Film size={13} className="text-accent" />
            <span>Pindahkan ke Track V1 (Main Shot)</span>
          </button>
          <button
            onClick={() => {
              const ovId = overlayContextMenu.overlayId;
              setOverlayContextMenu(null);
              const target = (project.overlays || []).find((o) => o.id === ovId);
              if (target) {
                const clone: OverlayClip = {
                  ...target,
                  id: `ov_${Date.now()}`,
                  startTime: Number((target.startTime + target.duration).toFixed(2)),
                };
                pushHistory({
                  ...project,
                  overlays: [...(project.overlays || []), clone],
                  updatedAt: Date.now(),
                });
                setSelectedOverlayId(clone.id);
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Copy size={13} />
            <span>Duplikat Overlay</span>
          </button>
          {(() => {
            const target = (project.overlays || []).find((o) => o.id === overlayContextMenu.overlayId);
            const hidden = target?.enabled === false;
            return (
              <button
                onClick={() => {
                  const ovId = overlayContextMenu.overlayId;
                  setOverlayContextMenu(null);
                  if (target) updateOverlay(ovId, { enabled: hidden });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
              >
                {hidden ? <Eye size={13} /> : <EyeOff size={13} />}
                <span>{hidden ? "Tampilkan Overlay" : "Sembunyikan Overlay"}</span>
              </button>
            );
          })()}
          <div className="h-[1px] bg-border my-1" />
          <button
            onClick={() => {
              const ovId = overlayContextMenu.overlayId;
              setOverlayContextMenu(null);
              moveOverlayOrder(ovId, "front");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowUpToLine size={13} />
            <span>Bawa ke Depan</span>
          </button>
          <button
            onClick={() => {
              const ovId = overlayContextMenu.overlayId;
              setOverlayContextMenu(null);
              moveOverlayOrder(ovId, "back");
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-surface flex items-center gap-2 transition-colors cursor-pointer"
          >
            <ArrowDownToLine size={13} />
            <span>Kirim ke Belakang</span>
          </button>
          <div className="h-[1px] bg-border my-1" />
          <button
            onClick={() => {
              const ovId = overlayContextMenu.overlayId;
              setOverlayContextMenu(null);
              deleteOverlay(ovId);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-danger/20 text-danger flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Trash2 size={13} />
            <span>Hapus Overlay</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** Public name for the timeline editor. StudioEditor stays as the internal alias. */
export const VideoEditor = StudioEditor;
