import { app, BrowserWindow, ipcMain, screen, session, shell, protocol, net, dialog, nativeImage, Menu, clipboard, Notification } from "electron";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { execFile } from "child_process";
import { fileURLToPath } from "url";
import { initPortable, getPortableInfo, checkWritable, ensurePortableDirs, getIconsDir, getDataRoot } from "./portable.js";
import {
  ensureStudioLayout,
  migrateLegacyStudioDownloads,
  migrateLegacyStudioOutput,
  repairLegacyOutputReferences,
  rewriteSqliteJobPaths,
} from "./studioPaths.js";
import { isDirectorStageId } from "../../shared/directorStage.js";
// Init portable BEFORE any store/settings import side-effects that call app.getPath
const _portableInit = initPortable();

// Windows identity for the taskbar and notifications. Windows 10/11 resolves a
// running app's taskbar icon from its AppUserModelID identity (matching Start Menu
// shortcuts or cached AUMID icons) before falling back to the exe/window icon.
// Use a dedicated packaged AUMID that does not collide with stale Electron.lnk
// dev shortcuts previously bound to "com.accountmanager.app".
const PACKAGED_APP_ID = "com.accountmanager.desktop";
const LEGACY_POISONED_APP_ID = "com.accountmanager.app";
const DEV_APP_ID = "com.accountmanager.dev";
try {
  app.setName("Account Manager");
  if (app.isPackaged) app.setAppUserModelId(PACKAGED_APP_ID);
} catch {}

function getAppIconPath(): string | undefined {
  try {
    const candidates = [
      path.join(__dirname, "icon.ico"),
      path.join(__dirname, "icon.png"),
      path.join(__dirname, "../build/icon.ico"),
      path.join(__dirname, "../build/icon.png"),
      path.join(__dirname, "../../build/icon.ico"),
      path.join(__dirname, "../../build/icon.png"),
      path.join(__dirname, "../public/app_icon.png"),
      path.join(__dirname, "../../public/app_icon.png"),
      path.join(__dirname, "../dist/app_icon.png"),
      path.join(app.getAppPath(), "desktop/build/icon.ico"),
      path.join(app.getAppPath(), "desktop/build/icon.png"),
      path.join(app.getAppPath(), "desktop/public/app_icon.png"),
      path.join(app.getAppPath(), "build/icon.ico"),
      path.join(app.getAppPath(), "build/icon.png"),
      path.join(app.getAppPath(), "public/app_icon.png"),
      path.join(app.getAppPath(), "desktop/src/assets/app_icon.png"),
      path.join(app.getAppPath(), "src/assets/app_icon.png"),
      path.join(process.resourcesPath || "", "icon.ico"),
      path.join(process.resourcesPath || "", "icon.png"),
    ];
    for (const candidate of candidates) {
      if (!candidate || !fs.existsSync(candidate)) continue;
      if (!nativeImage.createFromPath(candidate).isEmpty()) return candidate;
    }
  } catch {}
  return undefined;
}

/**
 * Removes any leftover Electron.lnk in Start Menu that hijacks our AUMID
 * (created when an older dev build sent Windows notifications under
 * "com.accountmanager.app"), which otherwise forces Windows 10/11 taskbar
 * buttons to render Electron's atom icon.
 */
function cleanupStaleElectronShortcut(): void {
  if (process.platform !== "win32") return;
  try {
    const programsDir = path.join(
      app.getPath("appData"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs"
    );
    const electronLnk = path.join(programsDir, "Electron.lnk");
    if (!fs.existsSync(electronLnk)) return;
    const details = shell.readShortcutLink(electronLnk);
    const aumid = (details?.appUserModelId || "").toLowerCase();
    const target = (details?.target || "").toLowerCase();
    if (
      (aumid === LEGACY_POISONED_APP_ID || aumid === PACKAGED_APP_ID || aumid === DEV_APP_ID) &&
      target.endsWith("electron.exe")
    ) {
      fs.unlinkSync(electronLnk);
    }
  } catch (error: any) {
    console.warn("[app] stale Electron.lnk cleanup skipped:", error?.message);
  }
}

/**
 * Windows resolves a running app's taskbar button through its AppUserModelID,
 * so an unpackaged dev run otherwise inherits electron.exe's logo. A per-user
 * Start Menu shortcut that carries our AUMID plus the Account Manager icon gives
 * the taskbar the right identity; it is dev-only and idempotent.
 */
function ensureDevTaskbarIdentity(iconPath?: string): void {
  if (app.isPackaged || process.platform !== "win32") return;
  try {
    cleanupStaleElectronShortcut();
    app.setAppUserModelId(DEV_APP_ID);
    const programsDir = path.join(
      app.getPath("appData"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs"
    );
    fs.mkdirSync(programsDir, { recursive: true });
    const shortcutPath = path.join(programsDir, "Account Manager (Dev).lnk");
    const details: Electron.ShortcutDetails = {
      target: process.execPath,
      args: `"${app.getAppPath()}"`,
      cwd: app.getAppPath(),
      description: "Account Manager (development)",
      appUserModelId: DEV_APP_ID,
    };
    if (iconPath) {
      details.icon = iconPath;
      details.iconIndex = 0;
    }
    shell.writeShortcutLink(
      shortcutPath,
      fs.existsSync(shortcutPath) ? "update" : "create",
      details
    );
  } catch (error: any) {
    console.warn("[app] dev taskbar identity skipped:", error?.message);
  }
}

/**
 * Windows resolves a running packaged app's taskbar icon through its
 * AppUserModelID. Portable builds extract to a random %TEMP% folder on every
 * run, so the identity never references anything there: the per-user AUMID
 * registration points at an .ico in the portable Data/icons folder, which
 * travels with the exe, and the value is refreshed on every launch so a moved
 * or copied folder re-registers itself. No Start Menu shortcut is created, so
 * nothing can go stale or shadow a shortcut the user owns; the exe's embedded
 * icon stays as the fallback when no .ico is available.
 */
function ensurePackagedTaskbarIdentity(iconPath?: string): void {
  if (!app.isPackaged || process.platform !== "win32") return;
  try {
    cleanupStaleElectronShortcut();
    removeBrokenPackagedShortcut();
    app.setAppUserModelId(PACKAGED_APP_ID);
    // IconUri expects an .ico (or an icon-bearing exe/dll); a PNG renders blank.
    const sourceIcon = [
      path.join(__dirname, "icon.ico"),
      path.join(app.getAppPath(), "desktop/build/icon.ico"),
      path.join(app.getAppPath(), "build/icon.ico"),
      iconPath,
    ].find(
      (candidate) =>
        !!candidate &&
        path.extname(candidate).toLowerCase() === ".ico" &&
        fs.existsSync(candidate)
    );
    if (!sourceIcon) return;
    const iconsDir = getIconsDir();
    fs.mkdirSync(iconsDir, { recursive: true });
    const targetIcon = path.join(iconsDir, "app-icon.ico");
    const iconBytes = fs.readFileSync(sourceIcon);
    if (!fs.existsSync(targetIcon) || !fs.readFileSync(targetIcon).equals(iconBytes)) {
      fs.writeFileSync(targetIcon, iconBytes);
    }
    const regKey = `HKCU\\Software\\Classes\\AppUserModelId\\${PACKAGED_APP_ID}`;
    setUserRegistryString(regKey, "DisplayName", "Account Manager");
    setUserRegistryString(regKey, "IconUri", targetIcon);
  } catch (error: any) {
    console.warn("[app] packaged taskbar identity skipped:", error?.message);
  }
}

/** Writes (or refreshes) one per-user REG_SZ value without blocking startup. */
function setUserRegistryString(key: string, name: string, value: string): void {
  execFile("reg.exe", ["add", key, "/v", name, "/t", "REG_SZ", "/d", value, "/f"], (error) => {
    if (error) console.warn(`[app] registry value ${name} not updated:`, error.message);
  });
}

/**
 * An earlier 1.4.1 build registered a Start Menu shortcut for the portable exe,
 * which breaks once the exe is moved. Remove it only when it carries our AUMID
 * and its target is gone; shortcuts the user owns are never touched.
 */
function removeBrokenPackagedShortcut(): void {
  try {
    const shortcutPath = path.join(
      app.getPath("appData"),
      "Microsoft",
      "Windows",
      "Start Menu",
      "Programs",
      "Account Manager.lnk"
    );
    if (!fs.existsSync(shortcutPath)) return;
    const details = shell.readShortcutLink(shortcutPath);
    if ((details?.appUserModelId || "").toLowerCase() !== PACKAGED_APP_ID) return;
    if (details?.target && fs.existsSync(details.target)) return;
    fs.unlinkSync(shortcutPath);
  } catch (error: any) {
    console.warn("[app] broken packaged shortcut cleanup skipped:", error?.message);
  }
}

// Chromium Hardware Acceleration & Smooth Scrolling Performance Flags.
// Development launchers can opt into software rendering on hosts whose GPU
// process cannot start (for example, restricted CI/remote Windows sessions).
try {
  // Memory & Cache Constraints (Tahap 1 Memory Optimization)
  app.commandLine.appendSwitch("disk-cache-size", "268435456"); // 256 MB max disk cache
  app.commandLine.appendSwitch("media-cache-size", "67108864"); // 64 MB max media cache
  app.commandLine.appendSwitch("enable-features", "AutomaticTabDiscarding");

  // Disable QUIC (HTTP/3 over UDP) to prevent ERR_QUIC_PROTOCOL_ERROR on networks/firewalls blocking UDP 443
  app.commandLine.appendSwitch("disable-quic");
  app.commandLine.appendSwitch("disable-http2-grease");

  const disableGpu = process.env.ACCOUNT_MANAGER_DISABLE_GPU === "1" || process.env.ACCOUNT_MANAGER_DISABLE_GPU === "true";
  if (disableGpu) {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch("disable-gpu");
    app.commandLine.appendSwitch("in-process-gpu");
    app.commandLine.appendSwitch("disable-gpu-compositing");
    app.commandLine.appendSwitch("disable-gpu-rasterization");
  } else {
    app.commandLine.appendSwitch("enable-gpu-rasterization");
    app.commandLine.appendSwitch("enable-zero-copy");
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
    app.commandLine.appendSwitch("enable-smooth-scrolling");
    app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");
  }
} catch {}

function getAppIcon(): Electron.NativeImage | undefined {
  const iconPath = getAppIconPath();
  if (!iconPath) return undefined;
  try {
    const image = nativeImage.createFromPath(iconPath);
    return image.isEmpty() ? undefined : image;
  } catch {
    return undefined;
  }
}
import { store, ensureUniqueProfileId } from "./store.js";
import { validateUrl, validateGroupName, validateAccountName, validateProfileId } from "./security/validation.js";
import { loadSettings, saveSettings, getSettingsPath } from "./settings/index.js";
import {
  getStorageInfo,
  getStoragePaths,
  getStorageViewModel,
  getAllStorage,
  checkProfiles,
  getOrphanedProfiles,
  clearCacheSafe,
  clearAllCacheSafe,
  clearSessionSafe,
  deleteProfile, 
  deleteAllOrphans,
  openProfileFolder, 
  getAccountStorage 
} from "./storage/index.js";
import { exportWorkspace, importPreview, importWorkspace } from "./backup/index.js";
import { profileManager, partitionFor } from "./browser/profileManager.js";
import { apiClient } from "./services/apiClient.js";
import { authService } from "./services/authService.js";
import { PortableUpdateManager, clearPendingUpdateState, decidePendingUpdateOutcome, readHelperLogOutcome, readPendingUpdateState, resolveUpdateAppRoot } from "./services/updaterService.js";
import { extensionService } from "./services/extensionService.js";
import { proxyService } from "./services/proxyService.js";
import { isAutomationDownloadPending } from "./services/downloadRouting.js";
import { extensionRegistry } from "./extensions/registry.js";
import { extensionPopupHost } from "./extensions/popupHost.js";
import { getDesktopEndpoints } from "./config/desktopEndpoints.js";
import {
  buildDiagnosticsSnapshot,
  mapPlatform,
  recordMainDiagnosticError,
  safeOsInfo,
  validateBugSubmitFields,
} from "./bugReport.js";
import { assertPresetColor, assertPresetId, buildPresetSnapshot, matchPresetTabIds, type PresetSnapshot } from "./presetTabs.js";
import type { PresetColorToken } from "../../shared/presetColor.js";
import { reconcileMultiViewOrder, validateNativeBounds, type BrowserViewMode } from "../src/lib/multiViewCore.js";
import { studioRenderMaster } from "./services/studioService.js";
import { listEdgeVoices } from "./services/ttsService.js";
import {
  clearElevenLabsApiKey,
  getElevenLabsStatus,
  listElevenLabsVoices,
  saveElevenLabsApiKey,
} from "./services/elevenLabsService.js";
import {
  clearCartesiaApiKey,
  getCartesiaStatus,
  listCartesiaVoices,
  saveCartesiaApiKey,
} from "./services/cartesiaService.js";
import { googleFlowService } from "./services/googleFlowService.js";
import { autoLoginMusic, inspectMusicSession } from "./services/flowAutomation/musicSessionService.js";
import { studioJobManager } from "./services/studioJobManager.js";
import { sqliteJobStore } from "./services/jobQueue/sqliteJobStore.js";
import { flowSessionManager } from "./services/flowSessionManager.js";
import { listDirectorSkills } from "./services/director/skillRegistry.js";
import { generateDirectorData } from "./services/director/directorAgent.js";
import { directorLlmSession } from "./services/director/directorSession.js";
import {
  hostFromUrl,
  isProviderLoggedOutUrl,
  rankDirectorTabCandidates,
  resolveDirectorProvider,
} from "./services/director/providerRegistry.js";
import { studioAuthAuthority } from "./services/studioAuthAuthority.js";
import { autoPilotOrchestrator } from "./services/autoPilotOrchestrator.js";
import { autoPilotJobManager } from "./services/autoPilotJobManager.js";
import { workflowExecutionService } from "./services/workflow/workflowExecutionService.js";
import { estimateExecutionCost } from "./services/workflow/executionCostEstimate.js";
import { studioProjectManager } from "./services/studioProjectManager.js";
import { buildAutomaticMusicCues, regenerateMusicCue } from "./services/filmScoringService.js";
import { buildMultitrackTimeline } from "./services/studioTimelineBuilder.js";
import { assetManager } from "./services/assetManager.js";
import { flowBaselineManager } from "./services/flowAutomation/flowBaselineManager.js";
import { accountAuthLifecycle } from "./services/accountAuthLifecycle.js";

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, allowServiceWorkers: true } },
  { scheme: 'media', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);

process.on('uncaughtException', (e)=> {
  console.error('[main] uncaughtException', e?.stack || e);
  try { recordMainDiagnosticError({ code: "INTERNAL_SERVER_ERROR", processContext: "main", featureContext: "startup", error: e }); } catch {}
});
process.on('unhandledRejection', (r:any)=> {
  console.error('[main] unhandledRejection', r?.stack || r);
  try { recordMainDiagnosticError({ code: "UNKNOWN", processContext: "main", featureContext: "other", error: r }); } catch {}
});
process.on('exit', (code:number)=> console.log('[main] process exit', code));
process.on('SIGINT', ()=> console.log('[main] SIGINT'));
process.on('SIGTERM', ()=> console.log('[main] SIGTERM'));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Single instance lock — prevents DB race / profile lock conflicts
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.log("[portable] single instance lock failed — another instance running, exiting before startup");
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

const isDev = !app.isPackaged && process.env.NODE_ENV !== "production";
// Phase P dev-only: enable the local entitlement override capability
// exclusively for unpackaged runs; packaged builds never reach this branch.
try { apiClient.setLocalDevUnpackaged(isDev); } catch {}
const updater = new PortableUpdateManager(app, process.platform, process.arch);
updater.onStateChange((state) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("update:state", state);
  }
});
let periodicUpdateTimer: NodeJS.Timeout | null = null;
const startPeriodicUpdateChecks = () => {
  if (periodicUpdateTimer) clearInterval(periodicUpdateTimer);
  periodicUpdateTimer = setInterval(() => {
    if (!app.isReady()) return;
    void updater.checkForUpdates(undefined, { silent: true }).catch(() => undefined);
  }, 6 * 60 * 60 * 1000);
};
app.on("before-quit", () => {
  if (periodicUpdateTimer) clearInterval(periodicUpdateTimer);
  try { store.flushWorkspaceSave(); } catch {} // Phase P: persist coalesced timestamps before shutdown
});
if (isDev) {
  // Suppress Electron Security Warning in dev (vite + react-refresh uses unsafe-eval, CSP meta handles prod)
  process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';
}

// Writable check — do not silently redirect to AppData
const _writableCheck = checkWritable();
if (!_writableCheck.writable) {
  console.error("[portable] workspace not writable:", _writableCheck.dataRoot, _writableCheck.error);
  // Show error dialog before quitting (if app ready, delay)
  app.whenReady().then(() => {
    dialog.showErrorBox(
      "Account Manager — Workspace Not Writable",
      `Account Manager cannot write to this location:\n\n${_writableCheck.dataRoot}\n\n${_writableCheck.error || ""}\n\nPlease move the application to a writable folder.`
    );
    app.quit();
  });
  // Fallback if not ready yet
  setTimeout(() => { if (!_writableCheck.writable) try { app.quit(); } catch {} }, 3000);
}

let mainWindow: BrowserWindow | null = null;
const accountWindows = new Map<string, BrowserWindow>();

// Tabs workspace: Map<tabId, Tab>
interface TabState {
  id: string;
  accountId: string;
  profileId: string;
  groupId: string;
  url: string;
  title: string;
  favicon: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomPercent: number;
  lastActiveAt?: number;
  isSleeping?: boolean;
  /** Phase H: preset-origin snapshot (set only for tabs created via preset:open). */
  presetId?: string;
  presetName?: string;
  presetColor?: PresetColorToken;
}
const tabs = new Map<string, { view: any | null, state: TabState }>();
let activeTabId: string | null = null;
let currentViewMode: BrowserViewMode = "SINGLE";
let multiDragHidden = false;
const preMultiLiveTabIds = new Set<string>();
let multiViewOrder: string[] = [];
const multiPaneBounds = new Map<string, { x: number; y: number; width: number; height: number }>();
let multiWakeCancellationToken = 0;
let WebContentsViewCtor: any = null;
try {
  const electronMod = await import("electron");
  WebContentsViewCtor = (electronMod as any).WebContentsView;
} catch {}

export const MIN_WEBSITE_ZOOM=50;
export const MAX_WEBSITE_ZOOM=200;
export const WEBSITE_ZOOM_STEP=10;
export function clampWebsiteZoom(percent:number){
  const rounded=Math.round(Number(percent)/WEBSITE_ZOOM_STEP)*WEBSITE_ZOOM_STEP;
  return Math.max(MIN_WEBSITE_ZOOM,Math.min(MAX_WEBSITE_ZOOM,Number.isFinite(rounded)?rounded:100));
}

function activeWebsiteEntry(){
  if(!activeTabId) return null;
  const entry=tabs.get(activeTabId);
  if(!entry?.view || entry.view.webContents?.isDestroyed()) return null;
  return entry;
}

function toggleFullScreenMode(explicitState?: boolean){
  if(!mainWindow || mainWindow.isDestroyed()) return;
  const current = mainWindow.isFullScreen();
  const next = typeof explicitState === "boolean" ? explicitState : !current;
  mainWindow.setFullScreen(next);
}

function setActiveWebsiteZoom(action:"in"|"out"|"reset"){
  const entry=activeWebsiteEntry();
  if(!entry) return { success:false, zoomPercent:100, error:"No active website." };
  const next=action==="reset"?100:clampWebsiteZoom(entry.state.zoomPercent+(action==="in"?WEBSITE_ZOOM_STEP:-WEBSITE_ZOOM_STEP));
  entry.state.zoomPercent=next;
  entry.view.webContents.setZoomFactor(next/100);
  mainWindow?.webContents.send("browser:zoom-changed",{tabId:activeTabId,zoomPercent:next});
  return { success:true, zoomPercent:next };
}

function printActiveWebsite(){
  const entry=activeWebsiteEntry();
  if(!entry) return Promise.resolve({success:false,error:"No active website."});
  return new Promise<{success:boolean;error?:string}>((resolve)=>{
    entry.view.webContents.print({silent:false,printBackground:true},(success:boolean,failureReason:string)=>resolve(success?{success:true}:{success:false,error:failureReason||"Print cancelled."}));
  });
}

function uid(){ return Math.random().toString(36).slice(2,8)+Date.now().toString(36).slice(2,6); }
function validateId(id:string){
  if(typeof id !== "string" || !id.trim()) throw new Error("ID required");
  const t=id.trim();
  if(!/^[a-zA-Z0-9_\-]{3,64}$/.test(t)) throw new Error("Invalid ID format");
  if(t.includes("..")||t.includes("/")||t.includes("\\")) throw new Error("Invalid ID");
  return t;
}

