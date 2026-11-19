/**
 * projectWorkflowCompiler.ts
 *
 * Phase 15D: Compiles a StudioProject and its Canvas Graph into an executable WorkflowDefinition.
 */

import { WorkflowDefinition, WorkflowNode, WorkflowEdge } from "./workflowTypes.js";
import { isCanvasProviderEdge } from "../../../../shared/canvasExecution.js";
import { composeShotPrompt } from "../../../../shared/shotPrompt.js";
import { normalizeFlowAspectRatio } from "../flowAutomation/flowConfig.js";

export interface StudioProject {
  id: string;
  title: string;
  scriptPayload?: string;
  aspectRatio?: string;
  visualStyle?: string;
  shots?: Array<{
    id: string;
    shotNumber: number;
    shotType?: string;
    visualPrompt?: string;
    durationSeconds?: number;
    videoUrl?: string;
    [key: string]: any;
  }>;
  characters?: Array<{ id: string; name?: string; description?: string }>;
  canvasNodes?: Array<{ id: string; kind: string; label?: string; text?: string; mediaUrl?: string }>;
  soundtrack?: {
    prompt?: string;
    genreOrMood?: string;
    durationSeconds?: number;
    audioUrl?: string;
    assetId?: string;
    status?: string;
    [key: string]: any;
  };
  voiceover?: {
    voiceName?: string;
    audioUrl?: string;
    assetId?: string;
    status?: string;
    [key: string]: any;
  };
  exportSettings?: {
    resolution?: string;
    fps?: number;
    format?: string;
    bitrateMbps?: number;
    [key: string]: any;
  };
  createdAt?: number;
  updatedAt?: number;
  canvasLayout?: {
    version?: number;
    positions?: Record<string, { x: number; y: number }>;
    edges?: Array<{
      id: string;
      source: string;
      target: string;
      sourceHandle?: string | null;
      targetHandle?: string | null;
      animated?: boolean;
      [key: string]: any;
    }>;
  };
  customNodes?: WorkflowNode[];
  [key: string]: any;
}

/**
 * Normalizes Canvas UI node IDs to workflow DAG node IDs.
 */
export function normalizeCanvasNodeId(id: string): string {
  if (!id) return id;
  if (id.startsWith("shot-")) return `node-shot-${id.replace(/^shot-/, "")}`;
  if (id.startsWith("char-")) return `node-char-${id.replace(/^char-/, "")}`;
  if (id === "node-soundtrack" || id === "soundtrack") return "node-musicfx-soundtrack";
  if (id === "node-voiceover" || id === "voiceover") return "node-voiceover-tts";
  if (id === "node-composition" || id === "timeline-composition" || id === "composition") return "node-timeline-composition";
  if (id === "node-export" || id === "export-master" || id === "export") return "node-export-master";
  if (id.startsWith("node-")) return id;
  return `node-${id}`;
}

/**
 * Normalizes Canvas UI port/handle names to workflow port IDs based on node kind.
 */
export function resolvePortId(handle: string | null | undefined, nodeKind?: string, isSource: boolean = true): string {
  if (handle) {
    if (handle === "char-out" || handle === "char_out") return "script_out";
    if (handle === "shot-in" || handle === "script_in") return isSource ? "script_out" : "prompt_in";
    if (handle === "shot-out" || handle === "video-out") return "video_out";
    if (handle === "audio-in" || handle === "audio_in") return isSource ? "audio_out" : "audio_inputs";
    if (handle === "audio-out" || handle === "audio_out") return "audio_out";
    if (handle === "video-in" || handle === "video_in") return isSource ? "video_out" : "video_inputs";
    if (handle === "timeline-in" || handle === "timeline_in") return "timeline_in";
    if (handle === "timeline-out" || handle === "composition-out") return "composition_out";
    return handle;
  }
  // Default port resolution by node kind
  if (isSource) {
    if (nodeKind === "script") return "script_out";
    if (nodeKind === "google_flow_video") return "video_out";
    if (nodeKind === "musicfx" || nodeKind === "voiceover_tts") return "audio_out";
    if (nodeKind === "timeline_composition") return "composition_out";
    return "out";
  } else {
    if (nodeKind === "google_flow_video") return "prompt_in";
    if (nodeKind === "musicfx") return "prompt_in";
    if (nodeKind === "voiceover_tts") return "script_in";
    if (nodeKind === "timeline_composition") return "video_inputs";
    if (nodeKind === "ffmpeg_export") return "timeline_in";
    return "in";
  }
}

