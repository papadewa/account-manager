/**
 * Film-scoring primitives shared by the Electron pipeline, the timeline
 * builder, and the editor UI.
 *
 * The goal is not to imitate a composer, but to keep music continuous across
 * consecutive shots with the same mood and to change it only when the mood
 * actually changes. Manual per-shot mood overrides always win over detection.
 */

export type ShotMood =
  | "calm"
  | "tension"
  | "sad"
  | "joy"
  | "action"
  | "epic"
  | "mystery"
  | "neutral";

export const SHOT_MOODS: ShotMood[] = [
  "calm",
  "tension",
  "sad",
  "joy",
  "action",
  "epic",
  "mystery",
  "neutral",
];

export const MOOD_LABELS: Record<ShotMood, string> = {
  calm: "Tenang / Damai",
  tension: "Tegang / Suspense",
  sad: "Sedih / Emosional",
  joy: "Ceria / Hangat",
  action: "Aksi / Cepat",
  epic: "Epik / Megah",
  mystery: "Misteri / Misterius",
  neutral: "Netral / Ambient",
};

const MOOD_MUSIC_PROMPTS: Record<ShotMood, string> = {
  calm:
    "calm cinematic ambient score, soft piano and warm strings, gentle pads, slow tempo, intimate and peaceful",
  tension:
    "suspense cinematic score, low pulsing strings, subtle heartbeat percussion, dissonant drones, slowly building tension",
  sad:
    "emotional cinematic score, solo piano and cello, melancholic melody, slow tempo, heartfelt and fragile",
  joy:
    "uplifting cinematic score, bright piano, warm strings, light percussion, hopeful and playful",
  action:
    "action cinematic score, driving percussion, staccato strings, brass hits, fast tempo, energetic and relentless",
  epic:
    "epic orchestral score, soaring strings, powerful brass, thundering drums, triumphant and cinematic",
  mystery:
    "mysterious cinematic score, eerie textures, muted piano, low woodwinds, suspenseful and enigmatic",
  neutral:
    "cinematic background score, neutral ambient orchestration, subtle strings and pads, unobtrusive",
};

const MOOD_KEYWORDS: Record<ShotMood, string[]> = {
  calm: [
    "calm",
    "peace",
    "peaceful",
    "soft",
    "gentle",
    "quiet",
    "serene",
    "sunrise",
    "sunset",
    "tenang",
    "damai",
    "lembut",
    "pagi",
    "senja",
    "sejuk",
  ],
  tension: [
    "tension",
    "suspense",
    "threat",
    "danger",
    "dark",
    "shadow",
    "nervous",
    "anxious",
    "tegang",
    "bahaya",
    "ancaman",
    "gelap",
    "curiga",
    "cemas",
    "menegangkan",
  ],
  sad: [
    "sad",
    "cry",
    "tears",
    "loss",
    "grief",
    "lonely",
    "melancholy",
    "sorrow",
    "sedih",
    "menangis",
    "kehilangan",
    "duka",
    "pilu",
    "sepi",
    "air mata",
  ],
  joy: [
    "happy",
    "joy",
    "smile",
    "laugh",
    "celebrate",
    "warm",
    "hopeful",
    "senang",
    "bahagia",
    "tawa",
    "syukur",
    "gembira",
    "ceria",
    "hangat",
  ],
  action: [
    "action",
    "fight",
    "chase",
    "run",
    "explosion",
    "battle",
    "fast",
    "impact",
    "aksi",
    "bertarung",
    "kejar",
    "ledakan",
    "perang",
    "cepat",
    "benturan",
  ],
  epic: [
    "epic",
    "hero",
    "triumph",
    "victory",
    "majestic",
    "grand",
    "megah",
    "pahlawan",
    "kemenangan",
    "agung",
    "hebat",
    "jaya",
  ],
  mystery: [
    "mystery",
    "mysterious",
    "secret",
    "hidden",
    "clue",
    "enigma",
    "misteri",
    "rahasia",
    "bayangan",
    "teka-teki",
    "petunjuk",
    "tersembunyi",
  ],
  neutral: [],
};

export interface ScoringShotInput {
  id: string;
  shotNumber?: number;
  shotType?: string;
  visualPrompt?: string;
  narration?: string;
  sfx?: string;
  durationSeconds: number;
  trimStart?: number;
  sourceDuration?: number;
  validatedDuration?: number;
  /** Explicit per-shot override from the editor; "auto" or empty = detect. */
  musicMood?: string;
}