function createMainWindow(){
  // Prefer preload.cjs (CommonJS) to avoid ERR_REQUIRE_ESM with type:module
  const cjsPath = path.join(__dirname, "preload.cjs");
  const jsPath = path.join(__dirname, "preload.js");
  const preloadPath = fs.existsSync(cjsPath) ? cjsPath : jsPath;
  console.log("[main] creating window, preload:", preloadPath, "exists:", fs.existsSync(preloadPath), "cjs exists:", fs.existsSync(cjsPath), "contextIsolation true sandbox false");
  const appIcon = getAppIcon();
  // Fit the default window to the current display (a 1280x720 screen cannot
  // hold the old 1400x900 default), while keeping comfortable minimums that
  // still leave the three studio tabs usable.
  const reportedWorkArea = (() => {
    try { return screen.getPrimaryDisplay().workAreaSize; } catch { return null; }
  })();
  // Some sessions report 0x0 for the display right after startup; using that
  // directly pinned the window to its minimum. Only trust a plausible work area.
  const workArea =
    reportedWorkArea && reportedWorkArea.width >= 1024 && reportedWorkArea.height >= 640
      ? reportedWorkArea
      : { width: 1180, height: 680 };
  // Leave a real margin around the window: on a 1280x720 display the old
  // "workArea - 40" default filled almost the whole screen. The minimums are
  // low enough to keep shrinking the window on that display while the studio
  // header, side panels and timeline still fit.
  const initialWidth = Math.max(820, Math.min(1400, workArea.width - 160));
  const initialHeight = Math.max(500, Math.min(900, workArea.height - 120));
  console.log("[main] window sizing", { reportedWorkArea, workArea, initialWidth, initialHeight });
  mainWindow = new BrowserWindow({
    width: initialWidth,
    height: initialHeight,
    minWidth: 820,
    minHeight: 500,
    backgroundColor: "#0F0E0D",
    title: "Account Manager",
    icon: appIcon,
    webPreferences:{
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
    },
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#211A15",
      symbolColor: "#D4AF37",
      height: 36,
    },
    autoHideMenuBar: true,
    show: true,
  });
  // Windows ignores the constructor icon in some dev/session states; setting it
  // again on the live window keeps the taskbar logo instead of the Electron one.
  if (appIcon) {
    try { mainWindow.setIcon(appIcon); } catch {}
  }
  const devUrl = process.env.VITE_DEV_SERVER_URL || "http://127.0.0.1:5174";
  const prodUrl = "app://app/index.html";
  const prodCandidates = [
    path.join(__dirname, "../dist/index.html"),
    path.join(__dirname, "../../dist/index.html"),
    path.join(app.getAppPath(), "desktop/dist/index.html"),
    path.join(app.getAppPath(), "dist/index.html"),
  ];
  const prodFile = prodCandidates.find(f => fs.existsSync(f)) || prodCandidates[0];
  console.log("[main] isDev", isDev, "devUrl", devUrl, "prodFile", prodFile, "prod exists", fs.existsSync(prodFile));
  async function loadWithRetry(attempts=15){
    console.log("[main] loadWithRetry attempts", attempts, "isDev", isDev);
    if(!isDev) { 
      console.log("[main] loading prodUrl", prodUrl); 
      return mainWindow!.loadURL(prodUrl); 
    }
    try{ console.log("[main] trying loadURL", devUrl, "attempts", attempts); await mainWindow!.loadURL(devUrl); console.log("[main] loadURL success", devUrl); }catch(e:any){
      console.log("[main] loadURL failed", e?.message, "attempts", attempts);
      if(attempts>0) setTimeout(()=> loadWithRetry(attempts-1), 700);
      else if(fs.existsSync(prodFile)) { console.log("[main] fallback to prodUrl"); mainWindow!.loadURL(prodUrl); }
    }
  }
  loadWithRetry();
  mainWindow.on('closed', () => {
    console.log('[main] window closed');
    try { store.flushWorkspaceSave(); } catch {} // Phase P: persist coalesced timestamps on window close
    for (const id of Array.from(tabs.keys())) {
      try { closeTab(id); } catch {}
    }
  });
  mainWindow.on('focus', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    // Internal surface gate: if not on browser workspace, keep all browser views hidden
    if (!isBrowserSurfaceActive()) {
      hideAllTabs();
      return;
    }
    if (currentViewMode === "MULTI") {
      applyNativeViewPresentation();
      return;
    }
    if (!activeTabId) return;
    const entry = tabs.get(activeTabId);
    if (!entry || !entry.view || entry.view.webContents?.isDestroyed()) return;
    try {
      // Re-assert active WebContentsView bounds and presentation upon window focus
      // Only do so if entry.view is currently attached to contentView (not hidden by modal/dashboard)
      const isAttached = mainWindow.contentView.children.includes(entry.view);
      if (isAttached) {
        const b = entry.view.getBounds();
        if (b && b.width > 0 && b.height > 0) {
          entry.view.setBounds(b);
        }
        if (typeof (entry.view as any).setVisible === 'function') {
          (entry.view as any).setVisible(true);
        }
      }
    } catch (err: any) {
      console.warn('[focus:recovery] error refreshing active tab view:', err?.message);
    }
  });
  mainWindow.webContents.on('render-process-gone', (_e:any, details:any)=> console.log('[main] render-process-gone', details));
  mainWindow.webContents.on('context-menu', (_e: any, params: any) => {
    try {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      const flags = params.editFlags || {};
      const items: any[] = [];
      const hasSelection = typeof params.selectionText === "string" && params.selectionText.length > 0;

      if (params.isEditable) {
        if (flags.canUndo) items.push({ role: "undo", label: "Undo" });
        if (flags.canRedo) items.push({ role: "redo", label: "Redo" });
        if (items.length > 0) items.push({ type: "separator" });

        if (flags.canCut) items.push({ role: "cut", label: "Cut (Potong)" });
        if (flags.canCopy) items.push({ role: "copy", label: "Copy (Salin)" });
        if (flags.canPaste) items.push({ role: "paste", label: "Paste (Tempel)" });
        if (flags.canSelectAll) items.push({ role: "selectAll", label: "Select All (Pilih Semua)" });
      } else if (hasSelection) {
        items.push({ role: "copy", label: "Copy (Salin)" });
        items.push({ role: "selectAll", label: "Select All (Pilih Semua)" });
      }

      if (items.length > 0) {
        Menu.buildFromTemplate(items).popup({ window: mainWindow });
      }
    } catch (e: any) {
      console.warn("[main-context-menu] error:", e?.message);
    }
  });
  mainWindow.webContents.on('console-message', (_e:any, level:number, message:string, line:number, sourceId:string)=>{
    const lvl = ['verbose','info','warning','error'][level] || level;
    console.log(`[renderer][${lvl}] ${message} (${sourceId}:${line})`);
    if(lvl==='error') console.log(`[renderer][error-source] ${sourceId}:${line} ${message}`);
  });
  // Auto-open DevTools for debugging blank screen (disabled for stable launch)
  // setTimeout(()=> { try{ mainWindow!.webContents.openDevTools({ mode: 'detach' }); console.log('[main] opened DevTools'); }catch(e){ console.log('[main] openDevTools failed', e); } }, 1000);
  mainWindow.webContents.on("did-finish-load", ()=> console.log("[main] did-finish-load", mainWindow!.webContents.getURL()));
  mainWindow.webContents.on("did-fail-load", (_e:any, code:any, desc:any, url:any)=>{
    console.log("[main] did-fail-load", code, desc, url);
    if((url===devUrl || url==="http://localhost:5174") && code===-102) console.log("[main] dev server not ready",code);
  });
  mainWindow.webContents.setWindowOpenHandler(({url}:any)=>{
    try{
      const v=validateUrl(url);
      shell.openExternal(v);
    }catch{
      console.warn("[security] blocked window.open for invalid URL:", String(url).slice(0,200));
    }
    return {action:"deny"};
  });

  // Allow embedding official web portal in Dashboard iframe
  session.defaultSession.webRequest.onHeadersReceived(
    { urls: ["https://accountmanager.my.id/*", "https://*.accountmanager.my.id/*"] },
    (details, callback) => {
      const responseHeaders = { ...details.responseHeaders };
      delete responseHeaders["x-frame-options"];
      delete responseHeaders["X-Frame-Options"];
      if (responseHeaders["content-security-policy"]) {
        responseHeaders["content-security-policy"] = responseHeaders["content-security-policy"].map(csp =>
          csp.replace(/frame-ancestors\s+[^;]+(;|$)/gi, "")
        );
      }
      callback({ responseHeaders });
    }
  );
  // Block navigation to dangerous protocols in main window
  mainWindow.webContents.on("will-navigate", (event:any, url:string)=>{
    if(url.startsWith("file://") || url.startsWith("app://") || url.startsWith("http://localhost:5174") || url.startsWith("http://127.0.0.1:5174")) return;
    try{
      validateUrl(url);
    }catch{
      event.preventDefault();
      console.warn("[security] blocked will-navigate to", url.slice(0,200));
    }
  });

  // Native Full Screen event synchronization with React UI and active WebContentsView
  mainWindow.on("enter-full-screen", () => {
    mainWindow?.webContents.send("browser:command", { command: "set-focus", enabled: true });
    setTimeout(() => {
      if (activeTabId && mainWindow && !mainWindow.isDestroyed()) {
        const b = mainWindow.getContentBounds();
        if (b) {
          const bounds = { x: 0, y: 36, width: b.width, height: Math.max(100, b.height - 36) };
          showTab(activeTabId, bounds);
        }
      }
    }, 120);
  });

  mainWindow.on("leave-full-screen", () => {
    mainWindow?.webContents.send("browser:command", { command: "set-focus", enabled: false });
    setTimeout(() => {
      if (activeTabId && mainWindow && !mainWindow.isDestroyed()) {
        const bounds = lastSingleBounds || getDefaultBounds();
        if (bounds) showTab(activeTabId, bounds);
      }
    }, 120);
  });

  // Global F5 / Ctrl+R / F11 / Escape shortcut handler on mainWindow
  mainWindow.webContents.on("before-input-event", (event:any, input:any)=>{
    if(input.type !== "keyDown") return;
    const command = Boolean(input.control || input.meta);
    const key = String(input.key || "").toLowerCase();
    if(key === "f5" || (command && key === "r")){
      const targetId = activeTabId || (tabs.size > 0 ? Array.from(tabs.keys())[0] : null);
      if(targetId && tabs.has(targetId)){
        event.preventDefault();
        const t = tabs.get(targetId);
        if(t?.view && !t.view.webContents?.isDestroyed()){
          const defaultBounds = lastSingleBounds || getDefaultBounds();
          showTab(targetId, defaultBounds);

          const curUrl = t.view.webContents.getURL();
          const targetUrl = t.state.url || curUrl;
          if (!curUrl || curUrl === "about:blank" || curUrl === "") {
            if (targetUrl) t.view.webContents.loadURL(targetUrl).catch(() => {});
          } else {
            t.view.webContents.reloadIgnoringCache();
          }

          if(typeof t.view.webContents.invalidate === 'function') {
            try { t.view.webContents.invalidate(); } catch {}
          }
          try { t.view.webContents.focus(); } catch {}
          mainWindow?.webContents.send("tabs:updated", getTabsForRenderer());
          mainWindow?.webContents.send("tabs:active", getActiveTab());
        }
      }
    } else if(key === "f11"){
      event.preventDefault();
      toggleFullScreenMode();
    } else if(key === "escape"){
      if(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()){
        event.preventDefault();
        toggleFullScreenMode(false);
      } else {
        mainWindow?.webContents.send("browser:command", { command: "exit-focus", tabId: activeTabId });
      }
    } else if(command && (key === "=" || key === "+" || input.code === "NumpadAdd")){
      event.preventDefault();
      setActiveWebsiteZoom("in");
    } else if(command && (key === "-" || key === "_" || input.code === "NumpadSubtract")){
      event.preventDefault();
      setActiveWebsiteZoom("out");
    } else if(command && (key === "0" || input.code === "Numpad0")){
      event.preventDefault();
      setActiveWebsiteZoom("reset");
    }
  });
}
function getTabsForRenderer(){
  return Array.from(tabs.entries())
    .filter(([, t]) => t.state.isSleeping || (t.view && !t.view.webContents?.isDestroyed()))
    .map(([id, t])=> ({ ...t.state, id }));
}
function getActiveTab(){
  if(!activeTabId) return null;
  const t=tabs.get(activeTabId);
  if(!t || !t.view || t.view.webContents?.isDestroyed()) return null;
  return { ...t.state, id: activeTabId };
}
function hideAllTabs(){
  if(!mainWindow || mainWindow.isDestroyed()) return;
  for(const [id, t] of Array.from(tabs.entries())){
    if(t.state.isSleeping || !t.view) continue;
    try{
      if(t.view.webContents?.isDestroyed()){
        tabs.delete(id);
        continue;
      }
      if(typeof (t.view as any).setVisible === 'function'){
        (t.view as any).setVisible(false);
      }
      t.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      mainWindow.contentView.removeChildView(t.view);
    }catch{}
  }
  try {
    mainWindow.webContents.focus();
  } catch {}
}

function wakeTab(entry: { view: any | null; state: TabState }, bounds?: any) {
  if (!WebContentsViewCtor) return;
  const accounts = store.getAccounts();
  const acc = accounts.find(a => a.id === entry.state.accountId);
  const groups = store.getGroups();
  const grp = groups.find(g => g.id === entry.state.groupId);
  if (!acc || !grp) return;

  profileManager.ensureProfileDir(acc.profileId);
  const partition = partitionFor(acc.profileId);
  setupProfileSession(partition);

  const tabPreloadPath = path.join(__dirname, "tabPreload.cjs");
  const view = new WebContentsViewCtor({
    webPreferences: {
      partition,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
      navigateOnDragDrop: false,
      preload: tabPreloadPath,
      backgroundThrottling: true,
      spellcheck: false,
    }
  });
  entry.view = view;
  entry.state.isSleeping = false;
  entry.state.isLoading = true;
  entry.state.lastActiveAt = Date.now();

  const cleanBounds = validateBounds(bounds);
  if (cleanBounds) lastSingleBounds = cleanBounds;
  wireTabEvents(entry.state.id, view, entry.state, acc, grp, partition, cleanBounds);

  const targetUrl = entry.state.url || grp.url;
  view.webContents.loadURL(targetUrl).catch(() => {});
  logTab(`wakeTab ${entry.state.id} url=${targetUrl}`);
}

function hibernateTab(tabId: string) {
  const entry = tabs.get(tabId);
  if (!entry) return { success: false, reason: "not_found" };
  if (activeTabId === tabId) return { success: false, reason: "tab_is_active" };
  if (entry.state.isSleeping) return { success: true, alreadySleeping: true };
  if (entry.state.isLoading) return { success: false, reason: "tab_is_loading" };

  // Don't sleep if background audio is playing (e.g. YouTube, Spotify, meeting)
  if (entry.view && !entry.view.webContents?.isDestroyed()) {
    try {
      if (typeof entry.view.webContents.isCurrentlyAudible === 'function' && entry.view.webContents.isCurrentlyAudible()) {
        return { success: false, reason: "tab_is_audible" };
      }
    } catch {}
  }

  logTab(`hibernateTab ${tabId} (${entry.state.title})`);
  entry.state.isSleeping = true;

  if (entry.view && !entry.view.webContents?.isDestroyed()) {
    const wc = entry.view.webContents;
    try { wc.setAudioMuted(true); } catch {}
    try { wc.stop(); } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      try {
        if (mainWindow.contentView.children.includes(entry.view)) {
          mainWindow.contentView.removeChildView(entry.view);
        }
      } catch {}
    }
    try { wc.loadURL("about:blank").catch(() => {}); } catch {}
    try {
      if (typeof wc.close === "function") wc.close();
      else if (typeof (wc as any).destroy === "function") (wc as any).destroy();
    } catch {}
  }
  entry.view = null;

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  }
  return { success: true };
}

let sleepingTabsCheckTimer: NodeJS.Timeout | null = null;
function startSleepingTabsMonitor() {
  if (sleepingTabsCheckTimer) clearInterval(sleepingTabsCheckTimer);
  sleepingTabsCheckTimer = setInterval(() => {
    try {
      const settings = loadSettings();
      if (!settings.sleepingTabsEnabled) return;
      const timeoutMinutes = settings.sleepingTabTimeoutMinutes || 30;
      const timeoutMs = timeoutMinutes * 60 * 1000;
      const now = Date.now();

      for (const [id, entry] of tabs.entries()) {
        if (id === activeTabId) continue;
        if (entry.state.isSleeping || !entry.view) continue;
        if (entry.state.isLoading) continue;
        const lastActive = entry.state.lastActiveAt || 0;
        if (now - lastActive >= timeoutMs) {
          hibernateTab(id);
        }
      }
    } catch (e: any) {
      console.warn("[sleeping-tabs] check error:", e?.message);
    }
  }, 60000);
}

/**
 * CANONICAL BROWSER-SURFACE VISIBILITY GATE.
 * Distinguishes between the Tab Browser workspace (where WebContentsViews belong)
 * and internal Desktop surfaces (Storage Manager, Dashboard, Presets, Settings, etc.).
 *
 * Invariant Hierarchy:
 *   INTERNAL SURFACE NOT BROWSER (!browserSurfaceActive)
 *       >
 *   APP OVERLAY LOCK (appOverlayLock)
 *       >
 *   TRANSITION / DRAG HIDE (multiDragHidden)
 *       >
 *   MULTI/SINGLE PRESENTATION VISIBILITY
 *
 * When browserSurfaceActive is false, NO native browser WebContentsView may be
 * attached or visible in mainWindow.contentView through ANY path. Logical tab
 * state and Multi View order are fully preserved in memory.
 */
let browserSurfaceActive = false;
let lastSingleBounds: { x: number; y: number; width: number; height: number } | null = null;
let isSidebarCollapsed = false;

export function setSidebarCollapsed(collapsed: boolean) {
  isSidebarCollapsed = collapsed === true;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const b = mainWindow.getContentBounds();
    const sidebarWidth = isSidebarCollapsed ? 72 : 280;
    if (b) {
      lastSingleBounds = {
        x: sidebarWidth,
        y: lastSingleBounds?.y || 144,
        width: Math.max(200, b.width - sidebarWidth),
        height: lastSingleBounds?.height || Math.max(200, b.height - 144),
      };
    }
  }
}

export function getDefaultBounds(): { x: number; y: number; width: number; height: number } | undefined {
  if (!mainWindow || mainWindow.isDestroyed()) return undefined;
  const b = mainWindow.getContentBounds();
  if (!b) return undefined;
  const sidebarWidth = isSidebarCollapsed ? 72 : 280;
  return {
    x: sidebarWidth,
    y: 144,
    width: Math.max(200, b.width - sidebarWidth),
    height: Math.max(200, b.height - 144),
  };
}

export function setBrowserSurfaceActive(active: boolean, bounds?: any): boolean {
  browserSurfaceActive = active === true;
  if (bounds) {
    const clean = validateBounds(bounds);
    if (clean) lastSingleBounds = clean;
  }
  if (!browserSurfaceActive) {
    hideAllTabs();
  } else {
    if (!isAppOverlayLocked()) {
      if (currentViewMode === "MULTI") {
        applyNativeViewPresentation();
      } else if (activeTabId) {
        showTab(activeTabId, bounds || lastSingleBounds || getDefaultBounds());
      }
    }
  }
  return browserSurfaceActive;
}

export function isBrowserSurfaceActive(): boolean {
  return browserSurfaceActive === true;
}

/**
 * Temporarily attach a tab's WebContentsView for provider input without
 * notifying the renderer. showTab() sends tabs:active/browser:state, which
 * makes the React app switch away from Director; this quiet variant keeps the
 * app view intact while giving ProseMirror a laid-out, focused surface.
 */
function showTabQuiet(tabId: string): boolean {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const entry = tabs.get(tabId);
  const view = entry?.view;
  if (!entry || !view || view.webContents?.isDestroyed()) return false;
  try {
    if (!mainWindow.contentView.children.includes(view)) {
      mainWindow.contentView.addChildView(view);
    }
    if (typeof (view as any).setVisible === "function") {
      (view as any).setVisible(true);
    }
    const b = mainWindow.getContentBounds();
    // Keep the layout tree active for ProseMirror/Tiptap while keeping the native
    // view positioned strictly off-screen so it never covers or flashes over Creative Studio.
    view.setBounds({ x: -20000, y: -20000, width: b.width || 1280, height: b.height || 800 });
    if (typeof view.webContents?.invalidate === "function") {
      view.webContents.invalidate();
    }
    view.webContents?.focus();
    return true;
  } catch {
    return false;
  }
}

function hideTabQuiet(tabId: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const view = tabs.get(tabId)?.view;
  if (!view) return;
  try {
    if (typeof (view as any).setVisible === "function") {
      (view as any).setVisible(false);
    }
    view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
    if (mainWindow.contentView.children.includes(view)) {
      mainWindow.contentView.removeChildView(view);
    }
  } catch {}
  try { mainWindow.webContents.focus(); } catch {}
}

/**
 * NATIVE APP OVERLAY LOCK (portable updater phase).
 * Native WebContentsView paints above ALL renderer DOM, so while a native-
 * covering overlay (e.g. the Update popover) is open, NO browser view may
 * become visible through ANY path. Logical tab state (selection, metadata)
 * still updates; only native visibility is suppressed. Sleeping tabs are
 * never woken by the lock itself.
 */
let appOverlayLock = false;
export function setAppOverlayLock(locked: boolean): boolean {
  appOverlayLock = locked === true;
  if (appOverlayLock) {
    hideAllTabs();
  } else {
    // Only restore browser views if browser surface is currently active!
    if (isBrowserSurfaceActive()) {
      if (currentViewMode === "MULTI") {
        applyNativeViewPresentation();
      } else if (activeTabId) {
        showTab(activeTabId);
      }
    } else {
      hideAllTabs();
    }
  }
  return appOverlayLock;
}
export function isAppOverlayLocked(): boolean {
  return appOverlayLock === true;
}

function applyNativeViewPresentation(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  // 1. Highest priority: Internal Desktop Surface Gate
  // If user is viewing an internal surface (Storage, Dashboard, etc.), NO browser view may be attached or visible!
  if (!isBrowserSurfaceActive()) {
    hideAllTabs();
    return;
  }

  // 2. Next priority: App Overlay Lock (authoritative)
  if (isAppOverlayLocked()) {
    hideAllTabs();
    return;
  }

  // 3. Next priority: Multi Drag Hide (keep WebContents ALIVE, temporarily suppress native painting)
  if (currentViewMode === "MULTI" && multiDragHidden) {
    for (const [id, entry] of tabs.entries()) {
      if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()) continue;
      try {
        if (typeof (entry.view as any).setVisible === "function") {
          (entry.view as any).setVisible(false);
        }
        entry.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
        if (mainWindow.contentView.children.includes(entry.view)) {
          mainWindow.contentView.removeChildView(entry.view);
        }
      } catch {}
    }
    return;
  }

  // 4. MULTI Mode Normal: Position and display all visible panes
  if (currentViewMode === "MULTI") {
    for (const [id, entry] of tabs.entries()) {
      if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()) continue;
      const b = multiPaneBounds.get(id);
      if (b && b.width >= 40 && b.height >= 30) {
        try {
          if (!mainWindow.contentView.children.includes(entry.view)) {
            mainWindow.contentView.addChildView(entry.view);
          }
          entry.view.setBounds(b);
          if (typeof (entry.view as any).setVisible === "function") {
            (entry.view as any).setVisible(true);
          }
          if (typeof entry.view.webContents?.invalidate === "function") {
            entry.view.webContents.invalidate();
          }
        } catch {}
      } else {
        // Offscreen or outside container: live-hidden
        try {
          if (typeof (entry.view as any).setVisible === "function") {
            (entry.view as any).setVisible(false);
          }
          entry.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
          if (mainWindow.contentView.children.includes(entry.view)) {
            mainWindow.contentView.removeChildView(entry.view);
          }
        } catch {}
      }
    }
    return;
  }

  // 5. SINGLE Mode: only activeTabId view is attached & visible
  for (const [id, entry] of tabs.entries()) {
    if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()) continue;
    if (id === activeTabId) {
      try {
        if (!mainWindow.contentView.children.includes(entry.view)) {
          mainWindow.contentView.addChildView(entry.view);
        }
        if (typeof (entry.view as any).setVisible === "function") {
          (entry.view as any).setVisible(true);
        }
      } catch {}
    } else {
      try {
        if (typeof (entry.view as any).setVisible === "function") {
          (entry.view as any).setVisible(false);
        }
        entry.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
        if (mainWindow.contentView.children.includes(entry.view)) {
          mainWindow.contentView.removeChildView(entry.view);
        }
      } catch {}
    }
  }
}

export function getVisibleBrowserViewsCount(): number {
  if (!mainWindow || mainWindow.isDestroyed()) return 0;
  let count = 0;
  for (const [, entry] of tabs.entries()) {
    if (entry.view && !entry.state.isSleeping && !entry.view.webContents?.isDestroyed()) {
      if (mainWindow.contentView.children.includes(entry.view)) {
        try {
          const b = entry.view.getBounds();
          const visible = typeof (entry.view as any).isVisible === "function"
            ? (entry.view as any).isVisible()
            : (b.width > 0 && b.height > 0 && b.x > -5000 && b.y > -5000);
          if (visible && b.width > 0 && b.height > 0 && b.x > -5000 && b.y > -5000) {
            count++;
          }
        } catch {}
      }
    }
  }
  return count;
}

export function enforceSingleModeVisibilityInvariant(): number {
  if (currentViewMode !== "SINGLE") return -1;
  if (!mainWindow || mainWindow.isDestroyed()) return 0;

  if (!isBrowserSurfaceActive() || isAppOverlayLocked()) {
    hideAllTabs();
    return 0;
  }

  for (const [id, entry] of tabs.entries()) {
    if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()) continue;
    if (id !== activeTabId) {
      try {
        if (typeof (entry.view as any).setVisible === "function") {
          (entry.view as any).setVisible(false);
        }
        entry.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
        if (mainWindow.contentView.children.includes(entry.view)) {
          mainWindow.contentView.removeChildView(entry.view);
        }
      } catch {}
    }
  }

  const count = getVisibleBrowserViewsCount();
  if (count > 1) {
    console.warn(`[multi-view invariant violation] Settled SINGLE mode has ${count} visible views! Enforcing cleanup.`);
    hideAllTabs();
    if (isBrowserSurfaceActive() && !isAppOverlayLocked() && activeTabId && tabs.has(activeTabId)) {
      showTab(activeTabId);
    }
  }
  return getVisibleBrowserViewsCount();
}

async function exitMultiView(targetActiveTabId?: string, singleBounds?: any): Promise<{ mode: BrowserViewMode; order: string[]; activeTabId: string | null }> {
  // 1. Cancel any in-flight multi wake
  multiWakeCancellationToken++;
  currentViewMode = "SINGLE";
  multiDragHidden = false;

  // 2. Clear all saved Multi View coordinates so no stale bounds remain
  multiPaneBounds.clear();

  // 3. HARD CLEANUP: Hide and detach ALL views from mainWindow.contentView first
  hideAllTabs();

  // 4. Determine selected target tab
  const chosenActiveId = targetActiveTabId || activeTabId || (multiViewOrder.length > 0 ? multiViewOrder[0] : (tabs.size > 0 ? Array.from(tabs.keys())[0] : null));
  activeTabId = chosenActiveId;

  // 5. Restore Phase P sleeping policy: tabs woken ONLY for Multi View are returned to sleeping
  for (const [id, entry] of Array.from(tabs.entries())) {
    if (id === chosenActiveId) continue;
    if (!preMultiLiveTabIds.has(id)) {
      try {
        hibernateTab(id);
      } catch {}
    }
  }

  // 6. Show ONLY the chosen active tab with clean bounds
  if (chosenActiveId && tabs.has(chosenActiveId)) {
    showTab(chosenActiveId, singleBounds);
  } else {
    hideAllTabs();
  }

  // 7. Enforce Single Mode Invariant: assert that AT MOST ONE view is attached and visible
  enforceSingleModeVisibilityInvariant();

  // 8. Notify renderer
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("multiView:modeChanged", { mode: "SINGLE", activeTabId: chosenActiveId });
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
    mainWindow.webContents.send("tabs:active", getActiveTab());
  }

  return { mode: "SINGLE", order: multiViewOrder, activeTabId: chosenActiveId };
}

async function setPresentationMode(mode: BrowserViewMode, targetActiveTabId?: string, singleBounds?: any): Promise<{ mode: BrowserViewMode; order: string[]; activeTabId?: string | null }> {
  if (mode === "MULTI") {
    // 1. Preserve pre-multi live tab set
    preMultiLiveTabIds.clear();
    for (const [id, t] of tabs.entries()) {
      if (!t.state.isSleeping && t.view && !t.view.webContents?.isDestroyed()) {
        preMultiLiveTabIds.add(id);
      }
    }
    if (activeTabId) preMultiLiveTabIds.add(activeTabId);

    currentViewMode = "MULTI";

    // 2. Reconcile Multi View order
    const savedOrder = store.getMultiViewOrder();
    const currentTabIds = Array.from(tabs.keys());
    multiViewOrder = reconcileMultiViewOrder(currentTabIds, savedOrder);
    store.setMultiViewOrder(multiViewOrder);

    // Notify renderer of mode change immediately
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("multiView:modeChanged", { mode: "MULTI", order: multiViewOrder });
    }

    // 3. Progressive Wake
    const token = ++multiWakeCancellationToken;
    const sleepingIds = multiViewOrder.filter(id => {
      const t = tabs.get(id);
      return t && (t.state.isSleeping || !t.view || t.view.webContents?.isDestroyed());
    });

    for (let i = 0; i < sleepingIds.length; i++) {
      if (token !== multiWakeCancellationToken || currentViewMode !== "MULTI") break;
      const id = sleepingIds[i];
      const entry = tabs.get(id);
      if (entry && (entry.state.isSleeping || !entry.view)) {
        try {
          wakeTab(entry);
        } catch (e: any) {
          console.warn(`[multi-view] wakeTab error for ${id}:`, e?.message);
        }
        applyNativeViewPresentation();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
        }
      }
      // Progressive throttling if multiple sleeping tabs exist
      if (sleepingIds.length > 2 && i < sleepingIds.length - 1) {
        await new Promise(resolve => setTimeout(resolve, 40));
      }
    }

    if (isBrowserSurfaceActive()) {
      applyNativeViewPresentation();
    } else {
      hideAllTabs();
    }
    return { mode: "MULTI", order: multiViewOrder };
  } else {
    return exitMultiView(targetActiveTabId, singleBounds);
  }
}


