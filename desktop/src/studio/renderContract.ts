/**
 * Deterministic description of the picture the editor promises to render.
 *
 * A master is only trustworthy if the timeline revision, prompt policy and
 * media files are the same ones the user reviewed. Hashing lightweight media
 * identity (path + size + mtime where available) avoids a full asset read while
 * still catching a replaced/trimmed file.
 */

import { SHOT_PROMPT_VERSION } from "../../../shared/shotPrompt.js";
import type { StudioProject } from "./types.js";

export interface RenderContract {
  version: 1;
  timelineRevision: number;
  promptVersion: number;
  mediaHash: string;
  at: number;
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`)
    .join(",")}}`;
}

/** FNV-1a 32-bit, duplicated twice for a stable 64-bit-ish display hash. */
function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function hashRenderIdentity(parts: unknown): string {
  const text = stableSerialize(parts);
  return `${fnv1a(text)}${fnv1a(`studio:${text}`)}`;
}

/**
 * Only composition-bearing fields are hashed. Selection, panel state and
 * timestamps must not invalidate an otherwise identical master.
 */
export function buildRenderContract(
  project: StudioProject,
  options: { at?: number; mediaStats?: Record<string, { size: number; mtimeMs: number }> } = {}
): RenderContract {
  const mediaStats = options.mediaStats || {};
  const mediaRefs: Array<{ path: string; size?: number; mtime?: number }> = [];
  const push = (path?: string) => {
    if (!path) return;
    const stat = mediaStats[path];
    mediaRefs.push({ path, size: stat?.size, mtime: stat?.mtimeMs });
  };
  for (const shot of project.shots || []) {
    push(shot.videoUrl);
    push(shot.ttsAudioPath);
    push(shot.referenceImage);
  }
  push(project.soundtrack?.audioUrl);
  for (const cue of project.musicCues || []) push(cue.audioUrl);
  for (const clip of project.sfxClips || []) push(clip.mediaUrl);
  for (const overlay of project.overlays || []) push(overlay.mediaUrl);

  return {
    version: 1,
    timelineRevision: project.timelineRevision || 0,
    promptVersion: SHOT_PROMPT_VERSION,
    at: options.at ?? Date.now(),
    mediaHash: hashRenderIdentity({
      shots: (project.shots || []).map((shot) => ({
        id: shot.id,
        videoUrl: shot.videoUrl,
        trimStart: shot.trimStart,
        durationSeconds: shot.durationSeconds,
        transitionIn: shot.transitionIn,
        transitionOut: shot.transitionOut,
        transform: shot.transform,
        excluded: shot.excludedFromRender === true,
      })),
      overlays: (project.overlays || []).map((overlay) => ({
        id: overlay.id,
        kind: overlay.kind,
        mediaUrl: overlay.mediaUrl,
        startTime: overlay.startTime,
        duration: overlay.duration,
        enabled: overlay.enabled,
        transform: [overlay.x, overlay.y, overlay.scale, overlay.rotation, overlay.opacity],
      })),
      sfx: (project.sfxClips || []).map((clip) => ({
        id: clip.id,
        mediaUrl: clip.mediaUrl,
        startTime: clip.startTime,
        duration: clip.duration,
        gain: clip.gain,
      })),
      music: (project.musicCues || []).map((cue) => ({
        id: cue.id,
        audioUrl: cue.audioUrl,
        startTime: cue.startTime,
        duration: cue.duration,
        excluded: cue.excludedFromRender === true,
      })),
      soundtrack: project.soundtrack?.audioUrl,
      media: mediaRefs,
    }),
  };
}

/** A master is current only when every contract input still matches. */
export function isRenderContractCurrent(
  contract: RenderContract | undefined,
  project: StudioProject,
  options: { mediaStats?: Record<string, { size: number; mtimeMs: number }> } = {}
): boolean {
  if (!contract) return false;
  const current = buildRenderContract(project, options);
  return (
    contract.version === current.version &&
    contract.timelineRevision === current.timelineRevision &&
    contract.promptVersion === current.promptVersion &&
    contract.mediaHash === current.mediaHash
  );
}
