/**
 * Canvas execution planning shared by the renderer and Electron Auto-Pilot.
 *
 * The canvas graph is the source of truth for which shots are allowed to run.
 * A shot must have a directed path to the Google Flow browser node; disconnected
 * shots are skipped (never silently repaired), and the run only fails when no
 * shot reaches the provider. Shots are queued in shot-number order because the
 * Flow worker processes one external generation at a time. MusicFX runs only
 * while the soundtrack node stays connected to the Flow Music node.
 */

export interface CanvasExecutionProject {
  shots?: Array<{ id: string; shotNumber?: number; videoUrl?: string; status?: string }>;
  soundtrack?: { prompt?: string; audioUrl?: string } | null;
  canvasLayout?: {
    version?: number;
    edges?: Array<{ source?: string | null; target?: string | null }> | null;
  } | null;
}

export interface CanvasExecutionAnalysis {
  legacy: boolean;
  flowConnected: boolean;
  musicConnected: boolean;
  queuedShotIds: string[];
  disconnectedShotIds: string[];
  errors: string[];
  warnings: string[];
}

export const FLOW_NODE_ID = "node-flow-browser";
export const MUSIC_NODE_ID = "node-music-browser";
export const SOUNDTRACK_NODE_ID = "node-soundtrack";

/**
 * Provider cards are interactive browser surfaces in the canvas. They own the
 * execution queue/gate, but they are deliberately not nodes in the executable
 * workflow DAG. Every consumer that turns canvas edges into workflow edges must
 * ignore them instead of trying to resolve them as DAG nodes.
 */
export function isCanvasProviderNodeId(nodeId: string | null | undefined): boolean {
  return nodeId === FLOW_NODE_ID || nodeId === MUSIC_NODE_ID;
}

export function isCanvasProviderEdge(edge: {
  source?: string | null;
  target?: string | null;
} | null | undefined): boolean {
  return !!edge && (isCanvasProviderNodeId(edge.source) || isCanvasProviderNodeId(edge.target));
}

function shotNodeId(shotId: string): string {
  return `shot-${shotId}`;
}

export function analyzeCanvasExecution(project: CanvasExecutionProject): CanvasExecutionAnalysis {
  const shots = Array.isArray(project.shots) ? [...project.shots] : [];
  const rawEdges = project.canvasLayout?.edges;
  const layoutVersion = Number(project.canvasLayout?.version) || 1;
  const errors: string[] = [];
  const warnings: string[] = [];

  // Projects created before graph-aware execution have no layout edges. Keep
  // them runnable until the canvas is opened and migrated to the new defaults.
  // Version 2 layouts are explicit: an empty edge list means the user removed
  // every connection, so the run gate must fail instead of queueing every shot
  // as if the canvas had never been migrated.
  if (!Array.isArray(rawEdges) || (rawEdges.length === 0 && layoutVersion < 2)) {
    const queuedShotIds = shots
      .slice()
      .sort((a, b) => (a.shotNumber || 0) - (b.shotNumber || 0))
      .map((shot) => shot.id);
    return {
      legacy: true,
      flowConnected: true,
      musicConnected: !!project.soundtrack?.prompt,
      queuedShotIds,
      disconnectedShotIds: [],
      errors,
      warnings: ["Canvas belum memiliki edge; urutan shot legacy dipakai."],
    };
  }

  const edges = rawEdges.filter(
    (edge): edge is { source: string; target: string } =>
      !!edge && typeof edge.source === "string" && typeof edge.target === "string"
  );
  const hasProviderWiring = edges.some(
    (edge) => edge.target === FLOW_NODE_ID || edge.target === MUSIC_NODE_ID
  );
  // Layout version 1 predates authoritative provider edges: an unwired legacy
  // layout is migrated by the canvas on open, so keep it runnable meanwhile.
  // Version 2 layouts are explicit — zero provider wiring means the user
  // disconnected the provider, not that the layout is stale.
  if (!hasProviderWiring && layoutVersion < 2) {
    const queuedShotIds = shots
      .slice()
      .sort((a, b) => (a.shotNumber || 0) - (b.shotNumber || 0))
      .map((shot) => shot.id);
    return {
      legacy: true,
      flowConnected: true,
      musicConnected: !!project.soundtrack?.prompt,
      queuedShotIds,
      disconnectedShotIds: [],
      errors,
      warnings: ["Layout canvas lama belum memiliki koneksi provider; urutan shot legacy dipakai. Buka canvas untuk migrasi koneksi."],
    };
  }
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.source) || [];
    list.push(edge.target);
    adjacency.set(edge.source, list);
  }

  const reachesFlow = (start: string): boolean => {
    const stack = [start];
    const seen = new Set<string>();
    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === FLOW_NODE_ID) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      for (const next of adjacency.get(current) || []) stack.push(next);
    }
    return false;
  };

  const connectedShots = shots.filter((shot) => reachesFlow(shotNodeId(shot.id)));
  const disconnectedShots = shots.filter((shot) => !connectedShots.some((item) => item.id === shot.id));
  const queuedShotIds = connectedShots
    .slice()
    .sort((a, b) => (a.shotNumber || 0) - (b.shotNumber || 0))
    .map((shot) => shot.id);

  const flowConnected = connectedShots.length > 0;
  if (shots.length > 0 && !flowConnected) {
    errors.push("Tidak ada Shot yang tersambung ke node Google Flow. Sambungkan Shot → Google Flow terlebih dahulu.");
  }
  if (disconnectedShots.length > 0 && flowConnected) {
    // A deliberate disconnect excludes the shot from generation, timeline and
    // master render instead of being silently repaired or failing the run.
    warnings.push(
      `Shot berikut tidak tersambung ke node Google Flow dan dilewati: ${disconnectedShots
        .map((shot) => `#${shot.shotNumber || "?"}`)
        .join(", ")}. Sambungkan kembali jika ingin dirender.`
    );
  }

  const musicConnected = edges.some(
    (edge) => edge.source === SOUNDTRACK_NODE_ID && edge.target === MUSIC_NODE_ID
  );
  if (project.soundtrack?.prompt && !musicConnected) {
    warnings.push(
      "Soundtrack memiliki prompt tetapi node Soundtrack tidak tersambung ke node Flow Music; musik dilewati."
    );
  }
  if (!project.soundtrack?.prompt) {
    warnings.push("Soundtrack belum memiliki prompt; node Flow Music tidak dijalankan.");
  }

  return {
    legacy: false,
    flowConnected,
    musicConnected,
    queuedShotIds,
    disconnectedShotIds: disconnectedShots.map((shot) => shot.id),
    errors,
    warnings,
  };
}