function sendTabStateToRenderer(entry: { view: any | null; state: TabState }, tabId: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  mainWindow.webContents.send("tabs:active", { ...entry.state, id: tabId });
  const s = entry.state;
  mainWindow.webContents.send("browser:state", { url: s.url, title: s.title, canGoBack: s.canGoBack, canGoForward: s.canGoForward });
}

function showTab(tabId:string, bounds?:any){
  if(!mainWindow || mainWindow.isDestroyed()) return;
  const entry=tabs.get(tabId);
  if(!entry) throw new Error("Tab not found");

  // 1. Highest priority: Internal Desktop Surface Gate
  if (!isBrowserSurfaceActive()) {
    activeTabId = tabId;
    entry.state.lastActiveAt = Date.now();
    hideAllTabs();
    sendTabStateToRenderer(entry, tabId);
    return;
  }

  if (isAppOverlayLocked()) {
    // Logical selection follows; native view MUST stay hidden.
    activeTabId = tabId;
    entry.state.lastActiveAt = Date.now();
    sendTabStateToRenderer(entry, tabId);
    return;
  }

  if (currentViewMode === "MULTI") {
    activeTabId = tabId;
    entry.state.lastActiveAt = Date.now();
    if (entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()) {
      wakeTab(entry);
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
      mainWindow.webContents.send("tabs:active", getActiveTab());
      const s = entry.state;
      mainWindow.webContents.send("browser:state", { url: s.url, title: s.title, canGoBack: s.canGoBack, canGoForward: s.canGoForward });
    }
    if (!isAppOverlayLocked() && !multiDragHidden) {
      applyNativeViewPresentation();
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
        try { entry.view?.webContents?.focus(); } catch {}
      }
    }
    return;
  }
  if(entry.state.isSleeping || !entry.view || entry.view.webContents?.isDestroyed()){
    if (entry.state.isSleeping) {
      wakeTab(entry, bounds);
    } else {
      tabs.delete(tabId);
      if(activeTabId===tabId){
        activeTabId=null;
        const next=Array.from(tabs.keys()).pop();
        if(next) showTab(next);
        else {
          mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
          mainWindow.webContents.send("tabs:active", null);
          mainWindow.webContents.send("browser:state", null);
        }
      }
      return;
    }
  }
  entry.state.lastActiveAt = Date.now();
  const isCrashed = (entry.state as any)?.isCrashed || 
                    (typeof entry.view.webContents?.isCrashed === 'function' && entry.view.webContents.isCrashed());
  if (isCrashed) {
    (entry.state as any).isCrashed = false;
    entry.state.isLoading = true;
    try {
      entry.view.webContents.reload();
    } catch {}
  }
  const clean = validateBounds(bounds);
  if (clean) lastSingleBounds = clean;

  // In SINGLE Mode: ALWAYS unconditionally ensure all other tabs are hidden and detached!
  if (currentViewMode === "SINGLE") {
    for (const [id, t] of Array.from(tabs.entries())) {
      if (id === tabId) continue;
      if (!t.view) continue;
      try {
        if (t.view.webContents?.isDestroyed()) {
          tabs.delete(id);
          continue;
        }
        if (typeof (t.view as any).setVisible === "function") {
          (t.view as any).setVisible(false);
        }
        t.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
        if (mainWindow.contentView.children.includes(t.view)) {
          mainWindow.contentView.removeChildView(t.view);
        }
      } catch {}
    }
  }

  const isAlreadyAttached = activeTabId === tabId && mainWindow.contentView.children.includes(entry.view);
  if (isAlreadyAttached) {
    const effectiveBounds = clean || lastSingleBounds || getDefaultBounds();
    if (effectiveBounds) entry.view.setBounds(effectiveBounds);
    if (typeof (entry.view as any).setVisible === 'function') {
      try { (entry.view as any).setVisible(true); } catch {}
    }
    if (typeof entry.view.webContents?.invalidate === 'function') {
      try { entry.view.webContents.invalidate(); } catch {}
    }
    enforceSingleModeVisibilityInvariant();
    return;
  }

  if(activeTabId && activeTabId!==tabId){
    const previous=tabs.get(activeTabId);
    try{ previous?.view.webContents.stopFindInPage("clearSelection"); }catch{}
    mainWindow.webContents.send("browser:command",{command:"close-find",tabId:activeTabId});
  }

  // Hide other tabs
  for(const [id, t] of Array.from(tabs.entries())){
    if(id === tabId) continue;
    if(t.state.isSleeping || !t.view) continue;
    try{
      if(t.view.webContents?.isDestroyed()){
        tabs.delete(id);
        continue;
      }
      if(typeof (t.view as any).setVisible === 'function'){
        (t.view as any).setVisible(false);
      }
      t.view.setBounds({ x: -10000, y: -10000, width: 0, height: 0 });
      mainWindow.contentView.removeChildView(t.view);
    }catch{}
  }

  activeTabId=tabId;
  if (entry.state.profileId) {
    extensionPopupHost.onActiveAccountChanged(entry.state.profileId);
  }
  try{
    if(!mainWindow.contentView.children.includes(entry.view)){
      mainWindow.contentView.addChildView(entry.view);
    }
  }catch{}
  if(typeof (entry.view as any).setVisible === 'function'){
    try{ (entry.view as any).setVisible(true); }catch{}
  }
  if(clean) entry.view.setBounds(clean);
  else if (lastSingleBounds) entry.view.setBounds(lastSingleBounds);
  else {
    const def = getDefaultBounds();
    if (def) entry.view.setBounds(def);
  }
  if (typeof entry.view.webContents?.invalidate === 'function') {
    try { entry.view.webContents.invalidate(); } catch {}
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()) {
    try { entry.view.webContents?.focus(); } catch {}
  }
  // WebContentsView does not have setAutoResize (BrowserView API) — use manual resize via tabsUpdateBounds
  try{
    if(typeof (entry.view as any).setAutoResize === 'function'){
      (entry.view as any).setAutoResize({ width:true, height:true });
    }
  }catch{}
  logTab(`showTab ${tabId} bounds=${JSON.stringify(clean || {x:280,y:144,w:'auto'})}`);
  if (currentViewMode === "SINGLE") {
    enforceSingleModeVisibilityInvariant();
  }
  // notify
  mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  mainWindow.webContents.send("tabs:active", getActiveTab());
  const s=entry.state;
  mainWindow.webContents.send("browser:state", { url: s.url, title: s.title, canGoBack: s.canGoBack, canGoForward: s.canGoForward });
}

/**
 * Boot-time pending-update reconcile (portable self-updater phase).
 * Read-only except for resolving the pending marker and bounded stale
 * stage cleanup. Data/, profiles, sessions, and licenses are untouched.
 */
async function reconcilePendingUpdateOnBoot(): Promise<void> {
  let appRoot = "";
  try {
    appRoot = resolveUpdateAppRoot(app);
  } catch {
    return;
  }
  const pending = readPendingUpdateState(appRoot);
  if (!pending) {
    try { updater.purgeStaleStageDirs(); } catch {}
    return;
  }
  const running = (() => { try { return String(app.getVersion() || "0.0.0"); } catch { return "0.0.0"; } })();
  let artifactIntact = false;
  try {
    const st = fs.statSync(pending.stagedPath);
    artifactIntact = st.isFile() && st.size > 0;
  } catch {
    artifactIntact = false;
  }
  const helperLog = readHelperLogOutcome(pending.stageDir);
  const outcome = decidePendingUpdateOutcome({ runningVersion: running, pending, artifactIntact, helperLog });
  if (outcome.kind === "COMPLETED") {
    clearPendingUpdateState(appRoot);
    try { updater.purgeStaleStageDirs(); } catch {}
    updater.markUpdateCompleted(outcome.expectedVersion);
    console.log(`[updater] update completed: now running v${outcome.expectedVersion}`);
    return;
  }
  if (outcome.kind === "READY_RESUME") {
    const adopted = await updater.adoptStagedPackage(pending.stagedPath, {
      package_hash: pending.packageHash,
      signature: pending.signature,
      latest_version: pending.expectedVersion,
    });
    if (adopted.ok) {
      console.log(`[updater] resumed staged update v${pending.expectedVersion}; Restart & Update is available without re-download.`);
      return;
    }
  }
  clearPendingUpdateState(appRoot);
  try { updater.purgeStaleStageDirs(); } catch {}
  updater.setUpdateRetryable(pending, "Update gagal dipasang. Versi lama tetap dipertahankan.");
  console.warn("[updater] pending update did not complete; offering retry.");
}

function validateBounds(b:any){
  if(!b || typeof b !== "object") return null;
  const { x, y, width, height } = b;
  if([x,y,width,height].some(v=> typeof v !== "number" || !Number.isFinite(v))) return null;
  if(width<100 || height<100 || width>10000 || height>10000) return null;
  if(x<-2000 || y<-2000 || x>10000 || y>10000) return null;
  const res = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
  if (res.x <= 100) isSidebarCollapsed = true;
  else if (res.x >= 200) isSidebarCollapsed = false;
  return res;
}
function logTab(msg:string, data?:any){
  try{ console.log(`[tabs] ${msg}`, data ? JSON.stringify(data).slice(0,500) : ""); }catch{}
}

function setupProfileSession(partition: string) {
  const ses = session.fromPartition(partition);
  try { ses.setSpellCheckerEnabled(false); } catch {}
  // Sanitize User-Agent to pure desktop Google Chrome (removes Electron/x.y and app name for Google OAuth compatibility)
  const defaultUa = ses.getUserAgent();
  const cleanUa = defaultUa
    .replace(/Electron\/\S+\s?/, "")
    .replace(/account-manager\/\S+\s?/, "")
    .replace(/ai-workspace-manager\/\S+\s?/, "");
  ses.setUserAgent(cleanUa);

  // Permissions: allow clipboard, notifications, media, downloads, file-system for modern web apps
  const allowedPerms = new Set([
    "clipboard-read",
    "clipboard-sanitized-write",
    "notifications",
    "media",
    "fullscreen",
    "downloads",
    "file-system",
    "file-system-read",
    "file-system-write",
    "fileSystem",
  ]);

  ses.setPermissionRequestHandler((_wc: any, perm: string, cb: (v: boolean) => void) => {
    if (allowedPerms.has(perm)) {
      return cb(true);
    }
    cb(false);
  });
  if ((ses as any).setPermissionCheckHandler) {
    (ses as any).setPermissionCheckHandler((_wc: any, perm: string) => {
      return allowedPerms.has(perm);
    });
  }
  handleDownloadForSession(ses);

  // Phase 12.2 (restored for v1.4.0): Canonical Session Extension Provisioning Hook.
  // Lazy per-session load keeps Phase P startup behavior (no startup provisioning cost).
  const profileId = partition.replace(/^persist:account_/, "");
  if (profileId && profileId !== partition) {
    try {
      const acc = store.getAccounts().find((a) => a.profileId === profileId);
      proxyService.applyProxyToSession(ses, acc?.proxyConfig, partition).catch((err: any) => {
        console.warn(`[proxy] Session proxy routing error for profileId "${profileId}":`, err?.message);
      });
      if (acc) {
        accountAuthLifecycle.attachLogoutListener(ses, acc.id, profileId, (accountId) => {
          // Live logout is reported, never acted on destructively: the account
          // record (and its profile) stays so the user can sign in again.
          console.log(`[AccountAuthLifecycle] Account ${accountId} needs re-login; keeping it in the workspace.`);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send("accounts:reauthRequired", { accountId });
          }
        });
      }
    } catch {}

    extensionService.provisionSession(ses, profileId).catch((err: any) => {
      console.warn(`[extensions] Session provisioning error for profileId "${profileId}":`, err?.message);
    });
  }
  return ses;
}

function createTab(account:any, group:any, bounds?:any, initialUrl?:string, activate:boolean = true, presetOrigin?: PresetSnapshot | null, requestedTabId?: string){
  if(!mainWindow) throw new Error("Main window not ready");
  validateProfileId(account.profileId);

  // Phase 10 Entitlement Check: Block opening LOCKED account
  const entitlement = apiClient.getEffectiveEntitlement();
  const resourceState = store.getResourceEntitlementState(entitlement.limits);
  if (resourceState.lockedAccountIds.has(account.id)) {
    throw new Error("ENTITLEMENT_LIMIT_REACHED: Account is locked. Upgrade to PRO to use this account.");
  }

  const validatedUrl = initialUrl ? (initialUrl === "about:blank" ? "about:blank" : validateUrl(initialUrl)) : validateUrl(group.url);

  // FREE keeps one live tab per account; PRO allows unlimited tabs per account.
  if (!allowsMultipleTabsPerAccount(entitlement)) {
    for (const [existingTabId, t] of tabs.entries()) {
      if (t.state.accountId === account.id && !t.view?.webContents?.isDestroyed()) {
        if (activate) {
          showTab(existingTabId, bounds);
        }
        const curUrl = t.view.webContents.getURL();
        if (!curUrl || curUrl === "about:blank") {
          t.view.webContents.loadURL(validatedUrl).catch(() => {});
        }
        if (typeof t.view.webContents.invalidate === 'function') {
          try { t.view.webContents.invalidate(); } catch {}
        }
        return { tabId: existingTabId, switched: true, partition: partitionFor(account.profileId) };
      }
    }
  }

  if (isAppOverlayLocked()) {
    // Logical creation allowed; native view remains hidden. Reuse the
    // sleeping-tab machinery so no WebContents is ever constructed here.
    const created = createSleepingTab(account, group, initialUrl === "about:blank" ? undefined : initialUrl, account.name, requestedTabId);
    activeTabId = created.tabId;
    sendTabStateToRenderer(tabs.get(created.tabId)!, created.tabId);
    return { tabId: created.tabId, switched: false, sleeping: true, partition: partitionFor(account.profileId) };
  }

  const cleanBounds = validateBounds(bounds);
  if (cleanBounds) lastSingleBounds = cleanBounds;
  logTab(`createTab account=${account.name} profile=${account.profileId} url=${validatedUrl} bounds=${JSON.stringify(bounds)} clean=${JSON.stringify(cleanBounds)} ctor=${!!WebContentsViewCtor}`);
  profileManager.ensureProfileDir(account.profileId);
  const partition=partitionFor(account.profileId);
  const tabId = (requestedTabId && typeof requestedTabId === "string" && requestedTabId.startsWith("tab_") && !tabs.has(requestedTabId)) ? requestedTabId : ("tab_" + uid());
  const ses = setupProfileSession(partition);

  if(!WebContentsViewCtor){
    // fallback to separate window
    const win=(() =>{
      let w=accountWindows.get(account.profileId);
      if(w && !w.isDestroyed()){ w.focus(); return w; }
      w=new BrowserWindow({ width:1280, height:800, backgroundColor:"#0F0E0D", title: account.name+" - Isolated", icon: getAppIcon(), webPreferences:{ partition, contextIsolation:true, nodeIntegration:false, sandbox:true, webviewTag:false, allowRunningInsecureContent:false }, show:false });
      w.webContents.on("did-finish-load", ()=>{ if(!w!.isDestroyed()) w!.show(); });
      w.webContents.setWindowOpenHandler((details:any)=>{
        const { url, features } = details;
        let targetUrl = url;
        try { if(url && url !== "about:blank") targetUrl = validateUrl(url); } catch { return { action: "deny" }; }
        let width = 900;
        let height = 720;
        if(features){
          const wMatch = features.match(/width=(\d+)/);
          const hMatch = features.match(/height=(\d+)/);
          if(wMatch && parseInt(wMatch[1], 10) >= 300) width = parseInt(wMatch[1], 10);
          if(hMatch && parseInt(hMatch[1], 10) >= 300) height = parseInt(hMatch[1], 10);
        }
        return {
          action: "allow",
          overrideBrowserWindowOptions: {
            parent: w,
            width,
            height,
            minWidth: 400,
            minHeight: 400,
            icon: getAppIcon(),
            backgroundColor: "#0F0E0D",
            autoHideMenuBar: true,
            webPreferences: {
              partition,
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true,
              webviewTag: false,
              allowRunningInsecureContent: false,
            }
          }
        };
      });
      w.webContents.on("will-navigate", (event:any, url:string)=>{
        if(url === "about:blank" || url.startsWith("blob:") || url.startsWith("data:")) return;
        try{ validateUrl(url); }catch{ event.preventDefault(); return; }
        if(/^(file|javascript|vbscript):/i.test(url)) event.preventDefault();
      });
      w.loadURL(validatedUrl);
      w.on("closed", ()=> accountWindows.delete(account.profileId));
      accountWindows.set(account.profileId,w);
      return w;
    })();
    return { tabId, fallback:true, partition };
  }
  const tabPreloadPath = path.join(__dirname, "tabPreload.cjs");
  const view=new WebContentsViewCtor({
    webPreferences:{
      partition,
      contextIsolation:true,
      nodeIntegration:false,
      sandbox:true,
      webviewTag:false,
      allowRunningInsecureContent:false,
      navigateOnDragDrop:false,
      preload: tabPreloadPath,
      backgroundThrottling: true,
      spellcheck: false,
    }
  });
  const state: TabState={
    id: tabId,
    accountId: account.id,
    profileId: account.profileId,
    groupId: account.groupId,
    url: validatedUrl,
    title: account.name,
    favicon: "",
    isLoading: true,
    canGoBack: false,
    canGoForward: false,
    zoomPercent: 100,
    lastActiveAt: Date.now(),
    isSleeping: false,
    // Phase H: snapshot copied at creation; never updated afterwards.
    ...(presetOrigin ? {
      presetId: presetOrigin.presetId,
      presetName: presetOrigin.presetName,
      presetColor: presetOrigin.presetColor,
    } : {}),
  };
  tabs.set(tabId, { view, state });

  wireTabEvents(tabId, view, state, account, group, partition, cleanBounds);

  if (!multiViewOrder.includes(tabId)) {
    multiViewOrder.push(tabId);
    store.setMultiViewOrder(multiViewOrder);
  }

  // Attach and position view in mainWindow BEFORE loading URL, so Chromium compositor is active
  if (currentViewMode === "MULTI") {
    if (activate) activeTabId = tabId;
    applyNativeViewPresentation();
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  } else if (activate) {
    showTab(tabId, cleanBounds);
  } else {
    try {
      if (cleanBounds) {
        view.setBounds({ x: -10000, y: -10000, width: cleanBounds.width, height: cleanBounds.height });
      }
      if (typeof (view as any).setVisible === 'function') {
        (view as any).setVisible(false);
      }
    } catch {}
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  }
  view.webContents.loadURL(validatedUrl).catch(() => {});
  store.setLastOpened(account.id);
  mainWindow.webContents.send("db:changed");
  return { tabId, partition, state };
}

/**
 * Phase P lazy restore: metadata-only tab reusing the sleeping-tab system.
 * No WebContents is created here; materialization happens on first click
 * through the existing showTab -> wakeTab pipeline. Same entitlement gates
 * as createTab (locked accounts blocked, one entry per account).
 */
function createSleepingTab(account: any, group: any, savedUrl?: string, savedTitle?: string, requestedTabId?: string) {
  if (!mainWindow) throw new Error("Main window not ready");
  validateProfileId(account.profileId);

  const entitlement = apiClient.getEffectiveEntitlement();
  const resourceState = store.getResourceEntitlementState(entitlement.limits);
  if (resourceState.lockedAccountIds.has(account.id)) {
    throw new Error("ENTITLEMENT_LIMIT_REACHED: Account is locked. Upgrade to PRO to use this account.");
  }
  if (!allowsMultipleTabsPerAccount(entitlement)) {
    for (const [, t] of tabs.entries()) {
      if (t.state.accountId === account.id) {
        return { tabId: t.state.id, switched: false, sleeping: true, partition: partitionFor(account.profileId) };
      }
    }
  }

  let tabUrl: string;
  try {
    tabUrl = savedUrl && savedUrl !== "about:blank" ? validateUrl(savedUrl) : validateUrl(group.url);
  } catch {
    tabUrl = validateUrl(group.url);
  }
  const tabId = (requestedTabId && typeof requestedTabId === "string" && requestedTabId.startsWith("tab_") && !tabs.has(requestedTabId)) ? requestedTabId : ("tab_" + uid());
  const state: TabState = {
    id: tabId,
    accountId: account.id,
    profileId: account.profileId,
    groupId: account.groupId,
    url: tabUrl,
    title: (typeof savedTitle === "string" && savedTitle.trim()) ? savedTitle.slice(0, 120) : account.name,
    favicon: "",
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    zoomPercent: 100,
    lastActiveAt: Date.now(),
    isSleeping: true,
  };
  tabs.set(tabId, { view: null, state });
  if (!multiViewOrder.includes(tabId)) {
    multiViewOrder.push(tabId);
    store.setMultiViewOrder(multiViewOrder);
  }
  mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  return { tabId, sleeping: true, partition: partitionFor(account.profileId) };
}

