import fs from "fs";
import path from "path";
import { getDataRoot } from "../../portable.js";

export interface FlowGenerationBaseline {
  jobId: string;
  projectId: string;
  shotId?: string;
  accountId: string;
  providerProjectId?: string;
  snapshotTimestamp: number;
  existingMediaIds: string[];
  existingResultIdentities: Array<{
    title?: string;
    mediaId?: string;
    videoUrl?: string;
    timestamp?: number;
  }>;
  requestedConfig?: {
    promptFingerprint?: string;
    aspectRatio?: string;
    durationSeconds?: number;
    videoModel?: string;
    mode?: string;
  };
}

class FlowBaselineManager {
  private baselines: Map<string, FlowGenerationBaseline> = new Map();
  private filePath: string;

  constructor() {
    const dataRoot = getDataRoot();
    const cacheDir = path.join(dataRoot, "cache");
    fs.mkdirSync(cacheDir, { recursive: true });
    this.filePath = path.join(cacheDir, "flow_baselines.json");
    this.load();
  }

  private load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf-8");
        const list: FlowGenerationBaseline[] = JSON.parse(raw);
        this.baselines.clear();
        for (const b of list) {
          if (b.jobId) {
            this.baselines.set(b.jobId, b);
          }
        }
      }
    } catch (e) {
      console.warn("[FlowBaselineManager] Failed to load baselines:", e);
    }
  }

  private persist() {
    try {
      const list = Array.from(this.baselines.values());
      fs.writeFileSync(this.filePath, JSON.stringify(list, null, 2), "utf-8");
    } catch (e) {
      console.warn("[FlowBaselineManager] Failed to persist baselines:", e);
    }
  }

  public saveBaseline(baseline: FlowGenerationBaseline): void {
    this.baselines.set(baseline.jobId, {
      ...baseline,
      snapshotTimestamp: baseline.snapshotTimestamp || Date.now(),
      existingMediaIds: baseline.existingMediaIds || [],
      existingResultIdentities: baseline.existingResultIdentities || [],
    });
    this.persist();
  }

  public getBaseline(jobId: string): FlowGenerationBaseline | undefined {
    return this.baselines.get(jobId);
  }

  public getLatestBaselineForAccount(accountId: string): FlowGenerationBaseline | undefined {
    const list = Array.from(this.baselines.values())
      .filter((b) => b.accountId === accountId)
      .sort((a, b) => b.snapshotTimestamp - a.snapshotTimestamp);
    return list[0];
  }

  public listBaselines(projectId?: string): FlowGenerationBaseline[] {
    const all = Array.from(this.baselines.values()).sort(
      (a, b) => b.snapshotTimestamp - a.snapshotTimestamp
    );
    if (projectId) {
      return all.filter((b) => b.projectId === projectId);
    }
    return all;
  }

  public deleteBaseline(jobId: string): boolean {
    const deleted = this.baselines.delete(jobId);
    if (deleted) {
      this.persist();
    }
    return deleted;
  }
}

export const flowBaselineManager = new FlowBaselineManager();
