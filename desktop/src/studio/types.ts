import { normalizeTransition } from "./transitions.js";
import { migrateDirectorData, type DirectorData } from "./director/types.js";
import { normalizeOmniFlashModelId, type OmniFlashModelId } from "../../../shared/omniFlash.js";
import type { RenderContract } from "./renderContract.js";

export type StudioViewMode = "canvas" | "editor" | "director";

export type AspectRatio = "16:9" | "9:16" | "2.39:1" | "1:1";

export interface CharacterItem {
  id: string; // e.g. "@hero"
  name: string;
  imageRef?: string; // Data URL or local file path
  description?: string;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

/**
 * Free-standing canvas cards: a text direction, moodboard image, reusable
 * property/object, or footage reference that can be wired into shots. Media
 * files are project-local paths from the media import dialog (templates may use
 * remote moodboard URLs); their text reaches the provider prompt, while
 * connected stills/videos are composited as timeline overlays.
 */
export interface CanvasExtraNode {
  id: string;
  kind: "text" | "image" | "property" | "video";
  label: string;
  text?: string;
  mediaUrl?: string;
}

export interface CanvasEdgeRecord {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
  animated?: boolean;
  label?: string;
}

export interface CanvasLayout {
  /** 1 = legacy layout (provider wiring migrated on open), 2 = authoritative edges. */
  version: 1 | 2;
  positions: Record<string, CanvasPoint>;
  edges: CanvasEdgeRecord[];
}

export type ClipTransitionType =
  | "cut"
  | "fade"
  | "slide-left"
  | "slide-right"
  | "slide-up"
  | "slide-down"
  /** True overlap: this clip starts before the previous one ends and both are
   *  blended. The timeline shortens by the crossfade duration. */
  | "crossfade";

export interface ClipTransition {
  type: ClipTransitionType;
  /** Transition window in seconds; ignored for `cut`. */
  durationSeconds: number;
}

export interface ShotItem {
  id: string;
  shotNumber: number;
  shotType: "Wide" | "Close-up" | "Medium" | "Drone" | "POV" | "Over-the-shoulder";
  characters: string[]; // e.g. ["@hero"]
  visualPrompt: string;
  /** Explicit dialogue the video generator should speak; narration never goes here. */
  dialogue?: string;
  narration?: string;
  sfx?: string;
  durationSeconds: number;
  trimStart?: number; // In-point offset into source media in seconds (default 0)
  trimEnd?: number; // Out-point offset into source media in seconds
  sourceDuration?: number; // True validated duration of source asset
  validatedDuration?: number; // FFprobe-validated duration of the current asset
  /** Transition entering this clip on V1 (default: hard cut). */
  transitionIn?: ClipTransition;
  /** Transition leaving this clip on V1 (default: hard cut). */
  transitionOut?: ClipTransition;
  /** Picture transform on V1: offset from centre, scale, rotation, opacity. */
  transform?: {
    /** Horizontal offset as a fraction of the canvas width (-1..1). */
    x: number;
    /** Vertical offset as a fraction of the canvas height (-1..1). */
    y: number;
    scale: number;
    rotation: number;
    opacity: number;
  };
  ttsAudioPath?: string; // Local path to generated Edge-TTS MP3
  ttsAssetId?: string;
  ttsDuration?: number; // True validated duration of narration audio
  ttsTrimStart?: number; // In-point offset into the TTS file after a split
  /** Independent narration placement on the timeline (seconds, relative to shot start). */
  narrationStartOffset?: number;
  /** Independent narration duration on the timeline (seconds). */
  narrationDuration?: number;
  /** In-point offset into the narration audio file (seconds). */
  narrationTrimStart?: number;
  /** Narration gain (0..2). */
  narrationGain?: number;
  /** Per-clip narration fade envelope; absent falls back to the voiceover fades. */
  narrationFadeIn?: number;
  narrationFadeOut?: number;
  referenceImage?: string; // Local path of the shot's reference image
  referenceNote?: string; // Description of the reference image sent with the prompt
  assetId?: string; // Canonical asset reference
  status: "idle" | "queued" | "rendering" | "completed" | "error";
  progressPercent?: number;
  videoUrl?: string; // URL / local path to generated/imported .mp4
  /** Optional music mood override for automatic film scoring ("auto" = detect). */
  musicMood?: string;
  errorMsg?: string;
  /** Set by the canvas execution gate: disconnected shots are excluded from
   *  the canonical composition/preview/export so the editor shows exactly the
   *  master that Auto-Pilot rendered. Cleared on the next connected run. */
  excludedFromRender?: boolean;
}

export interface SoundtrackItem {
  prompt: string;
  genreOrMood: string;
  durationSeconds: number;
  audioUrl?: string;
  assetId?: string;
  status: "idle" | "rendering" | "completed";
  /** When this bed was generated/imported; newer wins over stale mood cues. */
  updatedAt?: number;
  volume: number; // 0 to 1
  /** Independent placement/duration on the timeline (seconds). */
  startTime?: number;
  duration?: number;
  trimStart?: number;
  /** Optional lane override so the bed can live on an added BGM track. */
  trackId?: string;
  /** True when the Soundtrack node was disconnected from Flow Music for the
   *  rendered master; the asset is kept but BGM is excluded from composition. */
  excludedFromRender?: boolean;
  /** Optional BGM fade envelope in seconds; absent keeps the historical
   *  0.75s (or a quarter of the project when shorter) fade. */
  fadeIn?: number;
  fadeOut?: number;
  /** Duck the bed while narration plays; absent keeps the historical ducking. */
  duck?: boolean;
}

export interface MusicCue {
  id: string;
  mood: string;
  prompt: string;
  startTime: number;
  duration: number;
  audioUrl?: string;
  assetId?: string;
  /** "library" reuses a remembered track; "generated" is newly produced. */
  source?: "library" | "generated" | "manual";
  /** When this cue was produced; newer cues supersede an older soundtrack. */
  updatedAt?: number;
  status: "idle" | "rendering" | "completed" | "failed";
  error?: string;
  volume?: number;
  /** Optional lane override so a cue can live on an added BGM track. */
  trackId?: string;
  /** In-point into the cue audio (seconds); used after a split. */
  trimStart?: number;
  fadeIn?: number;
  fadeOut?: number;
  /** Duck this cue while narration plays; absent keeps the historical ducking. */
  duck?: boolean;
  /** Shots covered by this cue; used by the timeline to keep cue edges on cuts. */
  shotIds?: string[];
  excludedFromRender?: boolean;
}

export interface VoiceoverItem {
  voiceName: string; // e.g. "id-ID-ArdiNeural", "gtts:id", "gtts:en"
  ttsProvider?: "edge" | "google" | "elevenlabs" | "cartesia";
  /** Edge-TTS voice used automatically when ElevenLabs is unavailable. */
  fallbackVoice?: string;
  audioUrl?: string;
  subtitlesUrl?: string;
  subtitlesData?: Array<{ start: number; end: number; text: string }>;
  status: "idle" | "rendering" | "completed";
  volume: number;
  /** Optional narration fade envelope in seconds (per narration clip). */
  fadeIn?: number;
  fadeOut?: number;
}

// Text/subtitle styling. All fields optional on persisted overlays; defaults
// reproduce the historical plain-white centred caption.
export interface TextOverlayStyle {
  /** Font size as a fraction of canvas height. Default 0.055. */
  fontScale: number;
  /** `#RRGGBB` text colour. Default #FFFFFF. */
  color: string;
  /** `#RRGGBB` outline colour. Default #000000. */
  outlineColor: string;
  /** Outline width in composition pixels. Default 2. */
  outlineWidth: number;
  align: "left" | "center" | "right";
  /** `#RRGGBB` caption box colour. Default #000000. */
  background: string;
  /** 0 = no box, 1 = solid. Default 0. */
  backgroundOpacity: number;
  /** Bold text weight. Absent keeps the legacy bold caption. */
  bold?: boolean;
}

// Canonical Multitrack Timeline Data Model
export interface OverlayClip {
  id: string;
  /** Optional extra visual track id; absent keeps the legacy V2/T1 lane. */
  trackId?: string;
  kind: "image" | "video" | "text";
  title: string;
  mediaUrl?: string;
  text?: string;
  startTime: number;
  duration: number;
  sourceDuration: number;
  trimStart: number;
  /** Fraction of canvas width/height offset from centre (-1..1). */
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  enabled: boolean;
  /** Optional text styling (text overlays only). */
  textStyle?: Partial<TextOverlayStyle>;
}

export interface SfxClip {
  id: string;
  /** Optional extra audio track id; absent keeps the legacy A2 lane. */
  trackId?: string;
  title: string;
  mediaUrl: string;
  startTime: number;
  duration: number;
  sourceDuration: number;
  trimStart: number;
  gain: number;
  fadeIn: number;
  fadeOut: number;
  enabled: boolean;
}

/** Optional user-added lane. The six default lanes are always present. */
export interface ExtraTrack {
  id: string;
  type: "video" | "text" | "audio";
  name: string;
  /** Display role for extra audio lanes. */
  role?: "voice" | "sfx" | "bgm";
}

export interface TimelineClipModel {
  id: string;
  shotId?: string;
  trackId: string;
  title: string;
  startTime: number; // Placement timestamp in seconds on timeline
  duration: number; // Duration in seconds on timeline
  sourceDuration: number; // Original source media duration
  trimStart: number; // In-point offset into source media (default 0)
  trimEnd: number; // Out-point offset into source media
  type: "video" | "audio" | "image" | "text";
  mediaUrl?: string; // Physical file path or media:/// URI
  color?: string;
  volume?: number;
  metadata?: Record<string, any>;
}

export interface TimelineTrackModel {
  id: string;
  type: "video" | "audio" | "overlay";
  name: string;
  isMuted: boolean;
  isLocked: boolean;
  isSolo: boolean;
  isVisible: boolean;
  volume: number;
  clips: TimelineClipModel[];
}

export interface MultitrackTimelineModel {
  version: number;
  tracks: TimelineTrackModel[];
  totalDurationSeconds: number;
}

// Canonical Asset Model
export interface CanonicalAsset {
  id: string;
  type: "video" | "audio" | "image" | "subtitle";
  filePath: string;
  filename: string;
  sizeBytes: number;
  duration?: number;
  width?: number;
  height?: number;
  fps?: number;
  codec?: string;
  audioCodec?: string;
  sampleRate?: number;
  shotId?: string;
  jobId?: string;
  provider?: string;
  createdAt: number;
  isValid: boolean;
  validationError?: string;
}

export interface AssetReplacementRecord {
  id: string;
  projectId: string;
  executionId: string;
  nodeId: string;
  shotId?: string;
  previousAssetId?: string;
  previousPath?: string;
  newAssetId: string;
  newPath: string;
  at: number;
}

export interface RenderHistoryEntry {
  executionId: string;
  path: string;
  timelineRevision: number;
  renderedAt: number;
  valid: boolean;
}

export interface StudioRenderState {
  status: "none" | "rendering" | "completed" | "failed" | "outdated";
  masterVideoPath?: string;
  timelineRevision: number;
  executionId?: string;
  renderedAt?: number;
  error?: string;
  history: RenderHistoryEntry[];
  /** Inputs the master was rendered from; a mismatch marks it outdated. */
  contract?: RenderContract;
}

// Provider Capability Model
export interface ProviderCapability {
  provider: "google_flow" | "flow_music" | "edge_tts" | "ffmpeg";
  supportedAspectRatios: string[];
  supportedDurations: number[];
  supportedModes: string[];
  lastVerifiedAt: number;
  isReady: boolean;
  restrictions?: string[];
}

export interface StudioProject {
  schemaVersion: number; // 2 for canonical hybrid production
  id: string;
  /** Monotonic project document revision; guards late async writes. */
  revision?: number;
  templateId?: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  aspectRatio: AspectRatio;
  targetAccountId?: string; // Selected Google Flow account (e.g. FLOW 1)
  /** Omni Flash revision every shot of this project is generated with. */
  videoModel?: OmniFlashModelId;
  directorPreset: string;
  /** Project-wide visual style appended to every shot prompt. */
  visualStyle?: string;
  scriptPayload: string; // Raw or JSON blueprint
  characters: CharacterItem[];
  shots: ShotItem[];
  soundtrack: SoundtrackItem;
  /** Automatic film-scoring cues; when present they replace the single BGM bed. */
  musicCues?: MusicCue[];
  voiceover: VoiceoverItem;
  autoDuckingDb: number; // e.g. -18
  burnSubtitles: boolean;
  exportSettings: {
    format: "mp4" | "prores";
    resolution: "1080p" | "4k" | "720p";
    fps: 24 | 30 | 60;
    bitrateMbps: number;
  };
  timeline?: MultitrackTimelineModel;
  timelineRevision?: number;
  assets?: Record<string, CanonicalAsset>;
  assetHistory?: AssetReplacementRecord[];
  renderState?: StudioRenderState;
  activeExecutionId?: string;
  overlays?: OverlayClip[];
  sfxClips?: SfxClip[];
  /** User-added optional lanes rendered below the default six tracks. */
  extraTracks?: ExtraTrack[];
  /** Optional lane order (top to bottom); absent keeps the default order. */
  trackOrder?: string[];
  /** Timeline markers in seconds, persisted with the project. */
  timelineMarkers?: number[];
  /** Optional user labels keyed by marker time (`seconds.toFixed(2)`). */
  timelineMarkerLabels?: Record<string, string>;
  /** Persisted per-track row heights (presentation only, never composition). */
  trackHeights?: Partial<Record<string, number>>;
  trackStates?: Partial<
    Record<string, { muted?: boolean; visible?: boolean; solo?: boolean; locked?: boolean; volume?: number }>
  >;
  canvasLayout?: CanvasLayout;
  /** Extra canvas cards (text/image/video) persisted with the project. */
  canvasNodes?: CanvasExtraNode[];
  /** Creative Director workspace attached to this project (episode plan + shots). */
  directorData?: DirectorData;
}

export interface FlowTemplate {
  id: string;
  title: string;
  category: "creator" | "ads" | "film" | "ambience" | "motion";
  badge: string;
  description: string;
  aspectRatio: AspectRatio;
  estimatedDuration: string;
  thumbnailUrl?: string;
  defaultProject: Partial<StudioProject>;
}

export type FlowGenerationState =
  | "WEBVIEW_CREATED"
  | "PAGE_LOADING"
  | "PAGE_LOADED"
  | "AUTHENTICATING"
  | "AUTHENTICATED"
  | "PROVIDER_READY"
  | "GENERATION_READY"
  | "GENERATION_SUBMITTING"
  | "SUBMISSION_ATTEMPTED"
  | "SUBMISSION_CONFIRMED"
  | "GENERATION_ACCEPTED"
  | "GENERATION_STARTED"
  | "GENERATION_RUNNING"
  | "GENERATION_IN_PROGRESS"
  | "GENERATION_COMPLETED"
  | "RESULT_AVAILABLE"
  | "RESULT_RESOLVED"
  | "DOWNLOADING"
  | "DOWNLOAD_STARTED"
  | "DOWNLOAD_COMPLETED"
  | "ASSET_VALIDATED"
  | "ASSET_REGISTERED"
  | "COMPLETED"
  | "GENERATION_FAILED"
  | "DOWNLOAD_FAILED"
  | "VALIDATION_FAILED"
  | "FAILED";

export type FlowConnectionStatus =
  | "NOT_INITIALIZED"
  | "INITIALIZING"
  | "LOADING"
  | "AUTHENTICATING"
  | "CONNECTED"
  | "DISCONNECTED"
  | "NAVIGATION_ERROR"
  | "PROVIDER_ERROR"
  | "CONNECTING"
  | "AUTH_REQUIRED"
  | "FLOW_UNAVAILABLE"
  | "READY"
  | "ERROR";

export type NodeVisualStatus =
  | "idle"
  | "queued"
  | "ready"
  | "running"
  | "generating"
  | "generation_completed"
  | "resolving_result"
  | "downloading"
  | "validating"
  | "registering"
  | "waiting"
  | "completed"
  | "download_failed"
  | "generation_failed"
  | "failed"
  | "blocked"
  | "cancelled"
  | "skipped"
  | "retrying";

export interface FlowJob {
  jobId: string;
  projectId: string;
  nodeId?: string;
  shotId?: string;
  accountId: string;
  profileId: string;
  provider: string;
  prompt: string;
  /** Prompt policy version used when the job was submitted. */
  promptVersion?: number;
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationSeconds: number;
  videoModel?: string;
  shotNumber?: number;
  stage?: FlowGenerationState;
  startedAt?: number;
  lastProgressAt?: number;
  timeoutAt?: number;
  errorCode?: string;
  errorMessage?: string;
  retryCount?: number;
  correlationId?: string;
  providerEvidence?: {
    promptSelector?: string;
    verifiedInputText?: string;
    appliedAspectRatio?: string;
    appliedDurationSeconds?: number;
    clickTimestamp?: number;
    acceptanceEvidence?: string;
    generationStatus?: string;
    resultVideoUrl?: string;
    verifiedAt?: number;
  };
  status:
    | "DRAFT"
    | "VALIDATING"
    | "QUEUED"
    | "CHECKING_PROVIDER_CAPABILITIES"
    | "CONFIGURING"
    | "VERIFYING_CONFIGURATION"
    | "PREPARING_PROMPT"
    | "SUBMITTING"
    | "VERIFYING_SUBMISSION"
    | "SUBMITTED"
    | "GENERATING"
    | "VERIFYING_RESULT"
    | "COMPLETED"
    | "DOWNLOADING"
    | "DOWNLOADED"
    | "VALIDATING_ASSET"
    | "READY"
    | "FAILED"
    | "CANCELLED"
    | "AUTH_REQUIRED"
    | "TIMEOUT";
  progressPercent: number;
  statusMessage?: string;
  flowTaskId?: string;
  flowVideoUrl?: string;
  downloadedAssetPath?: string;
  requestedConfig?: any;
  appliedConfig?: any;
  verifiedConfig?: {
    aspectRatio?: string;
    durationSeconds?: number;
    videoModel?: string;
    mode?: string;
    verifiedAt?: number;
  };
  actualOutputConfig?: any;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * Migration helper to ensure legacy projects (v1) conform to canonical v2 schema.
 */
function migrateTransitionField(value: any): ClipTransition | undefined {
  const normalized = normalizeTransition(value);
  return normalized.type === "cut" ? undefined : normalized;
}

/**
 * Persisted track heights must belong to a real timeline track. Unknown keys
 * (renamed or removed tracks in older projects) were clamped and kept forever,
 * so the editor rendered dead resize handles with no track behind them.
 */
function normalizeTrackHeights(
  raw: any,
  extraTrackIds: string[]
): Partial<Record<string, number>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  // Mirrors DEFAULT_TRACK_ORDER in trackState.ts. Kept local because this module
  // is also compiled by the Electron (node16) project, where importing that file
  // would pull in its extensionless imports.
  const allowed = new Set<string>(["v1", "v2", "t1", "a1", "a2", "a3"]);
  extraTrackIds.forEach((id) => allowed.add(id));
  return Object.fromEntries(
    Object.entries(raw)
      .filter(
        ([key, value]) =>
          allowed.has(key) && typeof value === "number" && Number.isFinite(value)
      )
      .map(([key, value]) => [key, Math.max(32, Math.min(140, Math.round(value as number)))])
  ) as Partial<Record<string, number>>;
}

export function migrateStudioProject(raw: any): StudioProject {
  if (!raw) {
    throw new Error("Invalid project payload for migration");
  }

  const shots: ShotItem[] = Array.isArray(raw.shots)
    ? raw.shots.map((s: any, idx: number) => ({
        id: s.id || `shot-${idx + 1}`,
        shotNumber: s.shotNumber || idx + 1,
        shotType: s.shotType || "Wide",
        characters: Array.isArray(s.characters) ? s.characters : [],
        visualPrompt: s.visualPrompt || "",
        dialogue: typeof s.dialogue === "string" ? s.dialogue : "",
        narration: s.narration || "",
        narrationGain:
          typeof s.narrationGain === "number" && Number.isFinite(s.narrationGain)
            ? Math.max(0, s.narrationGain)
            : undefined,
        narrationStartOffset:
          typeof s.narrationStartOffset === "number" && Number.isFinite(s.narrationStartOffset)
            ? s.narrationStartOffset
            : undefined,
        narrationDuration:
          typeof s.narrationDuration === "number" && Number.isFinite(s.narrationDuration)
            ? s.narrationDuration
            : undefined,
        narrationTrimStart:
          typeof s.narrationTrimStart === "number" && Number.isFinite(s.narrationTrimStart)
            ? s.narrationTrimStart
            : undefined,
        narrationFadeIn:
          typeof s.narrationFadeIn === "number" && Number.isFinite(s.narrationFadeIn)
            ? Math.max(0, s.narrationFadeIn)
            : undefined,
        narrationFadeOut:
          typeof s.narrationFadeOut === "number" && Number.isFinite(s.narrationFadeOut)
            ? Math.max(0, s.narrationFadeOut)
            : undefined,
        sfx: s.sfx || "",
        durationSeconds: s.durationSeconds || 5,
        trimStart: typeof s.trimStart === "number" ? s.trimStart : 0,
        trimEnd: typeof s.trimEnd === "number" ? s.trimEnd : (s.durationSeconds || 5),
        sourceDuration: s.sourceDuration || s.durationSeconds || 5,
        validatedDuration: typeof s.validatedDuration === "number" ? s.validatedDuration : undefined,
        transitionIn: migrateTransitionField(s.transitionIn),
        transitionOut: migrateTransitionField(s.transitionOut),
        ttsAudioPath: s.ttsAudioPath,
        ttsAssetId: s.ttsAssetId,
        ttsDuration: s.ttsDuration,
        ttsTrimStart: typeof s.ttsTrimStart === "number" ? s.ttsTrimStart : 0,
        referenceImage: typeof s.referenceImage === "string" ? s.referenceImage : undefined,
        referenceNote: typeof s.referenceNote === "string" ? s.referenceNote : undefined,
        assetId: s.assetId,
        status: s.status || "idle",
        progressPercent: s.progressPercent || 0,
        videoUrl: s.videoUrl,
        musicMood: typeof s.musicMood === "string" ? s.musicMood : undefined,
        errorMsg: s.errorMsg,
        excludedFromRender: s.excludedFromRender === true ? true : undefined,
      }))
    : [];

  return {
    schemaVersion: 2,
    id: raw.id || `proj_${Date.now()}`,
    revision: typeof raw.revision === "number" ? raw.revision : 0,
    templateId: raw.templateId,
    title: raw.title || "Untitled Studio Project",
    createdAt: raw.createdAt || Date.now(),
    updatedAt: raw.updatedAt || Date.now(),
    aspectRatio: raw.aspectRatio || "16:9",
    targetAccountId: raw.targetAccountId,
    videoModel: normalizeOmniFlashModelId(raw.videoModel),
    directorPreset: raw.directorPreset || "Cinematic Commercial",
    visualStyle: typeof raw.visualStyle === "string" ? raw.visualStyle : undefined,
    scriptPayload: raw.scriptPayload || "",
    characters: Array.isArray(raw.characters) ? raw.characters : [],
    shots,
    soundtrack: raw.soundtrack || {
      prompt: "Cinematic Modern Ambient Score",
      genreOrMood: "Cinematic",
      durationSeconds: 15,
      volume: 0.5,
      status: "idle",
    },
    musicCues: Array.isArray(raw.musicCues)
      ? raw.musicCues
          .filter((cue: any) => cue && typeof cue.id === "string")
          .map((cue: any) => ({
            id: cue.id,
            mood: typeof cue.mood === "string" ? cue.mood : "neutral",
            prompt: typeof cue.prompt === "string" ? cue.prompt : "",
            startTime: Number.isFinite(Number(cue.startTime)) ? Number(cue.startTime) : 0,
            duration: Number.isFinite(Number(cue.duration)) ? Number(cue.duration) : 0,
            audioUrl: typeof cue.audioUrl === "string" ? cue.audioUrl : undefined,
            assetId: typeof cue.assetId === "string" ? cue.assetId : undefined,
            source:
              cue.source === "library" || cue.source === "generated" || cue.source === "manual"
                ? cue.source
                : undefined,
            status:
              cue.status === "completed" || cue.status === "rendering" || cue.status === "failed"
                ? cue.status
                : "idle",
            error: typeof cue.error === "string" ? cue.error : undefined,
            volume: Number.isFinite(Number(cue.volume)) ? Number(cue.volume) : undefined,
            trackId: typeof cue.trackId === "string" && cue.trackId ? cue.trackId : undefined,
            trimStart: Number.isFinite(Number(cue.trimStart)) ? Number(cue.trimStart) : undefined,
            fadeIn: Number.isFinite(Number(cue.fadeIn)) ? Number(cue.fadeIn) : undefined,
            fadeOut: Number.isFinite(Number(cue.fadeOut)) ? Number(cue.fadeOut) : undefined,
            duck: cue.duck === false ? false : undefined,
            shotIds: Array.isArray(cue.shotIds)
              ? cue.shotIds.filter((id: any) => typeof id === "string")
              : undefined,
            excludedFromRender: cue.excludedFromRender === true ? true : undefined,
            updatedAt: Number.isFinite(Number(cue.updatedAt)) ? Number(cue.updatedAt) : undefined,
          }))
      : undefined,
    voiceover: raw.voiceover || {
      voiceName: "id-ID-ArdiNeural",
      volume: 1.0,
      status: "idle",
    },
    autoDuckingDb: typeof raw.autoDuckingDb === "number" ? raw.autoDuckingDb : -18,
    burnSubtitles: typeof raw.burnSubtitles === "boolean" ? raw.burnSubtitles : true,
    exportSettings: raw.exportSettings || {
      format: "mp4",
      resolution: "1080p",
      fps: 30,
      bitrateMbps: 16,
    },
    timeline: raw.timeline,
    timelineRevision: typeof raw.timelineRevision === "number" ? raw.timelineRevision : 0,
    assets: raw.assets || {},
    assetHistory: Array.isArray(raw.assetHistory) ? raw.assetHistory : [],
    renderState:
      raw.renderState && typeof raw.renderState === "object"
        ? {
            status: raw.renderState.status || "none",
            masterVideoPath: raw.renderState.masterVideoPath,
            timelineRevision: raw.renderState.timelineRevision || 0,
            executionId: raw.renderState.executionId,
            renderedAt: raw.renderState.renderedAt,
            error: raw.renderState.error,
            history: Array.isArray(raw.renderState.history) ? raw.renderState.history : [],
          }
        : { status: "none", timelineRevision: 0, history: [] },
    activeExecutionId: raw.activeExecutionId,
    overlays: Array.isArray(raw.overlays) ? raw.overlays : [],
    sfxClips: Array.isArray(raw.sfxClips) ? raw.sfxClips : [],
    extraTracks: Array.isArray(raw.extraTracks)
      ? raw.extraTracks.filter(
          (track: any) =>
            track &&
            typeof track.id === "string" &&
            (track.type === "video" || track.type === "text" || track.type === "audio")
        )
      : [],
    trackOrder: Array.isArray(raw.trackOrder)
      ? raw.trackOrder.filter((id: any) => typeof id === "string")
      : undefined,
    timelineMarkers: Array.isArray(raw.timelineMarkers)
      ? raw.timelineMarkers.filter((m: any) => typeof m === "number" && Number.isFinite(m) && m >= 0)
      : [],
    timelineMarkerLabels:
      raw.timelineMarkerLabels && typeof raw.timelineMarkerLabels === "object"
        ? Object.fromEntries(
            Object.entries(raw.timelineMarkerLabels).filter(
              ([key, value]) => Number.isFinite(Number(key)) && typeof value === "string"
            )
          ) as Record<string, string>
        : {},
    trackStates: raw.trackStates || {},
    trackHeights: normalizeTrackHeights(
      raw.trackHeights,
      Array.isArray(raw.extraTracks)
        ? raw.extraTracks
            .map((track: any) => track?.id)
            .filter((id: any): id is string => typeof id === "string" && !!id)
        : []
    ),
    directorData: migrateDirectorData(raw.directorData),
    canvasNodes: Array.isArray(raw.canvasNodes)
      ? raw.canvasNodes
          .filter((node: any) => node && typeof node.id === "string")
          .map((node: any) => ({
            id: node.id,
            kind:
              node.kind === "image" || node.kind === "video" || node.kind === "property"
                ? node.kind
                : "text",
            label: typeof node.label === "string" ? node.label : "Node",
            text: typeof node.text === "string" ? node.text : undefined,
            mediaUrl: typeof node.mediaUrl === "string" ? node.mediaUrl : undefined,
          }))
      : [],
    canvasLayout:
      raw.canvasLayout && typeof raw.canvasLayout === "object"
        ? {
            version: raw.canvasLayout.version === 2 ? 2 : 1,
            positions: raw.canvasLayout.positions || {},
            edges: Array.isArray(raw.canvasLayout.edges) ? raw.canvasLayout.edges : [],
          }
        : undefined,
  };
}
