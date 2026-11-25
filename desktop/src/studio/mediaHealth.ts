/**
 * Media health inventory for a Studio project.
 *
 * The renderer cannot stat local files, so it collects every media reference
 * here and lets the Electron main process verify existence/size. A missing
 * reference is presented with enough context to relink it, instead of failing
 * later inside FFmpeg with an opaque error.
 */

import type { StudioProject } from "./types.js";

export type MediaEntity = "shot" | "narration" | "reference" | "soundtrack" | "cue" | "sfx" | "overlay";

export interface ProjectMediaRef {
  id: string;
  path: string;
  label: string;
  entity: MediaEntity;
  entityId: string;
}

export interface MediaHealthEntry extends ProjectMediaRef {
  exists: boolean;
  size?: number;
  reason?: string;
}

export interface MediaHealthReport {
  total: number;
  missing: MediaHealthEntry[];
  present: MediaHealthEntry[];
  checkedAt: number;
}

function fileName(filePath: string): string {
  return filePath.split(/[\\/]/).pop() || filePath;
}

export function collectProjectMedia(project: StudioProject): ProjectMediaRef[] {
  const refs: ProjectMediaRef[] = [];
  const seen = new Set<string>();
  const push = (ref: ProjectMediaRef) => {
    // The same file can be referenced by several labels; keep the first so the
    // count answers "how many distinct files are missing", not "how many slots".
    if (!ref.path || seen.has(ref.path)) return;
    seen.add(ref.path);
    refs.push(ref);
  };
  for (const shot of project.shots || []) {
    if (shot.videoUrl) {
      push({
        id: `shot:${shot.id}`,
        path: shot.videoUrl,
        label: `Shot #${shot.shotNumber} • ${fileName(shot.videoUrl)}`,
        entity: "shot",
        entityId: shot.id,
      });
    }
    if (shot.ttsAudioPath) {
      push({
        id: `narration:${shot.id}`,
        path: shot.ttsAudioPath,
        label: `Narasi #${shot.shotNumber} • ${fileName(shot.ttsAudioPath)}`,
        entity: "narration",
        entityId: shot.id,
      });
    }
    if (shot.referenceImage) {
      push({
        id: `reference:${shot.id}`,
        path: shot.referenceImage,
        label: `Referensi #${shot.shotNumber} • ${fileName(shot.referenceImage)}`,
        entity: "reference",
        entityId: shot.id,
      });
    }
  }
  if (project.soundtrack?.audioUrl) {
    push({
      id: "soundtrack",
      path: project.soundtrack.audioUrl,
      label: `BGM • ${fileName(project.soundtrack.audioUrl)}`,
      entity: "soundtrack",
      entityId: "soundtrack",
    });
  }
  for (const cue of project.musicCues || []) {
    if (!cue.audioUrl) continue;
    push({
      id: `cue:${cue.id}`,
      path: cue.audioUrl,
      label: `BGM ${cue.mood} • ${fileName(cue.audioUrl)}`,
      entity: "cue",
      entityId: cue.id,
    });
  }
  for (const clip of project.sfxClips || []) {
    push({
      id: `sfx:${clip.id}`,
      path: clip.mediaUrl,
      label: `SFX ${clip.title} • ${fileName(clip.mediaUrl)}`,
      entity: "sfx",
      entityId: clip.id,
    });
  }
  for (const overlay of project.overlays || []) {
    if (!overlay.mediaUrl) continue;
    push({
      id: `overlay:${overlay.id}`,
      path: overlay.mediaUrl,
      label: `${overlay.kind === "text" ? "Teks" : "Overlay"} ${overlay.title} • ${fileName(overlay.mediaUrl)}`,
      entity: "overlay",
      entityId: overlay.id,
    });
  }
  return refs;
}

export function summarizeMediaHealth(
  refs: ProjectMediaRef[],
  stats: Record<string, { exists: boolean; size?: number; reason?: string }>,
  checkedAt = Date.now()
): MediaHealthReport {
  const present: MediaHealthEntry[] = [];
  const missing: MediaHealthEntry[] = [];
  for (const ref of refs) {
    const stat = stats[ref.path];
    const entry: MediaHealthEntry = {
      ...ref,
      exists: Boolean(stat?.exists),
      size: stat?.size,
      reason: stat?.reason || (stat?.exists ? undefined : "Berkas tidak ditemukan"),
    };
    if (entry.exists) present.push(entry);
    else missing.push(entry);
  }
  return { total: refs.length, missing, present, checkedAt };
}
