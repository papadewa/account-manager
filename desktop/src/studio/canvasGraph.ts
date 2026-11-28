import type { CanvasEdgeRecord, CanvasLayout, CanvasPoint, StudioProject } from "./types";
import {
  FLOW_NODE_ID,
  MUSIC_NODE_ID,
  SOUNDTRACK_NODE_ID,
  analyzeCanvasExecution,
} from "../../../shared/canvasExecution";

/**
 * Canvas graph persistence model.
 *
 * React Flow nodes/edges are a view of this data, not the source of truth.
 * Keeping the serializable records here makes project reopen deterministic and
 * lets the add/delete operations repair connectivity without depending on the
 * current React Flow mount.
 */
export type { CanvasEdgeRecord, CanvasLayout, CanvasPoint } from "./types";

export const CANVAS_NODE_GAP_X = 340;
export const SHOT_START_X = 370;
export const SOUNDTRACK_Y = 100;

export function characterNodeId(characterId: string): string {
  return `char-${characterId}`;
}

export function shotNodeId(shotId: string): string {
  return `shot-${shotId}`;
}

export function soundtrackNodeId(): string {
  return SOUNDTRACK_NODE_ID;
}

export function flowBrowserNodeId(): string {
  return FLOW_NODE_ID;
}

export function musicBrowserNodeId(): string {
  return MUSIC_NODE_ID;
}

export function defaultCanvasPositions(project: StudioProject): Record<string, CanvasPoint> {
  const positions: Record<string, CanvasPoint> = {};

  (project.characters || []).forEach((character, index) => {
    positions[characterNodeId(character.id)] = { x: 50, y: 50 + index * 260 };
  });

  (project.canvasNodes || []).forEach((node, index) => {
    positions[node.id] = { x: 50, y: 50 + ((project.characters || []).length + index) * 220 };
  });

  (project.shots || []).forEach((shot, index) => {
    positions[shotNodeId(shot.id)] = {
      x: SHOT_START_X + index * CANVAS_NODE_GAP_X,
      y: 100,
    };
  });

  // Keep one free slot between the last shot and the soundtrack so adding a
  // new shot cannot place it underneath the soundtrack card.
  positions[soundtrackNodeId()] = {
    x: SHOT_START_X + ((project.shots || []).length + 1) * CANVAS_NODE_GAP_X,
    y: SOUNDTRACK_Y,
  };

  // Live Interactive Google Flow Node positioned underneath the shots sequence
  positions[flowBrowserNodeId()] = {
    x: SHOT_START_X,
    y: 560,
  };

  // Live Interactive Google Flow MusicFX Node positioned underneath the soundtrack node
  positions[musicBrowserNodeId()] = {
    x: SHOT_START_X + ((project.shots || []).length + 1) * CANVAS_NODE_GAP_X,
    y: 560,
  };

  return positions;
}

function edge(
  id: string,
  source: string,
  target: string,
  sourceHandle: string,
  targetHandle: string,
  animated = true
): CanvasEdgeRecord {
  return { id, source, target, sourceHandle, targetHandle, animated };
}

function providerEdges(project: StudioProject): CanvasEdgeRecord[] {
  const result: CanvasEdgeRecord[] = [];
  for (const shot of project.shots || []) {
    result.push(
      edge(
        `edge-${shotNodeId(shot.id)}->${flowBrowserNodeId()}`,
        shotNodeId(shot.id),
        flowBrowserNodeId(),
        "shot-out",
        "flow-in"
      )
    );
  }
  result.push(
    edge(
      `edge-${soundtrackNodeId()}->${musicBrowserNodeId()}`,
      soundtrackNodeId(),
      musicBrowserNodeId(),
      "audio-out",
      "music-in",
      false
    )
  );
  return result;
}

/**
 * Character cards follow the shot assignments the user sees in each Shot card,
 * not only the first shot. This keeps the visible graph in sync with the prompt
 * composer, which already resolves every `shot.characters` entry.
 */
