import fs from "fs";
import path from "path";
import type { WebContents } from "electron";
import * as electronModule from "electron";

const electronWebContents: any = (electronModule as any)?.webContents || (electronModule as any)?.default?.webContents;
const session: any = (electronModule as any)?.session || (electronModule as any)?.default?.session;
const net: any = (electronModule as any)?.net || (electronModule as any)?.default?.net;
import { getDataRoot } from "../portable.js";
import { studioJobManager, FlowGenerationJob, FlowJobStatus, FlowGenerationStage } from "./studioJobManager.js";
import { studioProjectManager } from "./studioProjectManager.js";
import { validateVideoFile } from "./mediaValidator.js";
import { assetManager } from "./assetManager.js";
import {
  FlowBrowserBridge,
  flowPageDetector,
  flowCapabilityInspector,
  flowPageAgent,
  flowAutomationController,
} from "./flowAutomation/index.js";
import { flowBaselineManager } from "./flowAutomation/flowBaselineManager.js";
import { normalizeFlowAspectRatio, resolveFlowDuration } from "./flowAutomation/flowConfig.js";
import {
  canvasWebviewRegistry,
  type CanvasWebviewProvider,
} from "./flowAutomation/canvasWebviewRegistry.js";
import { flowSessionManager } from "./flowSessionManager.js";

export type FlowConnectionStatus =
  | "NOT_INITIALIZED"
  | "INITIALIZING"
  | "LOADING"
  | "AUTHENTICATING"
  | "CONNECTED"
  | "DISCONNECTED"
  | "NAVIGATION_ERROR"
  | "PROVIDER_ERROR"
  | "CONNECTING"
  | "AUTH_REQUIRED"
  | "FLOW_UNAVAILABLE"
  | "READY"
  | "ERROR";

export interface FlowAccountCheckResult {
  status: FlowConnectionStatus;
  accountId: string;
  accountName: string;
  url?: string;
  isReady: boolean;
  stage?: FlowGenerationStage;
  details: string;
  inputFound?: boolean;
  generateBtnFound?: boolean;
}

export interface SubmitGenerationPayload {
  projectId: string;
  shotId: string;
  nodeId?: string;
  accountId: string;
  prompt: string;
  aspectRatio: "16:9" | "9:16" | "1:1";
  durationSeconds?: number;
  shotNumber: number;
}

export interface ProviderCapability {
  provider: "google_flow";
  supportedAspectRatios: string[];
  supportedDurations: number[];
  supportedModes: string[];
  lastVerifiedAt: number;
  isReady: boolean;
  restrictions?: string[];
}

class GoogleFlowService {
  private tabsMap: Map<string, any> | null = null;
  private store: any = null;
  private createTabFn: any = null;
  private showTabFn: any = null;
  private getMainWindowFn: (() => any) | null = null;
  private activeMonitors: Map<string, NodeJS.Timeout> = new Map();

  public registerCanvasWebview(accountId: string, webContentsId: number, provider: string = "google_flow"): boolean {
    const account = this.store?.getAccount(accountId);
    if (!account) return false;
    let wc: any = null;
    try {
      wc = electronWebContents.fromId(webContentsId);
    } catch {
      return false;
    }
    if (!wc || wc.isDestroyed?.()) return false;
    const expected = `persist:account_${account.profileId}`;
    let partition = "";
    let storage = "";
    try {
      partition = (wc.session as any)?._partition || "";
      storage = (wc.session as any)?.getStoragePath?.() || String((wc.session as any)?.storagePath || "");
    } catch {}
    if (partition !== expected && !storage.includes(`account_${account.profileId}`)) {
      console.warn(`[GoogleFlowService] Refusing Canvas webview registration: partition mismatch for ${accountId}`);
      return false;
    }
    canvasWebviewRegistry.register(accountId, webContentsId, provider as CanvasWebviewProvider);
    console.log(`[GoogleFlowService] Registered Canvas webview ${webContentsId} for account ${accountId} (${provider})`);
    return true;
  }

  public unregisterCanvasWebview(accountId: string, provider: string = "google_flow") {
    canvasWebviewRegistry.unregister(accountId, provider as CanvasWebviewProvider);
    console.log(`[GoogleFlowService] Unregistered Canvas webview for account ${accountId} (${provider})`);
  }

  public init(deps: {
    tabsMap: Map<string, any>;
    store: any;
    createTabFn: any;
    showTabFn: any;
    getMainWindowFn: () => any;
    WebContentsViewCtor?: any;
    setupProfileSession?: (partition: string) => any;
    tabPreloadPath?: string;
    isDev?: boolean;
  }) {
    this.tabsMap = deps.tabsMap;
    this.store = deps.store;
    this.createTabFn = deps.createTabFn;
    this.showTabFn = deps.showTabFn;
    this.getMainWindowFn = deps.getMainWindowFn;

    flowSessionManager.init({
      store: deps.store,
      WebContentsViewCtor: deps.WebContentsViewCtor,
      setupProfileSession: deps.setupProfileSession,
      tabPreloadPath: deps.tabPreloadPath,
      getMainWindow: deps.getMainWindowFn,
      isDev: deps.isDev,
    });
  }

  private getMainWindow(): any {
    return this.getMainWindowFn ? this.getMainWindowFn() : null;
  }

  /**
   * Helper to wait until webContents finishes loading, with safety timeout and SPA delay.
   */
  private async waitForPageReady(webContents: any, timeoutMs: number = 15000): Promise<void> {
    if (!webContents || webContents.isDestroyed()) return;
    if (!webContents.isLoading()) {
      await new Promise((r) => setTimeout(r, 1200));
      return;
    }
    await new Promise<void>((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          cleanup();
          setTimeout(resolve, 1500);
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
      webContents.once("did-finish-load", done);
      webContents.once("did-stop-loading", done);
      webContents.once("did-fail-load", done);
    });
  }