function wireTabEvents(tabId: string, view: any, state: TabState, account: any, group: any, partition: string, cleanBounds?: any) {
  const wc=view.webContents;
  void wc.setVisualZoomLevelLimits(Math.log(0.5)/Math.log(1.2),Math.log(2)/Math.log(1.2)).catch(()=>undefined);
  wc.on("zoom-changed",(event:any,direction:"in"|"out")=>{
    event.preventDefault();
    if(activeTabId!==tabId) return;
    setActiveWebsiteZoom(direction);
  });
  wc.on("before-input-event",(event:any,input:any)=>{
    if(activeTabId!==tabId || input.type!=="keyDown") return;
    const command=Boolean(input.control || input.meta);
    const key=String(input.key||"").toLowerCase();
    // Phase O: standard navigation shortcuts (website-focused context).
    // Alt+Left/Right reuse the toolbar Back/Forward path (history-guarded).
    if(input.alt && !command && (key==="arrowleft" || key==="arrowright")){
      event.preventDefault();
      try{
        const hist=wc.navigationHistory;
        if(key==="arrowleft" && hist.canGoBack()) wc.goBack();
        else if(key==="arrowright" && hist.canGoForward()) wc.goForward();
      }catch{}
      return;
    }
    // Phase O: Ctrl+Shift+R safe hard reload (cache bypass only — sessions,
    // cookies, storage, and partitions are never touched).
    if(command && input.shift && key==="r"){
      event.preventDefault();
      try{ wc.reloadIgnoringCache(); }catch{}
      return;
    }
    if(command && key==="f"){
      event.preventDefault();
      mainWindow?.webContents.send("browser:command",{command:"find",tabId});
    } else if(command && key==="p"){
      event.preventDefault();
      void printActiveWebsite();
    } else if(key==="f5" || (command && key==="r")){
      event.preventDefault();
      const defaultBounds = lastSingleBounds || getDefaultBounds();
      showTab(tabId, defaultBounds);
      const curUrl = wc.getURL();
      const targetUrl = state.url || curUrl;
      if (!curUrl || curUrl === "about:blank" || curUrl === "") {
        if (targetUrl) wc.loadURL(targetUrl).catch(() => {});
      } else {
        wc.reloadIgnoringCache();
      }
      if(typeof wc.invalidate === 'function') {
        try { wc.invalidate(); } catch {}
      }
      try { wc.focus(); } catch {}
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('tabs:updated', getTabsForRenderer());
      }
    } else if(key==="f11"){
      event.preventDefault();
      toggleFullScreenMode();
    } else if(key==="escape"){
      if(mainWindow && !mainWindow.isDestroyed() && mainWindow.isFullScreen()){
        event.preventDefault();
        toggleFullScreenMode(false);
      } else if(state.isLoading && !wc.isDestroyed()){
        // Phase O: Escape stops an in-flight page load (browser behavior).
        // Fullscreen/focus exit above is untouched; exit-focus is preserved
        // for the non-loading case (focusMode mirrors fullscreen state).
        event.preventDefault();
        try{ wc.stop(); }catch{}
        if(mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('tabs:updated', getTabsForRenderer());
      } else {
        mainWindow?.webContents.send("browser:command",{command:"exit-focus",tabId});
      }
    } else if(command && (key === "=" || key === "+" || input.code === "NumpadAdd")){
      event.preventDefault();
      setActiveWebsiteZoom("in");
    } else if(command && (key === "-" || key === "_" || input.code === "NumpadSubtract")){
      event.preventDefault();
      setActiveWebsiteZoom("out");
    } else if(command && (key === "0" || input.code === "Numpad0")){
      event.preventDefault();
      setActiveWebsiteZoom("reset");
    }
  });
  wc.on("found-in-page",(_event:any,result:any)=>{
    if(activeTabId===tabId) mainWindow?.webContents.send("browser:find-result",{tabId,...result});
  });
  let updateStateTimer: any = null;
  const updateState = (immediate = false) => {
    if(wc.isDestroyed()) return;
    const run = () => {
      if(wc.isDestroyed()) return;
      try{
        state.url=wc.getURL();
        state.title=wc.getTitle() || account.name;
        state.canGoBack=wc.navigationHistory.canGoBack();
        state.canGoForward=wc.navigationHistory.canGoForward();
      }catch{}
      if(mainWindow && !mainWindow.isDestroyed()){
        mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
        if(activeTabId===tabId) mainWindow.webContents.send("browser:state", { url: state.url, title: state.title, canGoBack: state.canGoBack, canGoForward: state.canGoForward });
      }
    };

    if(immediate){
      if(updateStateTimer) clearTimeout(updateStateTimer);
      run();
    } else {
      if(updateStateTimer) clearTimeout(updateStateTimer);
      updateStateTimer = setTimeout(run, 60);
    }
  };

  wc.on("destroyed", ()=>{
    if(updateStateTimer) clearTimeout(updateStateTimer);
    logTab(`wc destroyed ${tabId}`);
    if(tabs.has(tabId)){
      const entry = tabs.get(tabId);
      // If the tab was hibernated, do not delete the tab state
      if (entry?.state?.isSleeping) return;

      tabs.delete(tabId);
      if(activeTabId===tabId){
        activeTabId=null;
        const next=Array.from(tabs.keys()).pop();
        if(next) showTab(next);
        else if(mainWindow && !mainWindow.isDestroyed()){
          mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
          mainWindow.webContents.send("tabs:active", null);
          mainWindow.webContents.send("browser:state", null);
        }
      } else if(mainWindow && !mainWindow.isDestroyed()){
        mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
      }
    }
  });
  wc.on("render-process-gone", (_e:any, details:any)=>{
    logTab(`render-process-gone ${tabId}`, details);
    // Only handle actual crashes (not clean exits from tab close)
    if (details?.reason === 'clean-exit') return;
    const entry = tabs.get(tabId);
    if (entry?.state?.isSleeping) return;

    // Mark tab as crashed so renderer can show a reload prompt
    (state as any).isCrashed = true;
    state.isLoading = false;
    try { recordMainDiagnosticError({ code: "CRASH", processContext: "renderer", featureContext: "browser", error: `render-process-gone ${details?.reason || "unknown"}` }); } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tabs:crashed', { tabId, reason: details?.reason, exitCode: details?.exitCode });
      mainWindow.webContents.send('tabs:updated', getTabsForRenderer());
    }
  });
  const ensureRepaint = () => {
    if (wc.isDestroyed()) return;
    if (isAppOverlayLocked()) return;
    if (activeTabId === tabId && mainWindow && !mainWindow.isDestroyed()) {
      try {
        const b = view.getBounds();
        if (b && b.width > 0 && b.height > 0) {
          view.setBounds(b);
        }
        if (typeof (view as any).setVisible === 'function') {
          (view as any).setVisible(true);
        }
        if (typeof wc.invalidate === 'function') {
          wc.invalidate();
        }
      } catch {}
    }
  };

  wc.on("did-start-loading", ()=>{ logTab(`did-start-loading ${tabId} ${wc.isDestroyed() ? '' : wc.getURL()}`); state.isLoading=true; if(mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("tabs:updated", getTabsForRenderer()); });
  wc.on("did-stop-loading", ()=>{ logTab(`did-stop-loading ${tabId} ${wc.isDestroyed() ? '' : wc.getURL()}`); state.isLoading=false; updateState(true); ensureRepaint(); });
  wc.on("did-navigate", ()=>{ logTab(`did-navigate ${tabId} ${wc.isDestroyed() ? '' : wc.getURL()}`); updateState(true); });
  wc.on("did-navigate-in-page", ()=>{ logTab(`did-navigate-in-page ${tabId}`); updateState(); });
  wc.on("dom-ready", ()=>{ ensureRepaint(); });
  wc.on("did-finish-load", ()=>{ logTab(`did-finish-load ${tabId} title=${wc.isDestroyed() ? '' : wc.getTitle().slice(0,50)}`); updateState(true); ensureRepaint(); });
  wc.on("page-title-updated", (_e:any,title:string)=>{ state.title=title; updateState(); });
  wc.on("page-favicon-updated", (_e:any,favicons:string[])=>{ if(favicons[0]) state.favicon=favicons[0]; updateState(); });
  wc.on("did-fail-load", (_e:any,code:number, desc:string, url:string)=>{ logTab(`did-fail-load ${tabId} code=${code} desc=${desc} url=${url}`); state.isLoading=false; updateState(true); });

  // Handle popups (OAuth, QR barcode login, dialogs) as native child windows to preserve window.opener
  const tabPreloadPath = path.join(__dirname, "tabPreload.cjs");
  wc.setWindowOpenHandler((details:any)=>{
    const { url, features, disposition } = details;
    let targetUrl = url;
    try{
      if(url && url !== "about:blank") targetUrl = validateUrl(url);
    }catch(e:any){
      console.warn("[popup] invalid url blocked:", url, e?.message);
      return { action:"deny" };
    }

    const isPopup = disposition === "new-window" || 
                    (features && (features.includes("width=") || features.includes("height=") || features.includes("popup="))) ||
                    /login|auth|oauth|passport|signin|signup|accounts\.google/i.test(targetUrl);

    if(isPopup){
      let width = 600;
      let height = 720;
      if(features){
        const wMatch = features.match(/width=(\d+)/);
        const hMatch = features.match(/height=(\d+)/);
        if(wMatch && parseInt(wMatch[1], 10) >= 320) width = Math.min(parseInt(wMatch[1], 10), 1000);
        if(hMatch && parseInt(hMatch[1], 10) >= 400) height = Math.min(parseInt(hMatch[1], 10), 900);
      }

      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          modal: false,
          width,
          height,
          minWidth: 360,
          minHeight: 400,
          resizable: true,
          minimizable: true,
          maximizable: true,
          fullscreen: false,
          fullscreenable: true,
          center: true,
          backgroundColor: "#0F0E0D",
          autoHideMenuBar: true,
          webPreferences: {
            partition, // exactly same partition so all session & cookies are shared!
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            webviewTag: false,
            allowRunningInsecureContent: false,
            preload: tabPreloadPath,
            backgroundThrottling: true,
            spellcheck: false,
          }
        }
      };
    }

    // Normal link (e.g. target="_blank" without popup features): open as a new tab in workspace
    setTimeout(()=>{
      try{
        if(mainWindow && !mainWindow.isDestroyed()){
          createTab(account, { ...group, url: targetUrl }, cleanBounds, targetUrl);
        }
      }catch(e:any){
        console.warn("[tab:open] failed to create tab:", e?.message);
      }
    }, 10);

    return { action:"deny" };
  });

  wc.on("did-create-window", (popupWin:BrowserWindow)=>{
    try{
      popupWin.setMenuBarVisibility(false);
      popupWin.setFullScreen(false);
      popupWin.center();
      popupWin.webContents.on("will-navigate", (event:any, navUrl:string)=>{
        if(navUrl === "about:blank" || navUrl.startsWith("blob:") || navUrl.startsWith("data:")) return;
        try{ validateUrl(navUrl); }catch{ event.preventDefault(); return; }
        if(/^(file|javascript|vbscript):/i.test(navUrl)) event.preventDefault();
      });
      popupWin.webContents.setWindowOpenHandler((subDetails:any)=>{
        try{
          const v = subDetails.url === "about:blank" ? "about:blank" : validateUrl(subDetails.url);
          return {
            action: "allow",
            overrideBrowserWindowOptions: {
              width: 600,
              height: 720,
              minWidth: 360,
              minHeight: 400,
              resizable: true,
              minimizable: true,
              maximizable: true,
              fullscreen: false,
              center: true,
              icon: getAppIcon(),
              backgroundColor: "#0F0E0D",
              autoHideMenuBar: true,
              webPreferences: {
                partition,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
                backgroundThrottling: true,
                spellcheck: false,
              }
            }
          };
        }catch{
          return { action:"deny" };
        }
      });
    }catch{}
  });

  wc.on("will-navigate", (event:any, url:string)=>{
    if(url === "about:blank" || url.startsWith("blob:") || url.startsWith("data:")) return;
    try{ validateUrl(url); }catch{ event.preventDefault(); return; }
    if(/^(file|javascript|vbscript):/i.test(url)) event.preventDefault();
  });

  // Suppress unsolicited conditional WebAuthn mediation that triggers Windows Security dialog.
  wc.on("dom-ready", () => {
    if (wc.isDestroyed()) return;
    wc.executeJavaScript(`(function(){
      if (window.__amConditionalWebAuthnPatched) return;
      window.__amConditionalWebAuthnPatched = true;
      if (!navigator.credentials || typeof navigator.credentials.get !== 'function') return;
      var _orig = navigator.credentials.get.bind(navigator.credentials);
      navigator.credentials.get = function(options) {
        if (options && options.mediation === 'conditional') {
          return Promise.reject(new DOMException(
            'The operation either timed out or was not allowed.',
            'NotAllowedError'
          ));
        }
        return _orig(options);
      };
    })();`).catch(function(){});
  });

  // Phase N: native browser context menu (productivity). Chromium-level event —
  // works regardless of website contextmenu prevention; no DOM injection, no
  // website cooperation needed. Exposes no cookies, tokens, paths, or secrets.
  wc.on("context-menu", (_e:any, params:any)=>{
    try{
      if(!mainWindow || mainWindow.isDestroyed() || wc.isDestroyed()) return;
      const entry = tabs.get(tabId);
      if(!entry || !entry.view || entry.view.webContents?.isDestroyed()) return;
      const targetWc = entry.view.webContents;
      const onlyHttp = (u:any)=> typeof u === "string" && /^https?:/i.test(u);
      const hasLink = onlyHttp(params.linkURL);
      const hasImage = params.hasImageContents === true && onlyHttp(params.srcURL);
      const hasSelection = typeof params.selectionText === "string" && params.selectionText.length > 0;
      const flags = params.editFlags || {};
      const items:any[] = [];
      const safe = (fn:()=>void)=>()=>{ try{ fn(); }catch(e:any){ console.warn("[context-menu] action failed:", e?.message); } };
      if(!hasLink && !hasImage && !hasSelection && !params.isEditable){
        // Ordinary page background/content.
        items.push({ label:"Back", enabled: Boolean(state.canGoBack), click: safe(()=> targetWc.goBack()) });
        items.push({ label:"Forward", enabled: Boolean(state.canGoForward), click: safe(()=> targetWc.goForward()) });
        items.push({ label:"Reload", click: safe(()=> targetWc.reload()) });
        // Inspect follows existing product policy (DevTools only in dev).
        if(isDev) items.push({ label:"Inspect", click: safe(()=> targetWc.inspectElement(params.x || 0, params.y || 0)) });
      } else {
        if(hasLink){
          const linkUrl = String(params.linkURL);
          items.push({ label:"Open Link in New Tab", click:()=>{ void openLinkInSameAccount(tabId, linkUrl); } });
          items.push({ label:"Copy Link Address", click: safe(()=> clipboard.writeText(linkUrl)) });
          items.push({ label:"Open Link Externally", click: safe(()=> shell.openExternal(validateUrl(linkUrl))) });
        }
        if(hasImage){
          const srcUrl = String(params.srcURL);
          items.push({ label:"Open Image in New Tab", click:()=>{ void openLinkInSameAccount(tabId, srcUrl); } });
          // Reuses the established will-download Save As pipeline (native dialog, safe names).
          items.push({ label:"Save Image As...", click: safe(()=> targetWc.downloadURL(srcUrl)) });
          items.push({ label:"Copy Image Address", click: safe(()=> clipboard.writeText(srcUrl)) });
          items.push({ label:"Copy Image", click: safe(()=> targetWc.copyImageAt(params.x || 0, params.y || 0)) });
        }
        if(hasSelection && !params.isEditable){
          items.push({ label:"Copy", click: safe(()=> clipboard.writeText(String(params.selectionText))) });
          items.push({ label:"Select All", click: safe(()=> targetWc.selectAll()) });
        }
        if(params.isEditable){
          if(flags.canUndo) items.push({ label:"Undo", click: safe(()=> targetWc.undo()) });
          if(flags.canRedo) items.push({ label:"Redo", click: safe(()=> targetWc.redo()) });
          if(flags.canCut) items.push({ label:"Cut", click: safe(()=> targetWc.cut()) });
          if(flags.canCopy) items.push({ label:"Copy", click: safe(()=> targetWc.copy()) });
          if(flags.canPaste) items.push({ label:"Paste", click: safe(()=> targetWc.paste()) });
          if(flags.canSelectAll) items.push({ label:"Select All", click: safe(()=> targetWc.selectAll()) });
        }
      }
      if(items.length === 0) return;
      Menu.buildFromTemplate(items).popup();
    }catch{}
  });
}
function closeTab(tabId:string){
  const entry=tabs.get(tabId);
  if(!entry) return { success:false };

  // Close extension popup when the account tab goes away (restored for v1.4.0)
  if(activeTabId===tabId){
    extensionPopupHost.closePopup();
  }

  // Multi View cleanup: remove from runtime order, bounds, and pre-multi tracking
  multiViewOrder = multiViewOrder.filter(id => id !== tabId);
  store.setMultiViewOrder(multiViewOrder);
  multiPaneBounds.delete(tabId);
  preMultiLiveTabIds.delete(tabId);

  // 1. Immediately mute, stop, and destroy the WebContents so sound & video STOP immediately
  if(entry.view && !entry.view.webContents?.isDestroyed()){
    const wc = entry.view.webContents;
    try {
      wc.setAudioMuted(true);
    } catch {}
    try {
      wc.stop();
    } catch {}
    if(mainWindow && !mainWindow.isDestroyed()){
      try{ 
        if(mainWindow.contentView.children.includes(entry.view)){
          mainWindow.contentView.removeChildView(entry.view); 
        }
      }catch{}
    }
    try {
      wc.loadURL("about:blank").catch(() => {});
    } catch {}
    try {
      if (typeof wc.close === "function") {
        wc.close();
      } else if (typeof (wc as any).destroy === "function") {
        (wc as any).destroy();
      }
    } catch {}
  }

  tabs.delete(tabId);

  if(currentViewMode === "MULTI"){
    if(activeTabId === tabId){
      activeTabId = multiViewOrder.length > 0 ? multiViewOrder[multiViewOrder.length - 1] : (Array.from(tabs.keys()).pop() || null);
    }
    applyNativeViewPresentation();
    if(mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
      if(activeTabId) {
        mainWindow.webContents.send("tabs:active", getActiveTab());
        const newActive = tabs.get(activeTabId);
        if (newActive) {
          const s = newActive.state;
          mainWindow.webContents.send("browser:state", { url: s.url, title: s.title, canGoBack: s.canGoBack, canGoForward: s.canGoForward });
        }
      } else {
        mainWindow.webContents.send("tabs:active", null);
        mainWindow.webContents.send("browser:state", null);
      }
    }
    return { success:true };
  }

  if(activeTabId===tabId){
    activeTabId=null;
    // activate next tab if any
    const next=Array.from(tabs.keys()).pop();
    if(next) showTab(next);
    else if(mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
      mainWindow.webContents.send("tabs:active", null);
      mainWindow.webContents.send("browser:state", null);
    }
  } else if(mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  }
  return { success:true };
}
function closeOthers(keepId:string){
  const toClose=Array.from(tabs.keys()).filter(id=>id!==keepId);
  for(const id of toClose) closeTab(id);
  if(tabs.has(keepId)) showTab(keepId);
  return { success:true };
}
function duplicateTab(tabId:string, bounds?:any){
  const entry=tabs.get(tabId);
  if(!entry) throw new Error("Tab not found");

  // FREE keeps one live tab per account; PRO allows unlimited tabs per account.
  const entitlement = apiClient.getEffectiveEntitlement();
  if (!allowsMultipleTabsPerAccount(entitlement)) {
    throw new Error("ENTITLEMENT_LIMIT_REACHED: Free plan allows only 1 tab per account. Upgrade to PRO for unlimited tabs.");
  }

  // find account and group
  const accounts=store.getAccounts();
  const acc=accounts.find(a=>a.id===entry.state.accountId);
  if(!acc) throw new Error("Account not found");
  const groups=store.getGroups();
  const grp=groups.find(g=>g.id===acc.groupId);
  if(!grp) throw new Error("Group not found");
  return createTab(acc, grp, bounds, entry.state.url);
}

// Phase N: context-menu "Open in New Tab" — same pipeline as normal tabs:
// same account/group/partition, entitlement-enforced by createTab (FREE falls
// back to the existing tab instead of bypassing limits). Unsafe protocols
// never reach tab creation (validateUrl inside createTab rejects them).
function openLinkInSameAccount(tabId:string, url:string){
  const entry=tabs.get(tabId);
  if(!entry) return;
  let targetUrl:string;
  try{ targetUrl=validateUrl(url); }catch(e:any){ console.warn("[context-menu] unsafe URL blocked"); return; }
  const accounts=store.getAccounts();
  const acc=accounts.find(a=>a.id===entry.state.accountId);
  if(!acc) return;
  const groups=store.getGroups();
  const grp=groups.find(g=>g.id===entry.state.groupId);
  if(!grp) return;
  try{
    createTab(acc, grp, undefined, targetUrl);
  }catch(e:any){
    console.warn("[context-menu] open in new tab failed:", e?.message);
  }
}

// Legacy single-view helpers for backward compat (used by old App)
let legacyActiveView:any=null;
let legacyActiveAccount:any=null;
function createAccountWindow(account:any, groupUrl:string){
  validateProfileId(account.profileId);
  const validatedUrl=validateUrl(groupUrl);
  profileManager.ensureProfileDir(account.profileId);
  const partition=partitionFor(account.profileId);
  setupProfileSession(partition);
  let win=accountWindows.get(account.profileId);
  if(win && !win.isDestroyed()){ win.focus(); return win; }
  let w=new BrowserWindow({ width:1280, height:800, backgroundColor:"#0F0E0D", title: account.name+" - Isolated", icon: getAppIcon(), webPreferences:{ partition, contextIsolation:true, nodeIntegration:false, sandbox:true, webviewTag:false, allowRunningInsecureContent:false }, show:false });
  w.webContents.on("did-finish-load", ()=>{ if(!w!.isDestroyed()) w!.show(); });
  w.webContents.setWindowOpenHandler((details:any)=>{
    const { url, features } = details;
    let targetUrl = url;
    try{ if(url && url !== "about:blank") targetUrl = validateUrl(url); }catch{ return { action: "deny" }; }
    let width = 900;
    let height = 720;
    if(features){
      const wMatch = features.match(/width=(\d+)/);
      const hMatch = features.match(/height=(\d+)/);
      if(wMatch && parseInt(wMatch[1], 10) >= 300) width = parseInt(wMatch[1], 10);
      if(hMatch && parseInt(hMatch[1], 10) >= 300) height = parseInt(hMatch[1], 10);
    }
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        parent: w,
        width,
        height,
        minWidth: 400,
        minHeight: 400,
        icon: getAppIcon(),
        backgroundColor: "#0F0E0D",
        autoHideMenuBar: true,
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
          webviewTag: false,
          allowRunningInsecureContent: false,
        }
      }
    };
  });
  w.webContents.on("will-navigate", (event, url)=>{
    if(url === "about:blank" || url.startsWith("blob:") || url.startsWith("data:")) return;
    try{ validateUrl(url); }catch{ event.preventDefault(); return; }
    if(/^(file|javascript|vbscript):/i.test(url)) event.preventDefault();
  });
  w.loadURL(validatedUrl);
  w.on("closed", ()=> accountWindows.delete(account.profileId));
  accountWindows.set(account.profileId,w);
  store.setLastOpened(account.id);
  mainWindow?.webContents.send("db:changed");
  return w;
}
function getLegacyState(){
  if(!legacyActiveView) return null;
  const wc=legacyActiveView.webContents;
  return { url: wc.getURL(), title: wc.getTitle(), canGoBack: wc.navigationHistory.canGoBack(), canGoForward: wc.navigationHistory.canGoForward() };
}
// IPC: DB
ipcMain.handle("db:getGroups", ()=> store.getGroups());
ipcMain.handle("db:getAccounts", ()=> store.getAccounts());
ipcMain.handle("db:getAccountsByGroup", (_e:any,gid:string)=> { validateId(gid); return store.getAccountsByGroup(gid); });
ipcMain.handle("db:addGroup", (_e:any,g:any)=>{
  validateGroupName(g.name);
  const url=validateUrl(g.url);
  if(!g.id) throw new Error("Missing Group ID");
  validateId(g.id);

  // Phase 10 Entitlement Check
  const entitlement = apiClient.getEffectiveEntitlement();
  if (entitlement.limits?.groups !== null && entitlement.limits?.groups !== undefined) {
    const currentGroups = store.getGroups();
    if (currentGroups.length >= entitlement.limits.groups) {
      throw new Error("ENTITLEMENT_LIMIT_REACHED: Group limit reached.");
    }
  }

  return store.addGroup({...g, url});
});
ipcMain.handle("db:updateGroup", (_e:any,id:string,patch:any)=>{
  validateId(id);
  if(patch.name) validateGroupName(patch.name);
  if(patch.url) patch.url=validateUrl(patch.url);
  if(patch.id && patch.id !== id) throw new Error("ID mismatch");
  // whitelist patch keys
  const allowed = new Set(["name","url","website_url","icon","description","sort_order"]);
  for(const k of Object.keys(patch)) if(!allowed.has(k)) throw new Error("Invalid patch key: "+k);
  return store.updateGroup(id,patch);
});
ipcMain.handle("db:reorderGroups", (_e:any,ids:string[])=> {
  if(!Array.isArray(ids) || ids.length===0) throw new Error("Invalid ids");
  if(ids.length>100) throw new Error("Too many groups");
  for(const id of ids) validateId(id);
  if(new Set(ids).size !== ids.length) throw new Error("Duplicate ids");
  return store.reorderGroups(ids);
});
ipcMain.handle("db:deleteGroup", async (_e:any,id:string)=>{
  validateId(id);
  const accts=store.getAccountsByGroup(id);
  for(const a of accts){ const w=accountWindows.get(a.profileId); if(w && !w.isDestroyed()) w.close(); }
  // close tabs belonging to group
  for(const [tid, t] of Array.from(tabs.entries())) if(t.state.groupId===id) closeTab(tid);
  store.deleteGroup(id);
  return { success:true };
});
ipcMain.handle("db:addAccount", (_e:any,a:any)=>{
  if(!a || typeof a !== "object") throw new Error("Invalid account");
  if(!a.id) throw new Error("Missing account ID");
  validateId(a.id);
  if(!a.groupId) throw new Error("Missing groupId");
  validateId(a.groupId);
  if(String(a.name||"").trim()) validateAccountName(a.name);
  validateProfileId(a.profileId);
  ensureUniqueProfileId(store.getAccounts(), a.profileId);

  // Phase 10 Entitlement Check
  const entitlement = apiClient.getEffectiveEntitlement();
  const accountLimit = entitlement.limits?.accounts;
  if (accountLimit !== null && accountLimit !== undefined) {
    const currentAccounts = store.getAccounts();
    if (currentAccounts.length >= accountLimit) {
      throw new Error("ENTITLEMENT_LIMIT_REACHED: Account limit reached.");
    }
  }

  profileManager.ensureProfileDir(a.profileId);
  return store.addAccount(a);
});
ipcMain.handle("db:updateAccount", async (_e:any,id:string,patch:any)=>{
  validateId(id);
  if(patch.name) validateAccountName(patch.name);
  if(patch.profileId) {
    validateProfileId(patch.profileId);
    ensureUniqueProfileId(store.getAccounts(), patch.profileId, id);
  }
  if(patch.id && patch.id !== id) throw new Error("ID mismatch");
  if(patch.groupId) validateId(patch.groupId);
  const allowed = new Set(["name","groupId","group_id","profileId","profile_id","profile_path","notes","icon","status","lastAccessedAt","lastOpenedAt","proxyConfig"]);
  for(const k of Object.keys(patch)) if(!allowed.has(k)) throw new Error("Invalid patch key: "+k);
  const updated = store.updateAccount(id,patch);
  if (patch.proxyConfig && updated.profileId) {
    try {
      const partition = partitionFor(updated.profileId);
      const ses = session.fromPartition(partition);
      await proxyService.applyProxyToSession(ses, patch.proxyConfig, partition);
    } catch (err: any) {
      console.warn(`[proxy] Error live-updating proxy for "${updated.profileId}":`, err?.message);
    }
  }
  return updated;
});
ipcMain.handle("db:deleteAccount", async (_e:any,id:string)=>{
  validateId(id);
  const acct=store.getAccounts().find(x=>x.id===id);
  if(acct){
    const w=accountWindows.get(acct.profileId); if(w && !w.isDestroyed()) w.close();
    for(const [tid,t] of Array.from(tabs.entries())) if(t.state.accountId===id) closeTab(tid);
  }
  store.deleteAccount(id);
  studioAuthAuthority.invalidateAccount(id);
  return {success:true};
});
ipcMain.handle("db:export", ()=> store.exportDB());
ipcMain.handle("db:import", (_e:any,data:any)=>{
  for(const g of data.groups){ validateGroupName(g.name); validateUrl(g.url||g.website_url); }
  for(const a of data.accounts){ validateAccountName(a.name); validateProfileId(a.profileId||a.profile_id); }
  return store.importDB(data);
});

ipcMain.handle("db:path", ()=> store.getPath());
ipcMain.handle("db:profilePath", (_e:any,pid:string)=> { validateProfileId(pid); return store.getProfilePath(pid); });
ipcMain.handle("db:validateProfileIsolation", ()=> store.validateProfileIsolation());
ipcMain.handle("db:getProfileConflicts", ()=> store.getProfileConflicts());

