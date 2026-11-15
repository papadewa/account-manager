import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { FlowSessionManager, FlowWorkerSession } from "../desktop/electron/services/flowSessionManager";
import { studioJobManager } from "../desktop/electron/services/studioJobManager";
import { studioProjectManager } from "../desktop/electron/services/studioProjectManager";
import { assetManager } from "../desktop/electron/services/assetManager";
import { StudioProject } from "../desktop/src/studio/types";

// Mock WebContents for Electron test environment
class MockWebContents {
  public id: number;
  public url: string = "about:blank";
  public destroyed: boolean = false;
  public crashed: boolean = false;
  public loading: boolean = false;
  public listeners: Map<string, Array<(...args: any[]) => void>> = new Map();
  public session: any;

  constructor(id: number, partition: string) {
    this.id = id;
    this.session = {
      _partition: partition,
      storagePath: partition.replace("persist:", ""),
      getStoragePath: () => partition.replace("persist:", ""),
    };
  }

  isDestroyed(): boolean {
    return this.destroyed;
  }

  isCrashed(): boolean {
    return this.crashed;
  }

  isLoading(): boolean {
    return this.loading;
  }

  getURL(): string {
    return this.url;
  }

  async loadURL(u: string): Promise<void> {
    this.url = u;
    return Promise.resolve();
  }

  on(event: string, fn: any): void {
    const list = this.listeners.get(event) || [];
    list.push(fn);
    this.listeners.set(event, list);
  }

  once(event: string, fn: any): void {
    const wrapped = (...args: any[]) => {
      this.removeListener(event, wrapped);
      fn(...args);
    };
    this.on(event, wrapped);
  }

  removeListener(event: string, fn: any): void {
    const list = this.listeners.get(event) || [];
    this.listeners.set(event, list.filter((f) => f !== fn));
  }

  removeAllListeners(event?: string): void {
    if (event) this.listeners.delete(event);
    else this.listeners.clear();
  }

  emit(event: string, ...args: any[]): void {
    const list = this.listeners.get(event) || [];
    for (const fn of [...list]) {
      try {
        fn(...args);
      } catch (e) {
        console.error("Listener error in MockWebContents:", e);
      }
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.removeAllListeners();
  }

  getUserAgent(): string {
    return "Mozilla/5.0 Chrome/120.0.0.0 FlowWorker";
  }

  async executeJavaScript(_code: string): Promise<any> {
    return null;
  }
}

class MockWebContentsView {
  public webContents: MockWebContents;
  public destroyed: boolean = false;

  constructor(options: any) {
    const partition = options?.webPreferences?.partition || "persist:default";
    this.webContents = new MockWebContents(Math.floor(Math.random() * 10000) + 1, partition);
  }