function characterEdgeRecords(project: StudioProject): CanvasEdgeRecord[] {
  const result: CanvasEdgeRecord[] = [];
  const characters = project.characters || [];
  const shots = project.shots || [];
  const known = new Set(characters.map((character) => String(character.id || "").trim()));
  const seen = new Set<string>();

  for (const shot of shots) {
    for (const rawId of shot.characters || []) {
      const characterId = String(rawId || "").trim();
      if (!characterId || !known.has(characterId)) continue;
      const key = `${characterId}->${shot.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(
        edge(
          `edge-char-${characterId}-${shot.id}`,
          characterNodeId(characterId),
          shotNodeId(shot.id),
          "char-out",
          "shot-in"
        )
      );
    }
  }

  // Legacy projects may carry a character without a shot assignment.
  if (result.length === 0 && characters.length > 0 && shots.length > 0) {
    result.push(
      edge(
        `edge-char-${characters[0].id}-${shots[0].id}`,
        characterNodeId(characters[0].id),
        shotNodeId(shots[0].id),
        "char-out",
        "shot-in"
      )
    );
  }

  return result;
}

export function defaultCanvasEdges(project: StudioProject): CanvasEdgeRecord[] {
  const edges: CanvasEdgeRecord[] = [];
  const shots = project.shots || [];

  edges.push(...characterEdgeRecords(project));

  for (let i = 0; i < shots.length - 1; i++) {
    edges.push(
      edge(
        `edge-shot-${i}-${i + 1}`,
        shotNodeId(shots[i].id),
        shotNodeId(shots[i + 1].id),
        "shot-out",
        "shot-in"
      )
    );
  }

  if (shots.length > 0) {
    edges.push(
      edge(
        "edge-shot-soundtrack",
        shotNodeId(shots[shots.length - 1].id),
        soundtrackNodeId(),
        "shot-out",
        "audio-in"
      )
    );
  }

  edges.push(...providerEdges(project));

  return edges;
}

function normalizedEdgeKey(item: CanvasEdgeRecord): string {
  return [
    item.source,
    item.sourceHandle || "",
    item.target,
    item.targetHandle || "",
  ].join("|");
}

export function normalizeCanvasEdges(
  project: StudioProject,
  records: CanvasEdgeRecord[] | undefined | null
): CanvasEdgeRecord[] {
  if (!Array.isArray(records)) return defaultCanvasEdges(project);

  const validNodes = new Set<string>();
  (project.characters || []).forEach((c) => validNodes.add(characterNodeId(c.id)));
  (project.canvasNodes || []).forEach((node) => validNodes.add(node.id));
  (project.shots || []).forEach((s) => validNodes.add(shotNodeId(s.id)));
  validNodes.add(soundtrackNodeId());
  validNodes.add(flowBrowserNodeId());
  validNodes.add(musicBrowserNodeId());

  const seenIds = new Set<string>();
  const seenRoutes = new Set<string>();
  const result: CanvasEdgeRecord[] = [];

  for (const raw of records) {
    if (!raw || typeof raw !== "object") continue;
    const source = String(raw.source || "");
    const target = String(raw.target || "");
    if (!source || !target || source === target) continue;
    if (!validNodes.has(source) || !validNodes.has(target)) continue;

    const item: CanvasEdgeRecord = {
      id: String(raw.id || `edge-${source}-${target}`),
      source,
      target,
      sourceHandle: raw.sourceHandle || null,
      targetHandle: raw.targetHandle || null,
      animated: raw.animated !== false,
      ...(raw.label ? { label: String(raw.label) } : {}),
    };

    const routeKey = normalizedEdgeKey(item);
    if (seenRoutes.has(routeKey)) continue;
    let id = item.id;
    let suffix = 1;
    while (seenIds.has(id)) {
      id = `${item.id}-${suffix++}`;
    }
    item.id = id;
    seenIds.add(id);
    seenRoutes.add(routeKey);
    result.push(item);
  }

  // Edges are user-owned once a layout exists. Provider wiring is never
  // re-added here: a shot the user disconnected must stay disconnected so the
  // canvas gate is authoritative. Legacy layouts are migrated once in
  // resolveCanvasEdges (layout version 1) and become version 2 when saved.

  return result;
}

function appendMissingProviderEdges(
  project: StudioProject,
  edges: CanvasEdgeRecord[]
): CanvasEdgeRecord[] {
  const result = [...edges];
  const seenRoutes = new Set(result.map(normalizedEdgeKey));
  const seenIds = new Set(result.map((item) => item.id));

  for (const extra of providerEdges(project)) {
    const routeKey = normalizedEdgeKey(extra);
    if (seenRoutes.has(routeKey)) continue;
    let id = extra.id;
    let suffix = 1;
    while (seenIds.has(id)) id = `${extra.id}-${suffix++}`;
    extra.id = id;
    seenIds.add(id);
    seenRoutes.add(routeKey);
    result.push(extra);
  }

  return result;
}

export function resolveCanvasEdges(
  project: StudioProject,
  layout?: CanvasLayout | null
): CanvasEdgeRecord[] {
  if (layout && Array.isArray(layout.edges)) {
    const normalized = normalizeCanvasEdges(project, layout.edges);
    // One-time migration for layouts saved before provider edges became
    // authoritative. Version 2 layouts are never touched.
    if ((Number(layout.version) || 1) < 2) {
      return appendMissingProviderEdges(project, normalized);
    }
    return normalized;
  }
  return defaultCanvasEdges(project);
}

export function resolveCanvasPositions(
  project: StudioProject,
  layout?: CanvasLayout | null
): Record<string, CanvasPoint> {
  return {
    ...defaultCanvasPositions(project),
    ...(layout?.positions || {}),
  };
}

export function buildCanvasLayout(
  project: StudioProject,
  nodes: Array<{ id: string; position: CanvasPoint }>,
  edges: CanvasEdgeRecord[]
): CanvasLayout {
  const defaults = defaultCanvasPositions(project);
  const positions: Record<string, CanvasPoint> = {};

  for (const node of nodes) {
    if (!node?.id || !node.position) continue;
    if (!(node.id in defaults)) continue;
    positions[node.id] = {
      x: Math.round(Number(node.position.x) || 0),
      y: Math.round(Number(node.position.y) || 0),
    };
  }

  return {
    version: 2,
    positions,
    edges: normalizeCanvasEdges(project, edges),
  };
}

/**
 * Returns a free position after the current last shot. It avoids all occupied
 * cards, including a legacy soundtrack position that used to collide.
 */
export function nextShotPosition(
  project: StudioProject,
  layout?: CanvasLayout | null
): CanvasPoint {
  const positions = resolveCanvasPositions(project, layout);
  const shots = project.shots || [];
  const shotXs = shots
    .map((s) => positions[shotNodeId(s.id)]?.x)
    .filter((x): x is number => Number.isFinite(x));
  let x = Math.max(SHOT_START_X, ...shotXs.map((v) => v + CANVAS_NODE_GAP_X));

  const occupied = Object.entries(positions)
    .filter(([id]) => id !== soundtrackNodeId())
    .map(([, p]) => p);
  const collides = (candidate: CanvasPoint) =>
    occupied.some((p) => Math.abs(p.x - candidate.x) < 300 && Math.abs(p.y - candidate.y) < 160);

  let candidate = { x, y: 100 };
  while (collides(candidate)) {
    candidate = { x: candidate.x + CANVAS_NODE_GAP_X, y: 100 };
  }
  return candidate;
}

/**
 * Adds only the structural edges for a new shot while preserving every
 * unrelated custom edge. The previous last shot is re-linked to the new shot,
 * and the soundtrack moves to the end. Provider and character wiring is left to
 * the caller: use `addGeneratedShotRecords` when the shot must also reach
 * Google Flow.
 */
export function addShotEdgeRecords(
  project: StudioProject,
  edges: CanvasEdgeRecord[],
  newShotId: string
): CanvasEdgeRecord[] {
  const normalized = normalizeCanvasEdges(project, edges);
  const shots = project.shots || [];
  const newIndex = shots.findIndex((s) => s.id === newShotId);
  if (newIndex < 0) return normalized;

  const newShot = shots[newIndex];
  const previousShot = newIndex > 0 ? shots[newIndex - 1] : null;

  const kept = normalized.filter((e) => {
    if (e.source === shotNodeId(newShotId) || e.target === shotNodeId(newShotId)) return false;
    if (previousShot && e.source === shotNodeId(previousShot.id) && e.target === soundtrackNodeId()) {
      return false;
    }
    return true;
  });

  const additions: CanvasEdgeRecord[] = [];
  if (previousShot) {
    additions.push(
      edge(
        `edge-shot-${newIndex - 1}-${newIndex}`,
        shotNodeId(previousShot.id),
        shotNodeId(newShot.id),
        "shot-out",
        "shot-in"
      )
    );
  }
  additions.push(
    edge(
      "edge-shot-soundtrack",
      shotNodeId(newShot.id),
      soundtrackNodeId(),
      "shot-out",
      "audio-in"
    )
  );

  return normalizeCanvasEdges(project, [...kept, ...additions]);
}

/**
 * Adds the full default wiring for one new shot: its sequence links (previous
 * shot → new shot → soundtrack) plus that shot's own Character and Google Flow
 * edges. Both Auto-Pace append and the manual "Tambah Shot" action use this, so
 * every new shot is part of the next Auto-Pilot run without a second manual
 * step. Existing shots keep their wiring untouched, so an edge the user
 * deliberately removed is never re-added.
 */
export function addGeneratedShotRecords(
  project: StudioProject,
  edges: CanvasEdgeRecord[],
  newShotId: string
): CanvasEdgeRecord[] {
  const shots = project.shots || [];
  const newIndex = shots.findIndex((item) => item.id === newShotId);
  const shot = shots[newIndex];
  if (!shot) return normalizeCanvasEdges(project, edges);

  const previous = newIndex > 0 ? shots[newIndex - 1] : null;
  const currentPlan = analyzeCanvasExecution({
    shots,
    soundtrack: project.soundtrack,
    canvasLayout: { version: 2, edges },
  });
  // Chaining the new shot onto a deliberately disconnected predecessor would
  // hand that shot a path to Google Flow through the new shot, so the new chain
  // segment starts here and the predecessor's edges stay exactly as they are.
  const previousIsSkipped = !!previous && currentPlan.disconnectedShotIds.includes(previous.id);

  const withSequence = previousIsSkipped
    ? normalizeCanvasEdges(project, [
        ...normalizeCanvasEdges(project, edges),
        edge(
          `edge-${shotNodeId(shot.id)}->${soundtrackNodeId()}`,
          shotNodeId(shot.id),
          soundtrackNodeId(),
          "shot-out",
          "audio-in"
        ),
      ])
    : addShotEdgeRecords(project, edges, newShotId);

  const additions: CanvasEdgeRecord[] = [
    edge(
      `edge-${shotNodeId(shot.id)}->${flowBrowserNodeId()}`,
      shotNodeId(shot.id),
      flowBrowserNodeId(),
      "shot-out",
      "flow-in"
    ),
  ];

  const knownCharacters = new Set(
    (project.characters || []).map((character) => String(character.id || "").trim())
  );
  const seenCharacters = new Set<string>();
  for (const rawId of shot.characters || []) {
    const characterId = String(rawId || "").trim();
    if (!characterId || !knownCharacters.has(characterId)) continue;
    if (seenCharacters.has(characterId)) continue;
    seenCharacters.add(characterId);
    additions.push(
      edge(
        `edge-char-${characterId}-${shot.id}`,
        characterNodeId(characterId),
        shotNodeId(shot.id),
        "char-out",
        "shot-in"
      )
    );
  }

  const routes = new Set(withSequence.map(normalizedEdgeKey));
  const missing = additions.filter((item) => !routes.has(normalizedEdgeKey(item)));
  return normalizeCanvasEdges(project, [...withSequence, ...missing]);
}

/**
 * Removes all edges touching a deleted shot, then repairs the minimum sequence
 * chain around the gap. Existing custom edges that remain valid are preserved.
 */
export function removeShotEdgeRecords(
  project: StudioProject,
  edges: CanvasEdgeRecord[],
  deletedShotId: string
): CanvasEdgeRecord[] {
  const normalized = normalizeCanvasEdges(project, edges);
  const deletedNodeId = shotNodeId(deletedShotId);
  const kept = normalized.filter((e) => e.source !== deletedNodeId && e.target !== deletedNodeId);
  const shots = project.shots || [];
  const routes = new Set(kept.map(normalizedEdgeKey));
  const additions: CanvasEdgeRecord[] = [];
  const pushIfMissing = (record: CanvasEdgeRecord) => {
    const key = normalizedEdgeKey(record);
    if (!routes.has(key)) {
      routes.add(key);
      additions.push(record);
    }
  };

  if (shots.length > 0) {
    characterEdgeRecords(project).forEach(pushIfMissing);
    for (let i = 0; i < shots.length - 1; i++) {
      pushIfMissing(
        edge(
          `edge-shot-${i}-${i + 1}`,
          shotNodeId(shots[i].id),
          shotNodeId(shots[i + 1].id),
          "shot-out",
          "shot-in"
        )
      );
    }
    pushIfMissing(
      edge(
        "edge-shot-soundtrack",
        shotNodeId(shots[shots.length - 1].id),
        soundtrackNodeId(),
        "shot-out",
        "audio-in"
      )
    );
  }

  return normalizeCanvasEdges(project, [...kept, ...additions]);
}

export function layoutWithPositions(
  project: StudioProject,
  layout: CanvasLayout | null | undefined,
  updates: Record<string, CanvasPoint>,
  edges?: CanvasEdgeRecord[]
): CanvasLayout {
  const base = layout || {
    version: 2 as const,
    positions: resolveCanvasPositions(project, layout),
    edges: defaultCanvasEdges(project),
  };
  return {
    version: 2,
    positions: { ...base.positions, ...updates },
    edges: normalizeCanvasEdges(project, edges || base.edges),
  };
}