  /**
   * Resolves WebContents for the selected Google account.
   * Priority:
   * 1. Active Canvas <webview> matching persist:account_<profileId>
   * 2. Top-level tab in tabsMap
   * 3. Background tab created via createTabFn
   */
  public async resolveWebContents(
    accountId: string,
    ensureOpen: boolean = true
  ): Promise<{ webContents: WebContents | null; error?: string }> {
    if (!this.store) {
      return { webContents: null, error: "GoogleFlowService belum terinisialisasi." };
    }

    const account = this.store.getAccount(accountId);
    if (!account) {
      return { webContents: null, error: `Akun dengan ID ${accountId} tidak ditemukan di database.` };
    }

    const canonicalPartition = `persist:account_${account.profileId}`;

    // 0. Primary: the visible Flow Canvas <webview>. The renderer registers
    // its webContentsId after attach, so automation controls the exact browser
    // surface the user sees instead of a hidden worker.
    const canvasWc = canvasWebviewRegistry.resolve(accountId, "google_flow");
    if (canvasWc) {
      try {
        const currentUrl = canvasWc.getURL() || "";
        const isFlow = currentUrl.includes("flow.google") || currentUrl.includes("labs.google");
        if (isFlow) {
          if (canvasWc.isLoading()) {
            await this.waitForPageReady(canvasWc, 10000);
          }
          return { webContents: canvasWc };
        }
      } catch (e) {}
    }

    // 1. Fallback: Persistent Background Worker when the Canvas node is not
    // mounted (project switched away, window closed, or no visible node).
    try {
      const workerRes = await flowSessionManager.getOrCreateWorker(accountId, {
        url: "https://flow.google.com/",
        ensureReady: ensureOpen,
      });
      if (workerRes.session && workerRes.session.webContents && !workerRes.session.webContents.isDestroyed()) {
        return { webContents: workerRes.session.webContents };
      }
    } catch (workerErr) {
      console.warn(`[GoogleFlowService] Warning accessing background worker for ${accountId}:`, workerErr);
    }

    // 2. Check all live WebContents (including Canvas <webview>) matching canonical partition
    const allWcs = electronWebContents.getAllWebContents();
    for (const wc of allWcs) {
      if (wc.isDestroyed()) continue;
      const url = wc.getURL() || "";
      const isFlow = url.includes("flow.google.com") || url.includes("labs.google");
      if (!isFlow) continue;

      let storage = "";
      try {
        if (typeof (wc.session as any)?.getStoragePath === "function") {
          storage = (wc.session as any).getStoragePath() || "";
        } else if ((wc.session as any)?.storagePath) {
          storage = String((wc.session as any).storagePath);
        }
      } catch {}

      const part = (wc.session as any)?._partition || "";
      if (
        part === canonicalPartition ||
        part.includes(account.profileId) ||
        storage.includes(`account_${account.profileId}`) ||
        storage.includes(account.profileId)
      ) {
        if (wc.isLoading()) {
          await this.waitForPageReady(wc, 12000);
        }
        return { webContents: wc };
      }
    }

    // 2. Check existing open tabs in tabsMap
    if (this.tabsMap) {
      for (const [tabId, entry] of this.tabsMap.entries()) {
        if (entry.state?.accountId === accountId && entry.view && !entry.view.webContents?.isDestroyed()) {
          const wc = entry.view.webContents;
          const currentUrl = wc.getURL() || "";
          const isFlowUrl = currentUrl.includes("flow.google.com") || currentUrl.includes("labs.google");
          if (ensureOpen && !isFlowUrl) {
            wc.loadURL("https://flow.google.com/").catch(() => {});
            await this.waitForPageReady(wc, 15000);
          } else if (wc.isLoading()) {
            await this.waitForPageReady(wc, 12000);
          }
          return { webContents: wc };
        }
      }
    }

    if (!ensureOpen) {
      return { webContents: null, error: `Tab browser untuk akun "${account.name}" belum terbuka.` };
    }

    // 3. Open tab in background if not already active
    try {
      const group = this.store.getGroup(account.groupId) || {
        id: "flow_group",
        name: "Google Flow",
        url: "https://flow.google.com/",
      };

      const targetUrl = group.url && (group.url.includes("flow.google.com") || group.url.includes("labs.google"))
        ? group.url
        : "https://flow.google.com/";

      if (this.createTabFn) {
        const result = this.createTabFn(account, group, undefined, targetUrl, false);
        if (result && result.tabId && this.tabsMap) {
          const entry = this.tabsMap.get(result.tabId);
          if (entry && entry.view && !entry.view.webContents?.isDestroyed()) {
            await this.waitForPageReady(entry.view.webContents, 15000);
            return { webContents: entry.view.webContents };
          }
        }
      }
    } catch (e: any) {
      console.warn("[GoogleFlowService] Error creating background tab for Flow:", e);
      return { webContents: null, error: `Gagal membuka tab Google Flow: ${e.message}` };
    }

    return { webContents: null, error: `Tidak dapat menemukan sesi aktif untuk akun "${account.name}".` };
  }

  /**
   * Returns comprehensive WebContents runtime health observability data.
   */
  public async getWebviewHealth(accountId: string): Promise<{
    isActive: boolean;
    webContentsId?: number;
    url?: string;
    title?: string;
    partition?: string;
    isLoading?: boolean;
    isCrashed?: boolean;
    documentReadyState?: string;
    timestamp: number;
    details?: string;
  }> {
    const account = this.store?.getAccount(accountId);
    const profileId = account?.profileId || "default";
    const canonicalPartition = `persist:account_${profileId}`;

    const { webContents, error } = await this.resolveWebContents(accountId, false);
    if (!webContents || webContents.isDestroyed()) {
      return {
        isActive: false,
        partition: canonicalPartition,
        isCrashed: false,
        timestamp: Date.now(),
        details: error || "WebContents belum terhubung.",
      };
    }

    try {
      const url = webContents.getURL() || "";
      const title = webContents.getTitle() || "";
      const isLoading = webContents.isLoading();
      const isCrashed = webContents.isCrashed();
      const wcId = webContents.id;

      let readyState = "unknown";
      try {
        readyState = await webContents.executeJavaScript("document.readyState", true);
      } catch {}

      return {
        isActive: true,
        webContentsId: wcId,
        url,
        title,
        partition: canonicalPartition,
        isLoading,
        isCrashed,
        documentReadyState: readyState,
        timestamp: Date.now(),
        details: "WebContents aktif dan responsif.",
      };
    } catch (e: any) {
      return {
        isActive: false,
        partition: canonicalPartition,
        timestamp: Date.now(),
        details: `Error inspecting WebContents: ${e.message}`,
      };
    }
  }

