import fs from "fs";
import path from "path";
import { getDataRoot } from "../portable.js";

export type AutoPilotState =
  | "DRAFT"
  | "VALIDATING"
  | "QUEUED"
  | "CHECKING_PROVIDER_CAPABILITIES"
  | "CONFIGURING"
  | "VERIFYING_CONFIGURATION"
  | "PREPARING_PROMPT"
  | "SUBMITTING"
  | "VERIFYING_SUBMISSION"
  | "SUBMITTED"
  | "GENERATING"
  | "VERIFYING_RESULT"
  | "COMPLETED"
  | "DOWNLOADING"
  | "VALIDATING_ASSET"
  | "READY"
  | "ASSEMBLING_TIMELINE"
  | "RENDERING"
  | "FINALIZING"
  | "SUCCESS"
  | "FAILED"
  | "PAUSED"
  | "CANCELLED";

export interface AutoPilotShotJob {
  jobId?: string;
  nodeId?: string;
  shotId: string;
  shotNumber: number;
  provider?: string;
  visualPrompt: string;
  narration?: string;
  durationSeconds: number;
  state: AutoPilotState;
  retryCount: number;
  error?: string;
  flowTaskId?: string;
  flowVideoUrl?: string;
  videoAssetPath?: string;
  narrationAssetPath?: string;
  requestedConfig?: any;
  appliedConfig?: any;
  verifiedConfig?: {
    aspectRatio?: string;
    durationSeconds?: number;
    mode?: string;
    verifiedAt?: number;
  };
  actualOutputConfig?: any;
  mediaMetadata?: {
    duration: number;
    width: number;
    height: number;
    codec: string;
  };
  progress?: number;
  updatedAt: number;
}

export interface AutoPilotSession {
  sessionId: string;
  projectId: string;
  accountId: string;
  profileId: string;
  state: AutoPilotState;
  activeNodeId?: string;
  nodeStatuses?: Record<string, string>;
  overallProgressPercent: number;
  currentActionMessage: string;
  currentShotIndex: number;
  totalShots: number;
  shots: AutoPilotShotJob[];
  bgmAssetPath?: string;
  masterVideoPath?: string;
  masterMetadata?: {
    duration: number;
    width: number;
    height: number;
    codec: string;
    fileSizeBytes: number;
  };
  recoveryCheckpoint?: any;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

class AutoPilotJobManager {
  private sessions: Map<string, AutoPilotSession> = new Map();
  private storagePath: string = "";

  constructor() {
    this.initStorage();
  }

  private initStorage() {
    try {
      const dataRoot = getDataRoot();
      const cacheDir = path.join(dataRoot, "cache");
      fs.mkdirSync(cacheDir, { recursive: true });
      this.storagePath = path.join(cacheDir, "autopilot_sessions.json");
      this.load();
    } catch (e) {
      console.warn("[AutoPilotJobManager] Failed to init storage:", e);
    }
  }

  private load() {
    if (!this.storagePath || !fs.existsSync(this.storagePath)) return;
    try {
      const raw = fs.readFileSync(this.storagePath, "utf-8");
      const list: AutoPilotSession[] = JSON.parse(raw);
      this.sessions.clear();
      for (const s of list) {
        this.sessions.set(s.sessionId, s);
      }
    } catch (e) {
      console.warn("[AutoPilotJobManager] Failed to load sessions:", e);
    }
  }

  private persist() {
    if (!this.storagePath) return;
    try {
      const list = Array.from(this.sessions.values());
      fs.writeFileSync(this.storagePath, JSON.stringify(list, null, 2), "utf-8");
    } catch (e) {
      console.warn("[AutoPilotJobManager] Failed to persist sessions:", e);
    }
  }

  public createSession(params: {
    projectId: string;
    accountId: string;
    profileId: string;
    shots: Array<{
      id: string;
      shotNumber: number;
      visualPrompt: string;
      narration?: string;
      durationSeconds: number;
    }>;
  }): AutoPilotSession {
    const sessionId = `autopilot_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const sessionShots: AutoPilotShotJob[] = params.shots.map((s) => ({
      shotId: s.id,
      shotNumber: s.shotNumber,
      visualPrompt: s.visualPrompt,
      narration: s.narration,
      durationSeconds: s.durationSeconds,
      state: "QUEUED",
      retryCount: 0,
      updatedAt: Date.now(),
    }));

    const session: AutoPilotSession = {
      sessionId,
      projectId: params.projectId,
      accountId: params.accountId,
      profileId: params.profileId,
      state: "QUEUED",
      overallProgressPercent: 0,
      currentActionMessage: "Menunggu antrean produksi Auto-Pilot...",
      currentShotIndex: 0,
      totalShots: sessionShots.length,
      shots: sessionShots,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    this.sessions.set(sessionId, session);
    this.persist();
    return session;
  }

  public updateSession(
    sessionId: string,
    updates: Partial<AutoPilotSession>
  ): AutoPilotSession | null {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    const updated = {
      ...s,
      ...updates,
      updatedAt: Date.now(),
    };
    this.sessions.set(sessionId, updated);
    this.persist();
    return updated;
  }

  public updateShot(
    sessionId: string,
    shotId: string,
    updates: Partial<AutoPilotShotJob>
  ): AutoPilotSession | null {
    const s = this.sessions.get(sessionId);
    if (!s) return null;
    const shotIdx = s.shots.findIndex((shot) => shot.shotId === shotId);
    if (shotIdx === -1) return null;

    s.shots[shotIdx] = {
      ...s.shots[shotIdx],
      ...updates,
      updatedAt: Date.now(),
    };
    s.updatedAt = Date.now();
    this.sessions.set(sessionId, s);
    this.persist();
    return s;
  }

  public getSession(sessionId: string): AutoPilotSession | undefined {
    return this.sessions.get(sessionId);
  }

  public getActiveSessionForProject(projectId: string): AutoPilotSession | undefined {
    const all = Array.from(this.sessions.values()).filter((s) => s.projectId === projectId);
    return all.find((s) => s.state !== "SUCCESS" && s.state !== "CANCELLED" && s.state !== "FAILED");
  }
}

export const autoPilotJobManager = new AutoPilotJobManager();