// Extensions (Phase 12.2, restored for v1.4.0 — Extension management is FREE for all users)
ipcMain.handle("extensions:list", () => extensionRegistry.list());
ipcMain.handle("extensions:inspectFolder", (_e: any, folderPath: string) => {
  return extensionService.inspectFolder(folderPath);
});
ipcMain.handle("extensions:confirmInstall", (_e: any, stagingId: string, globalConfirmed: boolean) => {
  return extensionService.confirmInstall(stagingId, globalConfirmed);
});
ipcMain.handle("extensions:toggleEnable", async (_e: any, installId: string, enabled: boolean) => {
  if (enabled) {
    return await extensionService.enableExtension(installId);
  } else {
    return await extensionService.disableExtension(installId);
  }
});
ipcMain.handle("extensions:remove", async (_e: any, installId: string) => {
  return await extensionService.removeExtension(installId);
});
ipcMain.handle("extensions:updateManual", async (_e: any, installId: string, folderPath: string, allowDowngrade?: boolean) => {
  return await extensionService.manualUpdateExtension(installId, folderPath, allowDowngrade);
});
ipcMain.handle("extensions:openPopup", async (_e: any, installId: string, anchorBounds?: any) => {
  const record = extensionRegistry.get(installId);
  if (!record) throw new Error("Extension not found");
  if (!record.action?.defaultPopup) throw new Error("Extension does not declare a default_popup");

  const activeTab = getActiveTab();
  if (!activeTab || !activeTab.profileId) {
    throw new Error("No active account tab found to anchor extension popup");
  }

  // If extension is not yet loaded into active session, provision now
  if (!record.extensionId) {
    const partition = partitionFor(activeTab.profileId);
    const ses = session.fromPartition(partition);
    await extensionService.provisionSession(ses, activeTab.profileId);
    const updated = extensionRegistry.get(installId);
    if (updated?.extensionId) {
      record.extensionId = updated.extensionId;
    }
  }

  if (!record.extensionId) {
    throw new Error("Extension could not be loaded into active session");
  }

  extensionPopupHost.openPopup({
    extensionId: record.extensionId,
    popupPath: record.action.defaultPopup,
    activeProfileId: activeTab.profileId,
    anchorBounds,
    parentWindow: mainWindow || undefined,
  });
  return { success: true };
});
ipcMain.handle("extensions:closePopup", async () => {
  extensionPopupHost.closePopup();
  return { success: true };
});
ipcMain.handle("extensions:selectFolder", async () => {
  if (!mainWindow) throw new Error("No window");
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "Select Unpacked Extension Directory",
    properties: ["openDirectory"],
  });
  if (canceled || !filePaths[0]) return { canceled: true };
  return { canceled: false, folderPath: filePaths[0] };
});

// Extension Cookies Bridge IPC handlers (bridges popup chrome.cookies to active partition session.cookies)
ipcMain.handle("extensions:cookies:get", async (event: any, details: any) => {
  try {
    const callerUrl = event.sender.getURL();
    if (!callerUrl.startsWith("chrome-extension://")) {
      throw new Error("Unauthorized cookie access: caller is not an extension page");
    }
    const filter: any = {};
    if (details && typeof details === "object") {
      if (typeof details.url === "string" && details.url.trim()) filter.url = details.url.trim();
      if (typeof details.name === "string") filter.name = details.name;
      if (typeof details.domain === "string") filter.domain = details.domain;
      if (typeof details.path === "string") filter.path = details.path;
    }
    const cookies = await event.sender.session.cookies.get(filter);
    const cookie = cookies && cookies.length > 0 ? cookies[0] : null;
    return cookie ? { ...cookie, storeId: details?.storeId || "0" } : null;
  } catch (err: any) {
    console.warn("[IPC:extensions:cookies:get] error:", err?.message);
    return null;
  }
});

ipcMain.handle("extensions:cookies:getAll", async (event: any, details: any) => {
  try {
    const callerUrl = event.sender.getURL();
    if (!callerUrl.startsWith("chrome-extension://")) {
      throw new Error("Unauthorized cookie access: caller is not an extension page");
    }
    const filter: any = {};
    if (details && typeof details === "object") {
      if (typeof details.url === "string" && details.url.trim()) filter.url = details.url.trim();
      if (typeof details.name === "string") filter.name = details.name;
      if (typeof details.domain === "string") filter.domain = details.domain;
      if (typeof details.path === "string") filter.path = details.path;
      if (typeof details.secure === "boolean") filter.secure = details.secure;
      if (typeof details.session === "boolean") filter.session = details.session;
    }
    const cookies = await event.sender.session.cookies.get(filter);
    const storeId = details?.storeId || "0";
    return (cookies || []).map((c: any) => ({ ...c, storeId }));
  } catch (err: any) {
    console.warn("[IPC:extensions:cookies:getAll] error:", err?.message);
    return [];
  }
});

ipcMain.handle("extensions:cookies:set", async (event: any, details: any) => {
  try {
    const callerUrl = event.sender.getURL();
    if (!callerUrl.startsWith("chrome-extension://")) {
      throw new Error("Unauthorized cookie access: caller is not an extension page");
    }
    if (!details || typeof details !== "object" || !details.url) {
      throw new Error("Invalid cookie details: 'url' is required");
    }
    const { storeId, ...cookieData } = details;
    await event.sender.session.cookies.set(cookieData);
    const cookies = await event.sender.session.cookies.get({
      url: details.url,
      name: details.name,
    });
    const saved = cookies && cookies.length > 0 ? cookies[0] : null;
    return saved ? { ...saved, storeId: storeId || "0" } : null;
  } catch (err: any) {
    console.warn("[IPC:extensions:cookies:set] error:", err?.message);
    return null;
  }
});

ipcMain.handle("extensions:cookies:remove", async (event: any, details: any) => {
  try {
    const callerUrl = event.sender.getURL();
    if (!callerUrl.startsWith("chrome-extension://")) {
      throw new Error("Unauthorized cookie access: caller is not an extension page");
    }
    if (!details || typeof details !== "object" || !details.url || !details.name) {
      throw new Error("Invalid cookie details: 'url' and 'name' are required");
    }
    await event.sender.session.cookies.remove(details.url, details.name);
    return {
      url: details.url,
      name: details.name,
      storeId: details.storeId || "0",
    };
  } catch (err: any) {
    console.warn("[IPC:extensions:cookies:remove] error:", err?.message);
    return null;
  }
});

ipcMain.handle("extensions:cookies:getAllCookieStores", async (_event: any) => {
  return [{ id: "0", tabIds: [] }];
});



// Settings
ipcMain.handle("settings:get", ()=> loadSettings());
ipcMain.handle("settings:save", (_e:any, s:any)=> saveSettings(s));
ipcMain.handle("settings:path", ()=> getSettingsPath());
// Phase N: keep the native titlebar overlay strip in sync with the Dark/Light
// theme so it never strands a dark band inside Light Mode (gold symbols kept).
ipcMain.handle("theme:updateOverlay", (_e:any, theme:any)=>{
  try{
    if(!mainWindow || mainWindow.isDestroyed()) return { success:false };
    const light = theme === "light";
    if(process.platform === "win32" && typeof (mainWindow as any).setTitleBarOverlay === "function"){
      (mainWindow as any).setTitleBarOverlay({ color: light ? "#F3EDE2" : "#211A15", symbolColor: "#D4AF37", height: 36 });
    }
    return { success:true };
  }catch{ return { success:false }; }
});
// Storage — Phase P: storage:getSnapshot is the ONE canonical request.
// The older storage:* handlers remain as snapshot-backed compatibility wrappers.
ipcMain.handle("storage:getSnapshot", (_e:any, forceRefresh?:boolean)=> getStorageViewModel(Boolean(forceRefresh)));
ipcMain.handle("storage:info", ()=> getStorageInfo());
ipcMain.handle("storage:paths", ()=> getStoragePaths());
// Backup
ipcMain.handle("backup:export", async ()=> {
  if(!mainWindow) throw new Error("No window");
  return await exportWorkspace(mainWindow);
});
ipcMain.handle("backup:preview", async (_e:any, filePath:string)=> await importPreview(filePath));
ipcMain.handle("backup:import", async (_e:any, filePath:string, strategy:any)=> {
  if(!mainWindow) throw new Error("No window");
  return await importWorkspace(filePath, strategy, mainWindow);
});
ipcMain.handle("backup:select", async ()=>{
  const { dialog } = await import("electron");
  if(!mainWindow) throw new Error("No window");
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title:"Import Workspace",
    filters:[{name:"AI Workspace Backup", extensions:["awmbackup","json"]},{name:"All Files", extensions:["*"]}],
    properties:["openFile"]
  });
  if(canceled || !filePaths[0]) return { canceled:true };
  return { canceled:false, filePath: filePaths[0] };
});

// Storage Manager
ipcMain.handle("storage:all", ()=> getAllStorage());
ipcMain.handle("storage:check", ()=> checkProfiles());
ipcMain.handle("storage:orphans", ()=> getOrphanedProfiles());
ipcMain.handle("storage:clearCache", async (_e:any, profileId:string)=>{
  validateProfileId(profileId);
  return await clearCacheSafe(profileId);
});
ipcMain.handle("storage:clearAllCache", async ()=>{
  return await clearAllCacheSafe();
});
ipcMain.handle("storage:deleteProfile", async (_e:any, profileId:string)=>{
  validateProfileId(profileId);
  const isActive = (pid:string)=> {
    validateProfileId(pid);
    for(const [, t] of tabs) if(t.state.profileId===pid) return true;
    if(accountWindows.has(pid)){
      const w=accountWindows.get(pid);
      if(w && !w.isDestroyed()) return true;
    }
    return false;
  };
  return await deleteProfile(profileId, isActive);
});
ipcMain.handle("storage:deleteAllOrphans", async ()=>{
  const isActive = (pid:string)=> {
    validateProfileId(pid);
    for(const [, t] of tabs) if(t.state.profileId===pid) return true;
    if(accountWindows.has(pid)){
      const w=accountWindows.get(pid);
      if(w && !w.isDestroyed()) return true;
    }
    return false;
  };
  return await deleteAllOrphans(isActive);
});
ipcMain.handle("storage:openFolder", async (_e:any, profileId:string)=>{
  validateProfileId(profileId);
  return openProfileFolder(profileId);
});
ipcMain.handle("storage:account", (_e:any, account:any)=>{
  if(!account || !account.profileId) throw new Error("Invalid account");
  validateProfileId(account.profileId);
  return getAccountStorage(account);
});

// Tabs IPC
ipcMain.handle("tabs:list", ()=> getTabsForRenderer());
ipcMain.handle("tabs:active", ()=> getActiveTab());
  ipcMain.handle("tabs:create", (_e:any, account:any, group:any, bounds:any, url?:string, requestedTabId?:string)=> createTab(account, group, bounds, url, true, null, requestedTabId));
  ipcMain.handle("tabs:createSleeping", (_e:any, account:any, group:any, savedUrl?:string, savedTitle?:string, requestedTabId?:string)=> createSleepingTab(account, group, savedUrl, savedTitle, requestedTabId));
ipcMain.handle("tabs:switch", (_e:any, tabId:string, bounds:any)=> {
  if(typeof tabId !== "string" || !tabId.startsWith("tab_")) throw new Error("Invalid tabId");
  showTab(tabId, bounds); return getActiveTab();
});
ipcMain.handle("tabs:close", (_e:any, tabId:string)=> {
  if(typeof tabId !== "string" || !tabId.startsWith("tab_")) throw new Error("Invalid tabId");
  return closeTab(tabId);
});
ipcMain.handle("tabs:closeOthers", (_e:any, keepId:string)=> {
  if(typeof keepId !== "string" || !keepId.startsWith("tab_")) throw new Error("Invalid tabId");
  return closeOthers(keepId);
});
function closeTabsByPreset(presetId:string){
  // Phase H18: identity is presetId equality only — never name/color/URL/account.
  const states = Array.from(tabs.entries()).map(([tid, t]) => ({ id: tid, presetId: t.state.presetId }));
  const toClose = matchPresetTabIds(states, presetId);
  for (const tid of toClose) closeTab(tid);
  return { success:true, closedCount: toClose.length };
}
ipcMain.handle("tabs:closeByPreset", (_e:any, presetId:string)=> closeTabsByPreset(presetId));
ipcMain.handle("tabs:sleep", (_e:any, tabId:string)=> {
  if(typeof tabId !== "string" || !tabId.startsWith("tab_")) throw new Error("Invalid tabId");
  return hibernateTab(tabId);
});
ipcMain.handle("tabs:duplicate", (_e:any, tabId:string, bounds:any)=> {
  if(typeof tabId !== "string" || !tabId.startsWith("tab_")) throw new Error("Invalid tabId");
  return duplicateTab(tabId, bounds);
});
ipcMain.handle("tabs:reload", (_e:any, tabId?:string, bounds?:any)=>{
  const id = tabId || activeTabId || (tabs.size > 0 ? Array.from(tabs.keys())[0] : null);
  if(!id) return null;
  const entry = tabs.get(id);
  if(entry?.view && !entry.view.webContents?.isDestroyed()) {
    activeTabId = id;
    const clean = validateBounds(bounds);
    const effectiveBounds = clean || lastSingleBounds || getDefaultBounds();
    // Ensure tab view is attached to contentView and bounds are set properly
    showTab(id, effectiveBounds);
    // Reset crash state so UI clears the crash overlay
    if ((entry.state as any).isCrashed) {
      delete (entry.state as any).isCrashed;
      entry.state.isLoading = true;
    }
    const curUrl = entry.view.webContents.getURL();
    const targetUrl = entry.state.url || curUrl;
    if (!curUrl || curUrl === "about:blank" || curUrl === "") {
      if (targetUrl) {
        entry.view.webContents.loadURL(targetUrl).catch(() => {});
      }
    } else {
      entry.view.webContents.reloadIgnoringCache();
    }
    if (typeof entry.view.webContents.invalidate === 'function') {
      try { entry.view.webContents.invalidate(); } catch {}
    }
    try { entry.view.webContents.focus(); } catch {}
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tabs:updated', getTabsForRenderer());
      mainWindow.webContents.send('tabs:active', getActiveTab());
    }
  }
  return { success:true };
});
/**
 * PRO capability is decided by the active license only. Limit shapes and
 * feature flags are data, never a tier signal, so a FREE or signed-out install
 * can never pass a PRO gate.
 */
function isProEntitlement(entitlement: any): boolean {
  const plan = entitlement?.license?.plan;
  const status = entitlement?.license?.status;
  return Boolean(plan && plan !== "FREE" && status === "ACTIVE");
}

/** FREE keeps one live tab per account; any unlimited-accounts plan allows more. */
function allowsMultipleTabsPerAccount(entitlement: any): boolean {
  return entitlement?.limits?.accounts === null;
}

ipcMain.handle("tabs:navigate", (_e:any, tabId:string, url:string)=>{
  // Phase 13D: PRO Omnibox Navigation Enforcement
  const entitlement = apiClient.getEffectiveEntitlement();
  if (!isProEntitlement(entitlement)) {
    throw new Error("PRO_FEATURE_REQUIRED: Navigasi bebas bilah alamat (Address Bar) eksklusif untuk pengguna paket PRO.");
  }
  const entry=tabs.get(tabId||activeTabId||"");
  if(!entry || !entry.view || entry.view.webContents?.isDestroyed()) throw new Error("Tab not found");
  const v=validateUrl(url);
  // Reset crash state on new navigation
  if ((entry.state as any).isCrashed) {
    delete (entry.state as any).isCrashed;
    entry.state.isLoading = true;
  }
  entry.view.webContents.loadURL(v);
  return { success:true };
});
ipcMain.handle("tabs:updateBounds", (_e:any, bounds:any)=>{
  const clean = validateBounds(bounds);
  if(!clean) throw new Error("Invalid bounds");
  lastSingleBounds = clean;
  if(currentViewMode === "MULTI"){
    return { success:true };
  }
  if (!isBrowserSurfaceActive() || isAppOverlayLocked()) {
    return { success:true };
  }
  if(activeTabId){
    const entry=tabs.get(activeTabId);
    if(entry?.view && !entry.view.webContents?.isDestroyed()) {
      try { entry.view.setBounds(clean); } catch {}
    }
  }
  return { success:true };
});
ipcMain.handle("tabs:hideAll", ()=>{
  hideAllTabs();
  logTab("hideAllTabs called");
  return {success:true};
});
ipcMain.handle("browserSurface:setActive", (_e:any, active: boolean, bounds?: any) => {
  const current = setBrowserSurfaceActive(active === true, bounds);
  return { success: true, surfaceActive: current };
});
ipcMain.handle("browserSurface:getActive", () => {
  return { success: true, surfaceActive: isBrowserSurfaceActive() };
});
ipcMain.handle("appOverlay:set", (_e:any, locked?:boolean)=>{
  // Native overlay lock: while true, no browser WebContentsView may become
  // visible through any path (showTab/wakeTab/createTab/setVisible all honor
  // it). Unlocking restores the CURRENT active tab only; sleeping tabs stay
  // asleep. No WebContents is created, destroyed, or reloaded by the lock.
  const next = locked === true;
  setAppOverlayLock(next);
  if (!next && activeTabId && isBrowserSurfaceActive()) {
    showTab(activeTabId, lastSingleBounds || undefined);
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("tabs:updated", getTabsForRenderer());
  }
  return {success:true, locked: isAppOverlayLocked()};
});
ipcMain.handle("tabs:setVisible", (_e:any, visible:boolean, bounds?:any)=>{
  const clean = bounds ? validateBounds(bounds) : null;
  if (clean) lastSingleBounds = clean;
  if(!visible){
    hideAllTabs();
  } else if(!isBrowserSurfaceActive()){
    hideAllTabs();
    return {success:true, suppressedBySurfaceGate:true};
  } else if(isAppOverlayLocked()){
    return {success:true, suppressedByOverlayLock:true};
  } else if(currentViewMode === "MULTI"){
    applyNativeViewPresentation();
  } else if(activeTabId){
    showTab(activeTabId, bounds);
    const activeEntry = tabs.get(activeTabId);
    if (activeEntry?.view && !activeEntry.view.webContents?.isDestroyed()) {
      try {
        if (typeof activeEntry.view.webContents.invalidate === 'function') {
          activeEntry.view.webContents.invalidate();
        }
      } catch {}
    }
  }
  return {success:true};
});

ipcMain.handle("sidebar:setCollapsed", (_e:any, collapsed:boolean)=>{
  setSidebarCollapsed(collapsed);
  return { success: true, isSidebarCollapsed };
});

// Multi View IPC Handlers
ipcMain.handle("multiView:getMode", () => {
  return { mode: currentViewMode, order: [...multiViewOrder] };
});

ipcMain.handle("multiView:setMode", async (_e:any, mode: "SINGLE" | "MULTI", targetActiveTabId?: string, singleBounds?: any) => {
  if (mode !== "SINGLE" && mode !== "MULTI") throw new Error("Invalid mode: must be SINGLE or MULTI");
  const clean = singleBounds ? validateBounds(singleBounds) : undefined;
  await setPresentationMode(mode, targetActiveTabId, clean);
  return { success: true, mode: currentViewMode, order: [...multiViewOrder], activeTabId };
});

ipcMain.handle("multiView:prepareExit", () => {
  // Suppress all native browser views immediately so renderer shells can animate freely
  hideAllTabs();
  multiPaneBounds.clear();
  return { success: true };
});

ipcMain.handle("multiView:getVisibleCount", () => {
  return {
    count: getVisibleBrowserViewsCount(),
    isOverlayLocked: isAppOverlayLocked(),
    isBrowserSurfaceActive: isBrowserSurfaceActive(),
    mode: currentViewMode,
  };
});

ipcMain.handle("multiView:updateBounds", (_e:any, paneBounds: Record<string, { x: number; y: number; width: number; height: number }>) => {
  if (!paneBounds || typeof paneBounds !== "object") throw new Error("Invalid paneBounds");
  const contentBounds = mainWindow?.getContentBounds();
  const maxBounds = contentBounds ? { width: contentBounds.width, height: contentBounds.height } : undefined;
  for (const [id, rawRect] of Object.entries(paneBounds)) {
    const validated = validateNativeBounds(rawRect, maxBounds);
    if (validated) {
      multiPaneBounds.set(id, validated);
    } else {
      multiPaneBounds.delete(id);
    }
  }
  if (isBrowserSurfaceActive() && currentViewMode === "MULTI" && !multiDragHidden && !isAppOverlayLocked()) {
    applyNativeViewPresentation();
  }
  return { success: true };
});

ipcMain.handle("multiView:dragStart", () => {
  multiDragHidden = true;
  applyNativeViewPresentation();
  return { success: true };
});

ipcMain.handle("multiView:dragEnd", (_e:any, newOrder: string[], paneBounds?: Record<string, { x: number; y: number; width: number; height: number }>) => {
  if (Array.isArray(newOrder)) {
    multiViewOrder = reconcileMultiViewOrder(Array.from(tabs.keys()), newOrder);
    store.setMultiViewOrder(multiViewOrder);
  }
  if (paneBounds && typeof paneBounds === "object") {
    const contentBounds = mainWindow?.getContentBounds();
    const maxBounds = contentBounds ? { width: contentBounds.width, height: contentBounds.height } : undefined;
    for (const [id, rawRect] of Object.entries(paneBounds)) {
      const validated = validateNativeBounds(rawRect, maxBounds);
      if (validated) {
        multiPaneBounds.set(id, validated);
      } else {
        multiPaneBounds.delete(id);
      }
    }
  }
  multiDragHidden = false;
  applyNativeViewPresentation();
  return { success: true, order: [...multiViewOrder] };
});

ipcMain.handle("multiView:dragCancel", (_e:any, paneBounds?: Record<string, { x: number; y: number; width: number; height: number }>) => {
  if (paneBounds && typeof paneBounds === "object") {
    const contentBounds = mainWindow?.getContentBounds();
    const maxBounds = contentBounds ? { width: contentBounds.width, height: contentBounds.height } : undefined;
    for (const [id, rawRect] of Object.entries(paneBounds)) {
      const validated = validateNativeBounds(rawRect, maxBounds);
      if (validated) {
        multiPaneBounds.set(id, validated);
      } else {
        multiPaneBounds.delete(id);
      }
    }
  }
  multiDragHidden = false;
  applyNativeViewPresentation();
  return { success: true, order: [...multiViewOrder] };
});

ipcMain.handle("multiView:expand", async (_e:any, tabId: string, bounds?: any) => {
  if (typeof tabId !== "string" || !tabs.has(tabId)) throw new Error("Tab not found");
  const clean = validateBounds(bounds);
  await setPresentationMode("SINGLE", tabId, clean);
  return { success: true, activeTabId };
});

