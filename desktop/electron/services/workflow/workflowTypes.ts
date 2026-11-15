/**
 * workflowTypes.ts
 *
 * Phase 15D: Real Canvas Workflow Execution Engine Type Definitions & Contracts.
 */

export type PortDataType =
  | "text"
  | "flow_video"
  | "audio"
  | "image"
  | "timeline"
  | "export"
  | "any";

export type WorkflowNodeKind =
  | "script"
  | "google_flow_video"
  | "musicfx"
  | "voiceover_tts"
  | "video_asset"
  | "image_asset"
  | "audio_asset"
  | "timeline_composition"
  | "ffmpeg_export"
  | "custom";

export type NodeExecutionStatus =
  | "IDLE"
  | "QUEUED"
  | "PREPARING"
  | "RUNNING"
  | "WAITING_EXTERNAL"
  | "COMPLETED"
  | "FAILED"
  | "SKIPPED_DUE_TO_UPSTREAM_FAILURE"
  | "NEEDS_USER_ACTION"
  | "CANCELLED";

export interface NodePort {
  id: string;
  name: string;
  dataType: PortDataType;
  required?: boolean;
}

export interface WorkflowNode {
  id: string;
  kind: WorkflowNodeKind;
  title: string;
  inputs: NodePort[];
  outputs: NodePort[];
  config: Record<string, any>;
  metadata?: Record<string, any>;
}

export interface WorkflowEdge {
  id: string;
  sourceNodeId: string;
  sourcePortId: string;
  targetNodeId: string;
  targetPortId: string;
}

export interface WorkflowDefinition {
  id: string;
  schemaVersion: number;
  projectId: string;
  title: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  createdAt: number;
  updatedAt: number;
}

export interface ValidationErrorItem {
  code:
    | "CIRCULAR_DEPENDENCY"
    | "MISSING_NODE"
    | "INVALID_PORT"
    | "PORT_TYPE_MISMATCH"
    | "DUPLICATE_EDGE"
    | "MISSING_REQUIRED_INPUT"
    | "INVALID_NODE_CONFIG"
    | "UNREACHABLE_NODE";
  message: string;
  nodeId?: string;
  edgeId?: string;
  portId?: string;
}

export interface WorkflowValidationResult {
  valid: boolean;
  errors: ValidationErrorItem[];
  warnings: string[];
}

export interface NodeExecution {
  nodeId: string;
  status: NodeExecutionStatus;
  progressPercent: number;
  startedAt?: number;
  completedAt?: number;
  inputsReceived: Record<string, any>;
  outputsProduced: Record<string, any>;
  error?: string;
  jobId?: string;
  externalAssetPath?: string;
}

export interface ExecutionPlan {
  workflowId: string;
  topologicalOrder: string[]; // Node IDs in sequence
  stages: string[][]; // Array of parallel execution stages
}

export interface WorkflowExecution {
  executionId: string;
  workflowId: string;
  projectId: string;
  accountProfileId: string;
  status: "PENDING" | "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  overallProgress: number;
  nodeExecutions: Map<string, NodeExecution>;
  startedAt: number;
  completedAt?: number;
  error?: string;
  finalMasterUrl?: string;
}

export interface WorkflowExecutionContext {
  projectId: string;
  accountProfileId: string;
  accountId: string;
  abortSignal?: AbortSignal;
  /** Per-execution handler resolver, used to bind provider adapters without
   * mutating a process-wide handler registry. */
  resolveHandler?: (kind: string) => NodeExecutionHandler | undefined;
  onNodeStateChange?: (nodeId: string, execution: NodeExecution) => void;
  onWorkflowProgress?: (percent: number, message: string) => void;
}

export type NodeExecutionHandler = (
  node: WorkflowNode,
  inputs: Record<string, any>,
  context: WorkflowExecutionContext
) => Promise<{ outputs: Record<string, any>; externalAssetPath?: string }>;
