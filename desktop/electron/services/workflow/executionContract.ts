import { compileProjectToWorkflow } from "./projectWorkflowCompiler.js";
import { workflowValidator } from "./workflowValidator.js";
import { workflowEngine } from "./workflowEngine.js";
import { analyzeCanvasExecution } from "../../../../shared/canvasExecution.js";
import type { WorkflowDefinition, WorkflowNode } from "./workflowTypes.js";
import type {
  ExecutionNodeState,
  StudioExecution,
} from "../../../../shared/studioExecution.js";

export interface ExecutionContract {
  execution: StudioExecution;
  workflow: WorkflowDefinition;
  queuedShotIds: string[];
}

export function workflowNodeToCanvasNodeId(node: WorkflowNode): string {
  switch (node.kind) {
    case "google_flow_video":
      return `shot-${node.config?.shotId || node.id.replace(/^node-shot-/, "")}`;
    case "musicfx":
      return "node-music-browser";
    case "voiceover_tts":
      return "node-soundtrack";
    case "timeline_composition":
    case "ffmpeg_export":
      return "node-timeline-output";
    default:
      return node.id;
  }
}

export function buildExecutionContract(params: {
  project: any;
  accountId: string;
  executionId: string;
  now?: number;
}): ExecutionContract {
  const { project, accountId, executionId } = params;
  const now = params.now || Date.now();
  // The canvas control graph is authoritative. Only shots with a directed path
  // to the Flow provider enter the executable workflow/timeline.
  const graphPlan = analyzeCanvasExecution(project);
  if (graphPlan.errors.length > 0) {
    throw new Error(`CANVAS_EXECUTION_INVALID: ${graphPlan.errors.join(" ")}`);
  }
  const queuedIds = new Set(graphPlan.queuedShotIds);
  const executableProject = {
    ...project,
    shots: (project.shots || []).filter((shot: any) => queuedIds.has(shot.id)),
  };
  const workflow = compileProjectToWorkflow(executableProject, {
    musicEnabled: graphPlan.musicConnected,
  });
  const validation = workflowValidator.validate(workflow);
  if (!validation.valid) {
    const detail = validation.errors.map((error) => `[${error.code}] ${error.message}`).join("; ");
    throw new Error(`EXECUTION_CONTRACT_INVALID: ${detail}`);
  }

  const plan = workflowEngine.buildExecutionPlan(workflow);
  const incoming = new Map<string, string[]>();
  for (const edge of workflow.edges) {
    const list = incoming.get(edge.targetNodeId) || [];
    list.push(edge.sourceNodeId);
    incoming.set(edge.targetNodeId, list);
  }

  const nodes: ExecutionNodeState[] = workflow.nodes.map((node) => ({
    nodeId: node.id,
    canvasNodeId: workflowNodeToCanvasNodeId(node),
    kind: node.kind,
    title: node.title,
    status: "queued",
    progressPercent: 0,
    dependsOn: incoming.get(node.id) || [],
    attempt: 0,
  }));

  const execution: StudioExecution = {
    executionId,
    projectId: project.id,
    projectRevision: project.revision || 0,
    accountId,
    workflowId: workflow.id,
    status: "queued",
    progressPercent: 0,
    nodes,
    events: [
      {
        id: `evt_${now}_0`,
        executionId,
        projectId: project.id,
        status: "queued",
        progressPercent: 0,
        message: `Workflow divalidasi: ${plan.stages.length} stage eksekusi.`,
        at: now,
      },
    ],
    timelineRevision: project.timelineRevision || 0,
    createdAt: now,
    updatedAt: now,
  };

  return { execution, workflow, queuedShotIds: graphPlan.queuedShotIds };
}