export interface ShotWindow {
  shotId: string;
  shotNumber: number;
  start: number;
  duration: number;
}

function normalizeMood(value: unknown): ShotMood | null {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw === "auto") return null;
  return (SHOT_MOODS as string[]).includes(raw) ? (raw as ShotMood) : null;
}

/** Detects a mood from the shot text. Explicit `musicMood` always wins. */
export function detectShotMood(shot: ScoringShotInput): ShotMood {
  const explicit = normalizeMood((shot as any).musicMood);
  if (explicit) return explicit;

  const haystack = [
    shot.visualPrompt,
    shot.narration,
    shot.sfx,
    shot.shotType,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  let bestMood: ShotMood = "neutral";
  let bestScore = 0;
  for (const mood of SHOT_MOODS) {
    let score = 0;
    for (const keyword of MOOD_KEYWORDS[mood]) {
      if (haystack.includes(keyword)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestMood = mood;
    }
  }
  return bestMood;
}

/**
 * Frame-quantized shot windows, matching buildMultitrackTimeline and
 * buildComposition so cue boundaries land exactly on visual cuts.
 */
export function computeShotWindows(
  shots: ScoringShotInput[],
  fps = 30
): ShotWindow[] {
  const safeFps = Math.max(1, Math.round(Number(fps) || 30));
  let cursor = 0;
  return (shots || []).map((shot) => {
    const trimStart = Number(shot.trimStart) || 0;
    const requested = Number(
      (shot.durationSeconds || shot.validatedDuration || 5).toFixed(2)
    );
    const sourceDuration =
      Number(shot.sourceDuration) || Number(shot.validatedDuration) || requested;
    const available = sourceDuration - trimStart;
    const clamped = Math.max(
      0.5,
      available > 0 ? Math.min(requested, available) : requested
    );
    const duration = Math.round(clamped * safeFps) / safeFps;
    const window: ShotWindow = {
      shotId: shot.id,
      shotNumber: shot.shotNumber || 0,
      start: cursor,
      duration,
    };
    cursor += duration;
    return window;
  });
}

export interface MoodRun {
  mood: ShotMood;
  shotIds: string[];
  shotNumbers: number[];
  start: number;
  duration: number;
}

/**
 * Groups consecutive shots with the same mood. A run is the unit of music:
 * one continuous cue, not one cue per shot.
 */
export function buildMoodRuns(
  shots: ScoringShotInput[],
  fps = 30
): MoodRun[] {
  const windows = computeShotWindows(shots, fps);
  const windowById = new Map(windows.map((w) => [w.shotId, w]));
  const runs: MoodRun[] = [];

  for (const shot of shots || []) {
    const mood = detectShotMood(shot);
    const window = windowById.get(shot.id);
    if (!window) continue;
    const last = runs[runs.length - 1];
    if (last && last.mood === mood) {
      last.shotIds.push(shot.id);
      last.shotNumbers.push(window.shotNumber);
      last.duration = window.start + window.duration - last.start;
    } else {
      runs.push({
        mood,
        shotIds: [shot.id],
        shotNumbers: [window.shotNumber],
        start: window.start,
        duration: window.duration,
      });
    }
  }
  return runs;
}

/** Builds the Flow Music prompt for one mood run. */
export function buildCuePrompt(params: {
  mood: ShotMood | string;
  projectTitle?: string;
  directorPreset?: string;
  visualStyle?: string;
  shotPrompts?: string[];
}): string {
  const mood = (normalizeMood(params.mood) || "neutral") as ShotMood;
  const base = MOOD_MUSIC_PROMPTS[mood];
  const context = [
    params.projectTitle ? `for the film "${params.projectTitle}"` : "",
    params.directorPreset ? `director style: ${params.directorPreset}` : "",
    params.visualStyle ? `visual tone: ${params.visualStyle}` : "",
    params.shotPrompts?.length
      ? `scene content: ${params.shotPrompts.slice(0, 2).join("; ")}`
      : "",
  ]
    .filter(Boolean)
    .join(", ");
  return [
    base,
    context,
    "instrumental only, no vocals, no lyrics, cinematic mix, seamless, loopable",
  ]
    .filter(Boolean)
    .join(", ");
}

/** Stable key used by the music library to recognise the same request. */
export function cueSignature(params: {
  mood: string;
  prompt: string;
  durationSeconds: number;
}): string {
  const normalized = String(params.prompt || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  return `${String(params.mood || "").toLowerCase()}|${Math.round(
    Number(params.durationSeconds) || 0
  )}|${normalized}`;
}
