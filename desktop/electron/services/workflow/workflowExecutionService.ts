import { workflowEngine } from "./workflowEngine.js";
import fs from "fs";
import path from "path";
import { getDataRoot } from "../../portable.js";
import { buildExecutionContract } from "./executionContract.js";
import { executionStore } from "./executionStore.js";
import { workflowExecutors, ExecutorHooks } from "./workflowExecutors.js";
import { studioProjectManager } from "../studioProjectManager.js";
import { autoPilotJobManager } from "../autoPilotJobManager.js";
import {
  ExecutionNodeState,
  ExecutionNodeStatus,
  StudioExecution,
  normalizeExecutionStatus,
  isFailureNodeStatus,
} from "../../../../shared/studioExecution.js";
import type { NodeExecution } from "./workflowTypes.js";

export interface StartExecutionParams {
  project: any;
  accountId: string;
  profileId?: string;
  expectedProjectRevision?: number;
}

type EventSink = (event: { type: string; execution: StudioExecution; projectId: string }) => void;

function executionIdFor(projectId: string): string {
  return `exec_${projectId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

class WorkflowExecutionService {
  private sink: EventSink | null = null;
  private abortControllers = new Map<string, AbortController>();
  private activeExecutionByProject = new Map<string, string>();
  private accountLocks = new Map<string, Promise<void>>();
  private lastActivityByExecution = new Map<string, number>();
  private watchdogTimers = new Map<string, NodeJS.Timeout>();

  constructor() {
    executionStore.reconcileAfterRestart();
  }

  public init(deps: { sink: EventSink }) {
    this.sink = deps.sink;
  }

  private notify(type: string, execution: StudioExecution) {
    if (this.sink) this.sink({ type, execution, projectId: execution.projectId });
  }

  private writeProjectSnapshot(execution: StudioExecution, project: any) {
    try {
      const dir = path.join(getDataRoot(), "cache", "execution_snapshots");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${execution.projectId}_${execution.executionId}.json`);
      fs.writeFileSync(file, JSON.stringify({ execution, project }, null, 2), "utf-8");
      const prefix = `${execution.projectId}_`;
      const snapshots = fs
        .readdirSync(dir)
        .filter((name) => name.startsWith(prefix) && name.endsWith(".json"))
        .sort();
      for (const stale of snapshots.slice(0, Math.max(0, snapshots.length - 10))) {
        try {
          fs.unlinkSync(path.join(dir, stale));
        } catch {}
      }
    } catch (err) {
      console.warn("[WorkflowExecutionService] Snapshot warning:", err);
    }
  }

  private update(
    executionId: string,
    updater: (current: StudioExecution) => StudioExecution,
    type = "updated"
  ): StudioExecution | undefined {
    const next = executionStore.update(executionId, updater);
    if (next) this.notify(type, next);
    return next;
  }

  private appendEvent(executionId: string, nodeId: string | undefined, status: ExecutionNodeStatus | undefined, message: string, progressPercent?: number) {
    const current = executionStore.get(executionId);
    if (!current) return;
    const event = {
      id: `evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      executionId,
      projectId: current.projectId,
      nodeId,
      status,
      progressPercent,
      message,
      at: Date.now(),
    };
    executionStore.appendEvent(executionId, event);
  }

  private setNodeProgress(
    executionId: string,
    nodeId: string,
    status: ExecutionNodeStatus,
    message: string,
    progressPercent?: number,
    extra: Partial<ExecutionNodeState> = {}
  ) {
    this.lastActivityByExecution.set(executionId, Date.now());
    const current = executionStore.get(executionId);
    if (!current) return;
    const index = current.nodes.findIndex((node) => node.nodeId === nodeId);
    if (index < 0) return;
    const previous = current.nodes[index];
    const nextStatus = status;
    const terminalCount = current.nodes.filter(
      (node, nodeIndex) =>
        nodeIndex === index
          ? nextStatus === "completed" || isFailureNodeStatus(nextStatus) || nextStatus === "cancelled"
          : node.status === "completed" || isFailureNodeStatus(node.status) || node.status === "cancelled"
    ).length;
    const overallProgress = current.nodes.length
      ? Math.max(
          current.progressPercent,
          Math.round((terminalCount / current.nodes.length) * 100)
        )
      : 0;
    this.update(
      executionId,
      (run) => ({
        ...run,
        status: run.status === "queued" ? "running" : run.status,
        progressPercent: Math.min(99, overallProgress),
        nodes: run.nodes.map((node, idx) =>
          idx === index
            ? {
                ...node,
                ...extra,
                status: nextStatus,
                progressPercent:
                  progressPercent !== undefined ? Math.max(0, Math.min(100, progressPercent)) : node.progressPercent,
                startedAt:
                  node.startedAt ||
                  (nextStatus === "running" || nextStatus === "submitting" || nextStatus === "downloading"
                    ? Date.now()
                    : undefined),
                completedAt:
                  nextStatus === "completed" || isFailureNodeStatus(nextStatus) || nextStatus === "cancelled"
                    ? Date.now()
                    : node.completedAt,
                error: nextStatus === "failed" ? extra.error || node.error : node.error,
              }
            : node
        ),
      }),
      "node-updated"
    );
    this.appendEvent(executionId, nodeId, nextStatus, message, progressPercent);
  }

  public async startExecution(params: StartExecutionParams): Promise<StudioExecution> {
    // The editor can start a run before its debounced save reaches the backend.
    // Prefer the freshest copy instead of silently rendering the previous state.
    const requestedProject = params.project;
    const storedProject = requestedProject?.id
      ? studioProjectManager.getProject(requestedProject.id)
      : undefined;
    const project =
      requestedProject?.id && (!storedProject || (requestedProject.updatedAt || 0) > (storedProject.updatedAt || 0))
        ? studioProjectManager.saveProject(requestedProject)
        : storedProject || requestedProject;
    if (!project || !project.id) throw new Error("PROJECT_NOT_FOUND");
    if (!params.accountId) throw new Error("ACCOUNT_REQUIRED");

    // Mutual exclusion check with Legacy Auto-Pilot
    const activeAutoPilot = autoPilotJobManager.getActiveSessionForProject(project.id);
    if (activeAutoPilot) {
      throw new Error(`PROJECT_LOCKED: Proyek '${project.id}' sedang aktif dieksekusi oleh Legacy Auto-Pilot (${activeAutoPilot.sessionId}).`);
    }

    const existingId = this.activeExecutionByProject.get(project.id) || executionStore.getActiveForProject(project.id)?.executionId;
    if (existingId) {
      const existing = executionStore.get(existingId);
      if (existing) {
        // Only a run this process is actually driving may be re-attached. A
        // stored "running" record without a live controller is a leftover from
        // an interrupted run (tab/webview destroyed, crash). Mark it resumable
        // and start a fresh run instead of handing back a run that can never
        // progress.
        if (this.abortControllers.has(existingId)) return existing;
        this.update(
          existingId,
          (run) => ({
            ...run,
            status: "failed",
            error:
              "Eksekusi sebelumnya terputus karena mesin otomasi berhenti. Jalankan Auto-Pilot lagi untuk melanjutkan; shot yang sudah selesai dipakai ulang.",
            recovery: { resumable: true, reason: "interrupted" },
            completedAt: Date.now(),
            nodes: run.nodes.map((node) =>
              node.status === "running" || node.status === "submitting" || node.status === "downloading"
                ? { ...node, status: "failed", error: "Terputus karena mesin otomasi berhenti." }
                : node
            ),
          }),
          "failed"
        );
        this.activeExecutionByProject.delete(project.id);
        try {
          studioProjectManager.updateProject(project.id, (current) =>
            current.activeExecutionId === existingId
              ? { ...current, activeExecutionId: undefined }
              : current
          );
        } catch {}
      }
    }

    const releaseAccountLock = await this.acquireAccountLock(params.accountId);
    try {
    const executionId = executionIdFor(project.id);
    const contract = buildExecutionContract({ project, accountId: params.accountId, executionId });
    const execution: StudioExecution = {
      ...contract.execution,
      status: "validating",
      projectRevision: params.expectedProjectRevision ?? contract.execution.projectRevision,
    };
    executionStore.create(execution);
    this.writeProjectSnapshot(execution, project);
    this.activeExecutionByProject.set(project.id, executionId);
    try {
      studioProjectManager.updateProject(project.id, (current) => ({
        ...current,
        activeExecutionId: executionId,
      }));
    } catch {}
    const controller = new AbortController();
    this.abortControllers.set(executionId, controller);
    this.lastActivityByExecution.set(executionId, Date.now());
    const watchdog = setInterval(() => {
      const last = this.lastActivityByExecution.get(executionId) || 0;
      if (Date.now() - last < 300000) return;
      clearInterval(watchdog);
      this.watchdogTimers.delete(executionId);
      controller.abort();
      this.update(
        executionId,
        (run) => ({
          ...run,
          status: "failed",
          error: "Auto-Pilot tidak ada progres selama 5 menit. Jalankan Auto-Pilot lagi untuk melanjutkan; shot yang sudah selesai dipakai ulang.",
          recovery: { resumable: true, reason: "stalled" },
          completedAt: Date.now(),
          nodes: run.nodes.map((node) =>
            node.status === "running" || node.status === "submitting" || node.status === "downloading"
              ? { ...node, status: "failed", error: "Terhenti karena tidak ada progres." }
              : node
          ),
        }),
        "failed"
      );
      this.activeExecutionByProject.delete(project.id);
    }, 30000);
    this.watchdogTimers.set(executionId, watchdog);
    this.notify("started", execution);

    const accountId = params.accountId;
    const profileId = params.profileId || accountId;
    const hooksFor = (nodeId: string): ExecutorHooks => ({
      executionId,
      projectId: project.id,
      queuedShotIds: contract.queuedShotIds,
      accountId,
      profileId,
      onProgress: (nodeKey, progress) => {
        this.setNodeProgress(executionId, nodeKey, progress.status, progress.message, progress.progressPercent, {
          jobId: progress.jobId,
        });
      },
      onHeartbeat: () => {
        this.lastActivityByExecution.set(executionId, Date.now());
      },
    });

    const context = {
      projectId: project.id,
      accountProfileId: profileId,
      accountId,
      abortSignal: controller.signal,
      resolveHandler: (kind: string) => {
        return async (node: any, inputs: Record<string, any>, ctx: any) =>
          workflowExecutors.run(node, inputs, ctx, hooksFor(node.id));
      },
      onNodeStateChange: (nodeId: string, state: NodeExecution) => {
        const mapped = normalizeExecutionStatus(state.status);
        if (mapped === "idle") return;
        this.setNodeProgress(
          executionId,
          nodeId,
          mapped,
          mapped === "completed"
            ? `Node selesai: ${nodeId}`
            : mapped === "failed"
            ? state.error || `Node gagal: ${nodeId}`
            : `Status node: ${mapped}`,
          state.progressPercent,
          { error: state.error }
        );
      },
      onWorkflowProgress: (percent: number, message: string) => {
        this.lastActivityByExecution.set(executionId, Date.now());
        this.update(executionId, (run) => ({
          ...run,
          status: run.status === "validating" ? "running" : run.status,
          progressPercent: Math.min(99, Math.max(run.progressPercent, percent)),
        }));
        this.appendEvent(executionId, undefined, undefined, message, percent);
      },
    } as any;

    try {
      this.update(executionId, (run) => ({ ...run, status: "running", startedAt: Date.now() }), "started");
      const result = await workflowEngine.executeWorkflow(contract.workflow, context);
      const latest = studioProjectManager.getProject(project.id) || project;
      const masterNode = result.nodeExecutions.get("node-export-master");
      const masterPath = masterNode?.outputsProduced?.master_out || latest.renderState?.masterVideoPath;
      const failed = result.status === "FAILED";
      const cancelled = result.status === "CANCELLED" || controller.signal.aborted;
      const finalRun = this.update(
        executionId,
        (run) => ({
          ...run,
          status: cancelled ? "cancelled" : failed ? "failed" : "completed",
          progressPercent: failed || cancelled ? run.progressPercent : 100,
          masterVideoPath: masterPath,
          timelineRevision: latest.timelineRevision || run.timelineRevision,
          error: failed ? result.error || "Satu atau lebih node gagal." : undefined,
          completedAt: Date.now(),
          projectRevision: latest.revision || run.projectRevision,
          nodes: run.nodes.map((node) => {
            const engineNode = result.nodeExecutions.get(node.nodeId);
            if (!engineNode) return node;
            const mapped = normalizeExecutionStatus(engineNode.status);
            return {
              ...node,
              status: mapped === "idle" ? node.status : mapped,
              progressPercent: engineNode.progressPercent ?? node.progressPercent,
              error: engineNode.error,
              outputPath: engineNode.externalAssetPath || node.outputPath,
              startedAt: engineNode.startedAt || node.startedAt,
              completedAt: engineNode.completedAt || node.completedAt,
            };
          }),
        }),
        cancelled ? "cancelled" : failed ? "failed" : "completed"
      );
      this.appendEvent(executionId, undefined, cancelled ? "cancelled" : failed ? "failed" : "completed",
        failed ? finalRun?.error || "Workflow gagal." : cancelled ? "Workflow dibatalkan." : "Workflow selesai.", 100);
      this.writeProjectSnapshot(finalRun!, latest);
      try {
        studioProjectManager.updateProject(project.id, (current) =>
          current.activeExecutionId === executionId
            ? { ...current, activeExecutionId: undefined }
            : current
        );
      } catch {}
      return finalRun!;
    } catch (err: any) {
      const failedRun = this.update(
        executionId,
        (run) => ({
          ...run,
          status: controller.signal.aborted ? "cancelled" : "failed",
          error: err?.message || String(err),
          completedAt: Date.now(),
        }),
        "failed"
      );
      this.writeProjectSnapshot(failedRun!, studioProjectManager.getProject(project.id) || project);
      try {
        studioProjectManager.updateProject(project.id, (current) =>
          current.activeExecutionId === executionId
            ? { ...current, activeExecutionId: undefined }
            : current
        );
      } catch {}
      return failedRun!;
    } finally {
      this.abortControllers.delete(executionId);
      const watchdog = this.watchdogTimers.get(executionId);
      if (watchdog) { clearInterval(watchdog); this.watchdogTimers.delete(executionId); }
      this.lastActivityByExecution.delete(executionId);
      if (this.activeExecutionByProject.get(project.id) === executionId) {
        this.activeExecutionByProject.delete(project.id);
      }
    }
    } finally {
      try { releaseAccountLock(); } catch {}
    }
  }

  public cancelExecution(executionId: string): StudioExecution | undefined {
    const controller = this.abortControllers.get(executionId);
    const watchdog = this.watchdogTimers.get(executionId);
    if (watchdog) { clearInterval(watchdog); this.watchdogTimers.delete(executionId); }
    this.lastActivityByExecution.delete(executionId);
    controller?.abort();
    const run = executionStore.get(executionId);
    if (!run) return undefined;
    if (!controller) {
      return this.update(executionId, (current) => ({ ...current, status: "cancelled", completedAt: Date.now() }), "cancelled");
    }
    this.update(executionId, (current) => ({ ...current, status: "cancelled", completedAt: Date.now() }), "cancelled");
    return executionStore.get(executionId);
  }

  public async retryExecution(executionId: string): Promise<StudioExecution> {
    const run = executionStore.get(executionId);
    if (!run) throw new Error("EXECUTION_NOT_FOUND");
    const project = studioProjectManager.getProject(run.projectId);
    if (!project) throw new Error("PROJECT_NOT_FOUND");
    return this.startExecution({ project, accountId: run.accountId });
  }

  public getExecution(executionId: string): StudioExecution | undefined {
    return executionStore.get(executionId);
  }

  public listExecutions(projectId: string, limit = 20): StudioExecution[] {
    return executionStore.listByProject(projectId, limit);
  }

  public getActiveExecution(projectId: string): StudioExecution | undefined {
    // A record still marked running/queued without a live controller is a
    // leftover from an interrupted run. Reporting it as active would keep the
    // renderer's Auto-Pilot button disabled forever, so only runs this process
    // is actually driving count as active.
    const active = executionStore.getActiveForProject(projectId);
    if (!active) return undefined;
    return this.abortControllers.has(active.executionId) ? active : undefined;
  }

  public listActiveExecutions(): StudioExecution[] {
    return Array.from(this.abortControllers.keys())
      .map((id) => executionStore.get(id))
      .filter((run): run is StudioExecution => Boolean(run));
  }

  public hasActiveExecutions(): boolean {
    return this.abortControllers.size > 0;
  }

  private async acquireAccountLock(accountId: string): Promise<() => void> {
    const previous = this.accountLocks.get(accountId) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.accountLocks.set(accountId, next);
    await previous;
    return () => {
      release();
      if (this.accountLocks.get(accountId) === next) this.accountLocks.delete(accountId);
    };
  }
}

export const workflowExecutionService = new WorkflowExecutionService();