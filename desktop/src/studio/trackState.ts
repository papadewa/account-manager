import type { StudioProject } from "./types";

export type TrackId = string;
export type TrackProperty = "isLocked" | "isMuted" | "isSolo" | "isVisible";

export interface TrackConfig {
  id: TrackId;
  type: "video" | "audio" | "text";
  name: string;
  isMuted: boolean;
  isLocked: boolean;
  isSolo: boolean;
  isVisible: boolean;
}

export interface PersistedTrackState {
  muted: boolean;
  visible: boolean;
  solo: boolean;
  locked: boolean;
}

export const DEFAULT_TRACK_ORDER = ["v1", "v2", "t1", "a1", "a2", "a3"];

const BASE_TRACK_DEFINITIONS: Array<Omit<TrackConfig, "isMuted" | "isLocked" | "isSolo" | "isVisible">> = [
  { id: "v1", type: "video", name: "V1 • Google Flow Video" },
  { id: "v2", type: "video", name: "V2 • Overlay & Judul" },
  { id: "t1", type: "text", name: "T1 • Teks" },
  { id: "a1", type: "audio", name: "A1 • Voiceover (Edge-TTS)" },
  { id: "a2", type: "audio", name: "A2 • SFX Foley" },
  { id: "a3", type: "audio", name: "A3 • Flow Music" },
];

export function hydrateTracks(project: StudioProject): TrackConfig[] {
  const persisted = project.trackStates || {};
  const extras = (project.extraTracks || []).map((track) => ({
    id: track.id,
    type: track.type,
    name: track.name,
  }));
  const definitions = [...BASE_TRACK_DEFINITIONS, ...extras];
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const order = resolveTrackOrder(project).filter((id) => byId.has(id));
  return order.map((id) => {
    const definition = byId.get(id)!;
    const state = persisted[definition.id];
    return {
      ...definition,
      isMuted: Boolean(state?.muted),
      isLocked: Boolean(state?.locked),
      isSolo: Boolean(state?.solo),
      isVisible: state?.visible !== false,
    };
  });
}

/** Canonical top-to-bottom order, including optional lanes and any user order. */
export function resolveTrackOrder(project: StudioProject): string[] {
  const all = [
    ...DEFAULT_TRACK_ORDER,
    ...(project.extraTracks || []).map((track) => track.id),
  ].filter((id, index, list) => list.indexOf(id) === index);
  const requested = (project.trackOrder || []).filter((id) => all.includes(id));
  return [...requested, ...all.filter((id) => !requested.includes(id))];
}

export function toggleTrack(
  tracks: TrackConfig[],
  trackId: string,
  property: TrackProperty
): TrackConfig[] {
  return tracks.map((track) =>
    track.id === trackId ? { ...track, [property]: !track[property] } : track
  );
}

export function serializeTrack(track: TrackConfig): PersistedTrackState {
  return {
    muted: track.isMuted,
    visible: track.isVisible,
    solo: track.isSolo,
    locked: track.isLocked,
  };
}

export function persistSingleTrackState(
  project: StudioProject,
  track: TrackConfig
): StudioProject["trackStates"] {
  return {
    ...(project.trackStates || {}),
    [track.id]: serializeTrack(track),
  };
}

export function isTrackLocked(tracks: TrackConfig[], trackId: string): boolean {
  return Boolean(tracks.find((track) => track.id === trackId)?.isLocked);
}