export interface CompileProjectOptions {
  /** Set false when the canvas Soundtrack node is disconnected from Flow Music. */
  musicEnabled?: boolean;
}

export function compileProjectToWorkflow(
  project: StudioProject,
  options: CompileProjectOptions = {}
): WorkflowDefinition {
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];

  // 1. Root Script Node
  const scriptNodeId = "node-script";
  nodes.push({
    id: scriptNodeId,
    kind: "script",
    title: "Master Script & Directives",
    inputs: [],
    outputs: [{ id: "script_out", name: "Script Output", dataType: "text" }],
    config: {
      prompt: project.scriptPayload || "Cinematic video generation prompt",
    },
  });

  // 1b. Character Nodes (if defined in project)
  if (Array.isArray(project.characters)) {
    for (const char of project.characters) {
      nodes.push({
        id: `node-char-${char.id}`,
        kind: "script",
        title: `Character: ${char.name || "Actor"}`,
        inputs: [],
        outputs: [{ id: "script_out", name: "Character Prompt", dataType: "text" }],
        config: {
          prompt: char.description || char.name || "",
        },
      });
    }
  }

  // 2. Video Shot Generation Nodes
  const shotOutputs: Array<{ nodeId: string; portId: string; shotNumber: number }> = [];
  if (Array.isArray(project.shots)) {
    for (const shot of project.shots) {
      const shotNodeId = `node-shot-${shot.id}`;
      // Character descriptions that reach this shot (assignment or canvas edge)
      // are part of the prompt, so the compiled workflow matches what the user
      // sees on the canvas instead of the bare visual prompt.
      const composedPrompt = composeShotPrompt({
        shot,
        characters: project.characters,
        edges: project.canvasLayout?.edges,
        canvasNodes: project.canvasNodes,
        style: project.visualStyle,
      });
      nodes.push({
        id: shotNodeId,
        kind: "google_flow_video",
        title: `Shot ${shot.shotNumber}: ${shot.shotType || "Scene"}`,
        inputs: [
          { id: "prompt_in", name: "Visual Prompt", dataType: "any", required: true },
          { id: "video_in", name: "Sequence Input", dataType: "any" },
        ],
        outputs: [{ id: "video_out", name: "Video Media", dataType: "flow_video" }],
        config: {
          shotId: shot.id,
          shotNumber: shot.shotNumber,
          prompt: composedPrompt.prompt || "Cinematic shot",
          aspectRatio: normalizeFlowAspectRatio(project.aspectRatio),
          durationSeconds: shot.durationSeconds || 4,
          videoUrl: shot.videoUrl,
          referenceImagePath: composedPrompt.referenceImage,
          referenceImagePaths: composedPrompt.referenceImages,
        },
      });

      shotOutputs.push({ nodeId: shotNodeId, portId: "video_out", shotNumber: shot.shotNumber });
    }
  }

  // 3. MusicFX Soundtrack Node
  const musicNodeId = "node-musicfx-soundtrack";
  const hasSoundtrack = options.musicEnabled !== false && !!project.soundtrack?.prompt;
  if (hasSoundtrack) {
    nodes.push({
      id: musicNodeId,
      kind: "musicfx",
      title: `MusicFX: ${project.soundtrack?.genreOrMood || "Soundtrack"}`,
      inputs: [
        { id: "prompt_in", name: "Music Prompt", dataType: "any" },
        { id: "audio_inputs", name: "Soundtrack Audio Inputs", dataType: "any" },
      ],
      outputs: [{ id: "audio_out", name: "Soundtrack Audio", dataType: "audio" }],
      config: {
        prompt: project.soundtrack?.prompt || "Upbeat background soundtrack",
        genre: project.soundtrack?.genreOrMood || "Electronic",
        durationSeconds: project.soundtrack?.durationSeconds || 15,
      },
    });
  }

  // 4. Voiceover TTS Node
  const voiceoverNodeId = "node-voiceover-tts";
  const hasVoiceover = !!project.voiceover?.voiceName;
  if (hasVoiceover) {
    nodes.push({
      id: voiceoverNodeId,
      kind: "voiceover_tts",
      title: `Voiceover TTS: ${project.voiceover?.voiceName || "ArdiNeural"}`,
      inputs: [{ id: "script_in", name: "Voice Script", dataType: "text" }],
      outputs: [{ id: "audio_out", name: "Narration Audio", dataType: "audio" }],
      config: {
        voiceName: project.voiceover?.voiceName || "id-ID-ArdiNeural",
        text: project.scriptPayload || "Voiceover narration script",
      },
    });
  }

  // 5. Timeline Composition Node
  const timelineNodeId = "node-timeline-composition";
  nodes.push({
    id: timelineNodeId,
    kind: "timeline_composition",
    title: "Multitrack Timeline Assembly",
    inputs: [
      { id: "video_inputs", name: "Video Tracks", dataType: "any" },
      { id: "audio_inputs", name: "Audio Tracks", dataType: "any" },
    ],
    outputs: [{ id: "composition_out", name: "Timeline Composition", dataType: "timeline" }],
    config: {
      aspectRatio: project.aspectRatio || "16:9",
      shotCount: project.shots?.length || 0,
    },
  });

  // 6. FFmpeg Master Export Node
  const exportNodeId = "node-export-master";
  nodes.push({
    id: exportNodeId,
    kind: "ffmpeg_export",
    title: "1080p Master Video Render",
    inputs: [{ id: "timeline_in", name: "Timeline Composition", dataType: "timeline", required: true }],
    outputs: [{ id: "master_out", name: "Master MP4", dataType: "export" }],
    config: {
      resolution: project.exportSettings?.resolution || "1080p",
      fps: project.exportSettings?.fps || 30,
      format: project.exportSettings?.format || "mp4",
      bitrateMbps: project.exportSettings?.bitrateMbps || 12,
    },
  });

  // Append any custom canvas nodes if defined
  if (Array.isArray(project.customNodes)) {
    for (const cn of project.customNodes) {
      if (!nodes.some((n) => n.id === cn.id)) {
        nodes.push(cn);
      }
    }
  }

  // -------------------------------------------------------------------------
  // CANVAS GRAPH PERSISTENCE & USER-DEFINED EDGES INTEGRATION
  // -------------------------------------------------------------------------
  const customCanvasEdges = project.canvasLayout?.edges;
  if (Array.isArray(customCanvasEdges)) {
    // Compile directly from user's actual Canvas edges!
    const nodeMap = new Map<string, WorkflowNode>(nodes.map((n) => [n.id, n]));

    for (const cEdge of customCanvasEdges) {
      const srcId = normalizeCanvasNodeId(cEdge.source);
      const tgtId = normalizeCanvasNodeId(cEdge.target);

      // The Flow and Music browser cards are execution/queue providers in the
      // canvas, not workflow DAG nodes. Their edges drive the Auto-Pilot queue
      // and music gate; skip them here so validation does not see phantom nodes.
      if (isCanvasProviderEdge(cEdge)) {
        continue;
      }

      const srcNode = nodeMap.get(srcId);
      const tgtNode = nodeMap.get(tgtId);

      // Hard compiler invariant: a workflow edge may only reference nodes that
      // exist in the executable workflow. Canvas UI-only cards, stale IDs from
      // an older layout and custom decoration nodes must never leak into the
      // DAG as dangling edges (which would surface as MISSING_NODE at runtime).
      if (!srcNode || !tgtNode) {
        continue;
      }

      const srcPort = resolvePortId(cEdge.sourceHandle, srcNode?.kind, true);
      const tgtPort = resolvePortId(cEdge.targetHandle, tgtNode?.kind, false);

      edges.push({
        id: cEdge.id || `edge-${srcId}->${tgtId}`,
        sourceNodeId: srcId,
        sourcePortId: srcPort,
        targetNodeId: tgtId,
        targetPortId: tgtPort,
      });
    }

    // Pipeline scaffolding check:
    // If the canvas does not explicitly connect to terminal composition / export (because
    // the user's React Flow canvas only shows storyboard cards: characters, shots, soundtrack):
    const hasCompositionInput = edges.some((e) => e.targetNodeId === timelineNodeId);
    const hasExportInput = edges.some((e) => e.targetNodeId === exportNodeId);

    // If composition is not wired in the canvas layout, automatically wire media into timeline & export
    if (!hasCompositionInput) {
      // Connect all shots into timeline composition
      for (const shotOut of shotOutputs) {
        edges.push({
          id: `edge-${shotOut.nodeId}->${timelineNodeId}`,
          sourceNodeId: shotOut.nodeId,
          sourcePortId: shotOut.portId,
          targetNodeId: timelineNodeId,
          targetPortId: "video_inputs",
        });
      }

      if (hasSoundtrack) {
        edges.push({
          id: `edge-${musicNodeId}->${timelineNodeId}`,
          sourceNodeId: musicNodeId,
          sourcePortId: "audio_out",
          targetNodeId: timelineNodeId,
          targetPortId: "audio_inputs",
        });
      }

      if (hasVoiceover) {
        edges.push({
          id: `edge-${voiceoverNodeId}->${timelineNodeId}`,
          sourceNodeId: voiceoverNodeId,
          sourcePortId: "audio_out",
          targetNodeId: timelineNodeId,
          targetPortId: "audio_inputs",
        });
      }

      // Connect node-script to any root shot that has no incoming edges from another shot or character
      const hasScriptEdge = edges.some((e) => e.sourceNodeId === scriptNodeId);
      if (!hasScriptEdge) {
        const targetShotIds = new Set(edges.map((e) => e.targetNodeId));
        for (const shotOut of shotOutputs) {
          if (!targetShotIds.has(shotOut.nodeId)) {
            edges.push({
              id: `edge-${scriptNodeId}->${shotOut.nodeId}`,
              sourceNodeId: scriptNodeId,
              sourcePortId: "script_out",
              targetNodeId: shotOut.nodeId,
              targetPortId: "prompt_in",
            });
          }
        }
      }
    }

    if (!hasExportInput) {
      edges.push({
        id: `edge-${timelineNodeId}->${exportNodeId}`,
        sourceNodeId: timelineNodeId,
        sourcePortId: "composition_out",
        targetNodeId: exportNodeId,
        targetPortId: "timeline_in",
      });
    }
  } else {
    // Default fallback pipeline when canvasLayout.edges is undefined (backward compatibility)
    // Connect Script -> Shots
    for (const shotOut of shotOutputs) {
      edges.push({
        id: `edge-${scriptNodeId}->${shotOut.nodeId}`,
        sourceNodeId: scriptNodeId,
        sourcePortId: "script_out",
        targetNodeId: shotOut.nodeId,
        targetPortId: "prompt_in",
      });
    }

    // Connect Script -> Music
    if (hasSoundtrack) {
      edges.push({
        id: `edge-${scriptNodeId}->${musicNodeId}`,
        sourceNodeId: scriptNodeId,
        sourcePortId: "script_out",
        targetNodeId: musicNodeId,
        targetPortId: "prompt_in",
      });
    }

    // Connect Script -> Voiceover
    if (hasVoiceover) {
      edges.push({
        id: `edge-${scriptNodeId}->${voiceoverNodeId}`,
        sourceNodeId: scriptNodeId,
        sourcePortId: "script_out",
        targetNodeId: voiceoverNodeId,
        targetPortId: "script_in",
      });
    }

    // Connect Shots -> Timeline
    for (const shotOut of shotOutputs) {
      edges.push({
        id: `edge-${shotOut.nodeId}->${timelineNodeId}`,
        sourceNodeId: shotOut.nodeId,
        sourcePortId: shotOut.portId,
        targetNodeId: timelineNodeId,
        targetPortId: "video_inputs",
      });
    }

    // Connect Music -> Timeline
    if (hasSoundtrack) {
      edges.push({
        id: `edge-${musicNodeId}->${timelineNodeId}`,
        sourceNodeId: musicNodeId,
        sourcePortId: "audio_out",
        targetNodeId: timelineNodeId,
        targetPortId: "audio_inputs",
      });
    }

    // Connect Voiceover -> Timeline
    if (hasVoiceover) {
      edges.push({
        id: `edge-${voiceoverNodeId}->${timelineNodeId}`,
        sourceNodeId: voiceoverNodeId,
        sourcePortId: "audio_out",
        targetNodeId: timelineNodeId,
        targetPortId: "audio_inputs",
      });
    }

    // Connect Timeline -> Export
    edges.push({
      id: `edge-${timelineNodeId}->${exportNodeId}`,
      sourceNodeId: timelineNodeId,
      sourcePortId: "composition_out",
      targetNodeId: exportNodeId,
      targetPortId: "timeline_in",
    });
  }

  return {
    id: `wf_${project.id}`,
    schemaVersion: 1,
    projectId: project.id,
    title: project.title,
    nodes,
    edges,
    createdAt: project.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
}
