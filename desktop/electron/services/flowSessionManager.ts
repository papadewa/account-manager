import { session as electronSession, WebContents } from "electron";
import { partitionFor } from "../browser/profileManager.js";
import { studioJobManager } from "./studioJobManager.js";

export type FlowWorkerStatus = "IDLE" | "BUSY" | "CRASHED" | "UNRESPONSIVE";

export interface FlowWorkerSession {
  accountId: string;
  profileId: string;
  partition: string;
  view: any;
  webContents: WebContents;
  status: FlowWorkerStatus;
  currentJobId: string | null;
  createdAt: number;
  lastActiveAt: number;
  crashCount: number;
  listeners: Array<{ target: any; event: string; fn: (...args: any[]) => void }>;
}

export interface FlowWorkerHealth {
  alive: boolean;
  status: FlowWorkerStatus;
  accountId: string;
  profileId: string;
  partition: string;
  currentJobId: string | null;
  url?: string;
  uptimeMs: number;
  crashCount: number;
}

export interface FlowSessionManagerDeps {
  store: any;
  WebContentsViewCtor?: any;
  setupProfileSession?: (partition: string) => any;
  tabPreloadPath?: string;
  getMainWindow?: () => any;
  isDev?: boolean;
}

export class FlowSessionManager {
  private sessions: Map<string, FlowWorkerSession> = new Map();
  // Logical per-account generation lock. It exists even when the visible
  // Canvas <webview> is the control surface and no background worker session
  // has been created yet.
  private accountJobLocks: Map<string, string> = new Map();
  private store: any = null;
  private WebContentsViewCtor: any = null;
  private setupProfileSessionFn: ((partition: string) => any) | null = null;
  private tabPreloadPath: string = "";
  private getMainWindowFn: (() => any) | null = null;
  private isDev: boolean = false;

  public init(deps: FlowSessionManagerDeps) {
    this.store = deps.store;
    this.WebContentsViewCtor = deps.WebContentsViewCtor;
    this.setupProfileSessionFn = deps.setupProfileSession || null;
    this.tabPreloadPath = deps.tabPreloadPath || "";
    this.getMainWindowFn = deps.getMainWindow || null;
    this.isDev = !!deps.isDev;
  }

  private getMainWindow(): any {
    return this.getMainWindowFn ? this.getMainWindowFn() : null;
  }