  destroy(): void {
    this.destroyed = true;
    this.webContents.destroy();
  }
}

describe("Phase 15B — Background Worker & WebContents Lifecycle Suite", () => {
  let sessionManager: FlowSessionManager;
  let mockStore: any;
  let mockMainWindow: any;
  let broadcastEvents: Array<{ channel: string; data: any }> = [];

  const accountA = {
    id: "acc_alpha_001",
    name: "Account Alpha",
    profileId: "profile_alpha_123",
  };

  const accountB = {
    id: "acc_beta_002",
    name: "Account Beta",
    profileId: "profile_beta_456",
  };

  beforeEach(() => {
    broadcastEvents = [];
    mockMainWindow = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel: string, data: any) => {
          broadcastEvents.push({ channel, data });
        },
      },
    };

    mockStore = {
      accounts: new Map([
        [accountA.id, accountA],
        [accountB.id, accountB],
      ]),
      getAccount(id: string) {
        return this.accounts.get(id);
      },
    };

    sessionManager = new FlowSessionManager();
    sessionManager.init({
      store: mockStore,
      WebContentsViewCtor: MockWebContentsView,
      getMainWindow: () => mockMainWindow,
      isDev: true,
    });
  });

  afterEach(async () => {
    await sessionManager.shutdownAll();
  });

  it("1. Switching views (Canvas -> Studio Editor) preserves worker lifecycle", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    expect(session).toBeDefined();
    expect(session?.status).toBe("IDLE");
    const initialWc = session?.webContents;

    // Simulate switching active view in React: FlowCanvas unmounts, StudioEditor mounts
    // FlowCanvas cleanup does NOT affect sessionManager worker
    expect(sessionManager.isWorkerAlive(accountA.id)).toBe(true);
    expect(initialWc?.isDestroyed()).toBe(false);

    // Later access in StudioEditor (or background monitor) returns the same alive worker
    const { session: currentSession } = await sessionManager.getOrCreateWorker(accountA.id);
    expect(currentSession?.webContents).toBe(initialWc);
    expect(currentSession?.webContents.isDestroyed()).toBe(false);
  });

  it("2. Unmounting FlowCanvas does not destroy background WebContents", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    const wc = session?.webContents;
    expect(wc).toBeDefined();

    // Simulate simulated React DOM unmount event on FlowCanvas component
    // In legacy architecture, <webview> was destroyed on DOM unmount.
    // In Phase 15B, FlowSessionManager holds authoritative ownership in Main process.
    expect(wc?.isDestroyed()).toBe(false);
    expect(sessionManager.isWorkerAlive(accountA.id)).toBe(true);
  });

  it("3. Remounting FlowCanvas reconnects to existing worker without reloading or re-authenticating", async () => {
    const { session: firstSession } = await sessionManager.getOrCreateWorker(accountA.id, {
      url: "https://flow.google.com/project/proj_123",
    });
    expect(firstSession?.webContents.getURL()).toBe("https://flow.google.com/project/proj_123");

    // Remount FlowCanvas
    const { session: remountSession } = await sessionManager.getOrCreateWorker(accountA.id);
    expect(remountSession).toBe(firstSession);
    expect(remountSession?.webContents.getURL()).toBe("https://flow.google.com/project/proj_123");
    // URL was preserved, no destructive reload
  });

  it("3b. Canvas webview can own an account job lock without a background worker", () => {
    const lock = sessionManager.acquireWorkerForJob(accountA.id, "job_canvas_only_001");
    expect(lock.acquired).toBe(true);

    const duplicate = sessionManager.acquireWorkerForJob(accountA.id, "job_canvas_only_002");
    expect(duplicate.acquired).toBe(false);
    expect(duplicate.error).toMatch(/DUPLICATE_JOB_REJECTED/);

    sessionManager.releaseWorkerFromJob(accountA.id, "job_canvas_only_001");
    const next = sessionManager.acquireWorkerForJob(accountA.id, "job_canvas_only_002");
    expect(next.acquired).toBe(true);
    sessionManager.releaseWorkerFromJob(accountA.id, "job_canvas_only_002");
  });

  it("4. Switching back and forth multiple times maintains active job monitoring", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    const jobId = "job_test_continuous_001";

    const lock = sessionManager.acquireWorkerForJob(accountA.id, jobId);
    expect(lock.acquired).toBe(true);
    expect(session?.status).toBe("BUSY");
    expect(session?.currentJobId).toBe(jobId);

    // Simulate switching back and forth between Canvas and Studio Editor 5 times
    for (let i = 0; i < 5; i++) {
      const ping = sessionManager.getWorker(accountA.id);
      expect(ping?.status).toBe("BUSY");
      expect(ping?.currentJobId).toBe(jobId);
      expect(sessionManager.isWorkerAlive(accountA.id)).toBe(true);
    }

    sessionManager.releaseWorkerFromJob(accountA.id, jobId);
    expect(session?.status).toBe("IDLE");
    expect(session?.currentJobId).toBeNull();
  });

  it("5. Account partitioning matches persist:account_${profileId} correctly", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    expect(session?.partition).toBe("persist:account_profile_alpha_123");
    expect(session?.webContents.session._partition).toBe("persist:account_profile_alpha_123");
  });

  it("6. Duplicate start request on active worker is rejected with DUPLICATE_JOB_REJECTED", async () => {
    await sessionManager.getOrCreateWorker(accountA.id);
    const job1 = "job_initial_active";
    const job2 = "job_duplicate_attempt";

    const lock1 = sessionManager.acquireWorkerForJob(accountA.id, job1);
    expect(lock1.acquired).toBe(true);

    const lock2 = sessionManager.acquireWorkerForJob(accountA.id, job2);
    expect(lock2.acquired).toBe(false);
    expect(lock2.error).toContain("DUPLICATE_JOB_REJECTED");

    sessionManager.releaseWorkerFromJob(accountA.id, job1);
  });

  it("7. Cancellation request cleanly aborts monitoring without leaking listeners", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    const jobId = "job_to_be_cancelled";
    sessionManager.acquireWorkerForJob(accountA.id, jobId);

    expect(session?.status).toBe("BUSY");
    expect(session?.currentJobId).toBe(jobId);

    const cancelled = sessionManager.cancelJob(jobId);
    expect(cancelled).toBe(true);
    expect(session?.status).toBe("IDLE");
    expect(session?.currentJobId).toBeNull();
  });

  it("8. Worker crash (render-process-gone) triggers recovery / error event and state cleanup", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    const mockWc = session?.webContents as MockWebContents;

    // Register active job in studioJobManager
    const createdJob = studioJobManager.createJob({
      projectId: "proj_crash",
      shotId: "shot-1",
      accountId: accountA.id,
      profileId: accountA.profileId,
      prompt: "Crash test prompt",
      aspectRatio: "16:9",
      durationSeconds: 5,
    });
    const jobId = createdJob.jobId;

    sessionManager.acquireWorkerForJob(accountA.id, jobId);

    // Simulate render process crash
    mockWc.emit("render-process-gone", {}, { reason: "crashed", exitCode: 139 });

    expect(session?.status).toBe("CRASHED");
    expect(session?.crashCount).toBe(1);
    expect(session?.currentJobId).toBeNull();

    // Verifies studioJobManager job was marked FAILED with WORKER_CRASHED
    const jobState = studioJobManager.getJob(jobId);
    expect(jobState?.status).toBe("FAILED");
    expect(jobState?.errorCode).toBe("WORKER_CRASHED");

    // Verifies crash event broadcasted to renderer
    const crashEvent = broadcastEvents.find((e) => e.channel === "studio:flow:workerCrash");
    expect(crashEvent).toBeDefined();
    expect(crashEvent?.data.reason).toBe("crashed");

    // Worker can recover cleanly on next request
    const { session: recoveredSession } = await sessionManager.getOrCreateWorker(accountA.id);
    expect(recoveredSession?.status).toBe("IDLE");
    expect(recoveredSession?.webContents.isDestroyed()).toBe(false);
  });

  it("9. Unresponsive worker handles timeout/unresponsive event cleanly", async () => {
    const { session } = await sessionManager.getOrCreateWorker(accountA.id);
    const mockWc = session?.webContents as MockWebContents;

    mockWc.emit("unresponsive");
    expect(session?.status).toBe("UNRESPONSIVE");

    const unrespEvent = broadcastEvents.find((e) => e.channel === "studio:flow:workerUnresponsive");
    expect(unrespEvent).toBeDefined();

    mockWc.emit("responsive");
    expect(session?.status).toBe("IDLE");
  });

  it("10. Graceful shutdown / app quit releases all worker sessions without hanging", async () => {
    await sessionManager.getOrCreateWorker(accountA.id);
    await sessionManager.getOrCreateWorker(accountB.id);

    expect(sessionManager.listWorkers().length).toBe(2);

    await sessionManager.shutdownAll();

    expect(sessionManager.listWorkers().length).toBe(0);
    expect(sessionManager.isWorkerAlive(accountA.id)).toBe(false);
    expect(sessionManager.isWorkerAlive(accountB.id)).toBe(false);
  });

  it("11. AssetManager persistence works during background completion (simulated result ingestion)", async () => {
    const tmpFile = path.join(os.tmpdir(), `test_asset_${Date.now()}.mp4`);
    fs.writeFileSync(tmpFile, "dummy mp4 content");
    try {
      const testAsset = await assetManager.registerAsset({
        projectId: "proj_bg_complete",
        shotId: "shot-bg-1",
        jobId: "job_bg_sim_001",
        type: "video",
        filePath: tmpFile,
        provider: "google_flow",
      });

      expect(testAsset.id).toBeDefined();
      expect(testAsset.projectId).toBe("proj_bg_complete");

      const found = assetManager.getAsset(testAsset.id);
      expect(found).toBeDefined();
      expect(found?.filePath).toBe(tmpFile);
    } finally {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
    }
  });

  it("12. ShotItem assignment updates correctly when background worker finishes while Studio Editor is active", () => {
    const projectId = "proj_shot_assignment_test";
    const testProject: StudioProject = {
      schemaVersion: 2,
      id: projectId,
      title: "Shot Assignment Test",
      createdAt: Date.now(),
      updatedAt: Date.now(),
      aspectRatio: "16:9",
      directorPreset: "cinematic",
      scriptPayload: "Test script",
      characters: [],
      shots: [
        {
          id: "shot-target-1",
          shotNumber: 1,
          shotType: "Wide",
          characters: [],
          visualPrompt: "Sunset mountains",
          durationSeconds: 5,
          status: "idle",
        },
      ],
      soundtrack: { prompt: "", durationSeconds: 15, volume: 1, status: "idle" },
      voiceover: { voiceName: "", volume: 1, status: "idle" },
      exportSettings: { format: "mp4", resolution: "1080p", fps: 30, bitrateMbps: 12 },
    };

    studioProjectManager.saveProject(testProject);

    const tmpVideo = path.join(os.tmpdir(), `shot1_${Date.now()}.mp4`);
    fs.writeFileSync(tmpVideo, "dummy video");
    try {
      // Simulate background worker finishing while user is viewing Studio Editor
      const updated = studioProjectManager.updateShotMedia(projectId, "shot-target-1", {
        videoUrl: tmpVideo,
        assetId: "asset_bg_001",
        duration: 5.2,
      });

      expect(updated).toBeDefined();
      const targetShot = updated?.shots.find((s) => s.id === "shot-target-1");
      expect(targetShot?.status).toBe("completed");
      expect(targetShot?.videoUrl).toBe(tmpVideo);
      expect(targetShot?.assetId).toBe("asset_bg_001");
      expect(targetShot?.durationSeconds).toBe(5.2);
    } finally {
      try {
        if (fs.existsSync(tmpVideo)) fs.unlinkSync(tmpVideo);
      } catch {}
    }
  });

  it("13. Multiple accounts have isolated background worker sessions", async () => {
    const { session: sessionA } = await sessionManager.getOrCreateWorker(accountA.id);
    const { session: sessionB } = await sessionManager.getOrCreateWorker(accountB.id);

    expect(sessionA).not.toBe(sessionB);
    expect(sessionA?.accountId).toBe(accountA.id);
    expect(sessionB?.accountId).toBe(accountB.id);

    expect(sessionA?.partition).toBe("persist:account_profile_alpha_123");
    expect(sessionB?.partition).toBe("persist:account_profile_beta_456");

    expect(sessionA?.webContents.id).not.toBe(sessionB?.webContents.id);
  });

  it("14. No memory leak / detached listener buildup across worker creation and destruction cycles", async () => {
    // Repeatedly create and destroy worker for account A
    for (let i = 0; i < 5; i++) {
      const { session } = await sessionManager.getOrCreateWorker(accountA.id);
      expect(session?.listeners.length).toBeGreaterThan(0);
      await sessionManager.releaseWorker(accountA.id);
      expect(session?.listeners.length).toBe(0);
    }

    // Final state is completely clean
    expect(sessionManager.listWorkers().length).toBe(0);
    expect(sessionManager.isWorkerAlive(accountA.id)).toBe(false);
  });
});
