/**
 * Canonical execution contract shared by the renderer and Electron.
 *
 * Canvas nodes describe the production graph. The workflow compiler turns that
 * graph into executable DAG nodes, while this contract maps both identities to
 * one canonical status model. No consumer should invent its own status strings.
 */

export const EXECUTION_NODE_STATUSES = [
  "idle",
  "validating",
  "queued",
  "running",
  "submitting",
  "downloading",
  "completed",
  "failed",
  "blocked",
  "skipped",
  "cancelled",
  "retrying",
] as const;

export type ExecutionNodeStatus = (typeof EXECUTION_NODE_STATUSES)[number];

export type ExecutionRunStatus =
  | "validating"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export interface ExecutionEvent {
  id: string;
  executionId: string;
  projectId: string;
  nodeId?: string;
  status?: ExecutionNodeStatus;
  progressPercent?: number;
  message: string;
  detail?: string;
  at: number;
}

export interface ExecutionNodeState {
  nodeId: string;
  canvasNodeId: string;
  kind: string;
  title: string;
  status: ExecutionNodeStatus;
  progressPercent: number;
  dependsOn: string[];
  attempt: number;
  jobId?: string;
  assetId?: string;
  outputPath?: string;
  error?: string;
  startedAt?: number;
  completedAt?: number;
}

export interface StudioExecution {
  executionId: string;
  projectId: string;
  projectRevision: number;
  accountId: string;
  workflowId: string;
  status: ExecutionRunStatus;
  progressPercent: number;
  nodes: ExecutionNodeState[];
  events: ExecutionEvent[];
  masterVideoPath?: string;
  timelineRevision?: number;
  error?: string;
  recovery?: {
    resumable: boolean;
    reason: string;
  };
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export const TERMINAL_NODE_STATUSES: ExecutionNodeStatus[] = [
  "completed",
  "failed",
  "blocked",
  "skipped",
  "cancelled",
];

export function isTerminalNodeStatus(status: ExecutionNodeStatus): boolean {
  return TERMINAL_NODE_STATUSES.includes(status);
}

export function isFailureNodeStatus(status: ExecutionNodeStatus): boolean {
  return status === "failed" || status === "blocked" || status === "skipped";
}

/** Maps legacy uppercase workflow-engine states into the canonical model. */
export function normalizeExecutionStatus(raw: string | undefined | null): ExecutionNodeStatus {
  switch (String(raw || "").toUpperCase()) {
    case "IDLE":
      return "idle";
    case "QUEUED":
    case "PENDING":
      return "queued";
    case "PREPARING":
    case "VALIDATING":
      return "validating";
    case "RUNNING":
      return "running";
    case "WAITING_EXTERNAL":
    case "SUBMITTING":
      return "submitting";
    case "DOWNLOADING":
      return "downloading";
    case "COMPLETED":
    case "SUCCESS":
    case "READY":
      return "completed";
    case "FAILED":
    case "ERROR":
      return "failed";
    case "BLOCKED":
    case "SKIPPED_DUE_TO_UPSTREAM_FAILURE":
      return "blocked";
    case "SKIPPED":
      return "skipped";
    case "CANCELLED":
      return "cancelled";
    case "RETRYING":
      return "retrying";
    default:
      return "idle";
  }
}

export function isExecutionFailure(run: Pick<StudioExecution, "status" | "nodes">): boolean {
  return run.status === "failed" || run.nodes.some((node) => isFailureNodeStatus(node.status));
}

/** Guards every late async response before it can touch the active project UI. */
export function executionBelongsToProject(
  execution: Pick<StudioExecution, "projectId"> | null | undefined,
  projectId: string | null | undefined
): boolean {
  return Boolean(execution && projectId && execution.projectId === projectId);
}