  /**
   * Checks the connection and authentication state of Google Flow on the selected account.
   */
  public async checkAccountStatus(accountId: string): Promise<FlowAccountCheckResult> {
    const account = this.store?.getAccount(accountId);
    const accountName = account?.name || accountId;
    const profileId = account?.profileId || "default";

    const { webContents, error } = await this.resolveWebContents(accountId, false);
    if (!webContents) {
      return {
        status: "DISCONNECTED",
        accountId,
        accountName,
        isReady: false,
        details: error || "Tab Google Flow belum terbuka untuk akun ini.",
      };
    }

    try {
      const bridge = new FlowBrowserBridge(webContents, profileId);
      const detection = await flowPageDetector.detectPage(bridge);

      if (detection.pageType === "PAGE_LOADING") {
        return {
          status: "LOADING",
          accountId,
          accountName,
          url: detection.url,
          isReady: false,
          details: detection.details,
        };
      }

      if (detection.pageType === "PAGE_AUTH") {
        return {
          status: "AUTHENTICATING",
          accountId,
          accountName,
          url: detection.url,
          isReady: false,
          stage: "AUTHENTICATING",
          details: detection.details,
          inputFound: false,
          generateBtnFound: false,
        };
      }

      if (detection.pageType === "PAGE_ERROR") {
        return {
          status: "PROVIDER_ERROR",
          accountId,
          accountName,
          url: detection.url,
          isReady: false,
          stage: "FAILED",
          details: detection.details,
        };
      }

      // STRICT READINESS GATE: Generation is ONLY ready if input AND generate button are present and accessible!
      if (detection.hasPromptInput && detection.hasGenerateButton) {
        return {
          status: "READY",
          accountId,
          accountName,
          url: detection.url,
          isReady: true,
          stage: "GENERATION_READY",
          details: "Google Flow: Siap untuk generasi (Prompt input & tombol Generate aktif).",
          inputFound: true,
          generateBtnFound: true,
        };
      }

      if (detection.pageType === "PAGE_EDITOR") {
        return {
          status: "CONNECTED",
          accountId,
          accountName,
          url: detection.url,
          isReady: false,
          stage: "PROVIDER_READY",
          details: "Project Google Flow terbuka. Menunggu elemen prompt input dimuat...",
          inputFound: detection.hasPromptInput,
          generateBtnFound: detection.hasGenerateButton,
        };
      }

      return {
        status: "CONNECTED",
        accountId,
        accountName,
        url: detection.url,
        isReady: false,
        stage: "AUTHENTICATED",
        details: "Google Flow terhubung (Halaman Utama). Buka atau buat project di Google Flow untuk memulai produksi.",
        inputFound: detection.hasPromptInput,
        generateBtnFound: detection.hasGenerateButton,
      };
    } catch (evalErr: any) {
      return {
        status: "NAVIGATION_ERROR",
        accountId,
        accountName,
        isReady: false,
        stage: "FAILED",
        details: `Gagal mengakses halaman Flow: ${evalErr.message}`,
      };
    }
  }

  /**
   * Deep verification gate for video generation readiness.
   * Ensures that WebContents is in a project canvas, prompt input is editable, and generate button is clickable.
   */
  public async verifyGenerationReadiness(accountId: string): Promise<{
    isReady: boolean;
    stage: FlowGenerationStage;
    reason: string;
    details?: any;
  }> {
    const account = this.store?.getAccount(accountId);
    const profileId = account?.profileId || "default";

    // Auto-Pilot must be able to establish the background worker before the
    // readiness gate. Never report a false provider-ready state just because
    // the renderer has not opened a Flow tab yet.
    const { webContents, error } = await this.resolveWebContents(accountId, true);
    if (!webContents || webContents.isDestroyed()) {
      return {
        isReady: false,
        stage: "FAILED",
        reason: error || "WebContents Google Flow belum aktif.",
      };
    }

    try {
      const bridge = new FlowBrowserBridge(webContents, profileId);
      const prep = await flowAutomationController.prepareEditorCanvas(bridge);

      if (prep.ready) {
        return {
          isReady: true,
          stage: "GENERATION_READY",
          reason: "Halaman Google Flow berada di canvas project dan kontrol generasi siap digunakan.",
          details: prep.pageResult,
        };
      }

      if (prep.pageResult.pageType === "PAGE_AUTH") {
        return {
          isReady: false,
          stage: "AUTHENTICATING",
          reason: "Sesi Google Flow membutuhkan otentikasi login Google.",
          details: prep.pageResult,
        };
      }

      if (prep.pageResult.pageType === "PAGE_EDITOR") {
        return {
          isReady: false,
          stage: "PROVIDER_READY",
          reason: "Project Google Flow terbuka, namun elemen prompt input atau tombol Generate belum siap menerima instruksi.",
          details: prep.pageResult,
        };
      }

      return {
        isReady: false,
        stage: "AUTHENTICATED",
        reason: "Canvas project Google Flow belum terbuka. Silakan buka atau buat project di Google Flow terlebih dahulu.",
        details: prep.pageResult,
      };
    } catch (e: any) {
      return {
        isReady: false,
        stage: "FAILED",
        reason: `Gagal memverifikasi kesiapan Google Flow: ${e.message}`,
      };
    }
  }

  /**
   * Helper to retrieve all currently visible video URLs on the page to prevent false-positive matching.
   */
  private async getExistingVideoUrls(webContents: WebContents): Promise<string[]> {
    try {
      const script = `
        (function() {
          const urls = [];
          document.querySelectorAll('video').forEach(v => {
            const s = v.src || v.currentSrc;
            if (s && s.length > 5) urls.push(s);
          });
          return urls;
        })();
      `;
      return await webContents.executeJavaScript(script, true);
    } catch {
      return [];
    }
  }