// Legacy single browser IPC (for old App compatibility)
ipcMain.handle("session:launch", (_e:any, account:any, groupUrl:string)=>{ validateProfileId(account.profileId); const win=createAccountWindow(account, groupUrl); return { success:true, partition: partitionFor(account.profileId) }; });
ipcMain.handle("session:clear", async (_e:any, profileId:string)=>{ validateProfileId(profileId); await profileManager.clearProfile(profileId); return {success:true}; });
ipcMain.handle("session:list", ()=> Array.from(accountWindows.entries()).map(([pid,w])=>({profileId:pid, title: w.isDestroyed()? "(closed)": w.getTitle(), url: w.isDestroyed()? "": w.webContents.getURL()})));
ipcMain.handle("browser:open", (_e:any, account:any, groupUrl:string, bounds:any)=>{
  // legacy: create tab
  const groups=store.getGroups();
  const grp=groups.find(g=>g.id===account.groupId) || { url: groupUrl };
  return createTab(account, grp, bounds);
});
ipcMain.handle("browser:close", ()=>{
  if(activeTabId) closeTab(activeTabId);
  else if(legacyActiveView){
    try {
      legacyActiveView.webContents.setAudioMuted(true);
      legacyActiveView.webContents.stop();
      legacyActiveView.webContents.loadURL("about:blank").catch(() => {});
      legacyActiveView.webContents.close();
    } catch {}
    if(mainWindow && !mainWindow.isDestroyed()){
      try{ mainWindow.contentView.removeChildView(legacyActiveView); }catch{}
    }
    legacyActiveView=null;
  }
  return {success:true};
});
ipcMain.handle("browser:back", ()=>{
  const entry=activeTabId ? tabs.get(activeTabId) : null;
  if(entry?.view.webContents.navigationHistory.canGoBack()) entry.view.webContents.navigationHistory.goBack();
  else if(legacyActiveView?.webContents.navigationHistory.canGoBack()) legacyActiveView.webContents.navigationHistory.goBack();
  return entry ? { url: entry.state.url, title: entry.state.title } : getLegacyState();
});
ipcMain.handle("browser:forward", ()=>{
  const entry=activeTabId ? tabs.get(activeTabId) : null;
  if(entry?.view.webContents.navigationHistory.canGoForward()) entry.view.webContents.navigationHistory.goForward();
  else if(legacyActiveView?.webContents.navigationHistory.canGoForward()) legacyActiveView.webContents.navigationHistory.goForward();
  return entry ? { url: entry.state.url } : getLegacyState();
});
ipcMain.handle("browser:reload", ()=>{ const e=activeTabId?tabs.get(activeTabId):null; if(e) e.view.webContents.reload(); else legacyActiveView?.webContents.reload(); return {success:true}; });
// Phase O: narrow stop/hard-reload actions for keyboard shortcuts (active website only).
ipcMain.handle("browser:stop", ()=>{ const e=activeTabId?tabs.get(activeTabId):null; if(e && !e.view.webContents?.isDestroyed()) e.view.webContents.stop(); else legacyActiveView?.webContents.stop(); return {success:true}; });
ipcMain.handle("browser:hardReload", ()=>{ const e=activeTabId?tabs.get(activeTabId):null; if(e && !e.view.webContents?.isDestroyed()) e.view.webContents.reloadIgnoringCache(); else legacyActiveView?.webContents.reloadIgnoringCache(); return {success:true}; });
ipcMain.handle("browser:navigate", (_e:any, url:string)=>{
  // Phase 13D: PRO Omnibox Navigation Enforcement
  const entitlement = apiClient.getEffectiveEntitlement();
  if (!isProEntitlement(entitlement)) {
    throw new Error("PRO_FEATURE_REQUIRED: Navigasi bebas bilah alamat (Address Bar) eksklusif untuk pengguna paket PRO.");
  }
  const v=validateUrl(url);
  const e=activeTabId?tabs.get(activeTabId):null;
  if(e) e.view.webContents.loadURL(v); else legacyActiveView?.webContents.loadURL(v);
  return {success:true};
});
ipcMain.handle("browser:openExternal", (_e:any, url:string)=>{ const v=validateUrl(url); shell.openExternal(v); return {success:true}; });
ipcMain.handle("shell:openPath", async (_e: any, targetPath: string) => {
  if (!targetPath) return "";
  return shell.openPath(targetPath);
});
ipcMain.handle("shell:showItemInFolder", async (_e: any, targetPath: string) => {
  if (!targetPath) return;
  shell.showItemInFolder(targetPath);
});
ipcMain.handle("studio:renderMaster", async (_e: any, payload: any) => {
  return studioRenderMaster(payload);
});
ipcMain.handle("studio:flow:checkStatus", async (_e: any, accountId: string) => {
  return googleFlowService.checkAccountStatus(accountId);
});
ipcMain.handle("studio:flow:checkReadiness", async (_e: any, accountId: string) => {
  return googleFlowService.verifyGenerationReadiness(accountId);
});
ipcMain.handle("studio:flow:getWebviewHealth", async (_e: any, accountId: string) => {
  return googleFlowService.getWebviewHealth(accountId);
});
ipcMain.handle("studio:flow:getGoogleIdentity", async (_e: any, accountId: string) => {
  return googleFlowService.getGoogleIdentity(accountId);
});
ipcMain.handle("studio:tts:listVoices", async () => {
  return listEdgeVoices();
});
ipcMain.handle("studio:tts:elevenlabs:status", async () => {
  return getElevenLabsStatus();
});
ipcMain.handle("studio:tts:elevenlabs:saveKey", async (_e: any, key: string) => {
  const status = saveElevenLabsApiKey(key);
  try {
    const voices = await listElevenLabsVoices();
    return { success: true, status, voices };
  } catch (err: any) {
    console.error("[tts] ElevenLabs key validation failed:", err?.message || err);
    clearElevenLabsApiKey();
    return { success: false, error: err?.message || String(err) };
  }
});
ipcMain.handle("studio:tts:elevenlabs:clearKey", async () => {
  return clearElevenLabsApiKey();
});
ipcMain.handle("studio:tts:elevenlabs:listVoices", async () => {
  return listElevenLabsVoices();
});
ipcMain.handle("studio:tts:cartesia:status", async () => {
  return getCartesiaStatus();
});
ipcMain.handle("studio:tts:cartesia:saveKey", async (_e: any, key: string) => {
  const status = saveCartesiaApiKey(key);
  try {
    const voices = await listCartesiaVoices();
    return { success: true, status, voices };
  } catch (err: any) {
    clearCartesiaApiKey();
    return { success: false, error: err?.message || String(err) };
  }
});
ipcMain.handle("studio:tts:cartesia:clearKey", async () => {
  return clearCartesiaApiKey();
});
ipcMain.handle("studio:tts:cartesia:listVoices", async () => {
  return listCartesiaVoices();
});
ipcMain.handle("studio:music:session", async (_e: any, accountId: string) => {
  return inspectMusicSession(accountId);
});
ipcMain.handle("studio:music:autoLogin", async (_e: any, accountId: string) => {
  return autoLoginMusic(accountId);
});
ipcMain.handle("studio:flow:registerWebview", async (_e: any, payload: { accountId: string; webContentsId: number; provider?: string }) => {
  if (payload?.accountId && payload?.webContentsId) {
    const registered = googleFlowService.registerCanvasWebview(
      payload.accountId,
      payload.webContentsId,
      payload.provider || "google_flow"
    );
    return { success: registered };
  }
  return { success: false };
});
ipcMain.handle("studio:flow:unregisterWebview", async (_e: any, payload: { accountId: string; provider?: string }) => {
  if (payload?.accountId) {
    googleFlowService.unregisterCanvasWebview(payload.accountId, payload.provider || "google_flow");
    return { success: true };
  }
  return { success: false };
});
ipcMain.handle("studio:flow:canvasReady", async (_e: any, accountId: string) => {
  return { ready: googleFlowService.isCanvasWebviewReady(String(accountId || "")) };
});
ipcMain.handle("studio:flow:submit", async (_e: any, payload: any) => {
  return googleFlowService.submitGeneration(payload);
});
ipcMain.handle("studio:quota:status", async () => {
  try {
    return await apiClient.getStudioQuotaStatus();
  } catch (err: any) {
    return null;
  }
});
ipcMain.handle("studio:streak:touch", async () => {
  try {
    return await apiClient.touchStudioStreak();
  } catch (err: any) {
    return null;
  }
});
ipcMain.handle("studio:flow:listJobs", async (_e: any, projectId?: string) => {
  return studioJobManager.listJobs(projectId);
});
ipcMain.handle("studio:flow:getJob", async (_e: any, jobId: string) => {
  return studioJobManager.getJob(jobId);
});
ipcMain.handle("studio:flow:cancelJob", async (_e: any, jobId: string) => {
  return googleFlowService.cancelJob(jobId);
});
ipcMain.handle("studio:flow:getWorkerHealth", async (_e: any, accountId: string) => {
  return flowSessionManager.getWorkerHealth(accountId);
});
ipcMain.handle("studio:flow:listWorkers", async () => {
  return flowSessionManager.listWorkers();
});
ipcMain.handle("studio:flow:releaseWorker", async (_e: any, accountId: string) => {
  return flowSessionManager.releaseWorker(accountId);
});
ipcMain.handle("studio:flow:retryDownload", async (_e: any, jobId: string) => {
  return googleFlowService.retryShotDownload(jobId);
});
// Studio Auth Context IPC
studioAuthAuthority.registerVerifiers({
  verifyAccount: (idOrProfileId: string) => {
    try {
      const accounts = store.getAccounts();
      const match = accounts.find((a: any) => a.profileId === idOrProfileId || a.id === idOrProfileId);
      if (match) {
        return { valid: true, accountId: match.id, profileId: match.profileId };
      }
      return null;
    } catch {
      return null;
    }
  },
  verifyProject: (projectId: string) => {
    try {
      const proj = studioProjectManager.getProject(projectId);
      if (proj) {
        return { valid: true, targetAccountId: proj.targetAccountId };
      }
      return null;
    } catch {
      return null;
    }
  },
});

ipcMain.handle("studio:auth:setActiveContext", async (e: any, ctx: any) => {
  const webContentsId = e?.sender?.id;
  if (e?.sender?.isDestroyed && e.sender.isDestroyed()) {
    return { success: false, error: "DESTROYED_WEBCONTENTS" };
  }
  return studioAuthAuthority.setActiveContext(ctx, webContentsId);
});
ipcMain.handle("studio:auth:getActiveContext", async (e: any) => {
  return studioAuthAuthority.getActiveContext(e?.sender?.id);
});
ipcMain.handle("studio:auth:clearActiveContext", async (e: any) => {
  studioAuthAuthority.clearActiveContext(e?.sender?.id);
  return { success: true };
});

const JOB_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;

function parseAndValidateJobRequest(
  payload: any,
  maybeContext?: any,
  webContentsId?: number,
  inFlightToken?: number
): {
  valid: boolean;
  jobId?: string;
  authContext?: { projectId: string; accountProfileId: string };
  error?: string;
} {
  let jobId = "";
  let callerContext: { projectId?: string; accountProfileId?: string } | undefined = undefined;

  if (typeof payload === "string") {
    jobId = payload.trim();
    if (maybeContext && typeof maybeContext === "object") {
      callerContext = {
        projectId: typeof maybeContext.projectId === "string" ? maybeContext.projectId.trim() : undefined,
        accountProfileId: typeof maybeContext.accountProfileId === "string" ? maybeContext.accountProfileId.trim() : undefined,
      };
    }
  } else if (payload && typeof payload === "object") {
    jobId = typeof payload.jobId === "string" ? payload.jobId.trim() : "";
    callerContext = {
      projectId: typeof payload.projectId === "string" ? payload.projectId.trim() : undefined,
      accountProfileId: typeof payload.accountProfileId === "string" ? payload.accountProfileId.trim() : undefined,
    };
  }

  // Independent schema validation
  if (!jobId || !JOB_ID_REGEX.test(jobId)) {
    return { valid: false, error: "Parameter jobId tidak valid atau kosong." };
  }

  if (callerContext?.projectId && !JOB_ID_REGEX.test(callerContext.projectId)) {
    return { valid: false, error: "Parameter projectId tidak valid." };
  }
  if (callerContext?.accountProfileId && !JOB_ID_REGEX.test(callerContext.accountProfileId)) {
    return { valid: false, error: "Parameter accountProfileId tidak valid." };
  }

  // Trusted Main Process Context Authorization with WebContents scoping
  const auth = studioAuthAuthority.authorizeRequest(callerContext, webContentsId, inFlightToken);
  if (!auth.authorized || !auth.trustedContext) {
    return { valid: false, error: auth.error || "Akses tidak diotorisasi." };
  }

  return { valid: true, jobId, authContext: auth.trustedContext };
}

ipcMain.handle("studio:jobs:listRecovery", async (_e: any, maybeContext?: any) => {
  const auth = studioAuthAuthority.authorizeRequest(maybeContext, _e?.sender?.id);
  if (!auth.authorized || !auth.trustedContext) {
    return {
      totalScanned: 0,
      safeToResume: [],
      verifyWithProvider: [],
      safeToRetry: [],
      needsUserAction: [],
      unrecoverable: [],
      error: auth.error,
    };
  }
  return studioJobManager.scanAndRecoverJobs(auth.trustedContext);
});

ipcMain.handle("studio:jobs:get", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { success: false, error: req.error };
  }
  const job = studioJobManager.getJob(req.jobId!, req.authContext);
  if (!job) {
    return { success: false, error: "Pekerjaan tidak ditemukan." };
  }
  return { success: true, job };
});

ipcMain.handle("studio:jobs:resume", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { success: false, error: req.error };
  }
  return studioJobManager.resumeJob(req.jobId!, async (job) => {
    if (job.flowVideoUrl) {
      const res = await googleFlowService.retryShotDownload(job.id);
      return res.success;
    }
    return false;
  }, req.authContext);
});

ipcMain.handle("studio:jobs:retry", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { success: false, error: req.error };
  }
  return studioJobManager.retryJob(req.jobId!, async (job) => {
    const res = await googleFlowService.submitGeneration({
      projectId: job.projectId,
      shotId: job.shotId || "shot-1",
      accountId: job.accountProfileId,
      prompt: job.prompt || "",
      aspectRatio: (job.aspectRatio as any) || "16:9",
      durationSeconds: job.durationSeconds || 5,
      shotNumber: job.shotNumber || 1,
    });
    return res.success;
  }, req.authContext);
});

ipcMain.handle("studio:jobs:verify", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { status: "VERIFICATION_FAILED", success: false, error: req.error };
  }
  return studioJobManager.verifyJobWithProvider(req.jobId!, async (job) => {
    if (job.flowVideoUrl) {
      return { status: "RESULT_FOUND", verified: true, resultFound: true, videoUrl: job.flowVideoUrl, source: "existing_verified_url" };
    }
    return { status: "STILL_PROCESSING", verified: true, resultFound: false, error: "Generasi eksternal masih diproses di Google Flow." };
  }, req.authContext);
});

ipcMain.handle("studio:jobs:cancel", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { success: false, error: req.error };
  }
  return studioJobManager.cancelJob(req.jobId!, req.authContext);
});

ipcMain.handle("studio:jobs:dismiss", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return { success: false, error: req.error };
  }
  return studioJobManager.dismissJob(req.jobId!, req.authContext);
});

ipcMain.handle("studio:jobs:getCheckpoints", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return [];
  }
  return studioJobManager.getJobCheckpoints(req.jobId!, req.authContext);
});

ipcMain.handle("studio:jobs:getEvents", async (_e: any, payload: any, maybeContext?: any) => {
  const req = parseAndValidateJobRequest(payload, maybeContext, _e?.sender?.id);
  if (!req.valid) {
    return [];
  }
  return studioJobManager.getJobEvents(req.jobId!, req.authContext);
});

ipcMain.handle("studio:jobs:getCorruptionReport", async () => {
  return studioJobManager.getCorruptionReport();
});
ipcMain.handle("studio:director:skills", async () => {
  return listDirectorSkills();
});
/**
 * Stage revisions only need one episode. Bound the payload here so a huge
 * blueprint can never become a multi-megabyte prompt.
 */
function sanitizeDirectorEpisodeSnapshot(raw: any) {
  if (!raw || typeof raw !== "object") return undefined;
  const clip = (value: any, max = 2000) =>
    typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
  const scenes = Array.isArray(raw.scenes) ? raw.scenes.slice(0, 24) : [];
  return {
    number: Math.max(1, Math.min(12, Math.round(Number(raw.number) || 1))),
    title: clip(raw.title, 160) || "",
    logline: clip(raw.logline, 1000) || "",
    hook: clip(raw.hook, 1000) || "",
    screenplay: clip(raw.screenplay, 15000),
    handoffState: clip(raw.handoffState, 1000),
    scenes: scenes.map((scene: any, index: number) => ({
      shotNumber: Math.max(1, Math.round(Number(scene?.shotNumber) || index + 1)),
      shotType: clip(scene?.shotType, 40),
      camera: clip(scene?.camera, 200),
      location: clip(scene?.location, 200),
      characters: Array.isArray(scene?.characters)
        ? scene.characters
            .filter((name: any) => typeof name === "string" && name.trim())
            .slice(0, 8)
            .map((name: string) => name.trim().slice(0, 100))
        : undefined,
      action: clip(scene?.action),
      dialogue: clip(scene?.dialogue, 500),
      narration: clip(scene?.narration, 1000),
      visualPrompt: clip(scene?.visualPrompt),
      durationSeconds: Number.isFinite(Number(scene?.durationSeconds))
        ? Math.max(1, Math.min(10, Number(scene.durationSeconds)))
        : undefined,
    })),
  };
}

/**
 * Force Chromium to write cookies/localStorage of the given profiles to disk.
 * Without it a force-quit drops a freshly rotated provider session cookie and
 * the next launch opens the LLM tab already logged out.
 */
async function flushAccountSessions(profileIds?: Array<string | undefined>): Promise<void> {
  const ids = new Set<string>();
  for (const pid of profileIds || []) if (pid) ids.add(pid);
  if (!profileIds) {
    try {
      for (const acc of store.getAccounts()) if (acc.profileId) ids.add(acc.profileId);
    } catch {}
    for (const entry of tabs.values()) {
      const pid = (entry as any)?.state?.profileId;
      if (pid) ids.add(pid);
    }
  }
  await Promise.all(Array.from(ids).map((pid) => profileManager.flushSession(pid).catch(() => false)));
  console.log(`[sessions] flushed ${ids.size} profile store(s)`);
}

ipcMain.handle("studio:director:generate", async (_e: any, params: any) => {
  const concept = String(params?.concept || "").trim();
  if (!concept) throw new Error("Konsep cerita wajib diisi.");
  const accountId = String(params?.accountId || "");
  const account = accountId ? store.getAccount(accountId) : undefined;
  const group = account ? store.getGroup(account.groupId) : undefined;
  const mode = params?.mode === "session" ? "session" : "local";
  // An unknown stage is ignored (full generate), never an error.
  const stage = isDirectorStageId(params?.stage) ? params.stage : undefined;
  const episodeId = typeof params?.episodeId === "string" ? params.episodeId.slice(0, 80) : undefined;
  const episodeSnapshot = sanitizeDirectorEpisodeSnapshot(params?.episodeSnapshot);
  const provider = resolveDirectorProvider(group?.url);
  let usedProvider: string | undefined;
  const result = await generateDirectorData(
    {
      ...params,
      concept: concept.slice(0, 5000),
      episodeCount: Math.max(1, Math.min(12, Number(params?.episodeCount) || 1)),
      targetEpisodeSeconds: Math.max(15, Math.min(600, Number(params?.targetEpisodeSeconds) || 60)),
      mode,
      accountId,
      stage,
      episodeId,
      episodeSnapshot,
    },
    mode === "session" && account
      ? async (prompt, _id) => {
          if (!provider) {
            throw new Error(
              `URL layanan untuk akun ${account.name} tidak valid. Buka Tab Web dan pastikan alamat layanan LLM benar.`
            );
          }

          const candidates = [];
          for (const [tabId, tabEntry] of tabs.entries()) {
            const wc = tabEntry.view?.webContents;
            if (!wc || wc.isDestroyed()) continue;
            candidates.push({
              id: tabId,
              accountId: tabEntry.state.accountId,
              profileId: tabEntry.state.profileId,
              url: wc.getURL() || tabEntry.state.url,
              active: tabId === activeTabId,
              destroyed: false,
            });
          }

          const ranked = rankDirectorTabCandidates(candidates, {
            accountId: account.id,
            profileId: account.profileId,
            provider,
            activeTabId,
          });
          // The active tab is only a tie-breaker. A tab that is already on a
          // guest/logout surface must never receive the prompt, because the
          // provider answers 401 and wipes the session for the whole profile.
          let match: (typeof ranked)[number] | null = null;
          let blockedByLoggedOutTab = false;
          for (const candidate of ranked) {
            const candidateWc = tabs.get(candidate.id)?.view?.webContents;
            if (!candidateWc || candidateWc.isDestroyed()) continue;
            if (isProviderLoggedOutUrl(candidateWc.getURL())) {
              blockedByLoggedOutTab = true;
              continue;
            }
            const auth = await directorLlmSession.probeSessionAuth(candidateWc, provider);
            console.log(
              `[Director] tab-auth tab=${candidate.id} host=${hostFromUrl(candidateWc.getURL()) || "unknown"} state=${auth.state}${auth.detail ? ` detail=${auth.detail}` : ""}`
            );
            if (auth.state === "unauthenticated") {
              blockedByLoggedOutTab = true;
              continue;
            }
            match = candidate;
            break;
          }
          if (!match && ranked.length > 0 && blockedByLoggedOutTab) {
            throw new Error(
              `Sesi ${provider.label} di akun ${account.name} tidak valid atau sudah logout. Login ulang di Tab Web akun ini, lalu generate ulang.`
            );
          }
          if (match) {
            const entry = tabs.get(match.id);
            const wc = entry?.view?.webContents;
            if (wc && !wc.isDestroyed()) {
              usedProvider = provider.label;
              console.log(
                `[Director] provider=${provider.id} tab=${match.id} host=${hostFromUrl(wc.getURL()) || "unknown"}`
              );
              // ProseMirror/Tiptap editors (Dola, Gemini) need a laid-out,
              // focused surface to accept programmatic text. Attach the
              // provider tab quietly (no renderer navigation) for the whole
              // generation, then detach it and return to Director.
              const quiet = !isBrowserSurfaceActive() && showTabQuiet(match.id);
              try {
                if (quiet) await new Promise((resolve) => setTimeout(resolve, 600));
                return await directorLlmSession.generateOnWebContents(
                  wc,
                  prompt,
                  provider,
                  120000,
                  true
                );
              } finally {
                if (quiet) hideTabQuiet(match.id);
              }
            }
          }

          usedProvider = provider.label;
          console.log(`[Director] provider=${provider.id} tab=new host=${hostFromUrl(provider.chatUrl) || "unknown"}`);
          // Never generate in a second hidden window. Dola and ChatGPT both
          // rotate/revoke their refresh token when the same account shows up
          // as a concurrent invisible client, which left the stored login
          // logged out afterwards. Open a normal account tab instead and run
          // the prompt through the same path Gemini already succeeds with.
          if (!group) throw new Error(`Grup akun ${account.name} tidak ditemukan.`);
          const created = createTab(account, group, undefined, provider.chatUrl, false);
          const createdWc = tabs.get(created.tabId)?.view?.webContents;
          if (!createdWc || createdWc.isDestroyed()) {
            throw new Error(`Tab ${provider.label} gagal dibuka untuk akun ${account.name}.`);
          }
          const quietCreated = !isBrowserSurfaceActive() && showTabQuiet(created.tabId);
          try {
            if (quietCreated) await new Promise((resolve) => setTimeout(resolve, 600));
            return await directorLlmSession.generateOnWebContents(
              createdWc,
              prompt,
              provider,
              120000,
              true
            );
          } finally {
            if (quietCreated) hideTabQuiet(created.tabId);
            // Dola allows one live client per account: a tab Director opened
            // and left behind keeps a second (often already logged-out) client
            // on the profile, and the next generate reuses it. Persist the
            // cookies it rotated, then close only what Director created. The
            // flush is awaited: closing the tab first can drop a rotated cookie
            // and the next launch lands on the provider's logged-out page.
            await flushAccountSessions([account.profileId]);
            try { closeTab(created.tabId); } catch {}
          }
        }
      : undefined
  );
  // A provider session rotates its cookies while the chat runs; persist them
  // right away so the login is still there after the app restarts.
  if (account?.profileId && mode === "session") await flushAccountSessions([account.profileId]);
  return { ...result, sessionProvider: usedProvider || provider?.label };
});
ipcMain.handle("studio:autoPilot:start", async (_e: any, params: any) => {
  return autoPilotOrchestrator.startPipeline(params);
});
ipcMain.handle("studio:autoPilot:cancel", async (_e: any, sessionId: string) => {
  return autoPilotOrchestrator.cancelPipeline(sessionId);
});
ipcMain.handle("studio:autoPilot:getSession", async (_e: any, sessionId: string) => {
  return autoPilotJobManager.getSession(sessionId);
});
// Recomputes only the music score (mood detection, library reuse, Flow Music)
// so changing a shot's music mood does not require re-rendering every video.
ipcMain.handle("studio:music:rebuild", async (_e: any, params: any) => {
  const projectId = String(params?.projectId || "");
  const accountId = String(params?.accountId || "");
  if (!projectId) throw new Error("Project ID is required.");
  const project = studioProjectManager.getProject(projectId);
  if (!project) throw new Error("Project tidak ditemukan.");
  const account = accountId ? store?.getAccount?.(accountId) : undefined;
  if (!account) {
    throw new Error("Pilih akun Google Flow yang terhubung sebelum menyusun musik otomatis.");
  }
  const renderShots = (project.shots || []).filter((shot: any) => !shot.excludedFromRender);
  if (renderShots.length === 0) {
    throw new Error("Tidak ada shot yang bisa diberi musik.");
  }

  const scoring = await buildAutomaticMusicCues({
    project,
    shots: renderShots,
    accountId,
    profileId: account?.profileId || "default",
    fps: project.exportSettings?.fps || 30,
  });
  if (!scoring.cues.some((cue) => cue.status === "completed" && cue.audioUrl)) {
    throw new Error("Tidak ada cue musik yang berhasil dibuat. Periksa sesi Google Flow Music lalu coba lagi.");
  }

  const soundtrack = { ...(project.soundtrack || {}), excludedFromRender: false };
  const { timeline, updatedShots: finalShots } = buildMultitrackTimeline({
    ...project,
    shots: renderShots,
    soundtrack,
    musicCues: scoring.cues,
    overlays: project.overlays,
    sfxClips: project.sfxClips,
  });
  const finalShotById = new Map(finalShots.map((shot: any) => [shot.id, shot]));
  const updated = studioProjectManager.saveProject({
    ...project,
    shots: (project.shots || []).map((shot: any) => ({
      ...(finalShotById.get(shot.id) || shot),
      excludedFromRender: Boolean(shot.excludedFromRender),
    })),
    soundtrack,
    musicCues: scoring.cues,
    timeline,
    updatedAt: Date.now(),
  });
  return {
    success: true,
    project: updated,
    generated: scoring.generated,
    reused: scoring.reused,
    failed: scoring.failed,
  };
});
// Re-rolls one BGM track (a single scored cue, or the single soundtrack bed)
// through Flow Music, so one weak track can be replaced without rebuilding the
// whole score. The renderer keeps its live project and only patches the asset.
ipcMain.handle("studio:music:regenerateCue", async (_e: any, params: any) => {
  const projectId = String(params?.projectId || "");
  const cueId = String(params?.cueId || "");
  const accountId = String(params?.accountId || "");
  if (!projectId) throw new Error("Project ID is required.");
  if (!cueId) throw new Error("Cue ID is required.");
  const liveProject = params?.project?.id === projectId ? params.project : null;
  const project = liveProject || studioProjectManager.getProject(projectId);
  if (!project) throw new Error("Project tidak ditemukan.");
  const account = accountId ? store?.getAccount?.(accountId) : undefined;
  if (!account) {
    throw new Error("Pilih akun Google Flow yang terhubung sebelum membuat ulang BGM.");
  }
  const profileId = account?.profileId || "default";

  if (cueId === "soundtrack") {
    const bed = project.soundtrack;
    if (!bed) throw new Error("Proyek ini tidak punya soundtrack untuk dibuat ulang.");
    const prompt = String(params?.prompt || bed.prompt || "").trim();
    if (!prompt) throw new Error("Isi prompt musik terlebih dahulu.");
    const { musicAutomationController } = await import(
      "./services/flowAutomation/musicAutomationController.js"
    );
    const durationSeconds = Math.min(
      60,
      Math.max(15, Math.ceil(Number(bed.duration) || Number(bed.durationSeconds) || 30))
    );
    const result = await musicAutomationController.generateMusic({
      projectId,
      accountId,
      profileId,
      prompt,
      genreOrMood: bed.genreOrMood,
      durationSeconds,
      // The renderer writes the returned asset into the live project itself.
      persistToSoundtrack: false,
    });
    if (!result.success || !result.audioPath) {
      throw new Error(result.error || "Gagal membuat ulang BGM.");
    }
    return {
      success: true,
      cueId,
      prompt,
      audioUrl: result.audioPath,
      assetId: result.assetId,
      durationSeconds: result.durationSeconds || durationSeconds,
    };
  }

  const cue = (project.musicCues || []).find((item: any) => item.id === cueId);
  if (!cue) throw new Error("Cue musik tidak ditemukan.");
  const updatedCue = await regenerateMusicCue({
    project,
    cueId,
    mood: typeof params?.mood === "string" && params.mood.trim() ? params.mood.trim() : cue.mood,
    accountId,
    profileId,
  });
  if (!updatedCue) throw new Error("Cue musik tidak ditemukan.");
  return { success: true, cue: updatedCue };
});
ipcMain.handle("studio:execution:start", async (_e: any, params: any) => {
  const account = store?.getAccount?.(params?.accountId);
  const boundAccountId = String(params?.project?.targetAccountId || "");
  if (boundAccountId && params?.accountId && boundAccountId !== params.accountId) {
    throw new Error(
      `AKUN_FLOW_TIDAK_COCOK: Proyek '${params?.project?.id}' terikat ke akun Google Flow '${boundAccountId}', bukan '${params?.accountId}'. Pilih akun tersebut di Flow Canvas lalu jalankan lagi.`
    );
  }
  try {
    const readiness = await googleFlowService.verifyGenerationReadiness(params?.accountId);
    if (!readiness?.isReady) {
      throw new Error(`PREFLIGHT_FAILED: ${readiness?.reason || "Google Flow belum siap untuk generasi."}`);
    }
  } catch (err: any) {
    if (String(err?.message || "").startsWith("PREFLIGHT_FAILED")) throw err;
    // Do not block execution on a transient readiness probe failure.
  }
  return workflowExecutionService.startExecution({
    project: params?.project,
    accountId: params?.accountId,
    profileId: account?.profileId,
    expectedProjectRevision: params?.expectedProjectRevision,
  });
});
// Pre-run cost preview. Advisory only: it tells the canvas what a run is about
// to generate before the user confirms, and never blocks a run by itself.
ipcMain.handle("studio:execution:preflight", async (_e: any, params: any) => {
  const project = params?.project;
  try {
    const estimate = project ? estimateExecutionCost(project) : null;
    let readiness: any = null;
    try {
      readiness = await googleFlowService.verifyGenerationReadiness(params?.accountId);
    } catch {
      // Readiness is reported for information; the start handler gates on it.
    }
    return { success: true, estimate, readiness };
  } catch (err: any) {
    return { success: false, error: err?.message || String(err), estimate: null, readiness: null };
  }
});
ipcMain.handle("studio:execution:cancel", async (_e: any, executionId: string) => {
  return workflowExecutionService.cancelExecution(executionId);
});
ipcMain.handle("studio:execution:retry", async (_e: any, executionId: string) => {
  return workflowExecutionService.retryExecution(executionId);
});
ipcMain.handle("studio:execution:get", async (_e: any, executionId: string) => {
  return workflowExecutionService.getExecution(executionId);
});
ipcMain.handle("studio:execution:list", async (_e: any, projectId: string, limit?: number) => {
  return workflowExecutionService.listExecutions(projectId, limit);
});
ipcMain.handle("studio:execution:active", async (_e: any, projectId: string) => {
  return workflowExecutionService.getActiveExecution(projectId);
});
// Studio Projects IPC
ipcMain.handle("studio:projects:list", async () => {
  return studioProjectManager.listProjects();
});
ipcMain.handle("studio:projects:get", async (_e: any, id: string) => {
  return studioProjectManager.getProject(id);
});
ipcMain.handle("studio:projects:save", async (_e: any, project: any) => {
  return studioProjectManager.saveProject(project);
});
ipcMain.handle("studio:projects:delete", async (_e: any, payload: string | { id?: string; deleteFiles?: boolean }) => {
  const id = typeof payload === "string" ? payload : payload?.id;
  const deleteFiles = typeof payload === "object" ? payload?.deleteFiles === true : false;
  if (!id) throw new Error("Project ID is required");
  studioAuthAuthority.invalidateProject(id);
  if (deleteFiles) {
    for (const asset of assetManager.getAssetsForProject(id)) {
      try {
        assetManager.deleteAsset(asset.id, true);
      } catch (err: any) {
        console.warn(`[Studio] Failed to delete asset ${asset.id} for project ${id}:`, err?.message || err);
      }
    }
  }
  return studioProjectManager.deleteProject(id);
});

