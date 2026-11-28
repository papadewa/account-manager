import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import type { WebContents } from "electron";
import * as electronModule from "electron";

const electronWebContents: any = (electronModule as any)?.webContents || (electronModule as any)?.default?.webContents;
const session: any = (electronModule as any)?.session || (electronModule as any)?.default?.session;
const net: any = (electronModule as any)?.net || (electronModule as any)?.default?.net;
import { getDataRoot } from "../portable.js";
import { ensureStudioDir, studioDownloadDir, studioSafeName, studioTimestamp } from "../studioPaths.js";
import {
  studioJobManager,
  FlowGenerationJob,
  FlowJobStatus,
  FlowGenerationStage,
  ReferenceImageAttachment,
  ReferenceImageEvidence,
} from "./studioJobManager.js";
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
import { shouldFailStalledGeneration } from "./flowAutomation/flowControlPolicy.js";
import { beginAutomationDownload } from "./downloadRouting.js";
import { normalizeFlowAspectRatio } from "./flowAutomation/flowConfig.js";
import { selectStaleJobIds } from "./flowAutomation/staleJobReaper.js";
import {
  canvasWebviewRegistry,
  type CanvasWebviewProvider,
} from "./flowAutomation/canvasWebviewRegistry.js";
import { flowSessionManager } from "./flowSessionManager.js";
import { ensureStudioSession } from "./studioQuotaGate.js";
import { MAX_SHOT_REFERENCES, withNoBgmDirection } from "../../../shared/shotPrompt.js";
import { resolveOmniFlashModel, snapOmniFlashDuration } from "../../../shared/omniFlash.js";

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
  /** Omni Flash revision chosen in the Director / Flow Canvas. */
  videoModel?: string;
  shotNumber: number;
  referenceImagePath?: string;
  /** Every reference wired into the shot; the primary reference is first. */
  referenceImagePaths?: string[];
  /** Prompt policy version supplied by the composer; recorded with the job. */
  promptVersion?: number;
}

export function resolveReferenceImageFile(rawRef?: string): { filePath?: string; base64Data?: string; mimeType?: string } {
  if (!rawRef || typeof rawRef !== "string") return {};
  const trimmed = rawRef.trim();
  if (!trimmed) return {};

  // Case 1: Base64 data URL
  const base64Match = trimmed.match(/^data:(image\/[a-zA-Z0-9\+\-\.]+);base64,(.+)$/);
  if (base64Match) {
    const mimeType = base64Match[1];
    const base64Data = base64Match[2];
    try {
      const ext = mimeType.includes("jpeg") || mimeType.includes("jpg") ? ".jpg" : mimeType.includes("webp") ? ".webp" : ".png";
      const cacheDir = path.join(getDataRoot(), "cache", "flow_references");
      if (!fs.existsSync(cacheDir)) {
        fs.mkdirSync(cacheDir, { recursive: true });
      }
      const fileName = `ref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`;
      const filePath = path.join(cacheDir, fileName);
      fs.writeFileSync(filePath, Buffer.from(base64Data, "base64"));
      return { filePath, base64Data, mimeType };
    } catch (e) {
      console.warn("[GoogleFlowService] Gagal menyimpan base64 reference image ke file:", e);
      return { base64Data, mimeType };
    }
  }

  // Case 2: file:/// URI
  let localPath = trimmed;
  if (localPath.startsWith("file:///")) {
    localPath = decodeURIComponent(localPath.replace(/^file:\/\/\/?/, ""));
    if (/^[a-zA-Z]:/.test(localPath)) {
      localPath = path.normalize(localPath);
    }
  }

  // Case 3: Local file on disk
  if (fs.existsSync(localPath)) {
    try {
      const ext = path.extname(localPath).toLowerCase();
      const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
      const base64Data = fs.readFileSync(localPath).toString("base64");
      return { filePath: path.resolve(localPath), base64Data, mimeType };
    } catch {
      return { filePath: path.resolve(localPath) };
    }
  }

  return {};
}