  /**
   * Submits a real video generation request into Google Flow with configuration verification gate.
   */
  public async submitGeneration(payload: SubmitGenerationPayload): Promise<{
    success: boolean;
    job?: FlowGenerationJob;
    error?: string;
  }> {
    // 0. Project & Shot Validation Gate (Enforce persistent storage integrity)
    const project = studioProjectManager.getProject(payload.projectId);
    if (!project) {
      const projError = `Project '${payload.projectId}' tidak ditemukan di persistent storage. Simpan project sebelum memulai generasi.`;
      console.warn(`[GoogleFlowService] ${projError}`);
      return { success: false, error: projError };
    }
    if (payload.shotId) {
      const shot = project.shots?.find((s) => s.id === payload.shotId);
      if (!shot) {
        const shotError = `Shot '${payload.shotId}' tidak ditemukan di project '${payload.projectId}'.`;
        console.warn(`[GoogleFlowService] ${shotError}`);
        return { success: false, error: shotError };
      }
    }

    // The shot is the source of truth. Flow must be configured from it, not
    // from whatever duration/aspect the provider sheet happened to keep.
    const flowAspect = normalizeFlowAspectRatio(payload.aspectRatio);
    const flowDuration = resolveFlowDuration(payload.durationSeconds || 4);

    const account = this.store.getAccount(payload.accountId);
    const profileId = account?.profileId || "default";

    const correlationId = flowAutomationController.generateCorrelationId(payload.shotNumber, payload.shotId);

    // 1. Create or register persistent job
    const job = studioJobManager.createJob({
      projectId: payload.projectId,
      nodeId: payload.nodeId || `shot-${payload.shotId}`,
      shotId: payload.shotId,
      accountId: payload.accountId,
      profileId,
      provider: "google_flow",
      prompt: payload.prompt,
      aspectRatio: flowAspect,
      durationSeconds: flowDuration,
      shotNumber: payload.shotNumber,
      submissionState: "SUBMITTING",
      providerState: "PENDING",
      resultState: "UNRESOLVED",
      downloadState: "IDLE",
      validationState: "UNVALIDATED",
      registrationState: "UNREGISTERED",
      requestedConfig: {
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
      },
    });

    studioJobManager.updateJob(job.jobId, {
      status: "VALIDATING",
      progressPercent: 5,
      correlationId,
      statusMessage: "Mempersiapkan sesi browser Google Flow...",
    });
    this.broadcastJobUpdate(job.jobId);

    // 1b. Concurrency Guard: Acquire background worker lock
    const workerLock = flowSessionManager.acquireWorkerForJob(payload.accountId, job.jobId);
    if (!workerLock.acquired) {
      const lockError = workerLock.error || "Worker akun sedang sibuk memproses generasi lain.";
      studioJobManager.updateJob(job.jobId, {
        status: "FAILED",
        stage: "GENERATION_FAILED",
        errorCode: "DUPLICATE_JOB_REJECTED",
        errorMessage: lockError,
        error: lockError,
        statusMessage: lockError,
      });
      this.broadcastJobUpdate(job.jobId);
      return { success: false, job: studioJobManager.getJob(job.jobId)!, error: lockError };
    }

    // 2. Resolve authenticated WebContents
    const { webContents, error } = await this.resolveWebContents(payload.accountId, true);
    if (!webContents) {
      flowSessionManager.releaseWorkerFromJob(payload.accountId, job.jobId);
      studioJobManager.updateJob(job.jobId, {
        status: "FAILED",
        stage: "FAILED",
        errorCode: "SESSION_NOT_FOUND",
        errorMessage: error || "Sesi browser tidak ditemukan.",
        error: error || "Sesi browser tidak ditemukan.",
        statusMessage: `Gagal: ${error}`,
      });
      this.broadcastJobUpdate(job.jobId);
      return { success: false, job: studioJobManager.getJob(job.jobId)!, error };
    }

    const bridge = new FlowBrowserBridge(webContents, profileId);
    await this.waitForPageReady(webContents, 10000);

    // 2b. Early Generation Readiness Gate
    studioJobManager.updateJob(job.jobId, {
      status: "CHECKING_PROVIDER_CAPABILITIES",
      stage: "PROVIDER_READY",
      progressPercent: 8,
      statusMessage: "Memverifikasi kesiapan kanvas project Google Flow...",
    });
    this.broadcastJobUpdate(job.jobId);

    const readiness = await this.verifyGenerationReadiness(payload.accountId);
    if (!readiness.isReady) {
      flowSessionManager.releaseWorkerFromJob(payload.accountId, job.jobId);
      const gateError = `Google Flow belum siap untuk generasi: ${readiness.reason}`;
      studioJobManager.updateJob(job.jobId, {
        status: "FAILED",
        stage: readiness.stage || "FAILED",
        errorCode: "PROVIDER_NOT_READY",
        errorMessage: gateError,
        error: gateError,
        statusMessage: gateError,
      });
      this.broadcastJobUpdate(job.jobId);
      return { success: false, job: studioJobManager.getJob(job.jobId)!, error: gateError };
    }

    // Register queue item with Automation Controller
    flowAutomationController.enqueue({
      jobId: job.jobId,
      shotId: payload.shotId,
      projectId: payload.projectId,
      nodeId: payload.nodeId,
      accountId: payload.accountId,
      profileId,
      prompt: payload.prompt,
      config: {
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
        mode: "video",
      },
      shotNumber: payload.shotNumber,
      correlationId,
      createdAt: Date.now(),
    });

    // 3. Record and persist exhaustive baseline snapshot across all Shadow DOM roots to avoid false-positive completion
    const baselineSnapshot = await flowPageAgent.snapshotBaseline(bridge);
    flowBaselineManager.saveBaseline({
      jobId: job.jobId,
      projectId: payload.projectId,
      shotId: payload.shotId,
      accountId: payload.accountId,
      snapshotTimestamp: Date.now(),
      existingMediaIds: baselineSnapshot?.cardIds || [],
      existingResultIdentities: (baselineSnapshot?.videoUrls || []).map((url) => ({ videoUrl: url })),
      requestedConfig: {
        promptFingerprint: payload.prompt.slice(0, 100),
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
        mode: "video",
      },
    });

    // 4. Configuration Gate: Set and verify aspect ratio and duration
    studioJobManager.updateJob(job.jobId, {
      status: "CONFIGURING",
      stage: "GENERATION_READY",
      progressPercent: 15,
      statusMessage: `Mengonfigurasi rasio ${flowAspect} dan durasi ${flowDuration}s...`,
    });
    this.broadcastJobUpdate(job.jobId);

    try {
      const configRes = await flowPageAgent.applyConfiguration(bridge, {
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
        mode: "video",
      });

      if (!configRes.success) {
        throw new Error(configRes.error || "FLOW_CONFIGURATION_FAILED");
      }
      if (configRes.appliedDuration !== flowDuration) {
        throw new Error(
          `FLOW_DURATION_MISMATCH: diminta ${flowDuration}s, Flow menerapkan ${configRes.appliedDuration}s.`
        );
      }
      if (configRes.appliedAspect !== flowAspect) {
        throw new Error(
          `FLOW_ASPECT_MISMATCH: diminta ${flowAspect}, Flow menerapkan ${configRes.appliedAspect}.`
        );
      }

      // Verify Active Configuration Gate
      studioJobManager.updateJob(job.jobId, {
        status: "VERIFYING_CONFIGURATION",
        progressPercent: 20,
        statusMessage: "Memverifikasi konfigurasi provider Flow...",
        appliedConfig: {
          aspectRatio: configRes.appliedAspect,
          durationSeconds: configRes.appliedDuration,
          mode: "video",
        },
        verifiedConfig: {
          aspectRatio: configRes.appliedAspect,
          durationSeconds: configRes.appliedDuration,
          mode: "video",
          verifiedAt: Date.now(),
        },
      });
      this.broadcastJobUpdate(job.jobId);

      // 5. Inject prompt and submit with evidence check
      studioJobManager.updateJob(job.jobId, {
        status: "PREPARING_PROMPT",
        stage: "GENERATION_SUBMITTING",
        progressPercent: 25,
        statusMessage: `Mengisi prompt Shot #${payload.shotNumber} ke dalam Google Flow...`,
      });
      this.broadcastJobUpdate(job.jobId);

      const injectRes = await flowPageAgent.injectAndVerifyPrompt(bridge, payload.prompt);
      if (!injectRes.success) {
        throw new Error(injectRes.error || "Gagal memasukkan prompt ke Google Flow");
      }

      studioJobManager.updateJob(job.jobId, {
        status: "SUBMITTING",
        stage: "SUBMISSION_ATTEMPTED",
        progressPercent: 30,
        statusMessage: "Mengirimkan prompt ke Google Flow...",
      });
      this.broadcastJobUpdate(job.jobId);

      const subRes = await flowPageAgent.submitGenerationWithAcceptance(
        bridge,
        injectRes.verifiedText,
        configRes.appliedAspect,
        configRes.appliedDuration
      );

      if (!subRes.success || !subRes.evidence || !subRes.evidence.isAccepted) {
        throw new Error(subRes.error || "Submission tidak diterima oleh Google Flow.");
      }

      const providerEvidence = {
        promptSelector: injectRes.selectorUsed,
        verifiedInputText: injectRes.verifiedText,
        appliedAspectRatio: configRes.appliedAspect,
        appliedDurationSeconds: configRes.appliedDuration,
        clickTimestamp: subRes.evidence.clickTimestamp,
        acceptanceEvidence: subRes.evidence.acceptanceEvidence,
        generationStatus: "ACCEPTED",
        verifiedAt: Date.now(),
      };

      studioJobManager.updateJob(job.jobId, {
        status: "GENERATING",
        stage: "GENERATION_STARTED",
        // Provider exposes no real percentage while rendering: indeterminate + elapsed time.
        progressMode: "indeterminate",
        progressPercent: undefined,
        elapsedSeconds: 0,
        correlationId,
        providerEvidence,
        startedAt: Date.now(),
        lastProgressAt: Date.now(),
        timeoutAt: Date.now() + 600000, // 10 minutes tiered timeout for Veo generation
        statusMessage: "Permintaan diterima Google Flow. Memulai render video AI (Veo)...",
      });
      this.broadcastJobUpdate(job.jobId);

      // 6. Monitor generation without false positives
      this.startJobMonitoring(job.jobId, webContents, baselineSnapshot, bridge);

      return {
        success: true,
        job: studioJobManager.getJob(job.jobId)!,
      };
    } catch (submitErr: any) {
      console.error("[GoogleFlowService] Generation error:", submitErr);
      flowSessionManager.releaseWorkerFromJob(payload.accountId, job.jobId);
      studioJobManager.updateJob(job.jobId, {
        status: "FAILED",
        stage: "GENERATION_FAILED",
        errorCode: "SUBMISSION_FAILED",
        errorMessage: submitErr.message,
        error: submitErr.message,
        statusMessage: `Gagal: ${submitErr.message}`,
      });
      this.broadcastJobUpdate(job.jobId);
      return { success: false, job: studioJobManager.getJob(job.jobId)!, error: submitErr.message };
    }
  }