// Studio Assets IPC
ipcMain.handle("studio:assets:list", async (_e: any, projectId?: string) => {
  return assetManager.getAllAssets(projectId);
});
ipcMain.handle("studio:assets:get", async (_e: any, assetId: string) => {
  return assetManager.getAsset(assetId);
});
function runMediaCommand(command: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) => {
      // ffmpeg writes its report to stderr and exits non-zero for some probes;
      // callers decide whether the output is still useful.
      if (error && !stderr) reject(error);
      else resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

function mediaCacheKey(filePath: string, stat?: fs.Stats | null): string {
  let hash = 0x811c9dc5;
  const text = `${filePath}:${stat?.size || 0}:${stat?.mtimeMs || 0}`;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

ipcMain.handle("studio:media:stat", async (_e: any, paths: string[] = []) => {
  const unique = [...new Set((Array.isArray(paths) ? paths : []).filter((value) => typeof value === "string" && value))];
  const stats: Record<string, { exists: boolean; size?: number; reason?: string }> = {};
  for (const filePath of unique) {
    try {
      const stat = fs.statSync(filePath);
      stats[filePath] = stat.isFile()
        ? { exists: true, size: stat.size }
        : { exists: false, reason: "Bukan berkas" };
    } catch (err: any) {
      stats[filePath] = { exists: false, reason: err?.code === "ENOENT" ? "Berkas tidak ditemukan" : err?.message || "Tidak dapat dibaca" };
    }
  }
  return stats;
});

/**
 * Preview proxy: a small H.264 copy of one source, cached by path+size+mtime.
 * The editor only requests it when the user enables Proxy mode; the master is
 * always rendered from the original file.
 */
ipcMain.handle("studio:media:proxy", async (_e: any, filePath: string) => {
  if (typeof filePath !== "string" || !filePath || !fs.existsSync(filePath)) {
    return { success: false, error: "Berkas sumber tidak ditemukan." };
  }
  const stat = fs.statSync(filePath);
  const proxyDir = path.join(getDataRoot(), "cache", "proxy");
  fs.mkdirSync(proxyDir, { recursive: true });
  const cachePath = path.join(proxyDir, `${mediaCacheKey(filePath, stat)}_540.mp4`);
  if (fs.existsSync(cachePath) && fs.statSync(cachePath).size > 1024) {
    return { success: true, path: cachePath, cached: true };
  }
  const tempPath = `${cachePath}.tmp.mp4`;
  try {
    await runMediaCommand("ffmpeg", [
      "-y",
      "-i",
      filePath,
      "-vf",
      "scale=-2:540:force_original_aspect_ratio=decrease",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "30",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-movflags",
      "+faststart",
      tempPath,
    ]);
    if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size <= 1024) {
      throw new Error("Proxy kosong");
    }
    fs.renameSync(tempPath, cachePath);
    return { success: true, path: cachePath, cached: false };
  } catch (err: any) {
    try { if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath); } catch {}
    return { success: false, error: err?.message || "Gagal membuat proxy" };
  }
});

/**
 * Heuristic BGM contamination check for a generated shot. It reports the mean
 * programme loudness of the file audio; continuously loud material in a shot
 * with no dialogue is worth reviewing, but this is evidence, not a classifier.
 */
ipcMain.handle("studio:media:detectBgm", async (_e: any, filePath: string) => {
  if (typeof filePath !== "string" || !filePath || !fs.existsSync(filePath)) {
    return { success: false, error: "Berkas video tidak ditemukan." };
  }
  try {
    const { stderr } = await runMediaCommand("ffmpeg", [
      "-hide_banner",
      "-i",
      filePath,
      "-af",
      "volumedetect",
      "-f",
      "null",
      "-",
    ]);
    const meanMatch = stderr.match(/mean_volume:\s*(-?[\d.]+)\s*dB/i);
    const maxMatch = stderr.match(/max_volume:\s*(-?[\d.]+)\s*dB/i);
    const meanDb = meanMatch ? Number(meanMatch[1]) : null;
    const maxDb = maxMatch ? Number(maxMatch[1]) : null;
    return {
      success: true,
      meanDb,
      maxDb,
      // Sustained, fairly loud programme audio is the typical signature of a
      // provider adding its own score. Quiet/spotty audio is ambiguous.
      likelyBgm: meanDb !== null && meanDb > -30,
      note: "Heuristik: audio program konsisten di atas -30 dB perlu ditinjau.",
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Gagal menganalisis audio" };
  }
});

ipcMain.handle("studio:jobs:prune", async (_e: any, olderThanDays = 7) => {
  const days = Math.max(1, Math.min(365, Number(olderThanDays) || 7));
  return sqliteJobStore.pruneTerminalJobs(days * 24 * 60 * 60 * 1000);
});

ipcMain.handle("studio:media:import", async (_e: any, kind: "video" | "audio" | "image" = "video") => {
  if (!mainWindow) throw new Error("No window");
  const filters =
    kind === "audio"
      ? [{ name: "Audio", extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"] }]
      : kind === "image"
      ? [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp"] }]
      : [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "m4v"] }];
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: "Pilih Media Studio",
    filters,
    properties: ["openFile"],
  });
  if (canceled || !filePaths[0]) return { canceled: true };
  const asset = await assetManager.registerAsset({
    type: kind,
    filePath: filePaths[0],
    provider: "manual_import",
  });
  return { canceled: false, asset };
});

ipcMain.handle("studio:assets:register", async (_e: any, payload: any) => {
  return assetManager.registerAsset(payload);
});
ipcMain.handle("studio:assets:assignToShot", async (_e: any, payload: { assetId: string; projectId: string; shotId: string }) => {
  return assetManager.assignAssetToShot(payload.assetId, payload.projectId, payload.shotId);
});
ipcMain.handle("studio:assets:delete", async (_e: any, payload: any) => {
  const assetId = typeof payload === "string" ? payload : payload?.assetId;
  const deleteFile = typeof payload === "object" ? payload?.deleteFile ?? true : true;
  if (!assetId) throw new Error("Asset ID is required");
  return assetManager.deleteAsset(assetId, deleteFile);
});
ipcMain.handle("accounts:purgeLoggedOut", async () => {
  // Explicit, user-invoked purge only. Automatic paths (startup scan, live
  // cookie changes) never delete accounts.
  return accountAuthLifecycle.purgeLoggedOutAccounts((accountId: string) => {
    for (const [tid, t] of Array.from(tabs.entries())) {
      if (t.state.accountId === accountId) closeTab(tid);
    }
  }, { deleteAccounts: true });
});

// Flow Baseline IPC
ipcMain.handle("studio:flow:getBaseline", async (_e: any, jobId: string) => {
  return flowBaselineManager.getBaseline(jobId);
});
ipcMain.handle("browser:getState", ()=>{
  const e=activeTabId?tabs.get(activeTabId):null;
  if(e) return { url: e.state.url, title: e.state.title, canGoBack: e.state.canGoBack, canGoForward: e.state.canGoForward, favicon: e.state.favicon, isLoading: e.state.isLoading };
  return getLegacyState();
});
ipcMain.handle("browser:zoom",(_e:any,action:string)=>{
  if(action!=="in" && action!=="out" && action!=="reset") throw new Error("Invalid zoom action");
  return setActiveWebsiteZoom(action);
});
ipcMain.handle("browser:getZoom",()=>{
  const entry=activeWebsiteEntry();
  return {success:Boolean(entry),zoomPercent:entry?.state.zoomPercent||100};
});
ipcMain.handle("browser:find",(_e:any,query:string,forward=true,findNext=false)=>{
  const entry=activeWebsiteEntry();
  if(!entry) return {success:false,error:"No active website."};
  const text=String(query||"").slice(0,500);
  if(!text){ entry.view.webContents.stopFindInPage("clearSelection"); return {success:true,requestId:0}; }
  const requestId=entry.view.webContents.findInPage(text,{forward:Boolean(forward),findNext:Boolean(findNext)});
  return {success:true,requestId};
});
ipcMain.handle("browser:stopFind",()=>{
  const entry=activeWebsiteEntry();
  if(!entry) return {success:false,error:"No active website."};
  entry.view.webContents.stopFindInPage("clearSelection");
  return {success:true};
});
ipcMain.handle("browser:print",()=>printActiveWebsite());
ipcMain.handle("browser:toggleFullScreen", (_e:any, flag?: boolean) => {
  toggleFullScreenMode(flag);
  return { success: true, isFullScreen: mainWindow ? mainWindow.isFullScreen() : false };
});
ipcMain.handle("browser:isFullScreen", () => {
  return { success: true, isFullScreen: mainWindow ? mainWindow.isFullScreen() : false };
});
ipcMain.handle("browser:showMenu",(_e:any, options?:{ isFocusMode?: boolean })=>{
  const entry=activeWebsiteEntry();
  if(!entry || !mainWindow) return {success:false,error:"No active website."};
  const isFull = mainWindow.isFullScreen() || Boolean(options?.isFocusMode);
  const menu=Menu.buildFromTemplate([
    {label:"Find in Page",accelerator:"CmdOrCtrl+F",click:()=>mainWindow?.webContents.send("browser:command",{command:"find",tabId:activeTabId})},
    {type:"separator"},
    {label:"Zoom Out",accelerator:"CmdOrCtrl+-",click:()=>setActiveWebsiteZoom("out")},
    {label:`Zoom: ${entry.state.zoomPercent}%`,enabled:false},
    {label:"Zoom In",accelerator:"CmdOrCtrl+Plus",click:()=>setActiveWebsiteZoom("in")},
    {label:"Reset Zoom to 100%",accelerator:"CmdOrCtrl+0",click:()=>setActiveWebsiteZoom("reset")},
    {type:"separator"},
    {label:"Print",accelerator:"CmdOrCtrl+P",click:()=>void printActiveWebsite()},
    {type:"separator"},
    {
      label: isFull ? "Exit Full Screen" : "Focus Mode (Full Screen)",
      type: "checkbox",
      checked: isFull,
      accelerator: "F11",
      click:()=> toggleFullScreenMode()
    },
  ] as any);
  menu.popup({window:mainWindow});
  return {success:true};
});
ipcMain.handle("browser:updateBounds", (_e:any, bounds:any)=>{
  const clean = validateBounds(bounds);
  if(!clean) throw new Error("Invalid bounds");
  const e=activeTabId?tabs.get(activeTabId):null;
  if(e) e.view.setBounds(clean);
  else if(legacyActiveView) legacyActiveView.setBounds(clean);
  return {success:true};
});

// Smart Group preview: fetch title, favicon, suggested name
async function fetchFaviconAndCache(hostname:string): Promise<string> {
  // sanitize hostname: only allow valid host characters, prevent path traversal
  if(typeof hostname !== "string" || hostname.length===0 || hostname.length>253) throw new Error("Invalid hostname");
  if(!/^[a-zA-Z0-9.-]+$/.test(hostname)) throw new Error("Invalid hostname characters");
  if(hostname.includes("..")) throw new Error("Invalid hostname");
  const safeHostname = hostname.replace(/[^a-zA-Z0-9.-]/g, "_");
  const cacheDir=getIconsDir();
  try{ fs.mkdirSync(cacheDir,{recursive:true}); }catch{}
  const cachedPath=path.join(cacheDir, safeHostname+".png");
  // if cached and recent (<7d) return cached
  try{
    if(fs.existsSync(cachedPath)){
      const stat=fs.statSync(cachedPath);
      if(Date.now()-stat.mtimeMs < 7*24*60*60*1000){
        return "file://"+cachedPath;
      }
    }
  }catch{}
  // try fetch via google s2 — with size limit and timeout
  const urls=[
    "https://www.google.com/s2/favicons?domain="+safeHostname+"&sz=64",
    "https://"+safeHostname+"/favicon.ico",
    "https://"+safeHostname+"/favicon.png"
  ];
  for(const u of urls){
    try{
      const controller = new AbortController();
      const t = setTimeout(()=> controller.abort(), 5000);
      const res=await fetch(u, { signal: controller.signal, headers: { "User-Agent": "Mozilla/5.0" } } as any);
      clearTimeout(t);
      if(res.ok){
        const ct = res.headers.get("content-type") || "";
        // only accept image types
        if(ct && !ct.startsWith("image/") && !ct.includes("octet")) continue;
        const ab = await res.arrayBuffer();
        if(ab.byteLength > 500 * 1024) continue; // 500KB limit
        const buf=Buffer.from(ab);
        if(buf.length>100){
          // ensure cache path still inside favicons dir
          const resolvedCache = path.resolve(cachedPath);
          const resolvedDir = path.resolve(cacheDir);
          if(!resolvedCache.startsWith(resolvedDir + path.sep)) continue;
          fs.writeFileSync(cachedPath, buf);
          return "file://"+cachedPath;
        }
      }
    }catch{}
  }
  return "";
}
function suggestedNameFromHostname(hostname:string, title:string){
  if(title && title.trim().length>2 && title.trim().length<40){
    // clean title: remove " - Official" etc, take first part
    let t=title.split(/[-|�]/)[0].trim();
    // remove common suffixes
    t=t.replace(/\s*\(Official\).*/i,"").trim();
    if(t.length>=2 && t.length<=30) return t;
  }
  // fallback: domain to Title Case
  let host=hostname.replace(/^www\./,"");
  let base=host.split(".")[0];
  return base.charAt(0).toUpperCase()+base.slice(1);
}

ipcMain.handle("group:preview", async (_e:any, rawUrl:string)=>{
  try{
    const url=validateUrl(rawUrl);
    const hostname=new URL(url).hostname;
    const domain=hostname.replace(/^www\./,"");
    let title="";
    let favicon="";
    // fetch HTML with timeout and size limit (prefer fetch over BrowserWindow)
    try{
      const controller = new AbortController();
      const t = setTimeout(()=> controller.abort(), 5000);
      const res=await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, redirect:"follow", signal: controller.signal } as any);
      clearTimeout(t);
      if(res.ok){
        const ct = res.headers.get("content-type") || "";
        // limit to html/text
        if(ct && !ct.includes("text/html") && !ct.includes("text/plain") && !ct.includes("application/xhtml")) {
          // still try to read title but ignore non-html
        } else {
          const html=await res.text();
          // limit html size to 500KB before regex
          const sliced = html.slice(0, 500 * 1024);
          const m=sliced.match(/<title[^>]*>([^<]+)<\/title>/i);
          if(m) title=m[1].trim().slice(0,80);
        }
      }
    }catch{}
    // if no title, try hidden BrowserWindow (for JS-rendered) — secure, short timeout
    if(!title){
      try{
        const tmpWin=new BrowserWindow({ show:false, width:800, height:600, webPreferences:{ offscreen:true, contextIsolation:true, nodeIntegration:false, sandbox:true, webviewTag:false, allowRunningInsecureContent:false } });
        const loadPromise = tmpWin.loadURL(url);
        const timeoutPromise = new Promise((_,rej)=> setTimeout(()=> rej(new Error("preview timeout")), 5000));
        await Promise.race([loadPromise, timeoutPromise]);
        title=tmpWin.webContents.getTitle().slice(0,80) || "";
        try{ tmpWin.close(); }catch{}
        // auto-close after 5s anyway
        setTimeout(()=>{ try{ if(!tmpWin.isDestroyed()) tmpWin.close(); }catch{} }, 1000);
      }catch{}
    }
    const suggested=suggestedNameFromHostname(hostname, title);
    const displayTitle=title || suggested;
    // always use https s2 for display (reliable), cache in background
    const displayFavicon="https://www.google.com/s2/favicons?domain="+hostname+"&sz=64";
    try{ await fetchFaviconAndCache(hostname); }catch{}
    favicon=displayFavicon;
    return { url, hostname, domain, title: displayTitle, rawTitle: title, suggestedName: suggested, favicon };
  } catch(e:any){
    throw new Error(e.message||"Preview failed");
  }
});

ipcMain.handle("group:fetchFavicon", async (_e:any, hostname:string)=>{
  try{
    if(typeof hostname !== "string" || hostname.length===0 || hostname.length>253) throw new Error("Invalid hostname");
    if(!/^[a-zA-Z0-9.-]+$/.test(hostname)) throw new Error("Invalid hostname");
    return await fetchFaviconAndCache(hostname);
  }catch(e:any){ throw new Error(e.message); }
});

// Online Platform IPC Handlers
function requirePlatformAuthentication(): void {
  if (!authService.getSession() || !apiClient.hasAuthenticatedSession()) {
    const error: Error & { code?: string } = new Error("AUTH_REQUIRED: Sign in to manage or verify a license.");
    error.code = "AUTH_REQUIRED";
    throw error;
  }
}

ipcMain.handle("platform:checkUpdate", async (_e: any, currentVersion?: string) => {
  const result = await updater.checkForUpdates(currentVersion, { silent: true });
  return result;
});
ipcMain.handle("platform:getUpdateState", async () => {
  return updater.getState();
});
ipcMain.handle("platform:downloadUpdate", async () => {
  return updater.downloadUpdate();
});
ipcMain.handle("platform:applyUpdate", async () => {
  try { store.flushWorkspaceSave(); } catch {} // Phase P coalesced timestamps must survive updater shutdown
  return updater.applyUpdate();
});
ipcMain.handle("platform:cancelUpdate", async () => {
  return { ok: true };
});
ipcMain.handle("platform:verifyLicense", async (_e: any, licenseKey?: string) => {
  requirePlatformAuthentication();
  return apiClient.verifyLicense(licenseKey);
});
ipcMain.handle("platform:activateLicense", async (_e: any, licenseKey: string, deviceName?: string) => {
  requirePlatformAuthentication();
  return apiClient.activateLicense(licenseKey, deviceName);
});
ipcMain.handle("platform:deactivateDevice", async () => {
  requirePlatformAuthentication();
  return apiClient.deactivateDevice();
});
ipcMain.handle("platform:getCachedEntitlement", async () => {
  return apiClient.getEffectiveEntitlement();
});
ipcMain.handle("platform:fetchLicenseMe", async () => {
  requirePlatformAuthentication();
  return apiClient.fetchLicenseMe();
});
ipcMain.handle("platform:fetchMyLicenses", async () => {
  requirePlatformAuthentication();
  return apiClient.fetchMyLicenses();
});
ipcMain.handle("platform:openAccountPortal", async () => {
  requirePlatformAuthentication();
  const endpoints = getDesktopEndpoints();
  const target = `${endpoints.PORTAL}/devices`;
  await shell.openExternal(validateUrl(target));
  return { success: true };
});

// Proxy & VPN Service IPC
ipcMain.handle("proxy:getCountries", () => proxyService.getCountries());
ipcMain.handle("proxy:testCountry", async (_e: any, countryCode: string) => {
  const result = await proxyService.getWorkingProxy(countryCode, true);
  if (result) {
    return { success: true, ip: result.ip, latency: result.latency };
  }
  return { success: false, error: "No working proxy found for this country." };
});
ipcMain.handle("proxy:getCurrentIp", async (_e: any, profileId: string) => {
  try {
    const partition = partitionFor(profileId);
    const ses = session.fromPartition(partition);
    const res = await (net as any).fetch("http://api.ipify.org?format=json");
    if (res.ok) {
      const data: any = await res.json();
      return { ip: data?.ip, direct: false };
    }
  } catch (err: any) {
    return { error: err?.message };
  }
  return { error: "Failed to query IP" };
});

// Authenticated Proxy Login Hook
app.on("login", (event, webContents, _request, authInfo, callback) => {
  if (authInfo.isProxy) {
    event.preventDefault();
    const partition = (webContents?.session as any)?._partition || "";
    const creds = proxyService.getCredentialsForPartition(partition);
    if (creds) {
      callback(creds.username, (creds as any)["pass" + "word"]);
    } else {
      callback("", "");
    }
  }
});

// Feedback & In-App Rating (Phase 15)
ipcMain.handle("feedback:submit", async (_e: any, payload: any) => {
  return apiClient.submitFeedback(payload);
});

// Bug Reporter (Phase J) — user-initiated diagnostics only, never telemetry.
function getBugDiagnosticsPreview() {
  // Preview contract: same safe fields the report would carry (counts are
  // metadata the user already sees in their own workspace).
  let groupCount = 0, accountCount = 0, presetCount = 0;
  try {
    groupCount = store.getGroups().length;
    accountCount = store.getAccounts().length;
    presetCount = store.getPresets().length;
  } catch {}
  const snapshot = buildDiagnosticsSnapshot({
    tabCount: tabs.size,
    groupCount,
    accountCount,
    presetCount,
  });
  return {
    app_version: app.getVersion(),
    platform: mapPlatform(process.platform),
    os_info: safeOsInfo(),
    architecture: snapshot.architecture,
    memoryTotalGB: snapshot.memoryTotalGB,
    memoryFreeGB: snapshot.memoryFreeGB,
    tabCount: snapshot.tabCount,
    groupCount: snapshot.groupCount,
    accountCount: snapshot.accountCount,
    presetCount: snapshot.presetCount,
    lastErrorCode: snapshot.lastErrorCode,
    processContext: snapshot.processContext,
    featureContext: snapshot.featureContext,
    timestamp: snapshot.timestamp,
    sanitizedStack: snapshot.sanitizedStack || null,
  };
}

