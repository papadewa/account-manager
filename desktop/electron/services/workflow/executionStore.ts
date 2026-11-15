import fs from "fs";
import path from "path";
import { getDataRoot } from "../../portable.js";
import type { StudioExecution } from "../../../../shared/studioExecution.js";

const MAX_EXECUTIONS = 100;
const MAX_EVENTS = 200;

/**
 * Durable, atomic store for workflow executions. Execution state is keyed by
 * executionId and always carries projectId so background work can never be
 * mistaken for the project currently open in the Canvas or Editor.
 */
export class ExecutionStore {
  private executions = new Map<string, StudioExecution>();
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath || path.join(getDataRoot(), "cache", "workflow_executions.json");
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, "utf-8"));
      if (!Array.isArray(raw)) return;
      for (const item of raw) {
        if (item && typeof item.executionId === "string" && typeof item.projectId === "string") {
          this.executions.set(item.executionId, item as StudioExecution);
        }
      }
    } catch (err) {
      console.warn("[ExecutionStore] Failed to load executions:", err);
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const list = Array.from(this.executions.values())
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_EXECUTIONS);
      const tmp = `${this.filePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), "utf-8");
      fs.renameSync(tmp, this.filePath);
    } catch (err) {
      console.warn("[ExecutionStore] Failed to persist executions:", err);
    }
  }

  public create(execution: StudioExecution): StudioExecution {
    this.executions.set(execution.executionId, execution);
    this.persist();
    return execution;
  }

  public get(executionId: string): StudioExecution | undefined {
    return this.executions.get(executionId);
  }

  public update(
    executionId: string,
    updater: (current: StudioExecution) => StudioExecution
  ): StudioExecution | undefined {
    const current = this.executions.get(executionId);
    if (!current) return undefined;
    const next = { ...updater(current), updatedAt: Date.now() };
    this.executions.set(executionId, next);
    this.persist();
    return next;
  }

  public appendEvent(
    executionId: string,
    event: StudioExecution["events"][number]
  ): StudioExecution | undefined {
    return this.update(executionId, (current) => ({
      ...current,
      events: [...current.events, event].slice(-MAX_EVENTS),
    }));
  }

  public listByProject(projectId: string, limit = 20): StudioExecution[] {
    return Array.from(this.executions.values())
      .filter((item) => item.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  public getActiveForProject(projectId: string): StudioExecution | undefined {
    return Array.from(this.executions.values())
      .filter(
        (item) =>
          item.projectId === projectId &&
          (item.status === "queued" || item.status === "validating" || item.status === "running")
      )
      .sort((a, b) => b.createdAt - a.createdAt)[0];
  }

  /**
   * Marks executions that were mid-flight when the process exited. They are
   * recoverable by starting a new execution; completed assets are reused.
   */
  public reconcileAfterRestart(): StudioExecution[] {
    const recovered: StudioExecution[] = [];
    for (const item of Array.from(this.executions.values())) {
      if (item.status === "queued" || item.status === "validating" || item.status === "running") {
        const next = this.update(item.executionId, (current) => ({
          ...current,
          status: "failed",
          error: "Aplikasi berhenti saat eksekusi berjalan. Jalankan retry untuk melanjutkan.",
          recovery: {
            resumable: true,
            reason: "interrupted",
          },
          nodes: current.nodes.map((node) =>
            node.status === "running" || node.status === "submitting" || node.status === "downloading"
              ? { ...node, status: "failed", error: "Terputus karena aplikasi berhenti." }
              : node
          ),
        }));
        if (next) recovered.push(next);
      }
    }
    return recovered;
  }
}

export const executionStore = new ExecutionStore();