  /**
   * Actively monitors Google Flow for video asset completion using differential asset checking
   * and proactive error banner detection.
   */
  private startJobMonitoring(
    jobId: string,
    webContents: WebContents,
    baseline: any,
    bridge?: FlowBrowserBridge
  ) {
    if (this.activeMonitors.has(jobId)) {
      clearInterval(this.activeMonitors.get(jobId)!);
      this.activeMonitors.delete(jobId);
    }

    const currentJob = studioJobManager.getJob(jobId);
    const profileId = currentJob?.profileId || "default";
    let activeBridge = bridge || new FlowBrowserBridge(webContents, profileId);
    const effectiveBaseline = baseline || flowBaselineManager.getBaseline(jobId);

    let pollCount = 0;
    const maxPolls = 240; // 10 minutes at 2.5s interval (tiered timeout for Veo generation)
    let pendingCompletionKey: string | null = null;
    let pendingCompletionCount = 0;

    const timer = setInterval(async () => {
      pollCount++;
      const liveJob = studioJobManager.getJob(jobId);
      if (!liveJob || liveJob.status === "COMPLETED" || liveJob.status === "FAILED" || liveJob.status === "CANCELLED") {
        clearInterval(timer);
        this.activeMonitors.delete(jobId);
        flowSessionManager.releaseWorkerFromJob(liveJob?.accountId || currentJob?.accountId || "", jobId);
        return;
      }

      if (pollCount > maxPolls || (liveJob.timeoutAt && Date.now() > liveJob.timeoutAt)) {
        clearInterval(timer);
        this.activeMonitors.delete(jobId);
        flowSessionManager.releaseWorkerFromJob(liveJob.accountId, jobId);
        studioJobManager.updateJob(jobId, {
          status: "TIMEOUT",
          stage: "GENERATION_FAILED",
          providerState: "UNKNOWN",
          errorCode: "GENERATION_TIMEOUT",
          errorMessage: "Waktu tunggu generasi Google Flow Veo habis setelah 10 menit. Provider tidak menyelesaikan pembuatan video.",
          statusMessage: "Waktu tunggu generasi Google Flow habis (timeout 10 menit).",
          error: "Waktu tunggu generasi Google Flow habis setelah 10 menit.",
        });
        this.broadcastJobUpdate(jobId);
        return;
      }

      if (!activeBridge.isAlive()) {
        const bgWorker = flowSessionManager.getWorker(liveJob.accountId);
        if (bgWorker && bgWorker.webContents && !bgWorker.webContents.isDestroyed()) {
          activeBridge = new FlowBrowserBridge(bgWorker.webContents, profileId);
        } else {
          clearInterval(timer);
          this.activeMonitors.delete(jobId);
          flowSessionManager.releaseWorkerFromJob(liveJob.accountId, jobId);
          studioJobManager.updateJob(jobId, {
            status: "FAILED",
            stage: "GENERATION_FAILED",
            providerState: "UNKNOWN",
            errorCode: "WEBVIEW_DESTROYED",
            errorMessage: "Sesi webview Google Flow terhenti atau ditutup.",
            error: "Sesi webview Google Flow ditutup.",
          });
          this.broadcastJobUpdate(jobId);
          return;
        }
      }

      try {
        const checkResult = await flowPageAgent.detectDifferentialResult(activeBridge, effectiveBaseline);

        if (checkResult.isError) {
          clearInterval(timer);
          this.activeMonitors.delete(jobId);
          flowSessionManager.releaseWorkerFromJob(liveJob.accountId, jobId);
          studioJobManager.updateJob(jobId, {
            status: "FAILED",
            stage: "GENERATION_FAILED",
            providerState: "FAILED",
            errorCode: "FLOW_PROVIDER_ERROR",
            errorMessage: checkResult.errorMessage,
            error: checkResult.errorMessage,
            statusMessage: `Google Flow Error: ${checkResult.errorMessage}`,
          });
          this.broadcastJobUpdate(jobId);
          return;
        }

        if (checkResult.isCompleted && (checkResult.videoUrl || checkResult.completedTileIndex !== undefined)) {
          const completionKey = String(checkResult.videoUrl || checkResult.thumbnailUrl || checkResult.completedTileIndex);
          // Require two consecutive stable completions before downloading to
          // avoid downloading a tile that merely appeared before render finished.
          if (pendingCompletionKey === completionKey) {
            pendingCompletionCount++;
          } else {
            pendingCompletionKey = completionKey;
            pendingCompletionCount = 1;
          }

          if (pendingCompletionCount < 2) {
            studioJobManager.updateJob(jobId, {
              stage: "WAITING_FOR_RESULT",
              providerState: "COMPLETED",
              statusMessage: "Hasil video terdeteksi; menunggu konfirmasi render selesai sebelum mengunduh...",
              lastProgressAt: Date.now(),
            });
            this.broadcastJobUpdate(jobId);
            return;
          }

          clearInterval(timer);
          this.activeMonitors.delete(jobId);

          studioJobManager.updateJob(jobId, {
            status: "DOWNLOADING",
            stage: "RESULT_RESOLVED",
            providerState: "COMPLETED",
            resultState: "RESOLVED",
            downloadState: "DOWNLOADING",
            progressPercent: 85,
            statusMessage: "Video AI selesai dirender! Mengunduh berkas fisik...",
            flowVideoUrl: checkResult.videoUrl || checkResult.thumbnailUrl,
            lastProgressAt: Date.now(),
          });
          this.broadcastJobUpdate(jobId);

          await this.downloadAndValidateAsset(
            jobId,
            checkResult.videoUrl || "",
            webContents,
            activeBridge,
            checkResult.completedTileIndex,
            checkResult.thumbnailUrl
          );
        } else {
          // Reset pending completion if generation is still in progress.
          pendingCompletionKey = null;
          pendingCompletionCount = 0;
          // Observable provider progress only: no synthetic formulas
          let observableProgress: number | undefined;
          if (checkResult.progressText) {
            const m = checkResult.progressText.match(/(\d+)%/);
            if (m) {
              const val = parseInt(m[1], 10);
              if (!isNaN(val) && val >= 0 && val <= 100) {
                observableProgress = val;
              }
            }
          }
          const elapsedSeconds = Math.max(0, Math.round((Date.now() - (liveJob.startedAt || Date.now())) / 1000));
          const progressDetail = checkResult.progressText ? ` (${checkResult.progressText})` : ` (${elapsedSeconds}s elapsed)`;
          const jobUpdate: any = {
            stage: "GENERATION_IN_PROGRESS",
            providerState: "RUNNING",
            lastProgressAt: Date.now(),
            elapsedSeconds,
            progressMode: observableProgress !== undefined ? "determinate" : "indeterminate",
            statusMessage: `Google Flow sedang memproses render Veo...${progressDetail}`,
          };
          if (observableProgress !== undefined) {
            jobUpdate.progressPercent = observableProgress;
          }
          studioJobManager.updateJob(jobId, jobUpdate);
          this.broadcastJobUpdate(jobId);
        }
      } catch (err: any) {
        console.warn(`[GoogleFlowService] Error checking job ${jobId}:`, err);
      }
    }, 2500);

    this.activeMonitors.set(jobId, timer);
  }