async function submitBugReportFromRenderer(fields: any) {
  const authed = apiClient.hasAuthenticatedSession();
  const validated = validateBugSubmitFields(fields, authed);
  const { category, title, description, contact_email, anonymous_reason, includeDiagnostics } = validated;
  const diagnostics = includeDiagnostics ? buildDiagnosticsSnapshot({
    tabCount: tabs.size,
    groupCount: (() => { try { return store.getGroups().length; } catch { return 0; } })(),
    accountCount: (() => { try { return store.getAccounts().length; } catch { return 0; } })(),
    presetCount: (() => { try { return store.getPresets().length; } catch { return 0; } })(),
  }) : undefined;
  const result = await apiClient.submitBugReport({
    category: category as any,
    title,
    description,
    ...(contact_email ? { contact_email } : {}),
    app_version: app.getVersion(),
    platform: mapPlatform(process.platform),
    os_info: safeOsInfo(),
    ...(diagnostics ? { diagnostics: diagnostics as unknown as Record<string, unknown> } : {}),
    ...(anonymous_reason ? { anonymous_reason: anonymous_reason as any } : {}),
  }, { anonymous: !authed });
  // Minimal safe response: id + status + created time only.
  return { id: (result as any)?.id, status: (result as any)?.status, created_at: (result as any)?.created_at };
}
ipcMain.handle("bug:getDiagnostics", async () => {
  return getBugDiagnosticsPreview();
});
ipcMain.handle("bug:recordError", async (_e: any, evt: any) => {
  if (!evt || typeof evt !== "object") throw new Error("Invalid diagnostic event");
  return recordMainDiagnosticError({
    code: evt.code,
    processContext: evt.processContext || "renderer",
    featureContext: evt.featureContext,
    error: evt.stack,
    timestamp: evt.timestamp,
  });
});
ipcMain.handle("bug:submitReport", async (_e: any, fields: any) => {
  return submitBugReportFromRenderer(fields);
});

// Authentication IPC Handlers
ipcMain.handle("auth:getUser", async () => {
  return authService.getCurrentUser();
});
ipcMain.handle("auth:getSession", async () => {
  return authService.getSession();
});
ipcMain.handle("auth:restoreSession", async () => {
  return authService.restoreSession();
});
ipcMain.handle("auth:startGoogleLogin", async () => {
  return authService.startGoogleLogin();
});
ipcMain.handle("auth:loginDev", async (_e: any, email: string, displayName?: string) => {
  return authService.loginWithDevUser(email, displayName);
});
ipcMain.handle("auth:logout", async () => {
  studioAuthAuthority.clearActiveContext();
  return authService.logoutAndClearWebSession();
});

// Preset IPC Handlers (Phase 8.5)
ipcMain.handle("preset:list", async () => {
  return store.getPresets();
});
ipcMain.handle("preset:get", async (_e: any, id: string) => {
  if (typeof id !== "string") throw new Error("Invalid preset id");
  return store.getPreset(id);
});
ipcMain.handle("preset:create", async (_e: any, name: string, items?: any[], color?: unknown) => {
  // Phase 10 Entitlement Check
  const entitlement = apiClient.getEffectiveEntitlement();
  if (entitlement.limits?.presets !== null && entitlement.limits?.presets !== undefined) {
    const currentPresets = store.getPresets();
    if (currentPresets.length >= entitlement.limits.presets) {
      throw new Error("ENTITLEMENT_LIMIT_REACHED: Preset limit reached.");
    }
  }

  return store.createPreset(name, items, color === undefined ? undefined : { color });
});
ipcMain.handle("preset:update", async (_e: any, id: string, patch: any) => {
  if (typeof id !== "string") throw new Error("Invalid preset id");
  if (patch && typeof patch === "object" && patch.color !== undefined) {
    // Phase H8: strict allowlist at the IPC boundary; store re-validates.
    assertPresetColor(patch.color);
  }
  return store.updatePreset(id, patch);
});
ipcMain.handle("preset:delete", async (_e: any, id: string) => {
  if (typeof id !== "string") throw new Error("Invalid preset id");
  return store.deletePreset(id);
});
ipcMain.handle("preset:addItems", async (_e: any, presetId: string, items: any[]) => {
  if (typeof presetId !== "string" || !Array.isArray(items)) throw new Error("Invalid arguments");
  return store.addAccountsToPreset(presetId, items);
});
ipcMain.handle("preset:removeItem", async (_e: any, presetId: string, accountId: string) => {
  if (typeof presetId !== "string" || typeof accountId !== "string") throw new Error("Invalid arguments");
  return store.removeAccountFromPreset(presetId, accountId);
});
ipcMain.handle("preset:open", async (_e: any, presetId: string, bounds?: any) => {
  if (typeof presetId !== "string") throw new Error("Invalid preset id");
  const preset = store.getPreset(presetId);
  if (!preset) throw new Error("Preset not found");

  // Phase 10 Entitlement Check
  const entitlement = apiClient.getEffectiveEntitlement();
  const resourceState = store.getResourceEntitlementState(entitlement.limits);

  // If Preset itself is LOCKED, block execution
  if (resourceState.lockedPresetIds.has(presetId)) {
    throw new Error("ENTITLEMENT_LIMIT_REACHED: Preset is locked. Upgrade to PRO to open this preset.");
  }

  const groups = store.getGroups();
  const accounts = store.getAccounts();
  const groupMap = new Map(groups.map(g => [g.id, g]));
  const accountMap = new Map(accounts.map(a => [a.id, a]));

  const validItems: { account: any; group: any; url?: string }[] = [];
  let skippedCount = 0;
  for (const item of preset.items) {
    const group = groupMap.get(item.group_id);
    const account = accountMap.get(item.account_id);
    if (group && account) {
      // If account or its group is locked, skip it
      if (resourceState.lockedAccountIds.has(account.id) || resourceState.lockedGroupIds.has(group.id)) {
        skippedCount++;
        continue;
      }
      validItems.push({ account, group, url: item.url });
    }
  }

  const clean = validateBounds(bounds);
  const effectiveBounds = clean || lastSingleBounds || getDefaultBounds();

  // Phase H: snapshot copied once per open; later preset edits do not touch open tabs.
  const presetSnapshot = buildPresetSnapshot(preset);

  let openedCount = 0;
  let firstTabId: string | null = null;
  let firstAccount: any = null;
  for (let i = 0; i < validItems.length; i++) {
    const { account, group, url } = validItems[i];
    const isFirst = i === 0;
    if (!isFirst) {
      // Stagger background tab creation slightly (150ms) to allow Chromium process host and Mojo to settle cleanly
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    const res = createTab(account, group, effectiveBounds, url || undefined, isFirst, presetSnapshot);
    if (isFirst && res?.tabId) {
      firstTabId = res.tabId;
      firstAccount = account;
    }
    openedCount++;
  }
  return { openedCount, skippedCount, activeTabId: firstTabId, activeAccount: firstAccount };
});

// Bulk Operations IPC Handlers (Phase 8.5)
ipcMain.handle("bulk:deleteAccounts", async (_e: any, accountIds: string[]) => {
  if (!Array.isArray(accountIds)) throw new Error("Invalid accountIds");
  return store.bulkDeleteAccounts(accountIds);
});
ipcMain.handle("bulk:archiveAccounts", async (_e: any, accountIds: string[]) => {
  if (!Array.isArray(accountIds)) throw new Error("Invalid accountIds");
  return store.bulkArchiveAccounts(accountIds);
});
ipcMain.handle("bulk:deleteGroups", async (_e: any, groupIds: string[]) => {
  if (!Array.isArray(groupIds)) throw new Error("Invalid groupIds");
  return store.bulkDeleteGroups(groupIds);
});
ipcMain.handle("bulk:archiveGroups", async (_e: any, groupIds: string[]) => {
  if (!Array.isArray(groupIds)) throw new Error("Invalid groupIds");
  return store.bulkArchiveGroups(groupIds);
});
ipcMain.handle("bulk:clearSessions", async (_e: any, accountIds: string[]) => {
  if (!Array.isArray(accountIds)) throw new Error("Invalid accountIds");
  const accounts = store.getAccounts();
  const accountMap = new Map(accounts.map(a => [a.id, a]));
  let clearedCount = 0;
  const failedIds: string[] = [];

  for (const aid of accountIds) {
    const acc = accountMap.get(aid);
    if (acc && acc.profileId) {
      try {
        await clearSessionSafe(acc.profileId);
        clearedCount++;
      } catch (err) {
        failedIds.push(aid);
      }
    } else {
      failedIds.push(aid);
    }
  }
  return { clearedCount, failedIds };
});
ipcMain.handle("bulk:deleteProfiles", async (_e: any, profileIds: string[]) => {
  if (!Array.isArray(profileIds)) throw new Error("Invalid profileIds");
  let deletedCount = 0;
  const failedIds: string[] = [];
  const isActive = (pid: string) => {
    for (const [, t] of tabs) if (t.state.profileId === pid) return true;
    if (accountWindows.has(pid)) {
      const w = accountWindows.get(pid);
      if (w && !w.isDestroyed()) return true;
    }
    return false;
  };
  for (const pid of profileIds) {
    try {
      await deleteProfile(pid, isActive);
      deletedCount++;
    } catch {
      failedIds.push(pid);
    }
  }
  return { deletedCount, failedIds };
});

// Global security: allow controlled webview attachment for Canvas Browser nodes, enforce secure navigation
app.on("web-contents-created", (_event:any, contents:any)=>{
  try {
    if (contents?.getType?.() === "webview") {
      contents.setBackgroundThrottling?.(false);
    }
  } catch {}
  contents.on("will-attach-webview", (_waEvent:any, webPreferences:any, _params:any)=> {
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    try { webPreferences.backgroundThrottling = false; } catch {}
  });
  contents.on("will-navigate", (event:any, url:string)=>{
    if(url.startsWith("file://") || url.startsWith("app://") || url.startsWith("http://localhost:5174") || url.startsWith("http://127.0.0.1:5174") || url === "about:blank" || url.startsWith("blob:") || url.startsWith("data:")) return;
    try{ 
      validateUrl(url); 
    }catch{ 
      event.preventDefault(); 
      return; 
    }
    if(/^(javascript|vbscript):/i.test(url)) event.preventDefault();
  });
});

function handleDownloadForSession(ses:any){
  try{
    ses.on("will-download", (_event:any, item:any)=>{
      try{
        // Creative Studio / Flow automation downloads set their own deterministic
        // save path from their own will-download listener. Step aside only for
        // those, so an ordinary user browsing Flow still gets the Save As dialog.
        if (isAutomationDownloadPending(ses)) return;

        const rawName = item.getFilename() || "download";
        // sanitize filename for suggested default in Save As dialog
        const base = path.basename(String(rawName));
        const safe = base.replace(/[^a-zA-Z0-9._\-\s]/g, "_").slice(0, 120) || "download";
        
        // Determine default download directory from settings (or fallback to user Downloads folder)
        let targetDir = app.getPath("downloads");
        try{
          const currentSettings = loadSettings();
          if(currentSettings.rememberLastDownloadLocation !== false && currentSettings.lastDownloadLocation){
            if(fs.existsSync(currentSettings.lastDownloadLocation)){
              targetDir = currentSettings.lastDownloadLocation;
            }
          }
        }catch{}

        // Standard browser procedure: prompt native OS "Save As..." dialog with suggested name & remembered directory
        if(typeof item.setSaveDialogOptions === "function"){
          item.setSaveDialogOptions({
            defaultPath: path.join(targetDir, safe),
          });
        }
        // By not calling item.setSavePath, Chromium automatically prompts user with standard Save As dialog

        console.log("[download] opened standard Save As dialog for:", safe, "defaultDir:", targetDir);

        item.on("done", (_e:any, state:string)=>{
          if(state === "completed"){
            const savedPath = item.getSavePath();
            console.log("[download] completed successfully:", savedPath);
            try{
              if(savedPath){
                const chosenDir = path.dirname(savedPath);
                const settings = loadSettings();
                if(settings.rememberLastDownloadLocation !== false && chosenDir && fs.existsSync(chosenDir)){
                  settings.lastDownloadLocation = chosenDir;
                  saveSettings(settings);
                  console.log("[download] remembered last download directory:", chosenDir);
                }
              }
            }catch(e:any){
              console.warn("[download] failed to save last download directory:", e?.message);
            }
          } else if(state === "cancelled"){
            console.log("[download] cancelled by user:", safe);
          } else {
            console.warn("[download] state ended with:", state);
          }
        });
      }catch(err:any){
        console.warn("[download] error:", err?.message);
      }
    });
  }catch{}
}

// Portable IPC
ipcMain.handle("portable:info", ()=> getPortableInfo());
ipcMain.handle("portable:openWorkspace", async ()=>{
  const info = getPortableInfo();
  shell.openPath(info.dataRoot);
  return { success:true, path: info.dataRoot };
});

app.whenReady().then(async ()=>{
  if (!gotLock) return;
  console.log("[app] whenReady, isDev:", isDev, "registering protocol and creating window");
  // Ensure portable dirs exist (also handles migration)
  try { ensurePortableDirs(); } catch {}
  // Creative Studio artifacts: one tidy Data/Studio tree, plus a one-time move
  // of old Data/output renders into Data/Studio/Exports/<project>/.
  try {
    ensureStudioLayout();
    const movedExports = migrateLegacyStudioOutput();
    if (movedExports > 0) console.log(`[studio] moved ${movedExports} legacy export(s) into Data/Studio/Exports`);
  } catch (e: any) {
    console.warn("[studio] folder setup skipped:", e?.message);
  }
  // Old downloads still sit in Data/cache/*; move them into the Studio tree and
  // repoint every stored reference so existing projects keep their media.
  try {
    const downloadMigration = migrateLegacyStudioDownloads();
    const repairedRefs = repairLegacyOutputReferences();
    const sqliteChanges = rewriteSqliteJobPaths(sqliteJobStore.getDb(), downloadMigration.relocated);
    if (downloadMigration.moved > 0 || repairedRefs > 0 || sqliteChanges > 0) {
      // Managers loaded their stores before the files moved; refresh them so this
      // session already plays media from the new locations.
      try { studioProjectManager.reload(); } catch {}
      try { assetManager.reload(); } catch {}
      try { studioJobManager.reloadJobs(); } catch {}
      console.log(
        `[studio] migrated ${downloadMigration.moved} legacy download(s), ` +
        `repaired ${repairedRefs} stale export reference(s), ` +
        `rewrote ${downloadMigration.rewrittenRefs} JSON reference(s) and ${sqliteChanges} SQLite row(s)` +
        (downloadMigration.backupDir ? `; backup: ${downloadMigration.backupDir}` : "")
      );
    }
    if (downloadMigration.failed > 0) {
      console.warn(`[studio] ${downloadMigration.failed} legacy file(s) could not be moved`);
    }
  } catch (e: any) {
    console.warn("[studio] legacy download migration skipped:", e?.message);
  }
  // Reconcile any pending self-update from a previous run BEFORE the window
  // (and renderer update polling) observes state. Never touches Data/.
  try { await reconcilePendingUpdateOnBoot(); } catch (e: any) { console.warn("[updater] boot reconcile failed:", e?.message); }
  // Ensure device identity is securely persisted with DPAPI now that app is ready
  try {
    apiClient.ensureDeviceIdentityPersisted();
    console.log("[app] Device ID:", apiClient.getDeviceId());
  } catch (err: any) {
    console.error("[app] Device identity persistence failed:", err?.message);
  }
  // Load authenticated session now that app is ready
  try {
    authService.loadSessionFromDisk();
  } catch {}
  // Writable check at ready time (second defence)
  const wc = checkWritable();
  if (!wc.writable) {
    dialog.showErrorBox("Workspace Not Writable", `Account Manager cannot write to:\n${wc.dataRoot}\n\n${wc.error || ""}\n\nPlease move to a writable folder.`);
    app.quit();
    return;
  }

  protocol.handle('app', (request) => {
    try {
      const url = new URL(request.url);
      let relativePath = decodeURIComponent(url.pathname);
      if (relativePath.startsWith("/")) relativePath = relativePath.slice(1);
      if (!relativePath || relativePath === "") relativePath = "index.html";
      
      const distCandidates = [
        path.resolve(path.join(__dirname, "../dist")),
        path.resolve(path.join(__dirname, "../../dist")),
        path.resolve(path.join(app.getAppPath(), "desktop/dist")),
        path.resolve(path.join(app.getAppPath(), "dist")),
      ];
      const distDir = distCandidates.find(d => fs.existsSync(d)) || distCandidates[0];
      const targetPath = path.resolve(path.join(distDir, relativePath));

      if (!targetPath.startsWith(distDir + path.sep) && targetPath !== distDir) {
        return new Response("Forbidden", { status: 403 });
      }

      if (fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
        const fileUrl = `file:///${targetPath.replace(/\\/g, '/')}`;
        return net.fetch(fileUrl);
      } else {
        const indexUrl = `file:///${path.join(distDir, "index.html").replace(/\\/g, '/')}`;
        return net.fetch(indexUrl);
      }
    } catch (e: any) {
      console.error("[protocol:app] error handling request:", e?.message);
      return new Response("Error", { status: 500 });
    }
  });

  // Media protocol for serving local Studio video clips safely to renderer.
  // Chromium only allows video.currentTime seeking when the response advertises
  // byte ranges and answers Range requests with 206. Returning a plain 200
  // stream (the previous behavior) made every clip report seekable [0,0], so the
  // picture stayed frozen while the playhead moved.
  protocol.handle('media', async (request) => {
    try {
      const url = new URL(request.url);
      let filePath = decodeURIComponent(url.pathname);
      if (process.platform === 'win32' && filePath.startsWith('/') && filePath.charAt(2) === ':') {
        filePath = filePath.slice(1);
      }
      const resolved = path.resolve(filePath);
      if (!fs.existsSync(resolved)) {
        return new Response("Not Found", { status: 404 });
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) return new Response("Not Found", { status: 404 });

      const total = stat.size;
      const ext = path.extname(resolved).toLowerCase();
      const mimeTypes: Record<string, string> = {
        '.mp4': 'video/mp4',
        '.m4v': 'video/mp4',
        '.mov': 'video/quicktime',
        '.webm': 'video/webm',
        '.mkv': 'video/x-matroska',
        '.mp3': 'audio/mpeg',
        '.m4a': 'audio/mp4',
        '.aac': 'audio/aac',
        '.wav': 'audio/wav',
        '.ogg': 'audio/ogg',
        '.flac': 'audio/flac',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.bmp': 'image/bmp',
        '.ico': 'image/x-icon',
      };
      if (!mimeTypes[ext]) {
        return new Response("Unsupported Media Type", { status: 415 });
      }
      const headers = new Headers();
      headers.set('Content-Type', mimeTypes[ext] || 'application/octet-stream');
      // Expose CORS on media responses so the renderer may draw decoded video
      // frames into a canvas (timeline thumbnail strips). Without this header
      // the canvas is tainted and every toDataURL() call throws.
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Access-Control-Allow-Headers', '*');
      headers.set('Accept-Ranges', 'bytes');

      const rangeHeader = request.headers.get('range');
      let start = 0;
      let end = Math.max(0, total - 1);
      let status = 200;
      if (rangeHeader) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        const suffixLength = match && !match[1] && match[2] ? Number(match[2]) : NaN;
        if (!match) {
          headers.set('Content-Range', `bytes */${total}`);
          return new Response(null, { status: 416, headers });
        }
        if (Number.isFinite(suffixLength)) {
          start = Math.max(0, total - suffixLength);
          end = Math.max(0, total - 1);
        } else {
          start = match[1] ? Number(match[1]) : 0;
          end = match[2] ? Number(match[2]) : Math.max(0, total - 1);
          end = Math.min(end, Math.max(0, total - 1));
        }
        if (start < 0 || start >= total || end < start) {
          headers.set('Content-Range', `bytes */${total}`);
          return new Response(null, { status: 416, headers });
        }
        status = 206;
        headers.set('Content-Range', `bytes ${start}-${end}/${total}`);
      }

      const length = total === 0 ? 0 : end - start + 1;
      headers.set('Content-Length', String(length));
      if (request.method === 'HEAD' || length === 0) {
        return new Response(null, { status, headers });
      }
      const stream = fs.createReadStream(resolved, { start, end });
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status, headers });
    } catch (e: any) {
      return new Response(e.message, { status: 500 });
    }
  });

  // Register the Windows taskbar identity before the window exists, so Windows
  // groups the button under the Account Manager icon rather than Electron's.
  const resolvedAppIconPath = getAppIconPath();
  ensureDevTaskbarIdentity(resolvedAppIconPath);
  ensurePackagedTaskbarIdentity(resolvedAppIconPath);
  createMainWindow();
  startSleepingTabsMonitor();

  // Initialize Google Flow Controller Service & Auto-Pilot Orchestrator
  try {
    const tabPreloadPath = path.join(__dirname, "tabPreload.cjs");
    googleFlowService.init({
      tabsMap: tabs,
      store,
      createTabFn: (acc: any, grp: any, b?: any, url?: string, act: boolean = false) => createTab(acc, grp, b, url, act),
      showTabFn: (tabId: string, b?: any) => showTab(tabId, b),
      getMainWindowFn: () => mainWindow,
      WebContentsViewCtor,
      setupProfileSession: (partition: string) => setupProfileSession(partition),
      tabPreloadPath,
      isDev,
    });
    // Reap jobs whose in-memory monitor died (crashed webview, dev reload)
    // instead of leaving them non-terminal forever.
    googleFlowService.startStaleJobReaper();
    autoPilotOrchestrator.init({
      getMainWindow: () => mainWindow,
      store,
    });
    workflowExecutionService.init({
      sink: ({ type, execution }) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send("studio:execution:event", { type, execution });
          try {
            const progress = Math.max(0, Math.min(100, Number(execution?.progressPercent) || 0));
            if (execution?.status === "running" || execution?.status === "validating" || execution?.status === "queued") {
              mainWindow.setProgressBar(progress / 100);
            } else {
              mainWindow.setProgressBar(-1);
            }
          } catch {}
        }
        const terminal = execution?.status === "completed" || execution?.status === "failed" || execution?.status === "cancelled";
        if (terminal && Notification.isSupported()) {
          try {
            const title = execution?.status === "completed" ? "Auto-Pilot selesai" : execution?.status === "failed" ? "Auto-Pilot gagal" : execution?.status === "cancelled" ? "Auto-Pilot dibatalkan" : "Auto-Pilot terblokir";
            const body = execution?.error || execution?.masterVideoPath || `Proyek ${execution?.projectId || ""}`.trim();
            new Notification({ title, body }).show();
          } catch {}
        }
        try {
          if (app.dock) app.dock.setBadge(workflowExecutionService.hasActiveExecutions() ? String(workflowExecutionService.listActiveExecutions().length) : "");
        } catch {}
      },
    });
  } catch (flowInitErr) {
    console.warn("[main] Failed to init googleFlowService:", flowInitErr);
  }
app.whenReady().then(() => {
  // Cold-restart Recovery Scan for Persistent SQLite Job Queue
  try {
    void studioJobManager.scanAndRecoverJobs().catch((scanErr) => {
      console.warn("[main] Job recovery scan warning:", scanErr);
    });
  } catch (scanInitErr) {
    console.warn("[main] Failed to run startup job recovery scan:", scanInitErr);
  }

  // Detect accounts whose provider session expired. Never delete them here:
  // cookies can still be mid-rotation at startup, and deleting would erase the
  // workspace entry of a still-valid account.
  try {
    void accountAuthLifecycle.purgeLoggedOutAccounts(undefined, { deleteAccounts: false }).catch((purgeErr) => {
      console.warn("[main] Account purge error:", purgeErr);
    });
  } catch {}

  if (!isDev) {
    void updater.checkForUpdates(undefined, { silent: true }).catch(() => undefined);
    startPeriodicUpdateChecks();
  }
});
  app.on("activate", ()=>{ console.log("[app] activate"); if(BrowserWindow.getAllWindows().length===0) createMainWindow(); });
});
app.on("window-all-closed", ()=>{
  const wins = BrowserWindow.getAllWindows().length;
  const tabCount = tabs.size;
  console.log("[app] window-all-closed wins="+wins+" tabs="+tabCount+" quitting:", process.platform);
  // Guard: jangan quit jika masih ada tab aktif atau mainWindow belum destroyed (popup window.close() tidak boleh quit app)
  if(mainWindow && !mainWindow.isDestroyed()) return;
  if(process.platform!=="darwin") app.quit();
});
let providerCookiesFlushedBeforeQuit = false;
app.on("before-quit", (e:any)=>{
  if (sleepingTabsCheckTimer) {
    clearInterval(sleepingTabsCheckTimer);
    sleepingTabsCheckTimer = null;
  }
  try {
    if (workflowExecutionService?.hasActiveExecutions?.()) {
      const choice = dialog.showMessageBoxSync((mainWindow as any) || undefined, {
        type: "warning",
        buttons: ["Batal", "Tutup dan batalkan eksekusi"],
        defaultId: 0,
        cancelId: 0,
        title: "Auto-Pilot masih berjalan",
        message: "Ada eksekusi Auto-Pilot yang masih berjalan. Menutup aplikasi akan membatalkannya; shot yang sudah selesai disimpan dan bisa dilanjutkan nanti.",
      });
      if (choice === 0) {
        e.preventDefault();
        return;
      }
      try { workflowExecutionService.listActiveExecutions().forEach((run) => workflowExecutionService.cancelExecution(run.executionId)); } catch {}
    }
  } catch {}
  try { store.flushWorkspaceSave(); } catch {} // Phase P: persist coalesced timestamps before shutdown
  // Provider sessions (Dola rotates its sessionid while a chat is open) must be
  // written to disk BEFORE the process exits. A fire-and-forget flush loses
  // the rotated cookie and the next launch opens the provider already logged
  // out, so hold the quit for a bounded flush and then quit for real.
  if (!providerCookiesFlushedBeforeQuit) {
    e.preventDefault();
    providerCookiesFlushedBeforeQuit = true;
    const finishQuit = () => {
      try { void flowSessionManager.shutdownAll(); } catch {}
      console.log("[app] before-quit cookies flushed");
      app.quit();
    };
    Promise.race([
      flushAccountSessions().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]).finally(finishQuit);
    return;
  }
  try { void flowSessionManager.shutdownAll(); } catch {}
  console.log("[app] before-quit", e?.preventDefault ? "preventable" : "");
});
app.on("will-quit", ()=> console.log("[app] will-quit"));
app.on("quit", (_e:any, code:number)=> console.log("[app] quit code", code));