function describeReferenceSource(raw: string): string {
  const trimmed = raw.trim();
  // A base64 data URL must never reach the job record verbatim: it is the
  // image itself, not a locator.
  if (/^data:image\//i.test(trimmed)) {
    const mime = trimmed.slice(5, trimmed.indexOf(";")) || "image";
    return `inline:${mime}`;
  }
  return trimmed;
}

function hashReference(refInfo: { filePath?: string; base64Data?: string }): string | undefined {
  try {
    const bytes = refInfo.base64Data
      ? Buffer.from(refInfo.base64Data, "base64")
      : refInfo.filePath
        ? fs.readFileSync(refInfo.filePath)
        : null;
    if (!bytes) return undefined;
    return createHash("sha256").update(bytes).digest("hex");
  } catch {
    return undefined;
  }
}

/**
 * References to attach for one submission, in graph order, de-duplicated and
 * capped at what Flow's prompt bar can hold.
 */
export function resolveReferenceImagePaths(payload: {
  referenceImagePath?: string;
  referenceImagePaths?: string[];
}): string[] {
  const paths: string[] = [];
  const push = (value?: unknown) => {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || paths.includes(text) || paths.length >= MAX_SHOT_REFERENCES) return;
    paths.push(text);
  };
  for (const value of payload.referenceImagePaths || []) push(value);
  push(payload.referenceImagePath);
  return paths;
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
  private staleJobTimer: NodeJS.Timeout | null = null;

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

  /**
   * True when the visible Flow Canvas <webview> for this account is mounted and
   * registered. Auto-Pilot uses this as a gate so it never silently drives a
   * hidden background worker instead of the surface the user sees.
   */
  public isCanvasWebviewReady(accountId: string): boolean {
    const wc = canvasWebviewRegistry.resolve(accountId, "google_flow");
    return Boolean(wc && !(wc as any).isDestroyed?.());
  }

  /**
   * Reads the Google identity currently signed into the visible Flow canvas.
   * Flow Music uses its own OAuth handshake, so the selected account's email is
   * needed to preselect the same Google account and avoid the wrong profile.
   */
  public async getGoogleIdentity(accountId: string): Promise<{ email?: string; name?: string; source: string }> {
    const wc = canvasWebviewRegistry.resolve(accountId, "google_flow");
    if (!wc || wc.isDestroyed?.()) {
      return { source: "flow-webview-unavailable" };
    }
    try {
      const identity = await wc.executeJavaScript(`
        (function() {
          const nodes = Array.from(document.querySelectorAll('[aria-label*="Akun Google" i], [aria-label*="Google Account" i]'));
          for (const node of nodes) {
            const label = node.getAttribute('aria-label') || '';
            const email = (label.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/) || [])[0] || '';
            if (email) {
              const nameMatch = label.match(/Akun Google:\s*([^\n(]+)/i) || label.match(/Google Account:\s*([^\n(]+)/i);
              return { email, name: nameMatch ? nameMatch[1].trim() : '', source: 'flow-account-button' };
            }
          }
          const text = document.body ? document.body.innerText : '';
          const email = (text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}/) || [])[0] || '';
          return { email, name: '', source: email ? 'flow-page-text' : 'not-found' };
        })();
      `, true);
      return {
        email: identity?.email || undefined,
        name: identity?.name || undefined,
        source: identity?.source || "not-found",
      };
    } catch (error: any) {
      return { source: `identity-error:${error?.message || error}` };
    }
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
        const workerWc = workerRes.session.webContents;
        if (workerWc.isLoading()) {
          await this.waitForPageReady(workerWc, 10000);
        }
        // A worker can be alive but sitting on Flow's signed-out marketing
        // page (no projects, no prompt). Returning it makes Auto-Pilot fail
        // readiness even though a signed-in tab for the same profile is open.
        // Prefer a usable worker, otherwise fall through to live tabs.
        if (await this.isFlowPageUsable(workerWc)) {
          return { webContents: workerWc };
        }
        console.warn(`[GoogleFlowService] Background worker for ${accountId} is not on a usable Flow page; trying open tabs.`);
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
        if (await this.isFlowPageUsable(wc)) {
          return { webContents: wc };
        }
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
          if (await this.isFlowPageUsable(wc)) {
            return { webContents: wc };
          }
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
        // Auto-Pilot needs a laid-out viewport for DOM measurement and trusted
        // clicks, so open the Flow tab as the active tab instead of a hidden
        // background tab (which renders at 0x0).
        const result = this.createTabFn(account, group, undefined, targetUrl, true);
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
      let prep = await flowAutomationController.prepareEditorCanvas(bridge);

      // Flow tears down and rebuilds its prompt bar while a finished render
      // settles. Right after the previous shot downloads, the editor is still
      // on PAGE_EDITOR but the prompt input has not been painted yet, so a
      // single inspection failed the next shot even though the canvas becomes
      // usable again a moment later. Wait for the controls instead of aborting
      // the whole pipeline on that transient state.
      if (!prep.ready && prep.pageResult.pageType === "PAGE_EDITOR" && !prep.pageResult.insufficientCredits) {
        const readyDeadline = Date.now() + 30000;
        let waited = 0;
        while (!prep.ready && prep.pageResult.pageType === "PAGE_EDITOR" && !prep.pageResult.insufficientCredits && Date.now() < readyDeadline) {
          await new Promise((r) => setTimeout(r, 1500));
          waited += 1500;
          prep = await flowAutomationController.prepareEditorCanvas(bridge);
        }
        if (prep.ready) {
          console.log(`[GoogleFlowService] Google Flow controls became ready again after ${waited}ms.`);
        }
      }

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

      if (prep.pageResult.pageType === "PAGE_EDITOR" && prep.pageResult.insufficientCredits) {
        return {
          isReady: false,
          stage: "PROVIDER_READY",
          reason:
            "Poin/kredit Google Flow akun ini tidak cukup untuk memulai render. Isi ulang poin AI di akun Google Flow, lalu jalankan Auto-Pilot lagi; footage yang sudah selesai tetap dipakai ulang.",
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
   * Returns true when a Flow page can actually be automated: either it is
   * already inside a project editor, or it is a signed-in project list with a
   * prompt/project control. Signed-out marketing pages return false.
   */
  private async isFlowPageUsable(webContents: WebContents): Promise<boolean> {
    try {
      const url = webContents.getURL() || "";
      if (!url.includes("flow.google") && !url.includes("labs.google")) return false;
      // Background tabs are laid out at 0x0. Their DOM reports zero-width
      // prompt inputs and negative click coordinates, which breaks the
      // readiness gate and trusted clicks. Require a real layout viewport.
      const hasViewport = await webContents.executeJavaScript(
        "window.innerWidth > 0 && window.innerHeight > 0",
        true
      ).catch(() => false);
      if (!hasViewport) return false;
      if (/\/project\//.test(url)) return true;
      return await webContents.executeJavaScript(`(() => {
        const text = document.body.innerText || '';
        const hasPrompt = /What do you want to create|Apa yang ingin/i.test(text);
        const hasProjectAction = /Open project|Buka project|New project|Proyek baru|Buat project/i.test(text);
        const signedOut = /Continue with Google|Sign in|Masuk dengan Google/i.test(text);
        return hasPrompt || (hasProjectAction && !signedOut);
      })()`, true);
    } catch {
      return false;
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
    // Flow Music owns BGM. Enforce the direction at the submission boundary so
    // every caller (canvas, Auto-Pilot, retries) sends the same instruction.
    payload = { ...payload, prompt: withNoBgmDirection(payload.prompt) };

    // Studio quota gate (fail-closed only when no active session exists).
    const quotaGate = await ensureStudioSession();
    if (!quotaGate.allowed) {
      return { success: false, error: quotaGate.error || "Kuota Creative Studio tidak tersedia." };
    }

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
    // from whatever duration/aspect the provider sheet happened to keep. The
    // raw shot duration is passed through so the settings sheet can select the
    // exact option the canvas node shows; Flow may only promote it to a longer
    // clip it can actually render, never to a shorter one.
    const flowAspect = normalizeFlowAspectRatio(payload.aspectRatio);
    // The model decides which durations Flow can render, so it is resolved
    // before the duration is snapped: a 5s shot on Omni 1.1 is submitted as 6s
    // instead of being rejected by the settings sheet.
    const flowModel = resolveOmniFlashModel(payload.videoModel || (project as any).videoModel);
    const requestedDuration =
      Number.isFinite(payload.durationSeconds) && Number(payload.durationSeconds) > 0
        ? Math.max(1, Math.round(Number(payload.durationSeconds)))
        : flowModel.defaultDuration;
    const flowDuration = snapOmniFlashDuration(flowModel.id, requestedDuration);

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
      videoModel: flowModel.id,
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
        videoModel: flowModel.id,
        promptVersion: payload.promptVersion,
      },
    });

    studioJobManager.updateJob(job.jobId, {
      status: "VALIDATING",
      progressPercent: 5,
      correlationId,
      referenceImagePath: payload.referenceImagePath,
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
        videoModel: flowModel.id,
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
        videoModel: flowModel.id,
        mode: "video",
      },
    });

    // 4. Configuration Gate: Set and verify aspect ratio and duration
    studioJobManager.updateJob(job.jobId, {
      status: "CONFIGURING",
      stage: "GENERATION_READY",
      progressPercent: 15,
      statusMessage: `Mengonfigurasi ${flowModel.shortLabel} · ${flowAspect} · ${flowDuration}s...`,
    });
    this.broadcastJobUpdate(job.jobId);

    try {
      const configRes = await flowPageAgent.applyConfiguration(bridge, {
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
        videoModel: flowModel.id,
        mode: "video",
      });

      if (!configRes.success) {
        throw new Error(configRes.error || "FLOW_CONFIGURATION_FAILED");
      }
      // Flow rounds a request up to a duration it can render (8s today), but a
      // clip shorter than the shot node disables the timeline, so that is a
      // hard failure.
      if (configRes.appliedDuration < flowDuration) {
        throw new Error(
          `FLOW_DURATION_MISMATCH: diminta ${flowDuration}s, Flow menerapkan ${configRes.appliedDuration}s.`
        );
      }
      if (configRes.appliedAspect !== flowAspect) {
        throw new Error(
          `FLOW_ASPECT_MISMATCH: diminta ${flowAspect}, Flow menerapkan ${configRes.appliedAspect}.`
        );
      }
      if (configRes.appliedModel !== flowModel.id) {
        throw new Error(
          `FLOW_MODEL_MISMATCH: diminta ${flowModel.label}, Flow menerapkan ${configRes.appliedModel || "model tidak terbaca"}.`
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
          videoModel: configRes.appliedModel,
          mode: "video",
        },
        verifiedConfig: {
          aspectRatio: configRes.appliedAspect,
          durationSeconds: configRes.appliedDuration,
          videoModel: configRes.appliedModel,
          mode: "video",
          verifiedAt: Date.now(),
        },
      });
      this.broadcastJobUpdate(job.jobId);

      // 5. Safe Generation Pipeline:
      // Step A: attach every reference the shot carries (character + prop).
      const referencePaths = resolveReferenceImagePaths(payload);
      if (referencePaths.length > 0) {
        studioJobManager.updateJob(job.jobId, {
          status: "PREPARING_PROMPT",
          stage: "GENERATION_SUBMITTING",
          progressPercent: 22,
          statusMessage:
            referencePaths.length === 1
              ? `Memasukkan gambar referensi Shot #${payload.shotNumber} ke kolom prompt Google Flow...`
              : `Memasukkan ${referencePaths.length} gambar referensi Shot #${payload.shotNumber} ke kolom prompt Google Flow...`,
        });
        this.broadcastJobUpdate(job.jobId);

        const attachments: ReferenceImageAttachment[] = [];
        let attachedCount = 0;

        for (let index = 0; index < referencePaths.length; index += 1) {
          const raw = referencePaths[index];
          const source = describeReferenceSource(raw);
          const refInfo = resolveReferenceImageFile(raw);
          if (!refInfo.filePath && !refInfo.base64Data) {
            attachments.push({
              index,
              source,
              applied: false,
              warning: "REFERENCE_FILE_NOT_FOUND: berkas gambar referensi tidak ditemukan.",
              verifiedAt: Date.now(),
            });
            console.warn(
              `[GoogleFlowService] Berkas referensi tidak ditemukan (${source}). Melanjutkan dengan deskripsi karakter terstruktur.`
            );
            continue;
          }

          try {
            // The first reference may replace a stale chip from a previous
            // shot; later references must sit next to it instead of clearing it.
            const attachRes = await flowPageAgent.attachReferenceImage(bridge, refInfo, {
              preserveExistingChips: index > 0,
            });
            if (attachRes.success) attachedCount += 1;
            const evidence = attachRes.evidence;
            attachments.push({
              index,
              source,
              sha256: hashReference(refInfo),
              fileName: attachRes.fileName || evidence?.fileName,
              method: attachRes.method,
              applied: Boolean(attachRes.success),
              chipCountBefore: evidence?.chipCountBefore,
              chipCountAfter: evidence?.chipCountAfter,
              chipImageSrc: evidence?.chipImageSrc,
              thumbnailConfirmed: evidence?.thumbnailConfirmed,
              warning: attachRes.success
                ? evidence?.warning
                : attachRes.error || "REFERENCE_ATTACH_FAILED",
              verifiedAt: evidence?.verifiedAt || Date.now(),
            });
            if (attachRes.success) {
              console.log(
                `[GoogleFlowService] Gambar referensi ${index + 1}/${referencePaths.length} berhasil dilampirkan untuk Shot #${payload.shotNumber} via ${attachRes.method || "upload"}`
              );
            } else {
              console.warn(
                `[GoogleFlowService] Peringatan lampiran referensi ${index + 1}/${referencePaths.length}: ${attachRes.error}. Melanjutkan dengan deskripsi karakter terstruktur pada prompt.`
              );
            }
          } catch (attachErr: any) {
            attachments.push({
              index,
              source,
              applied: false,
              warning: `REFERENCE_ATTACH_ERROR: ${attachErr?.message || attachErr}`,
              verifiedAt: Date.now(),
            });
            console.warn(
              "[GoogleFlowService] Peringatan saat melampirkan gambar referensi:",
              attachErr?.message || attachErr
            );
          }
        }

        const unconfirmed = attachments.filter(
          (item) => item.applied && item.thumbnailConfirmed === false
        );
        const evidence: ReferenceImageEvidence = {
          requestedCount: referencePaths.length,
          attachedCount,
          attachments,
          verifiedAt: Date.now(),
          warning:
            attachedCount === 0
              ? "REFERENCE_NOT_ATTACHED: tidak ada gambar referensi yang terverifikasi di kotak prompt Google Flow."
              : unconfirmed.length > 0
                ? "REFERENCE_THUMBNAIL_UNCONFIRMED: chip referensi muncul tetapi gambarnya belum dirender Google Flow."
                : undefined,
        };

        studioJobManager.updateJob(job.jobId, {
          referenceImageApplied: attachedCount > 0,
          referenceImageEvidence: evidence,
          statusMessage: evidence.warning
            ? `Lampiran referensi Shot #${payload.shotNumber}: ${attachedCount}/${referencePaths.length} terpasang (${evidence.warning.split(":")[0]}).`
            : `Lampiran referensi Shot #${payload.shotNumber}: ${attachedCount}/${referencePaths.length} terpasang.`,
        });
        this.broadcastJobUpdate(job.jobId);
      }

      // Step B: Inject shot prompt text into Google Flow (preserving attached reference image chips)
      studioJobManager.updateJob(job.jobId, {
        status: "PREPARING_PROMPT",
        stage: "GENERATION_SUBMITTING",
        progressPercent: 26,
        statusMessage: `Mengisi prompt teks Shot #${payload.shotNumber} ke dalam Google Flow...`,
      });
      this.broadcastJobUpdate(job.jobId);

      const injectRes = await flowPageAgent.injectAndVerifyPrompt(bridge, payload.prompt);
      if (!injectRes.success) {
        throw new Error(injectRes.error || "Gagal memasukkan prompt ke Google Flow");
      }

      // Typing into Flow can re-render the prompt bar and reset the settings
      // sheet to the provider default. Re-assert the canvas configuration and
      // submit with the values read back from the live pill, never with the
      // earlier assumption.
      const lockedConfig = await flowPageAgent.applyConfiguration(bridge, {
        aspectRatio: flowAspect,
        durationSeconds: flowDuration,
        mode: "video",
      });
      if (lockedConfig.success) {
        if (lockedConfig.appliedAspect !== flowAspect) {
          throw new Error(
            `FLOW_ASPECT_RESET: setelah prompt dimasukkan Flow kembali ke ${lockedConfig.appliedAspect}, diminta ${flowAspect}.`
          );
        }
        if (lockedConfig.appliedDuration < flowDuration) {
          throw new Error(
            `FLOW_DURATION_RESET: setelah prompt dimasukkan Flow kembali ke ${lockedConfig.appliedDuration}s, diminta ${flowDuration}s.`
          );
        }
        studioJobManager.updateJob(job.jobId, {
          appliedConfig: {
            aspectRatio: lockedConfig.appliedAspect,
            durationSeconds: lockedConfig.appliedDuration,
            mode: "video",
          },
          verifiedConfig: {
            aspectRatio: lockedConfig.appliedAspect,
            durationSeconds: lockedConfig.appliedDuration,
            mode: "video",
            verifiedAt: Date.now(),
            reverifiedAfterPrompt: true,
            availableDurations: lockedConfig.availableDurations,
          },
        });
      } else {
        // A provider sheet that cannot be re-read is not proof of a reset; the
        // first gate already verified the values, so keep them and continue.
        console.warn(`[GoogleFlowService] Configuration re-lock warning: ${lockedConfig.error}`);
      }
      const finalAspect = lockedConfig.success ? lockedConfig.appliedAspect : configRes.appliedAspect;
      const finalDuration = lockedConfig.success ? lockedConfig.appliedDuration : configRes.appliedDuration;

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
        finalAspect,
        finalDuration
      );

      if (!subRes.success || !subRes.evidence || !subRes.evidence.isAccepted) {
        throw new Error(subRes.error || "Submission tidak diterima oleh Google Flow.");
      }

      const providerEvidence = {
        promptSelector: injectRes.selectorUsed,
        verifiedInputText: injectRes.verifiedText,
        appliedAspectRatio: finalAspect,
        appliedDurationSeconds: finalDuration,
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
    // A rejected/no-op submission never paints a pending tile. Track whether the
    // provider ever showed active work so silence can fail fast instead of
    // occupying the whole 10-minute window (shot #4 on 21 Nov 2026).
    let generationObserved = false;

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

          if (checkResult.isGenerating) {
            generationObserved = true;
          } else if (shouldFailStalledGeneration({ pollCount, generationObserved })) {
            clearInterval(timer);
            this.activeMonitors.delete(jobId);
            flowSessionManager.releaseWorkerFromJob(liveJob.accountId, jobId);
            studioJobManager.updateJob(jobId, {
              status: "FAILED",
              stage: "GENERATION_FAILED",
              providerState: "UNKNOWN",
              errorCode: "GENERATION_NOT_STARTED",
              errorMessage:
                "Google Flow tidak memulai render setelah 90 detik. Tombol Generate merespons tetapi provider tidak membuat tugas render; jalankan ulang shot ini.",
              statusMessage: "Google Flow tidak memulai render (tidak ada tugas aktif setelah 90 detik).",
              error: "Google Flow tidak memulai render setelah 90 detik.",
            });
            this.broadcastJobUpdate(jobId);
            return;
          }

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
            stage: checkResult.isGenerating ? "GENERATION_IN_PROGRESS" : "WAITING_FOR_RESULT",
            // Only claim RUNNING when the provider shows active work; a quiet
            // canvas is unknown state, not progress.
            providerState: checkResult.isGenerating ? "RUNNING" : "UNKNOWN",
            lastProgressAt: Date.now(),
            elapsedSeconds,
            progressMode: observableProgress !== undefined ? "determinate" : "indeterminate",
            statusMessage: checkResult.isGenerating
              ? `Google Flow sedang memproses render Veo...${progressDetail}`
              : "Menunggu Google Flow memulai render...",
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
    const releaseAutomationDownload = beginAutomationDownload(ses);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: { success: boolean; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        releaseAutomationDownload();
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

    // Downloads land next to the project they belong to:
    // Data/Studio/Downloads/<Project>/Video/shot-03_<timestamp>.mp4
    const downloadDir = ensureStudioDir(studioDownloadDir("video", projectBeforeDownload?.title));

    const shotLabel = Number.isFinite(Number(job.shotNumber)) && Number(job.shotNumber) > 0
      ? `shot-${String(Number(job.shotNumber)).padStart(2, "0")}`
      : `shot-${studioSafeName(job.shotId, "clip")}`;
    const filename = `${shotLabel}_${studioTimestamp()}.mp4`;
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

  /**
   * Parks jobs that stopped progressing. Polling lives in memory only, so a
   * crashed webview, a dev reload or a lost monitor leaves rows in
   * RUNNING/WAITING_EXTERNAL forever and the recovery panel keeps promising work
   * that will never finish. Terminal rows are never touched, and a job with a
   * live monitor or recent progress is left alone.
   */
  public reapStaleJobs(olderThanMs = 30 * 60 * 1000): { scanned: number; parked: string[] } {
    const now = Date.now();
    const jobs = studioJobManager.listJobs();
    const parked: string[] = [];
    const byId = new Map(jobs.map((job) => [job.jobId, job]));

    // Selection is a pure decision (see staleJobReaper.ts): terminal rows,
    // fresh progress and jobs with a live poller are never returned.
    const staleIds = selectStaleJobIds(jobs, {
      now,
      olderThanMs,
      // A job is alive while its poller runs OR while it still holds a worker
      // lock (the gap between submission and the first poll).
      isActive: (jobId) =>
        this.activeMonitors.has(jobId) || flowSessionManager.isJobActive(jobId),
    });

    for (const jobId of staleIds) {
      const job = byId.get(jobId);
      if (!job) continue;
      const lastProgress = job.updatedAt || job.createdAt || now;
      const minutes = Math.max(1, Math.round((now - lastProgress) / 60000));
      const message = `Tidak ada progres selama ${minutes} menit. Pekerjaan dihentikan agar bisa dicoba ulang tanpa menggantung.`;
      studioJobManager.updateJob(job.jobId, {
        status: "TIMEOUT",
        stage: "GENERATION_FAILED",
        errorCode: "STALE_JOB_REAPED",
        error: message,
        errorMessage: message,
        statusMessage: message,
        lastProgressAt: now,
      });
      try {
        flowSessionManager.releaseWorkerFromJob(job.accountId, job.jobId);
      } catch {}
      this.broadcastJobUpdate(job.jobId);
      parked.push(job.jobId);
    }

    if (parked.length > 0) {
      console.warn(
        `[GoogleFlowService] Reaped ${parked.length} stale job(s): ${parked.join(", ")}`
      );
    }
    return { scanned: jobs.length, parked };
  }

  public startStaleJobReaper(intervalMs = 5 * 60 * 1000): void {
    if (this.staleJobTimer) return;
    this.staleJobTimer = setInterval(() => {
      try {
        this.reapStaleJobs();
      } catch (err) {
        console.warn("[GoogleFlowService] Stale job reaper failed:", err);
      }
    }, intervalMs);
    this.staleJobTimer.unref?.();
  }

  public stopStaleJobReaper(): void {
    if (!this.staleJobTimer) return;
    clearInterval(this.staleJobTimer);
    this.staleJobTimer = null;
  }

  public cancelJob(jobId: string, reason?: string): { success: boolean; error?: string } {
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
      statusMessage: reason || "Generasi dibatalkan oleh pengguna.",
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