  /**
   * Downloads a completed Flow canvas tile via its own "Download" menu item.
   * Flow does not expose the MP4 URL in the canvas DOM, so the browser download
   * is intercepted and saved to a deterministic path instead of a Save dialog.
   */
  private async downloadTileViaMenu(
    webContents: WebContents,
    bridge: FlowBrowserBridge,
    tileIndex: number,
    targetPath: string,
    thumbnailUrl?: string
  ): Promise<{ success: boolean; error?: string }> {
    const ses = webContents.session;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: { success: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ses.removeListener("will-download", onWillDownload);
        resolve(result);
      };

      const onWillDownload = (_event: any, item: any) => {
        try {
          item.setSavePath(targetPath);
          item.once("done", (_e: any, state: string) => {
            if (state === "completed") finish({ success: true });
            else finish({ success: false, error: `DOWNLOAD_${state.toUpperCase()}` });
          });
        } catch (err: any) {
          finish({ success: false, error: `DOWNLOAD_SETUP_FAILED: ${err.message}` });
        }
      };

      const timer = setTimeout(
        () => finish({ success: false, error: "DOWNLOAD_TIMEOUT: Menu Flow tidak memulai unduhan." }),
        60000
      );
      ses.once("will-download", onWillDownload);

      flowPageAgent.triggerTileDownload(bridge, tileIndex, thumbnailUrl).then((clicked) => {
        if (!clicked.success) finish({ success: false, error: clicked.error });
      }).catch((err: any) => {
        finish({ success: false, error: `TRIGGER_DOWNLOAD_FAILED: ${err.message}` });
      });
    });
  }

  /**
   * Downloads the generated video through multi-tier authenticated strategies and registers it in assetManager.
   * Rejects HTML/JSON error responses, verifies magic bytes, and preserves flowVideoUrl on failure for retry.
   */
  public async downloadAndValidateAsset(
    jobId: string,
    videoUrl: string,
    webContents: WebContents,
    bridge?: FlowBrowserBridge,
    tileIndex?: number,
    thumbnailUrl?: string
  ): Promise<{ success: boolean; filePath?: string; error?: string }> {
    const job = studioJobManager.getJob(jobId);
    if (!job) return { success: false, error: "Job tidak ditemukan." };

    const projectBeforeDownload = studioProjectManager.getProject(job.projectId);
    const { validateShotAssignmentTarget } = await import("./flowAutomation/flowControlPolicy.js");
    const shotTarget = validateShotAssignmentTarget(projectBeforeDownload, job.shotId);
    if (!shotTarget.success) {
      return { success: false, error: shotTarget.error };
    }
    const targetShotId = job.shotId!;

    studioJobManager.updateJob(jobId, {
      status: "DOWNLOADING",
      stage: "DOWNLOAD_STARTED",
      progressPercent: 88,
      statusMessage: "Mengunduh berkas video AI dari server Google Flow...",
    });
    this.broadcastJobUpdate(jobId);

    const dataRoot = getDataRoot();
    const downloadDir = path.join(dataRoot, "cache", "flow_downloads");
    fs.mkdirSync(downloadDir, { recursive: true });

    const filename = `flow_${job.shotId}_${Date.now()}.mp4`;
    const localFilePath = path.join(downloadDir, filename);

    try {
      const activeBridge = bridge || new FlowBrowserBridge(webContents, job.profileId);
      if (tileIndex !== undefined) {
        if (!activeBridge.validateSessionPartition()) {
          throw new Error("Partisi sesi webview tidak cocok untuk unduhan tile Flow.");
        }
        const menuDownload = await this.downloadTileViaMenu(webContents, activeBridge, tileIndex, localFilePath, thumbnailUrl);
        if (!menuDownload.success) {
          throw new Error(menuDownload.error || "Unduhan melalui menu tile Flow gagal.");
        }
      } else {
      const { validateDownloadContext } = await import("./flowAutomation/flowControlPolicy.js");
      const downloadContext = validateDownloadContext({
        expectedProfileId: job.profileId,
        actualProfileId: activeBridge.getProfileId(),
        partitionValid: activeBridge.validateSessionPartition(),
        expectedVideoUrl: job.flowVideoUrl,
        requestedVideoUrl: videoUrl,
      });
      if (!downloadContext.success) {
        throw new Error(downloadContext.error || "Konteks unduhan tidak valid.");
      }
      let downloadedBinary = false;

      // Tier 1: In-Page Authenticated Fetch with Magic Bytes Verification
      try {
        const downloadRes = await flowPageAgent.downloadResultAsset(activeBridge, videoUrl);
        if (downloadRes.success && downloadRes.base64) {
          const buffer = Buffer.from(downloadRes.base64, "base64");
          fs.writeFileSync(localFilePath, buffer);
          downloadedBinary = true;
        } else if (downloadRes.classification === "HTML_DOCUMENT") {
          console.warn("[GoogleFlowService] In-page download received HTML error document:", downloadRes.error);
        }
      } catch (inPageErr) {
        console.warn("[GoogleFlowService] Tier 1 in-page fetch failed, proceeding to Tier 2:", inPageErr);
      }

      // Tier 2: Partition-backed net.fetch with Full Browser Headers & Response Classification
      if (!downloadedBinary) {
        const canonicalPartition = `persist:account_${job.profileId}`;
        const ses = session.fromPartition(canonicalPartition);
        const userAgent = webContents && !webContents.isDestroyed() ? webContents.getUserAgent() : undefined;

        const resp = await (net as any).fetch(videoUrl, {
          session: ses,
          headers: {
            "User-Agent": userAgent || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Referer": "https://flow.google.com/",
            "Origin": "https://flow.google.com/",
            "Accept": "video/mp4,video/webm,video/*;q=0.9,*/*;q=0.8",
          },
        });

        if (resp.status === 401 || resp.status === 403) {
          throw new Error(`Akses ditolak server Google (HTTP ${resp.status}). Sesi akun memerlukan verifikasi atau tautan unduhan kedaluwarsa.`);
        }

        if (!resp.ok) {
          throw new Error(`Unduhan gagal dari server: HTTP ${resp.status} ${resp.statusText || ""}`);
        }

        const ct = (resp.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("text/html")) {
          throw new Error("Server Google mengembalikan dokumen HTML error bukan video MP4.");
        }
        if (ct.includes("application/json")) {
          throw new Error("Server Google mengembalikan response JSON error bukan video MP4.");
        }

        const arrayBuf = await resp.arrayBuffer();
        if (arrayBuf.byteLength === 0) {
          throw new Error("Berkas yang diterima kosong (0 bytes).");
        }

        const buffer = Buffer.from(arrayBuf);
        // Signature check: must not start with HTML tag '<'
        if (buffer[0] === 0x3c) {
          throw new Error("Respons data diawali tag HTML/XML bukan video binary.");
        }

        fs.writeFileSync(localFilePath, buffer);
        downloadedBinary = true;
      }

      }

      studioJobManager.updateJob(jobId, {
        status: "VALIDATING_ASSET",
        stage: "DOWNLOAD_COMPLETED",
        progressPercent: 94,
        statusMessage: "Memvalidasi struktur stream berkas MP4 dengan ffprobe...",
      });
      this.broadcastJobUpdate(jobId);

      // Validate media via ffprobe with signature inspection
      const validation = await validateVideoFile(localFilePath, job.requestedConfig);
      if (!validation.isValid) {
        // Clean up invalid temporary file
        try { if (fs.existsSync(localFilePath)) fs.unlinkSync(localFilePath); } catch {}
        throw new Error(validation.error || "Berkas video yang diunduh tidak valid.");
      }
      const expectedDuration = job.requestedConfig.durationSeconds;
      const expectedAspect = normalizeFlowAspectRatio(job.requestedConfig.aspectRatio);
      if ((validation.duration || 0) + 0.25 < expectedDuration) {
        try { if (fs.existsSync(localFilePath)) fs.unlinkSync(localFilePath); } catch {}
        throw new Error(
          `FLOW_OUTPUT_DURATION_SHORT: diminta ${expectedDuration}s, Flow menghasilkan ${validation.duration?.toFixed(2)}s.`
        );
      }
      if (validation.width && validation.height) {
        const outputAspect =
          validation.height > validation.width
            ? "9:16"
            : Math.abs(validation.width / validation.height - 1) < 0.05
              ? "1:1"
              : "16:9";
        if (outputAspect !== expectedAspect) {
          try { if (fs.existsSync(localFilePath)) fs.unlinkSync(localFilePath); } catch {}
          throw new Error(
            `FLOW_OUTPUT_ASPECT_MISMATCH: diminta ${expectedAspect}, Flow menghasilkan ${validation.width}x${validation.height} (${outputAspect}).`
          );
        }
      }

      studioJobManager.updateJob(jobId, {
        stage: "ASSET_VALIDATED",
        validationState: "VALID",
        progressPercent: 97,
        statusMessage: "Mendaftarkan aset video ke Asset Manager...",
      });
      this.broadcastJobUpdate(jobId);

      // Centralized Asset Registration
      const registeredAsset = await assetManager.registerAsset({
        projectId: job.projectId,
        shotId: job.shotId,
        jobId: job.jobId,
        type: "video",
        filePath: localFilePath,
        provider: "google_flow",
      });

      // Update persistent StudioProject shot item assignment
      const assignedProject = studioProjectManager.updateShotMedia(job.projectId, targetShotId, {
        videoUrl: localFilePath,
        assetId: registeredAsset.id,
        duration: validation.duration,
      });
      const assignedShot = assignedProject?.shots?.find((s) => s.id === targetShotId);
      if (!assignedShot || assignedShot.status !== "completed" || assignedShot.videoUrl !== localFilePath) {
        throw new Error("SHOT_ASSIGNMENT_FAILED: Aset tidak dapat dihubungkan ke ShotItem yang menjadi tujuan job.");
      }

      flowSessionManager.releaseWorkerFromJob(job.accountId, jobId);

      studioJobManager.updateJob(jobId, {
        status: "COMPLETED",
        stage: "ASSET_REGISTERED",
        providerState: "COMPLETED",
        downloadState: "DOWNLOADED",
        validationState: "VALID",
        registrationState: "REGISTERED",
        progressPercent: 100,
        downloadedAssetPath: localFilePath,
        actualOutputConfig: {
          duration: validation.duration,
          width: validation.width,
          height: validation.height,
          codec: validation.codec,
        },
        statusMessage: `Video berhasil diunduh dan divalidasi (${validation.duration?.toFixed(1)}s, ${validation.width}x${validation.height})`,
      });
      this.broadcastJobUpdate(jobId);

      return { success: true, filePath: localFilePath };
    } catch (downloadErr: any) {
      console.error("[GoogleFlowService] Asset download or validation failed:", downloadErr);
      flowSessionManager.releaseWorkerFromJob(job.accountId, jobId);

      // Safely remove corrupt / invalid file if left behind
      try { if (fs.existsSync(localFilePath)) fs.unlinkSync(localFilePath); } catch {}

      // Preserve providerState: "COMPLETED" and flowVideoUrl so user can retry download without re-rendering!
      studioJobManager.updateJob(jobId, {
        status: "FAILED",
        stage: "DOWNLOAD_FAILED",
        providerState: "COMPLETED",
        downloadState: "FAILED",
        validationState: "INVALID",
        errorCode: "DOWNLOAD_FAILED",
        errorMessage: downloadErr.message,
        error: downloadErr.message,
        statusMessage: `Unduhan gagal: ${downloadErr.message}. Anda dapat mengunduh ulang tanpa render ulang.`,
      });
      this.broadcastJobUpdate(jobId);

      return { success: false, error: downloadErr.message };
    }
  }

  /**
   * Retries downloading an already completed video generation without re-submitting to Google Flow or burning quota.
   */
  public async retryShotDownload(jobId: string): Promise<{ success: boolean; filePath?: string; error?: string }> {
    const job = studioJobManager.getJob(jobId);
    if (!job) {
      return { success: false, error: "Job tidak ditemukan." };
    }

    if (!job.flowVideoUrl) {
      return { success: false, error: "Tautan video provider belum tersedia untuk job ini." };
    }

    console.log(`[GoogleFlowService] Retrying download for job ${jobId} (videoUrl: ${job.flowVideoUrl})`);
    const { webContents, error } = await this.resolveWebContents(job.accountId, true);
    if (!webContents) {
      return { success: false, error: error || "Sesi browser tidak ditemukan untuk akun ini." };
    }

    return await this.downloadAndValidateAsset(jobId, job.flowVideoUrl, webContents);
  }

  public cancelJob(jobId: string): { success: boolean; error?: string } {
    const job = studioJobManager.getJob(jobId);
    if (!job) {
      return { success: false, error: "Job tidak ditemukan." };
    }

    const timer = this.activeMonitors.get(jobId);
    if (timer) {
      clearInterval(timer);
      this.activeMonitors.delete(jobId);
    }

    flowSessionManager.cancelJob(jobId);

    studioJobManager.updateJob(jobId, {
      status: "CANCELLED",
      stage: "FAILED",
      statusMessage: "Generasi dibatalkan oleh pengguna.",
      lastProgressAt: Date.now(),
    });
    this.broadcastJobUpdate(jobId);

    return { success: true };
  }

  private broadcastJobUpdate(jobId: string) {
    const job = studioJobManager.getJob(jobId);
    const win = this.getMainWindow();
    if (job && win && !win.isDestroyed()) {
      win.webContents.send("studio:flowJobUpdated", job);
    }
  }
}

export const googleFlowService = new GoogleFlowService();
