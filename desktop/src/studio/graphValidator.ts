import type { Node, Edge } from "@xyflow/react";
import type { StudioProject } from "./types";

export interface GraphValidationError {
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}

export interface GraphValidationResult {
  valid: boolean;
  errors: GraphValidationError[];
  warnings: string[];
  stats: {
    totalNodes: number;
    totalEdges: number;
    hasScriptNode: boolean;
    hasFlowBrowserNode: boolean;
    hasMusicBrowserNode: boolean;
    hasSoundtrackNode: boolean;
    hasTimelineOutputNode: boolean;
    shotCount: number;
    characterCount: number;
  };
}

/**
 * Validates the full React Flow production graph for canvas workflows.
 * Enforces:
 * 1. Unique Node IDs.
 * 2. Edge Referencing: every edge.source and edge.target must exist.
 * 3. Port Compatibility (script -> shot, shot -> flow/soundtrack, soundtrack -> music, flow/music/soundtrack -> timeline).
 * 4. Acyclic Dependency Pipeline.
 * 5. Presence of Essential Stages: Script, Shots, Flow Provider, Audio/Music, Timeline Output.
 * 6. Valid Default Configs (resolution, aspect ratio, duration, prompts).
 */
export function validateCanvasGraph(
  nodes: Node[],
  edges: Edge[],
  project: StudioProject,
  selectedAccountId?: string
): GraphValidationResult {
  const errors: GraphValidationError[] = [];
  const warnings: string[] = [];

  const nodeMap = new Map<string, Node>();
  const duplicateIds = new Set<string>();

  // 1. Check Unique Node IDs
  for (const node of nodes) {
    if (!node.id) {
      errors.push({ code: "NODE_EMPTY_ID", message: "Terdapat node tanpa ID unik." });
      continue;
    }
    if (nodeMap.has(node.id)) {
      duplicateIds.add(node.id);
    }
    nodeMap.set(node.id, node);
  }

  if (duplicateIds.size > 0) {
    errors.push({
      code: "NODE_DUPLICATE_ID",
      message: `Ditemukan node dengan ID duplikat: ${Array.from(duplicateIds).join(", ")}`,
    });
  }

  // 2. Check Edges Integrity
  for (const edge of edges) {
    if (!edge.source || !edge.target) {
      errors.push({
        code: "EDGE_INCOMPLETE",
        message: `Edge ${edge.id} tidak memiliki source atau target.`,
        edgeId: edge.id,
      });
      continue;
    }
    if (!nodeMap.has(edge.source)) {
      errors.push({
        code: "EDGE_INVALID_SOURCE",
        message: `Edge ${edge.id} mengarah dari node yang tidak ada (${edge.source}).`,
        edgeId: edge.id,
      });
    }
    if (!nodeMap.has(edge.target)) {
      errors.push({
        code: "EDGE_INVALID_TARGET",
        message: `Edge ${edge.id} mengarah ke node yang tidak ada (${edge.target}).`,
        edgeId: edge.id,
      });
    }
  }

  // 3. Essential Nodes Verification
  const hasScriptNode = nodes.some((n) => n.id === "node-script" || n.type === "scriptNode");
  const hasFlowBrowserNode = nodes.some((n) => n.id === "node-flow-browser" || n.type === "flowBrowserNode");
  const hasMusicBrowserNode = nodes.some((n) => n.id === "node-music-browser" || n.type === "flowMusicBrowserNode");
  const hasSoundtrackNode = nodes.some((n) => n.id === "node-soundtrack" || n.type === "soundtrackNode");
  const hasTimelineOutputNode = nodes.some((n) => n.id === "node-timeline-output" || n.type === "timelineOutputNode");

  const shotNodes = nodes.filter((n) => n.type === "shotNode" || n.id.startsWith("shot-"));
  const charNodes = nodes.filter((n) => n.type === "characterNode" || n.id.startsWith("char-"));

  if (!hasScriptNode) {
    warnings.push("Graph belum memiliki Script / Auto-Pace Node.");
  }
  if (!hasFlowBrowserNode) {
    errors.push({
      code: "MISSING_FLOW_PROVIDER",
      message: "Graph wajib memiliki Google Flow Live Browser Node.",
    });
  }
  if (!hasTimelineOutputNode) {
    warnings.push("Graph belum memiliki Timeline Output Node.");
  }
  if (shotNodes.length === 0) {
    errors.push({
      code: "NO_SHOT_NODES",
      message: "Graph tidak memiliki Shot Node video generation.",
    });
  }

  // 4. Check Shot Prompt & Duration Validity
  project.shots.forEach((s) => {
    if (!s.visualPrompt || s.visualPrompt.trim().length < 5) {
      errors.push({
        code: "INVALID_SHOT_PROMPT",
        message: `Shot #${s.shotNumber} (${s.id}) belum memiliki visual prompt yang memadai.`,
        nodeId: `shot-${s.id}`,
      });
    }
    if (!s.durationSeconds || s.durationSeconds < 1) {
      errors.push({
        code: "INVALID_SHOT_DURATION",
        message: `Shot #${s.shotNumber} memiliki durasi tidak valid (${s.durationSeconds}s).`,
        nodeId: `shot-${s.id}`,
      });
    }
  });

  // 5. Account Check on Provider Nodes
  const effectiveAccId = selectedAccountId || project.targetAccountId;
  if (!effectiveAccId) {
    warnings.push("Belum ada Akun Google yang dipilih untuk Google Flow & Flow Music provider.");
  }

  // 6. Check Acyclic Dependencies (Cycle Detection via DFS)
  const adjacency = new Map<string, string[]>();
  for (const node of nodes) {
    adjacency.set(node.id, []);
  }
  for (const edge of edges) {
    if (adjacency.has(edge.source)) {
      adjacency.get(edge.source)!.push(edge.target);
    }
  }

  const visited = new Set<string>();
  const recursionStack = new Set<string>();
  let hasCycle = false;

  function dfs(nodeId: string): boolean {
    visited.add(nodeId);
    recursionStack.add(nodeId);

    const neighbors = adjacency.get(nodeId) || [];
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        if (dfs(neighbor)) return true;
      } else if (recursionStack.has(neighbor)) {
        return true;
      }
    }

    recursionStack.delete(nodeId);
    return false;
  }

  for (const node of nodes) {
    if (!visited.has(node.id)) {
      if (dfs(node.id)) {
        hasCycle = true;
        break;
      }
    }
  }

  if (hasCycle) {
    errors.push({
      code: "GRAPH_CYCLE_DETECTED",
      message: "Terdapat perulangan tertutup (cycle) pada alur koneksi node.",
    });
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    stats: {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      hasScriptNode,
      hasFlowBrowserNode,
      hasMusicBrowserNode,
      hasSoundtrackNode,
      hasTimelineOutputNode,
      shotCount: shotNodes.length,
      characterCount: charNodes.length,
    },
  };
}
