/**
 * workflowEngine.ts
 *
 * Phase 15D: Deterministic DAG Workflow Execution Engine.
 * Topologically sorts nodes, resolves dependencies, executes independent branches
 * concurrently, propagates node failures, supports cancellation, and persists states.
 */

import {
  WorkflowDefinition,
  ExecutionPlan,
  WorkflowExecution,
  NodeExecution,
  WorkflowExecutionContext,
  WorkflowNode,
  NodeExecutionHandler,
} from "./workflowTypes.js";
import { workflowValidator } from "./workflowValidator.js";

export class WorkflowEngine {
  private customHandlers = new Map<string, NodeExecutionHandler>();

  /**
   * Registers custom handler for a specific node kind.
   */
  public registerHandler(kind: string, handler: NodeExecutionHandler): void {
    this.customHandlers.set(kind, handler);
  }

  /**
   * Builds a deterministic topological execution plan with parallel stages.
   */
  public buildExecutionPlan(workflow: WorkflowDefinition): ExecutionPlan {
    const nodeMap = new Map<string, WorkflowNode>();
    const inDegree = new Map<string, number>();
    const dependents = new Map<string, string[]>();

    for (const node of workflow.nodes) {
      nodeMap.set(node.id, node);
      inDegree.set(node.id, 0);
      dependents.set(node.id, []);
    }

    for (const edge of workflow.edges) {
      inDegree.set(edge.targetNodeId, (inDegree.get(edge.targetNodeId) || 0) + 1);
      dependents.get(edge.sourceNodeId)?.push(edge.targetNodeId);
    }

    const stages: string[][] = [];
    const topologicalOrder: string[] = [];

    // Current queue with in-degree 0
    let currentStage = Array.from(inDegree.entries())
      .filter(([, deg]) => deg === 0)
      .map(([id]) => id)
      .sort(); // Deterministic sorting by node ID

    while (currentStage.length > 0) {
      stages.push([...currentStage]);
      topologicalOrder.push(...currentStage);

      const nextStageSet = new Set<string>();
      for (const nodeId of currentStage) {
        const nextNodes = dependents.get(nodeId) || [];
        for (const nextNodeId of nextNodes) {
          const newDeg = (inDegree.get(nextNodeId) || 0) - 1;
          inDegree.set(nextNodeId, newDeg);
          if (newDeg === 0) {
            nextStageSet.add(nextNodeId);
          }
        }
      }

      currentStage = Array.from(nextStageSet).sort();
    }

    return {
      workflowId: workflow.id,
      topologicalOrder,
      stages,
    };
  }