  private broadcast(channel: string, data: any) {
    const win = this.getMainWindow();
    if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send(channel, data);
    }
  }

  /**
   * Helper to wait until webContents finishes loading with a safety timeout.
   */
  private async waitForPageReady(webContents: any, timeoutMs: number = 15000): Promise<void> {
    if (!webContents || webContents.isDestroyed()) return;
    if (typeof webContents.isLoading === "function" && !webContents.isLoading()) {
      await new Promise((r) => setTimeout(r, 800));
      return;
    }
    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          cleanup();
          setTimeout(resolve, 800);
        }
      };
      const cleanup = () => {
        clearTimeout(timer);
        try {
          webContents.removeListener("did-finish-load", done);
          webContents.removeListener("did-stop-loading", done);
          webContents.removeListener("did-fail-load", done);
        } catch {}
      };
      const timer = setTimeout(done, timeoutMs);
      if (typeof webContents.once === "function") {
        webContents.once("did-finish-load", done);
        webContents.once("did-stop-loading", done);
        webContents.once("did-fail-load", done);
      } else {
        setTimeout(done, 100);
      }
    });
  }

  /**
   * Retrieves or creates a persistent Background Worker WebContentsView for an account.
   * Decoupled from React UI lifecycle so switching views or unmounting FlowCanvas
   * never destroys the underlying WebContents.
   */
  public async getOrCreateWorker(
    accountId: string,
    options: { url?: string; ensureReady?: boolean } = {}
  ): Promise<{ session: FlowWorkerSession | null; error?: string }> {
    if (!this.store) {
      return { session: null, error: "FlowSessionManager belum terinisialisasi dengan store." };
    }

    const account = this.store.getAccount(accountId);
    if (!account) {
      return { session: null, error: `Akun dengan ID ${accountId} tidak ditemukan di database.` };
    }

    const existing = this.sessions.get(accountId);
    if (existing) {
      const wc = existing.webContents;
      const isDead = !wc || wc.isDestroyed() || (typeof wc.isCrashed === "function" && wc.isCrashed());
      if (!isDead && existing.status !== "CRASHED") {
        existing.lastActiveAt = Date.now();
        const targetUrl = options.url || "https://flow.google.com/";
        const currentUrl = typeof wc.getURL === "function" ? wc.getURL() : "";
        if (targetUrl && !currentUrl.includes("flow.google") && !currentUrl.includes("labs.google")) {
          try {
            await wc.loadURL(targetUrl);
            if (options.ensureReady) {
              await this.waitForPageReady(wc, 12000);
            }
          } catch (e) {
            console.warn(`[FlowSessionManager] Error loading URL in existing worker:`, e);
          }
        }
        return { session: existing };
      }

      // Existing session is dead/crashed - clean it up before recreating
      console.warn(`[FlowSessionManager] Cleaning up dead/crashed worker for account ${accountId}`);
      await this.releaseWorker(accountId);
    }

    // Create a new persistent background worker session
    try {
      const profileId = account.profileId;
      const partition = partitionFor(profileId);

      if (this.setupProfileSessionFn) {
        this.setupProfileSessionFn(partition);
      } else {
        try {
          if (electronSession && typeof electronSession.fromPartition === "function") {
            electronSession.fromPartition(partition);
          }
        } catch {}
      }

      let view: any = null;
      let webContents: any = null;

      if (this.WebContentsViewCtor) {
        view = new this.WebContentsViewCtor({
          webPreferences: {
            partition,
            preload: this.tabPreloadPath || undefined,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webSecurity: true,
          },
        });
        webContents = view.webContents;
      } else {
        // Fallback for mock/test environments
        webContents = {
          _id: Math.floor(Math.random() * 100000),
          _url: "about:blank",
          _listeners: new Map<string, Array<(...args: any[]) => void>>(),
          isDestroyed: () => false,
          isCrashed: () => false,
          isLoading: () => false,
          getURL: function () { return this._url; },
          loadURL: async function (u: string) { this._url = u; return Promise.resolve(); },
          on: function (event: string, fn: any) {
            const list = this._listeners.get(event) || [];
            list.push(fn);
            this._listeners.set(event, list);
          },
          once: function (event: string, fn: any) {
            const wrapped = (...args: any[]) => {
              this.removeListener(event, wrapped);
              fn(...args);
            };
            this.on(event, wrapped);
          },
          removeListener: function (event: string, fn: any) {
            const list = this._listeners.get(event) || [];
            this._listeners.set(event, list.filter((f: any) => f !== fn));
          },
          removeAllListeners: function (event?: string) {
            if (event) this._listeners.delete(event);
            else this._listeners.clear();
          },
          executeJavaScript: async (code: string) => Promise.resolve(null),
          getUserAgent: () => "Mozilla/5.0 Chrome/120.0.0.0 FlowWorker",
          session: { _partition: partition, storagePath: `account_${profileId}` },
        };
        view = { webContents };
      }

      const listeners: Array<{ target: any; event: string; fn: (...args: any[]) => void }> = [];

      const attachListener = (target: any, event: string, fn: (...args: any[]) => void) => {
        if (target && typeof target.on === "function") {
          target.on(event, fn);
          listeners.push({ target, event, fn });
        }
      };

      const newSession: FlowWorkerSession = {
        accountId,
        profileId,
        partition,
        view,
        webContents,
        status: "IDLE",
        currentJobId: null,
        createdAt: Date.now(),
        lastActiveAt: Date.now(),
        crashCount: 0,
        listeners,
      };

      // Lifecycle hooks
      const handleRenderProcessGone = (_e: any, details?: any) => {
        const reason = details?.reason || "crashed";
        const exitCode = details?.exitCode ?? -1;
        console.error(`[FlowSessionManager] Worker process gone for account ${accountId}: ${reason} (code: ${exitCode})`);

        newSession.status = "CRASHED";
        newSession.crashCount += 1;

        if (newSession.currentJobId) {
          const crashedJobId = newSession.currentJobId;
          newSession.currentJobId = null;
          if (this.accountJobLocks.get(accountId) === crashedJobId) {
            this.accountJobLocks.delete(accountId);
          }
          studioJobManager.updateJob(crashedJobId, {
            status: "FAILED",
            stage: "GENERATION_FAILED",
            providerState: "FAILED",
            errorCode: "WORKER_CRASHED",
            errorMessage: `Background worker crash: ${reason} (exit code ${exitCode})`,
            error: `Background worker crash (${reason})`,
          });
        }

        this.broadcast("studio:flow:workerCrash", {
          accountId,
          reason,
          exitCode,
          crashCount: newSession.crashCount,
        });
      };

      const handleUnresponsive = () => {
        console.warn(`[FlowSessionManager] Worker became unresponsive for account ${accountId}`);
        newSession.status = "UNRESPONSIVE";
        this.broadcast("studio:flow:workerUnresponsive", { accountId });
      };

      const handleResponsive = () => {
        console.log(`[FlowSessionManager] Worker recovered responsive state for account ${accountId}`);
        if (newSession.status === "UNRESPONSIVE") {
          newSession.status = newSession.currentJobId ? "BUSY" : "IDLE";
          this.broadcast("studio:flow:workerResponsive", { accountId });
        }
      };

      const handleDidFailLoad = (_e: any, errorCode: number, errorDesc: string, validatedUrl: string) => {
        console.warn(`[FlowSessionManager] Worker failed load for account ${accountId} (${validatedUrl}): ${errorDesc} (${errorCode})`);
      };

      attachListener(webContents, "render-process-gone", handleRenderProcessGone);
      attachListener(webContents, "unresponsive", handleUnresponsive);
      attachListener(webContents, "responsive", handleResponsive);
      attachListener(webContents, "did-fail-load", handleDidFailLoad);

      const targetUrl = options.url || "https://flow.google.com/";
      try {
        if (typeof webContents.loadURL === "function") {
          await webContents.loadURL(targetUrl);
          if (options.ensureReady) {
            await this.waitForPageReady(webContents, 12000);
          }
        }
      } catch (loadErr) {
        console.warn(`[FlowSessionManager] Warning during worker URL load for ${accountId}:`, loadErr);
      }

      this.sessions.set(accountId, newSession);
      return { session: newSession };
    } catch (err: any) {
      console.error(`[FlowSessionManager] Failed to create worker for account ${accountId}:`, err);
      return { session: null, error: err.message || "Gagal membuat sesi background worker." };
    }
  }

  /**
   * Acquires worker for a job execution.
   * Prevents concurrent double-starts on the same account worker.
   */
  public acquireWorkerForJob(
    accountId: string,
    jobId: string
  ): { acquired: boolean; error?: string } {
    const logicalOwner = this.accountJobLocks.get(accountId);
    if (logicalOwner && logicalOwner !== jobId) {
      return {
        acquired: false,
        error: `DUPLICATE_JOB_REJECTED: Akun ini sedang memproses job lain (${logicalOwner}). Menolak eksekusi ganda bersamaan.`,
      };
    }

    const session = this.sessions.get(accountId);
    if (!session) {
      // Canvas <webview> mode: no persistent worker is required. The logical
      // lock still prevents two generation requests on the same account.
      this.accountJobLocks.set(accountId, jobId);
      return { acquired: true };
    }

    if (session.status === "CRASHED") {
      return { acquired: false, error: `Sesi worker untuk akun ${accountId} dalam kondisi crash. Mulai ulang worker.` };
    }

    if (session.status === "BUSY" && session.currentJobId && session.currentJobId !== jobId) {
      return {
        acquired: false,
        error: `DUPLICATE_JOB_REJECTED: Worker akun ini sedang memproses job lain (${session.currentJobId}). Menolak eksekusi ganda bersamaan.`,
      };
    }

    session.status = "BUSY";
    session.currentJobId = jobId;
    session.lastActiveAt = Date.now();
    this.accountJobLocks.set(accountId, jobId);
    return { acquired: true };
  }

  /**
   * Releases worker from job ownership back to IDLE state.
   */
  public releaseWorkerFromJob(accountId: string, jobId?: string): void {
    const session = this.sessions.get(accountId);
    if (session) {
      if (!jobId || session.currentJobId === jobId) {
        session.status = "IDLE";
        session.currentJobId = null;
        session.lastActiveAt = Date.now();
      }
    }
    if (!jobId || this.accountJobLocks.get(accountId) === jobId) {
      this.accountJobLocks.delete(accountId);
    }
  }

  /**
   * True while this job still owns a worker lock. The stale-job reaper uses it
   * so a job that is preparing before its poller exists is never stopped.
   */
  public isJobActive(jobId: string): boolean {
    for (const lockedJobId of this.accountJobLocks.values()) {
      if (lockedJobId === jobId) return true;
    }
    for (const session of this.sessions.values()) {
      if (session.currentJobId === jobId) return true;
    }
    return false;
  }

  /**
   * Cancels a running job and marks worker IDLE.
   */
  public cancelJob(jobId: string): boolean {
    for (const [accId, lockedJobId] of this.accountJobLocks.entries()) {
      if (lockedJobId === jobId) {
        this.accountJobLocks.delete(accId);
      }
    }
    for (const [accId, session] of this.sessions.entries()) {
      if (session.currentJobId === jobId) {
        session.status = "IDLE";
        session.currentJobId = null;
        session.lastActiveAt = Date.now();
        console.log(`[FlowSessionManager] Released worker ${accId} from cancelled job ${jobId}`);
        return true;
      }
    }
    return false;
  }

  public getWorker(accountId: string): FlowWorkerSession | undefined {
    return this.sessions.get(accountId);
  }

  public isWorkerAlive(accountId: string): boolean {
    const session = this.sessions.get(accountId);
    if (!session) return false;
    const wc = session.webContents;
    return !!wc && !wc.isDestroyed() && (typeof wc.isCrashed !== "function" || !wc.isCrashed()) && session.status !== "CRASHED";
  }

  public getWorkerHealth(accountId: string): FlowWorkerHealth {
    const session = this.sessions.get(accountId);
    if (!session) {
      return {
        alive: false,
        status: "IDLE",
        accountId,
        profileId: "",
        partition: "",
        currentJobId: null,
        uptimeMs: 0,
        crashCount: 0,
      };
    }

    const alive = this.isWorkerAlive(accountId);
    const wc = session.webContents;
    const url = wc && !wc.isDestroyed() && typeof wc.getURL === "function" ? wc.getURL() : undefined;

    return {
      alive,
      status: session.status,
      accountId: session.accountId,
      profileId: session.profileId,
      partition: session.partition,
      currentJobId: session.currentJobId,
      url,
      uptimeMs: Math.max(0, Date.now() - session.createdAt),
      crashCount: session.crashCount,
    };
  }

  public listWorkers(): FlowWorkerHealth[] {
    return Array.from(this.sessions.keys()).map((accId) => this.getWorkerHealth(accId));
  }

  /**
   * Gracefully releases and destroys a worker session, detaching all listeners.
   */
  public async releaseWorker(accountId: string): Promise<boolean> {
    const session = this.sessions.get(accountId);
    if (!session) return false;

    // Detach all registered event listeners
    for (const item of session.listeners) {
      try {
        if (item.target && typeof item.target.removeListener === "function") {
          item.target.removeListener(item.event, item.fn);
        }
      } catch {}
    }
    session.listeners = [];

    // Destroy view and webContents
    try {
      if (session.view && typeof (session.view as any).destroy === "function") {
        (session.view as any).destroy();
      } else if (session.webContents && typeof (session.webContents as any).close === "function") {
        (session.webContents as any).close();
      } else if (session.webContents && typeof (session.webContents as any).destroy === "function") {
        (session.webContents as any).destroy();
      }
    } catch {}

    this.sessions.delete(accountId);
    this.accountJobLocks.delete(accountId);
    console.log(`[FlowSessionManager] Released and destroyed worker session for account ${accountId}`);
    return true;
  }

  /**
   * Graceful shutdown of all worker sessions (called on app exit).
   */
  public async shutdownAll(): Promise<void> {
    const accountIds = Array.from(this.sessions.keys());
    for (const accId of accountIds) {
      await this.releaseWorker(accId);
    }
    this.sessions.clear();
    console.log(`[FlowSessionManager] All background workers shut down cleanly.`);
  }
}

export const flowSessionManager = new FlowSessionManager();
