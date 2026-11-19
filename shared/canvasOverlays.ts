/**
 * Canvas media cards become timeline overlays for the shot they are wired to.
 *
 * Google Flow's submission payload has no reference-image/video field, so a
 * connected image or video cannot condition the generated shot. It is still
 * real in the deliverable: the clip is composited on the V2 overlay track for
 * exactly the duration of that shot. Text cards are prompt directions and do
 * not create overlays.
 */

export interface CanvasOverlayNode {
  id: string;
  kind: "text" | "image" | "property" | "video";
  label?: string;
  mediaUrl?: string;
}

export interface CanvasOverlayEdge {
  source?: string | null;
  target?: string | null;
}

export interface CanvasOverlayClip {
  id: string;
  kind: "image" | "video";
  title: string;
  mediaUrl: string;
  startTime: number;
  duration: number;
  sourceDuration: number;
  trimStart: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
  enabled: boolean;
}

function shotNodeId(shotId: string): string {
  return `shot-${shotId}`;
}

function durationOf(shot: { durationSeconds?: number }): number {
  const value = Number(shot.durationSeconds);
  return Number.isFinite(value) && value > 0 ? value : 5;
}

/**
 * Builds overlay clips in shot order. A card wired to several shots repeats for
 * each of them; a card without a media file is ignored (nothing to composite).
 */
export function buildCanvasOverlayClips(params: {
  shots: Array<{ id: string; shotNumber?: number; durationSeconds?: number }>;
  nodes?: CanvasOverlayNode[] | null;
  edges?: CanvasOverlayEdge[] | null;
}): CanvasOverlayClip[] {
  const nodes = (Array.isArray(params.nodes) ? params.nodes : []).filter(
    (node) => node && node.kind !== "text" && String(node.mediaUrl || "").trim()
  );
  if (nodes.length === 0) return [];

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges = (Array.isArray(params.edges) ? params.edges : []).filter(
    (edge): edge is { source: string; target: string } =>
      !!edge && typeof edge.source === "string" && typeof edge.target === "string"
  );

  const clips: CanvasOverlayClip[] = [];
  let cursor = 0;
  for (const shot of params.shots || []) {
    const duration = durationOf(shot);
    const wired = edges
      .filter((edge) => edge.target === shotNodeId(shot.id))
      .map((edge) => nodeById.get(edge.source))
      .filter((node): node is CanvasOverlayNode => Boolean(node) && Boolean(String(node!.mediaUrl || "").trim()));

    const stills = wired.filter((node) => node.kind === "image" || node.kind === "property");
    for (const node of wired) {
      const isImage = node.kind === "image" || node.kind === "property";
      const stillIndex = isImage ? stills.indexOf(node) : -1;
      const stillCount = stills.length;
      // Multiple still references on the same shot sit side by side instead of
      // stacking exactly on top of each other. A single reference stays centred.
      const x = isImage && stillCount > 1
        ? Number((((stillIndex - (stillCount - 1) / 2) * 0.55)).toFixed(2))
        : 0;
      clips.push({
        id: `ov-canvas-${shot.id}-${node.id}`,
        kind: isImage ? "image" : "video",
        title: String(node.label || "").trim() || (isImage ? "Gambar referensi" : "Footage video"),
        mediaUrl: String(node.mediaUrl),
        startTime: Number(cursor.toFixed(2)),
        duration: Number(duration.toFixed(2)),
        sourceDuration: Number(duration.toFixed(2)),
        trimStart: 0,
        x,
        y: 0,
        // A still reference sits inset so the generated shot stays visible;
        // imported video footage covers the frame as B-roll.
        scale: isImage ? (stillCount > 1 ? 0.38 : 0.45) : 1,
        rotation: 0,
        opacity: 1,
        enabled: true,
      });
    }
    cursor += duration;
  }

  return clips;
}