  /**
   * Executes a workflow definition end-to-end according to its DAG dependency order.
   */
  public async executeWorkflow(
    workflow: WorkflowDefinition,
    context: WorkflowExecutionContext
  ): Promise<WorkflowExecution> {
    // 1. Validate graph first
    const validation = workflowValidator.validate(workflow);
    if (!validation.valid) {
      const errList = validation.errors.map((e) => `[${e.code}] ${e.message}`).join("; ");
      throw new Error(`WORKFLOW_VALIDATION_FAILED: ${errList}`);
    }

    // 2. Build DAG Execution Plan
    const plan = this.buildExecutionPlan(workflow);

    const executionId = `wf_exec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const execution: WorkflowExecution = {
      executionId,
      workflowId: workflow.id,
      projectId: context.projectId,
      accountProfileId: context.accountProfileId,
      status: "RUNNING",
      overallProgress: 0,
      nodeExecutions: new Map<string, NodeExecution>(),
      startedAt: Date.now(),
    };

    // Initialize all node executions
    for (const node of workflow.nodes) {
      execution.nodeExecutions.set(node.id, {
        nodeId: node.id,
        status: "IDLE",
        progressPercent: 0,
        inputsReceived: {},
        outputsProduced: {},
      });
    }

    const nodeOutputs = new Map<string, Record<string, any>>();
    const failedNodeIds = new Set<string>();

    const totalNodes = workflow.nodes.length;
    let completedNodeCount = 0;

    const notifyNode = (nodeId: string, nodeExec: NodeExecution) => {
      execution.nodeExecutions.set(nodeId, nodeExec);
      if (context.onNodeStateChange) {
        context.onNodeStateChange(nodeId, { ...nodeExec });
      }
    };

    const updateProgress = (msg: string) => {
      const percent = totalNodes > 0 ? Math.round((completedNodeCount / totalNodes) * 100) : 100;
      execution.overallProgress = percent;
      if (context.onWorkflowProgress) {
        context.onWorkflowProgress(percent, msg);
      }
    };

    // 3. Execute stage by stage (parallel within each stage)
    for (let stageIdx = 0; stageIdx < plan.stages.length; stageIdx++) {
      const stageNodes = plan.stages[stageIdx];

      // Check for workflow cancellation
      if (context.abortSignal?.aborted) {
        execution.status = "CANCELLED";
        execution.error = "Workflow execution cancelled by user.";
        for (const remainingId of plan.topologicalOrder.slice(completedNodeCount)) {
          const current = execution.nodeExecutions.get(remainingId);
          if (current && current.status !== "COMPLETED") {
            current.status = "CANCELLED";
            notifyNode(remainingId, current);
          }
        }
        break;
      }

      // Execute all independent nodes in this stage concurrently
      await Promise.all(
        stageNodes.map(async (nodeId) => {
          const node = workflow.nodes.find((n) => n.id === nodeId)!;
          const nodeExec = execution.nodeExecutions.get(nodeId)!;

          // Check if any upstream dependencies failed
          const incomingEdges = workflow.edges.filter((e) => e.targetNodeId === nodeId);
          const hasFailedParent = incomingEdges.some((e) => failedNodeIds.has(e.sourceNodeId));

          if (hasFailedParent) {
            nodeExec.status = "SKIPPED_DUE_TO_UPSTREAM_FAILURE";
            nodeExec.error = "Dilewati karena node dependensi sebelumnya gagal.";
            failedNodeIds.add(nodeId);
            notifyNode(nodeId, nodeExec);
            completedNodeCount += 1;
            return;
          }

          // Gather input data from upstream outputs
          const inputs: Record<string, any> = { ...(node.config || {}) };
          for (const edge of incomingEdges) {
            const parentOut = nodeOutputs.get(edge.sourceNodeId) || {};
            inputs[edge.targetPortId] = parentOut[edge.sourcePortId];
          }
          nodeExec.inputsReceived = inputs;

          // Start execution
          nodeExec.status = "RUNNING";
          nodeExec.startedAt = Date.now();
          notifyNode(nodeId, nodeExec);

          try {
            const handler =
              context.resolveHandler?.(node.kind) ||
              this.customHandlers.get(node.kind) ||
              this.getDefaultHandler(node.kind);
            const res = await handler(node, inputs, context);

            nodeExec.status = "COMPLETED";
            nodeExec.progressPercent = 100;
            nodeExec.completedAt = Date.now();
            nodeExec.outputsProduced = res.outputs || {};
            nodeExec.externalAssetPath = res.externalAssetPath;
            nodeOutputs.set(nodeId, res.outputs || {});

            if (node.kind === "ffmpeg_export" && res.outputs?.masterVideoUrl) {
              execution.finalMasterUrl = res.outputs.masterVideoUrl;
            }

            notifyNode(nodeId, nodeExec);
            completedNodeCount += 1;
            updateProgress(`Selesai memproses node: ${node.title}`);
          } catch (e: any) {
            nodeExec.status = "FAILED";
            nodeExec.error = e.message || "Eksekusi node gagal.";
            nodeExec.completedAt = Date.now();
            failedNodeIds.add(nodeId);
            notifyNode(nodeId, nodeExec);
            completedNodeCount += 1;
            updateProgress(`Gagal pada node: ${node.title}`);
          }
        })
      );
    }

    execution.completedAt = Date.now();
    if (execution.status !== "CANCELLED") {
      if (failedNodeIds.size > 0) {
        execution.status = "FAILED";
        execution.error = `Workflow selesai dengan ${failedNodeIds.size} node gagal.`;
      } else {
        execution.status = "COMPLETED";
        execution.overallProgress = 100;
      }
    }

    return execution;
  }

  /**
   * Default execution handlers for built-in nodes.
   */
  private getDefaultHandler(kind: string): NodeExecutionHandler {
    return async (node, inputs) => {
      switch (kind) {
        case "script": {
          const prompt = inputs.prompt || inputs.text || node.config?.prompt || "";
          return {
            outputs: {
              script_out: prompt,
              text: prompt,
            },
          };
        }
        case "video_asset": {
          const videoUrl = inputs.videoUrl || node.config?.videoUrl || "";
          return {
            outputs: {
              video_out: videoUrl,
            },
            externalAssetPath: videoUrl,
          };
        }
        case "audio_asset": {
          const audioUrl = inputs.audioUrl || node.config?.audioUrl || "";
          return {
            outputs: {
              audio_out: audioUrl,
            },
            externalAssetPath: audioUrl,
          };
        }
        case "custom": {
          return {
            outputs: {
              result: inputs,
            },
          };
        }
        default: {
          throw new Error(`UNSUPPORTED_NODE_KIND: Node jenis '${kind}' tidak memiliki adapter handler terdaftar.`);
        }
      }
    };
  }
}

export const workflowEngine = new WorkflowEngine();
