import { useEffect, useState, useMemo, useRef } from "react";
import type { Group, Account, BrowserState, Preset, PresetItem } from "./types";
import { uid, isElectron } from "./lib/utils";
import { pickRestorePlan, shouldAttemptRestore, shouldPersistTabs } from "./lib/restorePlan";
import { fallbackStore } from "./lib/storage-fallback";
import {
  Search,
  Settings,
  HelpCircle,
  LayoutDashboard,
  HardDrive,
  Plus,
  Pencil,
  Trash2,
  Eraser,
  Play,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ExternalLink,
  X,
  Pin,
  PinOff,
  Copy,
  Puzzle,
  ChevronDown,
  ChevronUp,
  ChevronRight,
  ShieldCheck,
  Shield,
  FolderOpen,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  PanelLeftClose,
  PanelLeftOpen,
  Globe,
  Layers,
  Database,
  Lock,
  Eye,
  RefreshCw,
  Activity,
  User,
  Info,
  GripVertical,
  Download,
  LogOut,
  Key,
  BookmarkCheck,
  CheckSquare,
  Square,
  ListChecks,
  Archive,
  ShieldAlert,
  MoreVertical,
  Star,
  WifiOff,
  Bug,
  LayoutGrid,
  Settings as SettingsIcon,
  Maximize2,
  Film,
  Mic
} from "lucide-react";
import { reconcileMultiViewOrder, reorderArray, calculatePaneNativeBounds } from "./lib/multiView";
import appIconImg from "./assets/app_icon.png";
import logoFolderImg from "./assets/logo_folder_transparent.png";
import logoBadgeImg from "./assets/logo_badge.png";
import { translations, type Language } from "./lib/translations";
import { BugReportModal, type AnonymousReason, type BugCategory } from "./components/BugReportModal";
import { getLastRendererDiagnostic, installRendererErrorHooks } from "./lib/diagnostics";
import { evaluateResourceEntitlement } from "../../shared/api-types";
import { PRESET_COLOR_TOKENS, PRESET_COLOR_STYLES, defaultPresetColorFor, isPresetColorToken, resolvePresetColor, type PresetColorToken } from "../../shared/presetColor";

import { FeedbackCard } from "./components/FeedbackCard";
import { ManageExtensionsModal } from "./components/extensions/ManageExtensionsModal";
import { AccountProxySelector } from "./components/AccountProxySelector";
import { TtsSettingsPanel } from "./components/TtsSettingsPanel";
import { CreativeStudioView } from "./studio/CreativeStudioView";
import { StudioQuotaBadge } from "./studio/StudioQuotaBadge";
import { StudioStreakBadge } from "./studio/StudioStreakBadge";
import { StudioSkinPicker } from "./studio/StudioSkinPicker";
import { initializeStudioSkinTheme, syncStudioSkinWithStreak } from "./studio/studioSkinTheme";
import { ThemeGallery } from "./theme/ThemeGallery";
import { rememberUnlocked, resolveUnlockedThemeId } from "./theme/unlockLadder";
import { touchWinstreak, unlockTierFromEntitlement, winstreakDaysFrom } from "./lib/winstreak";
import {
  APPEARANCE_DEFAULTS,
  applyAppearance,
  normalizeAppearance,
  storeAppearance,
  type AppearanceSettings,
} from "./theme/themeEngine";
import type { ExtensionRecord } from "./types";


function api(){ return isElectron() ? (window as any).api : (fallbackStore as any); }

const store = {
  getGroups: () => (isElectron() ? (window as any).api.getGroups() : fallbackStore.getGroups()),
  getAccounts: () => (isElectron() ? (window as any).api.getAccounts() : fallbackStore.getAccounts()),
  addGroup: (g: any) => (isElectron() ? (window as any).api.addGroup(g) : fallbackStore.addGroup(g)),
  updateGroup: (id: string, patch: any) => (isElectron() ? (window as any).api.updateGroup(id, patch) : fallbackStore.updateGroup(id, patch)),
  deleteGroup: (id: string) => (isElectron() ? (window as any).api.deleteGroup(id) : fallbackStore.deleteGroup(id)),
  reorderGroups: (ids: string[]) => (isElectron() ? (window as any).api.reorderGroups(ids) : Promise.resolve()),
  addAccount: (a: any) => (isElectron() ? (window as any).api.addAccount(a) : fallbackStore.addAccount(a)),
  updateAccount: (id: string, patch: any) => (isElectron() ? (window as any).api.updateAccount(id, patch) : fallbackStore.updateAccount(id, patch)),
  deleteAccount: (id: string) => (isElectron() ? (window as any).api.deleteAccount(id) : fallbackStore.deleteAccount(id)),
  clearAccountData: (profileId: string) => (isElectron() ? (window as any).api.clearAccountData(profileId) : fallbackStore.clearAccountData()),
  launchAccount: (account: any, groupUrl: string) => (isElectron() ? (window as any).api.launchAccount(account, groupUrl) : fallbackStore.launchAccount()),
  exportDB: () => (isElectron() ? (window as any).api.exportDB() : fallbackStore.exportDB()),
  importDB: (data: any) => (isElectron() ? (window as any).api.importDB(data) : fallbackStore.importDB(data)),
  getDBPath: () => (isElectron() ? (window as any).api.getDBPath() : Promise.resolve("local-db")),
  getProfilePath: (pid: string) => (isElectron() ? (window as any).api.getProfilePath(pid) : Promise.resolve("")),
  // Presets & Bulk (Phase 8.5)
  getPresets: () => (isElectron() && (window as any).api?.presetList ? (window as any).api.presetList() : fallbackStore.presetList()),
  getPreset: (id: string) => (isElectron() && (window as any).api?.presetGet ? (window as any).api.presetGet(id) : fallbackStore.presetGet(id)),
  createPreset: (name: string, items?: any[], color?: PresetColorToken) => (isElectron() && (window as any).api?.presetCreate ? (window as any).api.presetCreate(name, items, color) : fallbackStore.presetCreate(name, items, color)),
  updatePreset: (id: string, patch: any) => (isElectron() && (window as any).api?.presetUpdate ? (window as any).api.presetUpdate(id, patch) : fallbackStore.presetUpdate(id, patch)),
  deletePreset: (id: string) => (isElectron() && (window as any).api?.presetDelete ? (window as any).api.presetDelete(id) : fallbackStore.presetDelete(id)),
  addPresetItems: (presetId: string, items: any[]) => (isElectron() && (window as any).api?.presetAddItems ? (window as any).api.presetAddItems(presetId, items) : fallbackStore.presetAddItems(presetId, items)),
  removePresetItem: (presetId: string, itemIdOrAccountId: string) => (isElectron() && (window as any).api?.presetRemoveItem ? (window as any).api.presetRemoveItem(presetId, itemIdOrAccountId) : fallbackStore.presetRemoveItem(presetId, itemIdOrAccountId)),
  openPreset: (presetId: string, bounds?: any) => (isElectron() && (window as any).api?.presetOpen ? (window as any).api.presetOpen(presetId, bounds) : fallbackStore.presetOpen(presetId)),
  bulkDeleteAccounts: (accountIds: string[]) => (isElectron() && (window as any).api?.bulkDeleteAccounts ? (window as any).api.bulkDeleteAccounts(accountIds) : fallbackStore.bulkDeleteAccounts(accountIds)),
  bulkArchiveAccounts: (accountIds: string[]) => (isElectron() && (window as any).api?.bulkArchiveAccounts ? (window as any).api.bulkArchiveAccounts(accountIds) : fallbackStore.bulkArchiveAccounts(accountIds)),
  bulkDeleteGroups: (groupIds: string[]) => (isElectron() && (window as any).api?.bulkDeleteGroups ? (window as any).api.bulkDeleteGroups(groupIds) : fallbackStore.bulkDeleteGroups(groupIds)),
  bulkArchiveGroups: (groupIds: string[]) => (isElectron() && (window as any).api?.bulkArchiveGroups ? (window as any).api.bulkArchiveGroups(groupIds) : fallbackStore.bulkArchiveGroups(groupIds)),
  bulkClearSessions: (accountIds: string[]) => (isElectron() && (window as any).api?.bulkClearSessions ? (window as any).api.bulkClearSessions(accountIds) : fallbackStore.bulkClearSessions(accountIds)),
};

function faviconFor(url:string){
  try{ 
    let clean = url.trim().replace(/^(https?:\/\/)+/gi, "");
    const h = new URL("https://" + clean).hostname; 
    return "https://www.google.com/s2/favicons?domain=" + h + "&sz=64"; 
  }catch{ 
    return ""; 
  }
}

function groupInitials(n:string){ return (n || "GP").slice(0,2).toUpperCase(); }

function timeAgo(ts?:number){ 
  if(!ts) return "Never"; 
  const d=Date.now()-ts; 
  const s=Math.floor(d/1000); 
  if(s<60) return "just now"; 
  const m=Math.floor(s/60); 
  if(m<60) return m+"m ago"; 
  const hr=Math.floor(m/60); 
  if(hr<24) return hr+"h ago"; 
  return Math.floor(hr/24)+"d ago"; 
}

function validUrl(u:string){
  if(!u || !u.trim()) throw new Error("URL wajib");
  let raw = u.trim().replace(/^(https?:\/\/)+/gi, "").trim();
  if(!raw.includes(".") && !raw.includes("://") && raw!=="localhost") throw new Error("URL invalid: masukkan domain yang valid");
  let url = "https://" + raw;
  try{ 
    const p = new URL(url); 
    if(!["http:","https:"].includes(p.protocol)) throw new Error("Hanya http/https"); 
    if(p.hostname.length < 3) throw new Error("Hostname terlalu pendek"); 
    if(!p.hostname.includes(".") && p.hostname!=="localhost") throw new Error("Hostname invalid"); 
    return p.toString(); 
  }catch(e:any){ 
    throw new Error(e.message || "URL invalid"); 
  }
}

type Tab = {
  id: string;
  accountId: string;
  groupId: string;
  profileId: string;
  url: string;
  title: string;
  favicon: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  pinned?: boolean;
  isSleeping?: boolean;
  // Phase H: preset-origin snapshot (present only for tabs opened via preset:open)
  presetId?: string;
  presetName?: string;
  presetColor?: PresetColorToken;
};

function presetAccent(tab: { presetColor?: unknown; presetId?: string }, presetIdHint = ""): { dot: string } | null {
  if (!tab.presetId) return null;
  const style = PRESET_COLOR_STYLES[resolvePresetColor(tab.presetColor, tab.presetId || presetIdHint)];
  return { dot: style.dot };
}

export default function App(){
  const [groups,setGroups] = useState<Group[]>([]);
  const [accounts,setAccounts] = useState<Account[]>([]);
  const accountsRef = useRef<Account[]>([]);
  accountsRef.current = accounts;
  const [presets, setPresets] = useState<Preset[]>([]);
  const [sel,setSel] = useState<string|null>(null);
  const [search,setSearch] = useState("");
  const [dashFilter,setDashFilter] = useState<"all"|"active"|"recent"|"fav">("all");
  const [favoriteGroupIds,setFavoriteGroupIds] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem("favoriteGroups") || "[]"); } catch { return []; }
  });
  const toggleFavoriteGroup = (id: string) => {
    setFavoriteGroupIds(prev => {
      const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
      try { localStorage.setItem("favoriteGroups", JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const [collapsedSidebar,setCollapsedSidebar] = useState(() => {
    try {
      return localStorage.getItem("collapsedSidebar") === "1";
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (!isElectron()) return;
    (window as any).api?.sidebarSetCollapsed?.(collapsedSidebar).catch(() => {});
  }, [collapsedSidebar]);
  const [collapsedGroups,setCollapsedGroups] = useState<Record<string,boolean>>({});
  const [view,setView] = useState<"dashboard"|"browser"|"storage"|"presets"|"studio">("dashboard");
  // Creative Studio owns the live Google Flow webview. Leaving the studio for
  // Workspace used to unmount the whole studio, destroying that webview and any
  // running Auto-Pilot. Once opened, the studio stays mounted (hidden) for the
  // rest of the session — same trick already used for the studio's own tabs.
  const [studioMounted, setStudioMounted] = useState(view === "studio");
  useEffect(() => {
    if (view === "studio") setStudioMounted(true);
  }, [view]);
  const [studioAutoPilotRunning, setStudioAutoPilotRunning] = useState(false);
  const [isBulkMode, setIsBulkMode] = useState(false);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [showCreatePreset, setShowCreatePreset] = useState(false);
  const [editingPreset, setEditingPreset] = useState<Preset | null>(null);
  const [presetNameInput, setPresetNameInput] = useState("");
  const [presetColorInput, setPresetColorInput] = useState<PresetColorToken>("emerald");
  const [presetSelectedAccounts, setPresetSelectedAccounts] = useState<{ id?: string; tabId?: string; groupId: string; accountId: string; url?: string }[]>([]);

  // Phase H5: deterministic defaults — new presets cycle by count (stable for
  // the same workspace state); legacy records derive from their stable id.
  function defaultColorForNewPreset(): PresetColorToken {
    return PRESET_COLOR_TOKENS[presets.length % PRESET_COLOR_TOKENS.length];
  }
  function effectivePresetColor(p: Preset | null | undefined): PresetColorToken {
    if (!p) return defaultColorForNewPreset();
    return resolvePresetColor(p.color, p.id);
  }
  const [showProUpgradeModal, setShowProUpgradeModal] = useState(false);
  const [showBulkDeletePreview, setShowBulkDeletePreview] = useState(false);
  const [showBulkClearSessionPreview, setShowBulkClearSessionPreview] = useState(false);
  const [showBulkAddToPreset, setShowBulkAddToPreset] = useState(false);
  const [bulkTargetPresetId, setBulkTargetPresetId] = useState<string>("new");
  const [bulkNewPresetName, setBulkNewPresetName] = useState<string>("");
  const [bulkResultModal, setBulkResultModal] = useState<{ title: string; message: string; details?: string[] } | null>(null);
  const [groupToDelete, setGroupToDelete] = useState<Group | null>(null);
  // Web Hub State (Dashboard Embedded Portal)
  const [webHubLoading, setWebHubLoading] = useState(true);
  const [webHubOffline, setWebHubOffline] = useState(!navigator.onLine);
  const [webHubKey, setWebHubKey] = useState(0);

  useEffect(() => {
    const handleOnline = () => { setWebHubOffline(false); setWebHubLoading(true); };
    const handleOffline = () => { setWebHubOffline(true); setWebHubLoading(false); };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, []);

  const [active,setActive] = useState<Account|null>(null);
  const [bState,setBState] = useState<BrowserState|null>(null);
  const [addr,setAddr] = useState("");
  const isAddrFocusedRef = useRef(false);
  const browserRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  // Prevents syncBounds from calling tabsSetVisible(false) while a tab is being created.
  // Without this, setView("browser") runs before setActiveTabId, causing the useEffect
  // to see !activeTabId and hide/detach the view right as main.ts is loading the URL.
  const isOpeningTabRef = useRef(false);
  // Track tabs that have received an automatic initial paint reload to present swapchain buffer
  const autoRefreshedTabsRef = useRef<Set<string>>(new Set());
  const [focusMode,setFocusMode] = useState(false);
  const [zoomPercent,setZoomPercent] = useState(100);
  const [zoomIndicator,setZoomIndicator] = useState<{ percent:number; seq:number } | null>(null);
  const zoomIndicatorTimerRef = useRef<any>(null);
  const [findOpen,setFindOpen] = useState(false);
  const [findQuery,setFindQuery] = useState("");
  const [findResult,setFindResult] = useState({activeMatchOrdinal:0,matches:0});
  const [dbPath,setDbPath] = useState("");
  const [showG,setShowG] = useState(false); 
  const [editG,setEditG] = useState<Group|null>(null);
  const [gName,setGName] = useState(""); 
  const [gUrl,setGUrl] = useState("https://"); 
  const [gDesc,setGDesc] = useState("");
  const [gPreview,setGPreview] = useState<any>(null);
  const [gLoading,setGLoading] = useState(false);
  const [gError,setGError] = useState("");
  const [showA,setShowA] = useState(false); 
  const [editA,setEditA] = useState<Account|null>(null);
  const [aName,setAName] = useState(""); 
  const [aGid,setAGid] = useState(""); 
  const [aNotes,setANotes] = useState(""); 
  const [aPid,setAPid] = useState("");
  const [showSet,setShowSet] = useState(false); 
  const [confirmDel,setConfirmDel] = useState(true);
  const [restoreTabs,setRestoreTabs] = useState(()=>{
    try{ return localStorage.getItem("restoreTabs")==="true"; }catch{ return false; }
  });
  // Phase P QA fix: restore/persist decisions wait for authoritative settings.
  const [settingsLoaded,setSettingsLoaded] = useState(false);
  const restoreDecisionRef = useRef(false);
  const [lang, setLang] = useState<Language>(() => {
    try { return (localStorage.getItem("app_lang") as Language) || "id"; } catch { return "id"; }
  });
  const t = translations[lang] || translations.id;

  const changeLanguage = async (newLang: Language) => {
    setLang(newLang);
    try { localStorage.setItem("app_lang", newLang); } catch {}
    const s = { ...appSettings, language: newLang };
    setAppSettings(s);
    if (isElectron()) {
      try { await (window as any).api.saveSettings(s); } catch {}
    }
  };

  const DEFAULT_FREE_ENTITLEMENT: any = {
    user: { id: "local_user", email: "", display_name: "Local User", role: "USER" },
    license: { plan: "FREE", licenseType: "FREE", status: "ACTIVE", activatedAt: null, expiresAt: null },
    device: { device_id: "local_dev", status: "ACTIVE", registered: false },
    limits: { accounts: 10, groups: 5, presets: 1, devices: 1 },
    features: {
      unlimited_groups: false,
      unlimited_accounts: false,
      unlimited_presets: false,
      unlimited_devices: false,
      // v1.4.0: Extension management is FREE for all users
      extension_management: true,
      max_groups: 5,
      max_accounts: 10,
      max_presets: 1,
      max_devices: 1,
    },
    verified_at: 0,
  };

  const [settingsTab,setSettingsTab] = useState<"general"|"appearance"|"storage"|"privacy"|"backup"|"license"|"tts"|"about"|"extensions">("general");
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [entitlement, setEntitlement] = useState<any>(DEFAULT_FREE_ENTITLEMENT);
  const [isEntitlementResolving, setIsEntitlementResolving] = useState(false);
  const licenseResolutionRef = useRef(0);
  const [licenseKeyInput, setLicenseKeyInput] = useState("");
  const [isActivatingLicense, setIsActivatingLicense] = useState(false);
  const [licenseFeedback, setLicenseFeedback] = useState<{ success: boolean; msg: string } | null>(null);
  const [deviceLimitReached, setDeviceLimitReached] = useState(false);
  // Account-level license snapshot, kept only when the server accepted the
  // account but denied this device a slot. Display only: PRO capabilities and
  // quotas are always read from `entitlement`.
  const [accountLicense, setAccountLicense] = useState<any>(null);

  // In-App Rating & Feedback (Phase 15)
  const [showFeedbackCard, setShowFeedbackCard] = useState(false);
  // Extensions (Phase 12.2, restored for v1.4.0)
  const [showManageExtensions, setShowManageExtensions] = useState(false);
  const [showExtensionsMenu, setShowExtensionsMenu] = useState(false);
  const [installedExtensions, setInstalledExtensions] = useState<ExtensionRecord[]>([]);

  const refreshExtensions = async () => {
    if (isElectron() && (window as any).api?.extensionsList) {
      try {
        const list = await (window as any).api.extensionsList();
        setInstalledExtensions(list || []);
      } catch {}
    }
  };

  // Bug Reporter (Phase J)
  const [showBugReporter, setShowBugReporter] = useState(false);
  const [bugInitialCategory, setBugInitialCategory] = useState<BugCategory>("BUG");
  const [bugAnonReason, setBugAnonReason] = useState<AnonymousReason | null>(null);

  function openBugReporter(opts?: { category?: BugCategory; anonymousReason?: AnonymousReason | null }) {
    setBugInitialCategory(opts?.category || "BUG");
    setBugAnonReason(opts?.anonymousReason ?? null);
    // Forward the latest sanitized renderer event so main-side diagnostics
    // include renderer context (fire-and-forget; main re-validates).
    try {
      const latest = getLastRendererDiagnostic();
      if (latest && isElectron() && (window as any).api?.bugRecordError) {
        (window as any).api.bugRecordError(latest).catch(() => {});
      }
    } catch {}
    setShowBugReporter(true);
  }
  const FEEDBACK_STORAGE_KEY = "account_manager_feedback_state";
  interface FeedbackLocalState {
    hasSubmitted: boolean;
    snoozeUntil: number;
    actionCount: number;
  }
  const getFeedbackState = (): FeedbackLocalState => {
    try {
      const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { hasSubmitted: false, snoozeUntil: 0, actionCount: 0 };
  };
  const saveFeedbackState = (patch: Partial<FeedbackLocalState>) => {
    try {
      const cur = getFeedbackState();
      localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify({ ...cur, ...patch }));
    } catch {}
  };
  const incrementActionCount = () => {
    const cur = getFeedbackState();
    saveFeedbackState({ actionCount: (cur.actionCount || 0) + 1 });
  };

  const isDeviceLimitError = (error: any) => {
    const text = `${error?.code || ""} ${error?.message || error || ""}`.toUpperCase();
    return text.includes("ACTIVATION_LIMIT_REACHED") || text.includes("ACTIVATION LIMIT");
  };

  const loadLicenseInfo = async (authenticatedUser: any = currentUser) => {
    const resolutionId = ++licenseResolutionRef.current;
    if (!authenticatedUser) {
      if (isElectron() && (window as any).api?.platformGetCachedEntitlement) {
        try {
          const ent = await (window as any).api.platformGetCachedEntitlement();
          if (resolutionId !== licenseResolutionRef.current) return;
          setEntitlement(ent || DEFAULT_FREE_ENTITLEMENT);
        } catch {
          if (resolutionId === licenseResolutionRef.current) setEntitlement(DEFAULT_FREE_ENTITLEMENT);
        }
      } else {
        setEntitlement(DEFAULT_FREE_ENTITLEMENT);
      }
      setDeviceLimitReached(false);
      setAccountLicense(null);
      setIsEntitlementResolving(false);
      return;
    }
    setIsEntitlementResolving(true);
    if (isElectron() && (window as any).api?.platformVerifyLicense) {
      try {
        const ent = await (window as any).api.platformVerifyLicense();
        if (resolutionId !== licenseResolutionRef.current) return;
        if (ent) {
          setEntitlement(ent);
          setDeviceLimitReached(false);
          setAccountLicense(null);
          // The device now holds a slot: a previous denial message is stale.
          setLicenseFeedback(null);
        }
      } catch (error: any) {
        if (resolutionId !== licenseResolutionRef.current) return;
        const atLimit = isDeviceLimitError(error);
        setDeviceLimitReached(atLimit);
        let fallbackEnt: any = null;
        let accountEnt: any = null;
        if (atLimit && isElectron() && (window as any).api?.platformFetchLicenseMe) {
          // The device was denied a slot, but the account's license itself is
          // authoritative here. Read it so the UI reports PRO/LIFETIME instead
          // of claiming the account is FREE.
          try {
            accountEnt = await (window as any).api.platformFetchLicenseMe();
            if (resolutionId !== licenseResolutionRef.current) return;
          } catch {}
        }
        setAccountLicense(accountEnt);
        if (!atLimit && isElectron() && (window as any).api?.platformGetCachedEntitlement) {
          try {
            fallbackEnt = await (window as any).api.platformGetCachedEntitlement();
            if (resolutionId !== licenseResolutionRef.current) return;
          } catch {}
        }
        setEntitlement(fallbackEnt || DEFAULT_FREE_ENTITLEMENT);
        setLicenseFeedback({
          success: false,
          msg: atLimit
            ? (accountEnt?.license
                ? `Perangkat ini belum terdaftar. Lisensi ${accountEnt.license.plan} ${accountEnt.license.licenseType} Anda mengizinkan maksimal ${accountEnt.limits?.devices ?? 1} perangkat dan kuotanya sudah terpakai. Lepaskan perangkat lain di portal akun, lalu klik "Cek Ulang" agar fitur PRO aktif di perangkat ini.`
                : "Batas perangkat tercapai: paket FREE memakai 1 perangkat, lisensi PRO mengikuti batas lisensinya. Lepaskan perangkat lain di portal akun, lalu coba lagi.")
            : (fallbackEnt?.license?.plan && fallbackEnt.license.plan !== "FREE"
                ? "Bekerja dalam mode offline. Lisensi PRO lokal tetap aktif."
                : (error?.message || "Status lisensi tidak dapat diverifikasi.")),
        });
      } finally {
        if (resolutionId === licenseResolutionRef.current) setIsEntitlementResolving(false);
      }
    } else {
      setIsEntitlementResolving(false);
    }
  };

  const handleActivateLicense = async () => {
    if (!currentUser) {
      setLicenseFeedback({ success: false, msg: "Silakan masuk terlebih dahulu untuk mengaktifkan lisensi." });
      return;
    }
    if (!licenseKeyInput.trim()) return;
    if (!isElectron() || !(window as any).api?.platformActivateLicense) {
      setLicenseFeedback({ success: false, msg: "Aktivasi lisensi didukung pada aplikasi desktop." });
      return;
    }
    setIsActivatingLicense(true);
    setLicenseFeedback(null);
    try {
      const ent = await (window as any).api.platformActivateLicense(licenseKeyInput.trim());
      if (ent) {
        setEntitlement(ent);
        setDeviceLimitReached(false);
        setLicenseFeedback({ success: true, msg: "Lisensi berhasil diaktifkan!" });
        setLicenseKeyInput("");
      }
    } catch (err: any) {
      const atLimit = isDeviceLimitError(err);
      setDeviceLimitReached(atLimit);
      setLicenseFeedback({
        success: false,
        msg: atLimit
          ? "Batas perangkat tercapai: paket FREE memakai 1 perangkat, lisensi PRO mengikuti batas lisensinya. Lepaskan perangkat lain di portal akun, lalu coba lagi."
          : (err.message || "Gagal mengaktifkan lisensi."),
      });
    } finally {
      setIsActivatingLicense(false);
    }
  };

  const handleDeactivateDevice = async () => {
    if (!currentUser || !isElectron() || !(window as any).api?.platformDeactivateDevice) return;
    try {
      await (window as any).api.platformDeactivateDevice();
      setEntitlement(DEFAULT_FREE_ENTITLEMENT);
      setAccountLicense(null);
      setDeviceLimitReached(false);
      setLicenseFeedback({ success: true, msg: "Perangkat ini telah dinonaktifkan dari lisensi." });
    } catch (err: any) {
      setLicenseFeedback({ success: false, msg: err.message || "Gagal menonaktifkan perangkat." });
    }
  };

  const handleOpenAccountPortal = async () => {
    if (isElectron() && (window as any).api?.platformOpenAccountPortal) {
      try { await (window as any).api.platformOpenAccountPortal(); } catch (err: any) {
        setLicenseFeedback({ success: false, msg: err?.message || "Portal akun tidak dapat dibuka." });
      }
    }
  };

  // Check and prompt feedback card on dashboard if milestone reached and not snoozed
  useEffect(() => {
    if (view === "dashboard") {
      const timer = setTimeout(() => {
        const state = getFeedbackState();
        if (!state.hasSubmitted && Date.now() > (state.snoozeUntil || 0) && (state.actionCount || 0) >= 3) {
          setShowFeedbackCard(true);
        }
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [view]);

  const [appSettings,setAppSettings] = useState<any>({ 
    appearance:(()=>{ try{ return localStorage.getItem("app_theme")==="light" ? "light" : "dark"; }catch{ return "dark"; } })(), 
    startup:"dashboard", 
    language:"id",
    confirmDeleteGroup:true, 
    confirmDeleteAccount:true, 
    confirmDeleteProfile:true, 
    confirmClearCache:true,
    browserChromeCollapsed: false,
    // Theme Engine V2 defaults; settings saved before V2 simply fall back here.
    themeId: APPEARANCE_DEFAULTS.themeId,
    visualStyle: APPEARANCE_DEFAULTS.visualStyle,
    backgroundEnabled: APPEARANCE_DEFAULTS.backgroundEnabled,
    backgroundId: APPEARANCE_DEFAULTS.backgroundId,
    overlayId: APPEARANCE_DEFAULTS.overlayId,
    backgroundIntensity: APPEARANCE_DEFAULTS.backgroundIntensity,
    glowIntensity: APPEARANCE_DEFAULTS.glowIntensity,
    blurIntensity: APPEARANCE_DEFAULTS.blurIntensity
  });
  // Phase N: centralized Dark/Light theme. Applied via document dataset so
  // Tailwind token variables switch; mirrored to localStorage for instant
  // startup restore; persisted authoritatively through appSettings/Electron.
  const appTheme = appSettings.appearance === "light" ? "light" : "dark";
  useEffect(()=>{
    try{
      document.documentElement.dataset.theme = appTheme;
      localStorage.setItem("app_theme", appTheme);
    }catch{}
    if(isElectron()){
      (window as any).api?.themeUpdateOverlay?.(appTheme).catch(()=>{});
    }
  },[appTheme]);
  // Winstreak: ordinary app usage credits today's win (once per WIB day); the
  // best streak reached then decides which themes are unlocked.
  const [winstreakDays,setWinstreakDays] = useState<number|null>(null);
  useEffect(()=>{
    if(!isElectron()) return;
    let mounted = true;
    const sync = async () => {
      const status = await touchWinstreak();
      if(mounted && status) setWinstreakDays(winstreakDaysFrom(status));
    };
    sync();
    const timer = setInterval(sync, 60*60*1000);
    window.addEventListener("focus", sync);
    return ()=>{ mounted = false; clearInterval(timer); window.removeEventListener("focus", sync); };
  },[]);
  // Unlock tier comes from the cached entitlement, so a LIFETIME license keeps
  // every cosmetic open even while the quota server is unreachable.
  const unlockTier = useMemo(() => unlockTierFromEntitlement(entitlement), [entitlement]);
  // An unreadable streak counts as 0, so a saved identity that the streak no
  // longer unlocks is never applied or shown as the active theme.
  const activeThemeId = resolveUnlockedThemeId(appSettings.themeId, unlockTier, winstreakDays ?? 0);
  // Keep cosmetics opened with a winstreak, and apply the saved skin once both
  // the tier and the streak are known (see `rememberUnlocked`).
  useEffect(()=>{
    rememberUnlocked(unlockTier, winstreakDays ?? 0);
    syncStudioSkinWithStreak(winstreakDays ?? 0, unlockTier);
  },[unlockTier, winstreakDays]);
  // Theme Engine V2: theme identity + visual style + background controls.
  // Normalized once per change, then written to CSS tokens by the engine.
  const themeAppearance: AppearanceSettings = useMemo(()=>normalizeAppearance({
    themeId: activeThemeId,
    visualStyle: appSettings.visualStyle,
    backgroundEnabled: appSettings.backgroundEnabled,
    backgroundId: appSettings.backgroundId,
    overlayId: appSettings.overlayId,
    backgroundIntensity: appSettings.backgroundIntensity,
    glowIntensity: appSettings.glowIntensity,
    blurIntensity: appSettings.blurIntensity,
    mode: appTheme
  }),[activeThemeId,activeThemeId,appSettings.visualStyle,appSettings.backgroundEnabled,appSettings.backgroundId,appSettings.overlayId,appSettings.backgroundIntensity,appSettings.glowIntensity,appSettings.blurIntensity,appTheme]);
  useEffect(()=>{ storeAppearance(applyAppearance(themeAppearance)); },[themeAppearance]);
  const updateAppearanceSettings = (patch: Partial<AppearanceSettings>) => {
    setAppSettings((prev:any)=>{
      const next = { ...prev, ...patch };
      if(isElectron()) (window as any).api?.saveSettings?.(next).catch(()=>{});
      return next;
    });
  };
  // Winstreak skins: restore the saved accent and keep it aligned with the theme.
  useEffect(()=>{ initializeStudioSkinTheme(); },[]);
  const [storageInfo,setStorageInfo] = useState<any>(null);
  const [portableInfo,setPortableInfo] = useState<any>(null);

  // Phase 10 Entitlement State Evaluation (Active vs Locked)
  const resourceState = useMemo(() => {
    return evaluateResourceEntitlement(groups, accounts, presets, (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits);
  }, [groups, accounts, presets, entitlement]);

  // PRO capability comes from an active license only. Limit shapes and feature
  // flags are data, never a tier signal, so a signed-out or FREE install can
  // never render PRO chrome (badge, address bar) that the main process rejects.
  const isPro = useMemo(() => {
    const ent = entitlement || DEFAULT_FREE_ENTITLEMENT;
    const plan = ent?.license?.plan;
    const status = ent?.license?.status;
    return Boolean(plan && plan !== "FREE" && status === "ACTIVE");
  }, [entitlement]);
  // Single display model for the license card. `accountLicense` wins when this
  // device was denied a slot, so a paid account never renders as FREE.
  const licenseView = useMemo(() => {
    const source = accountLicense || entitlement || DEFAULT_FREE_ENTITLEMENT;
    const license = source?.license || {};
    return {
      plan: license.plan || "FREE",
      status: license.status || "ACTIVE",
      licenseType: license.licenseType || "FREE",
      expiresAt: license.expiresAt ?? null,
      deviceLimit: source?.limits?.devices ?? null,
      verifiedAt: Boolean(source?.verified_at),
      devicePending: Boolean(accountLicense),
    };
  }, [accountLicense, entitlement]);
  const [backupPreview,setBackupPreview] = useState<any>(null);
  const [backupFilePath,setBackupFilePath] = useState<string>("");
  const [backupStrategy,setBackupStrategy] = useState<{group:"skip"|"replace"|"new", account:"skip"|"replace"|"new", preset:"skip"|"replace"|"new"}>({group:"skip", account:"skip", preset:"skip"});
  const [tabs,setTabs] = useState<Tab[]>([]);
  const [activeTabId,setActiveTabId] = useState<string|null>(null);
  const [viewMode, setViewMode] = useState<"SINGLE" | "MULTI">("SINGLE");
  const [transitionState, setTransitionState] = useState<"SINGLE" | "ENTERING_MULTI" | "MULTI" | "EXITING_MULTI">("SINGLE");
  const [transitionTargetTabId, setTransitionTargetTabId] = useState<string | null>(null);
  const transitionTokenRef = useRef(0);
  const [multiViewOrder, setMultiViewOrder] = useState<string[]>([]);
  const [isDraggingPane, setIsDraggingPane] = useState(false);
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [preDragOrder, setPreDragOrder] = useState<string[] | null>(null);
  const multiGridRef = useRef<HTMLDivElement>(null);
  const paneRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const scrollRafRef = useRef<number | null>(null);
  const [crashedTabId,setCrashedTabId] = useState<string|null>(null);
  const [isReloadingTab,setIsReloadingTab] = useState(false);
  const [contextMenu,setContextMenu] = useState<{tabId:string,x:number,y:number}|null>(null);
  const [allStorage,setAllStorage] = useState<any>(null);
  const [health,setHealth] = useState<any>(null);
  const [orphans,setOrphans] = useState<any[]>([]);
  const [isRefreshingStorage,setIsRefreshingStorage] = useState(false);
  const [isClearingAllCache,setIsClearingAllCache] = useState(false);
  const [isDeletingAllOrphans,setIsDeletingAllOrphans] = useState(false);
  const [selectedAccountDetails,setSelectedAccountDetails] = useState<any>(null);
  const [storageSearch,setStorageSearch] = useState("");
  const [storageSort,setStorageSort] = useState<"largest"|"smallest"|"recent"|"group"|"name">("largest");
  const [expandedGroups,setExpandedGroups] = useState<Record<string,boolean>>({});
  const [showWelcome,setShowWelcome] = useState(false);
  const [draggedGid, setDraggedGid] = useState<string|null>(null);
  const [dragOverGid, setDragOverGid] = useState<string|null>(null);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);
  const [showUserDropdown, setShowUserDropdown] = useState<boolean>(false);
  const [updateState, setUpdateState] = useState<any>({
    status: "IDLE",
    currentVersion: "0.0.0",
    latestVersion: "0.0.0",
    updateAvailable: false,
    mandatory: false,
    progress: 0,
    releaseNotes: [],
    error: null,
    downloadUrl: "",
    packageHash: "",
    verified: false,
    lastCheckedAt: null,
  });
  const [showUpdatePanel, setShowUpdatePanel] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [updateFeedback, setUpdateFeedback] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    if (!isElectron() || !(window as any).api?.authStartGoogleLogin) return;
    setIsLoggingIn(true);
    try {
      const user = await (window as any).api.authStartGoogleLogin();
      if (user) {
        setCurrentUser(user);
        setShowWelcome(false);
        setWebHubLoading(true);
        setWebHubKey(k => k + 1);
        await loadLicenseInfo(user);
      }
    } catch (e: any) {
      alert(e.message || "Failed to log in with Google");
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    licenseResolutionRef.current += 1;
    setIsEntitlementResolving(false);
    if (isElectron() && (window as any).api?.authLogout) {
      try { await (window as any).api.authLogout(); } catch {}
    }
    setCurrentUser(null);
    setEntitlement(DEFAULT_FREE_ENTITLEMENT);
    setAccountLicense(null);
    setLicenseKeyInput("");
    setLicenseFeedback(null);
    setDeviceLimitReached(false);
    // Signing out must refresh the account-scoped UI immediately: no server
    // winstreak, no studio quota, and the FREE/signed-out layout takes over.
    setWinstreakDays(null);
    setView(prev => (prev === "studio" ? "dashboard" : prev));
    setShowUserDropdown(false);
    setWebHubLoading(true);
    setWebHubKey(k => k + 1);
  };

  const refreshUpdateState = async () => {
    if (!isElectron() || !(window as any).api?.platformGetUpdateState) return;
    try {
      const state = await (window as any).api.platformGetUpdateState();
      if (state) setUpdateState(state);
    } catch {}
  };

  const handleManualCheckForUpdate = async () => {
    if (!isElectron() || !(window as any).api?.platformCheckUpdate) return;
    setIsCheckingUpdate(true);
    setUpdateFeedback(null);
    try {
      setUpdateState((prev: any) => ({ ...prev, status: "CHECKING", error: null }));
      const manifest = await (window as any).api.platformCheckUpdate();
      if (manifest && manifest.latest_version) {
        const isAvail = Boolean(manifest.update_available);
        setUpdateState((prev: any) => ({
          ...prev,
          currentVersion: manifest.current_version || prev.currentVersion,
          latestVersion: manifest.latest_version || prev.latestVersion,
          updateAvailable: isAvail,
          mandatory: Boolean(manifest.mandatory),
          releaseNotes: Array.isArray(manifest.release_notes) ? manifest.release_notes : [],
          downloadUrl: manifest.download_url || prev.downloadUrl,
          packageHash: manifest.package_hash || prev.packageHash,
          status: isAvail ? "AVAILABLE" : "NO_UPDATE",
          error: null,
        }));
        if (isAvail) {
          setUpdateFeedback(`Versi baru v${manifest.latest_version} tersedia!`);
        } else {
          setUpdateFeedback("Aplikasi sudah menggunakan versi terbaru.");
        }
      } else {
        setUpdateFeedback("Aplikasi sudah menggunakan versi terbaru.");
      }
    } catch (error: any) {
      setUpdateState((prev: any) => ({ ...prev, status: "FAILED", error: error?.message || "Gagal memeriksa pembaruan." }));
      setUpdateFeedback(null);
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const handleDownloadUpdate = async () => {
    if (!isElectron() || !(window as any).api?.platformDownloadUpdate) return;
    setUpdateFeedback(null);
    setUpdateState((prev: any) => ({ ...prev, status: "DOWNLOADING", progress: 0, error: null }));
    try {
      const result = await (window as any).api.platformDownloadUpdate();
      if (result?.ok) {
        setUpdateState((prev: any) => ({ ...prev, status: "READY", verified: true, progress: 100, error: null }));
        setUpdateFeedback("Unduhan selesai & terverifikasi. Siap dipasang.");
      } else {
        setUpdateState((prev: any) => ({ ...prev, status: "FAILED", error: result?.error || "Gagal mengunduh pembaruan.", progress: 0 }));
      }
    } catch (error: any) {
      setUpdateState((prev: any) => ({ ...prev, status: "FAILED", error: error?.message || "Gagal mengunduh pembaruan.", progress: 0 }));
    }
  };

  const handleApplyUpdate = async () => {
    if (!isElectron() || !(window as any).api?.platformApplyUpdate) return;
    try {
      const result = await (window as any).api.platformApplyUpdate();
      if (!result?.ok) {
        setUpdateState((prev: any) => ({ ...prev, status: "FAILED", error: result?.error || "Apply failed." }));
      }
    } catch (error: any) {
      setUpdateState((prev: any) => ({ ...prev, status: "FAILED", error: error?.message || "Apply failed." }));
    }
  };

  useEffect(() => {
    // Extensions (restored for v1.4.0): preload installed list.
    refreshExtensions();
    // Phase J: narrow renderer error hooks (sanitized, bounded, memory-only).
    installRendererErrorHooks();
  }, []);

  const isAnyModalOpen = Boolean(
    showG ||
    showA ||
    showSet ||
    backupPreview ||
    selectedAccountDetails ||
    showWelcome ||
    showCreatePreset ||
    showBugReporter ||
    showBulkDeletePreview ||
    showBulkClearSessionPreview ||
    showBulkAddToPreset ||
    bulkResultModal ||
    groupToDelete ||
    showManageExtensions ||
    // Extensions dropdown: native WebContentsView paints above ALL renderer DOM
    // (no CSS z-index can overlay it), so the browser view must be hidden
    // while the dropdown is open. The placeholder is suppressed separately
    // so only a plain dark background shows behind the dropdown.
    showExtensionsMenu ||
    // Update popover: native WebContentsView paints above ALL renderer DOM
    // (no CSS z-index can overlay it), so the popover must hide browser
    // views via the existing bounds-sync effect while open.
    showUpdatePanel
  );

  async function handleGroupReorder(draggedId: string, targetId: string){
    if(!draggedId || !targetId || draggedId === targetId) return;
    const fromIndex = groups.findIndex(g=>g.id===draggedId);
    const toIndex = groups.findIndex(g=>g.id===targetId);
    if(fromIndex === -1 || toIndex === -1) return;

    const updated = [...groups];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);

    setGroups(updated);
    try{
      await store.reorderGroups(updated.map(g=>g.id));
    }catch(e:any){
      console.error("[reorderGroups] failed:", e);
      refresh();
    }
  }

  async function loadDemo(){
    try{ localStorage.setItem("welcomeSeen","1"); }catch{}
    setShowWelcome(false);
    refresh();
  }

  async function refresh(){ 
    const gs = await store.getGroups(); 
    const ac = await store.getAccounts(); 
    const ps = await store.getPresets();
    setGroups(gs); 
    setAccounts(ac); 
    setPresets(ps || []);
    if(isElectron()) {
      try{ setDbPath(await (window as any).api.getDBPath()); }catch{}
    }
  }

  useEffect(()=>{ 
    refresh(); 
    if(isElectron()){
      (window as any).api.onDBChanged(()=>refresh());
      (window as any).api.onBrowserState((s:BrowserState)=>{ setBState(s); if(s && !isAddrFocusedRef.current) setAddr(s.url); });
      (window as any).api.onTabsUpdated((ts:Tab[])=> setTabs(ts.map(t=> ({ ...t, pinned: tabs.find(x=>x.id===t.id)?.pinned }))));
      refreshUpdateState();
      if (!import.meta.env.DEV || import.meta.env.VITE_UPDATE_TEST_MODE === "1") {
        handleManualCheckForUpdate();
      }
      (window as any).api.onTabsActive((tab:any)=>{ 
        if(tab){ 
          setActiveTabId(tab.id); 
          isAddrFocusedRef.current = false;
          const currentAccounts = accountsRef.current.length > 0 ? accountsRef.current : accounts;
          const acc = currentAccounts.find(a=>a.id===tab.accountId); 
          if(acc) setActive(acc); 
          setView("browser"); 
        }
      });
      (window as any).api.onTabsCrashed?.((info:any)=>{
        if(info?.tabId) setCrashedTabId(info.tabId);
      });
      (window as any).api.onBrowserCommand?.((payload:any)=>{
        if(payload?.command==="find"){
          setFindOpen(true);
          setTimeout(()=>findInputRef.current?.focus(),0);
        } else if(payload?.command==="close-find"){
          setFindOpen(false); setFindQuery(""); setFindResult({activeMatchOrdinal:0,matches:0});
        } else if(payload?.command==="set-focus") {
          setFocusMode(Boolean(payload?.enabled));
        } else if(payload?.command==="toggle-focus") {
          if(isElectron()) (window as any).api?.toggleFullScreen?.();
          else setFocusMode(value=>!value);
        } else if(payload?.command==="exit-focus") {
          if(isElectron()) (window as any).api?.toggleFullScreen?.(false);
          setFocusMode(false);
        }
      });
      (window as any).api.onBrowserZoomChanged?.((payload:any)=>{
        if(payload?.zoomPercent){
          setZoomPercent(payload.zoomPercent);
          // Phase O: transient zoom indicator (auto-dismiss, non-blocking).
          try{
            if(zoomIndicatorTimerRef.current) clearTimeout(zoomIndicatorTimerRef.current);
          }catch{}
          setZoomIndicator({ percent: payload.zoomPercent, seq: Date.now() });
          zoomIndicatorTimerRef.current = setTimeout(()=> setZoomIndicator(null), 1500);
        }
      });
      (window as any).api.onBrowserFindResult?.((payload:any)=>{
        setFindResult({activeMatchOrdinal:Number(payload?.activeMatchOrdinal||0),matches:Number(payload?.matches||0)});
      });
      // load tabs from main
      (window as any).api.tabsList().then((ts:Tab[])=> setTabs(ts)).catch(()=>{});
      (window as any).api.tabsActive().then((t:any)=>{ if(t) setActiveTabId(t.id); }).catch(()=>{});
      // load settings to respect startup behavior & language
      (window as any).api.getSettings().then((s:any)=>{
        if(s){
          // Merge so Theme Engine defaults survive settings files from older builds.
          setAppSettings((prev:any)=>({ ...prev, ...s }));
          if(s.language && (s.language === "id" || s.language === "en" || s.language === "zh")) {
            setLang(s.language);
          }
          setRestoreTabs(s.startup !== "dashboard");
          try{ localStorage.setItem("restoreTabs", s.startup === "dashboard" ? "false" : "true"); }catch{}
        }
        setSettingsLoaded(true);
      }).catch(()=>{ setSettingsLoaded(true); });

      // restore auth session
      if((window as any).api?.authRestoreSession){
        (window as any).api.authRestoreSession().then((u:any)=>{
          if(u) {
            setCurrentUser(u);
            loadLicenseInfo(u);
            setWebHubLoading(true);
            setWebHubKey(k => k + 1);
          }
          else if((window as any).api?.authGetUser){
            (window as any).api.authGetUser().then((cu:any)=>{
              if(cu) {
                setCurrentUser(cu);
                loadLicenseInfo(cu);
                setWebHubLoading(true);
                setWebHubKey(k => k + 1);
              } else if ((window as any).api?.platformGetCachedEntitlement) {
                (window as any).api.platformGetCachedEntitlement().then((ent: any) => {
                  if (ent) setEntitlement(ent);
                }).catch(() => {});
              }
            }).catch(()=>{});
          } else if ((window as any).api?.platformGetCachedEntitlement) {
            (window as any).api.platformGetCachedEntitlement().then((ent: any) => {
              if (ent) setEntitlement(ent);
            }).catch(() => {});
          }
        }).catch(()=>{});
      } else if ((window as any).api?.platformGetCachedEntitlement) {
        (window as any).api.platformGetCachedEntitlement().then((ent: any) => {
          if (ent) setEntitlement(ent);
        }).catch(() => {});
      }
    } 
  },[]);

  useEffect(() => {
    refreshUpdateState();
    if (isElectron() && (window as any).api?.onUpdateState) {
      const unsub = (window as any).api.onUpdateState((state: any) => {
        if (state) {
          setUpdateState(state);
          if (state.status === "DOWNLOADING") {
            setUpdateFeedback(null);
          } else if (state.status === "READY") {
            setUpdateFeedback("Pembaruan siap dipasang. Klik 'Restart & Update'.");
          } else if (state.status === "FAILED" && state.error) {
            setUpdateFeedback(null);
          }
        }
      });
      return () => {
        if (typeof unsub === "function") unsub();
      };
    }
  }, []);

  // Update popover owns the native overlay lock while open: the browser
  // WebContentsView paints above all DOM, so views hide on open and the
  // current active tab returns on close (main process, no WebContents churn).
  const setUpdatePanelOpen = async (open: boolean) => {
    if (!open) setShowUpdatePanel(false);
    if (isElectron()) {
      try { await (window as any).api?.appOverlaySet?.(open); } catch {}
    }
    if (open) setShowUpdatePanel(true);
  };

  useEffect(() => {
    if (updateState.updateAvailable || updateState.status === "AVAILABLE") {
      void setUpdatePanelOpen(true);
    }
  }, [updateState.updateAvailable, updateState.status]);

  // persist tabs metadata for restore (gated: never overwrite the snapshot
  // before the startup restore decision has run exactly once)
  useEffect(()=>{
    if(!shouldPersistTabs({ restoreTabs, settingsLoaded, decisionDone: restoreDecisionRef.current })) return;
    try{
      const data = tabs.map(t=> ({ id:t.id, accountId:t.accountId, groupId:t.groupId, pinned:t.pinned, url:t.url, title:t.title }));
      localStorage.setItem("workspace-tabs", JSON.stringify(data));
      if(activeTabId) localStorage.setItem("workspace-active-tab", activeTabId);
    }catch{}
  },[tabs, restoreTabs, activeTabId, settingsLoaded]);

  useEffect(()=>{
    if(!isElectron()) return;
    // Phase P QA fix: ONE authoritative decision per launch, only after
    // settings are known. Marked done synchronously to prevent duplicates.
    let saved: any[] = [];
    try{
      const raw = localStorage.getItem("workspace-tabs");
      if(raw) saved = JSON.parse(raw) as any[];
    }catch(e){ console.warn("[restore] failed", e); return; }
    if(!shouldAttemptRestore({
      settingsLoaded,
      decisionDone: restoreDecisionRef.current,
      restoreTabs,
      startup: appSettings.startup,
      savedCount: saved.length,
      runtimeTabCount: tabs.length,
      groupsCount: groups.length,
      accountsCount: accounts.length,
    })) return;
    restoreDecisionRef.current = true;
    (async()=>{
      if(appSettings.startup === "restoreTabsNoLaunch") return;
      // Phase P lazy restore: materialize only the persisted active
      // tab; the rest restore as sleeping metadata, woken on click.
      let savedActiveId: string | null = null;
      try{ savedActiveId = localStorage.getItem("workspace-active-tab"); }catch{}
      const { active: activeEntry, rest } = pickRestorePlan(saved, savedActiveId);
      if(activeEntry){
        const acc = accounts.find(a=>a.id===activeEntry.accountId);
        const grp = groups.find(g=>g.id===activeEntry.groupId);
        if(acc && grp){
          try{ await (window as any).api.tabsCreate(acc, grp, null, activeEntry.url, activeEntry.id); }catch(e){ console.warn("[restore] failed for", activeEntry.accountId, e); }
        }
      }
      for(const s of rest){
        const acc = accounts.find(a=>a.id===s.accountId);
        const grp = groups.find(g=>g.id===s.groupId);
        if(acc && grp){
          try{ await (window as any).api.tabsCreateSleeping(acc, grp, s.url, s.title, s.id); }catch(e){ console.warn("[restore] sleeping failed for", s.accountId, e); }
        }
      }
    })();
  },[groups, accounts, appSettings.startup, restoreTabs, settingsLoaded]);

  // Compute native bounds for all visible Multi View panes relative to multiGridRef container
  const computeAllPaneBounds = () => {
    const boundsMap: Record<string, { x: number; y: number; width: number; height: number }> = {};
    if (!multiGridRef.current) return boundsMap;
    const containerRect = multiGridRef.current.getBoundingClientRect();
    for (const tabId of multiViewOrder) {
      const paneEl = paneRefs.current.get(tabId);
      if (!paneEl) continue;
      const paneRect = paneEl.getBoundingClientRect();
      const bounds = calculatePaneNativeBounds(paneRect, containerRect, 40);
      if (bounds) {
        boundsMap[tabId] = bounds;
      }
    }
    return boundsMap;
  };

  // Canonical Desktop Surface Synchronization
  // Authoritative synchronization of the visible Desktop surface.
  // Distinguishes between the Tab Browser workspace (view === "browser") and
  // internal Desktop surfaces (view === "dashboard" | "storage" | "presets").
  // When an internal page is active, native browser views are strictly suppressed.
  useEffect(() => {
    if (!isElectron()) return;
    const isBrowserSurface = view === "browser";
    const rect = browserRef.current?.getBoundingClientRect();
    const bounds = (rect && rect.width > 100 && rect.height > 100)
      ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
      : {
          x: collapsedSidebar ? 72 : 280,
          y: 144,
          width: Math.max(400, window.innerWidth - (collapsedSidebar ? 72 : 280)),
          height: Math.max(300, window.innerHeight - 144)
        };
    (window as any).api?.setBrowserSurfaceActive?.(isBrowserSurface, bounds).catch(() => {});
    if (!isBrowserSurface) {
      (window as any).api?.tabsSetVisible?.(false).catch(() => {});
    } else if (viewMode === "MULTI") {
      (window as any).api?.tabsSetVisible?.(true).catch(() => {});
    }
  }, [view, viewMode, collapsedSidebar]);

  // Keep WebContentsView bounds in sync with browserRef in Single mode, auto-hide when modal is active or view != browser
  useEffect(()=>{
    if(!isElectron()) return;

    if(view !== "browser" || isAnyModalOpen || (!activeTabId && !isOpeningTabRef.current)){
      (window as any).api?.tabsSetVisible?.(false).catch(()=>{});
      return;
    }
    // If a tab is actively being opened but activeTabId hasn't resolved yet, skip hiding
    if(!activeTabId && isOpeningTabRef.current) return;

    // In MULTI mode, multi-view bounds synchronization handles pane positioning
    if(viewMode === "MULTI") return;

    let rafId: number | null = null;
    const syncBounds=()=>{
      if (isAddrFocusedRef.current) return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(()=>{
        if (isAddrFocusedRef.current) return;
        if(!browserRef.current) return;
        const rect = browserRef.current.getBoundingClientRect();
        if(!rect || rect.width<100 || rect.height<100) return;
        const bounds = { x:Math.round(rect.left), y:Math.round(rect.top), width:Math.round(rect.width), height:Math.round(rect.height) };
        (window as any).api?.tabsUpdateBounds?.(bounds).catch(()=>{});
        (window as any).api?.tabsSetVisible?.(true, bounds).catch(()=>{});
      });
    };

    const t0 = setTimeout(syncBounds, 0);
    const t1 = setTimeout(syncBounds, 60);
    const t2 = setTimeout(syncBounds, 140);
    const t3 = setTimeout(syncBounds, 220);
    const t4 = setTimeout(syncBounds, 320);
    const t5 = setTimeout(syncBounds, 500);
    window.addEventListener('resize', syncBounds);
    window.addEventListener('focus', syncBounds);
    const ro = (window as any).ResizeObserver ? new (window as any).ResizeObserver(syncBounds) : null;
    if(ro && browserRef.current) ro.observe(browserRef.current);
    return ()=>{ 
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(t0); 
      clearTimeout(t1); 
      clearTimeout(t2); 
      clearTimeout(t3); 
      clearTimeout(t4); 
      clearTimeout(t5); 
      window.removeEventListener('resize', syncBounds); 
      window.removeEventListener('focus', syncBounds); 
      if(ro) try{ro.disconnect();}catch{} 
    };
  },[view, isAnyModalOpen, activeTabId, collapsedSidebar, tabs.length, focusMode, viewMode, findOpen, appSettings.browserChromeCollapsed]);

  // Keep Multi View native panes in sync with grid cards
  useEffect(() => {
    if (!isElectron() || viewMode !== "MULTI" || transitionState !== "MULTI" || view !== "browser" || isAnyModalOpen) return;
    let rafId: number | null = null;
    const sync = () => {
      if (isDraggingPane || transitionState !== "MULTI") return;
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const boundsMap = computeAllPaneBounds();
        (window as any).api?.multiViewUpdateBounds?.(boundsMap).catch(() => {});
      });
    };
    const t0 = setTimeout(sync, 0);
    const t1 = setTimeout(sync, 60);
    const t2 = setTimeout(sync, 150);
    const t3 = setTimeout(sync, 300);
    window.addEventListener("resize", sync);
    window.addEventListener("focus", sync);
    const ro = (window as any).ResizeObserver && multiGridRef.current ? new (window as any).ResizeObserver(sync) : null;
    if (ro && multiGridRef.current) ro.observe(multiGridRef.current);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      clearTimeout(t0);
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      window.removeEventListener("resize", sync);
      window.removeEventListener("focus", sync);
      if (ro) try { ro.disconnect(); } catch {}
    };
  }, [viewMode, transitionState, view, isAnyModalOpen, multiViewOrder, collapsedSidebar, isDraggingPane]);

  // Reconcile open tabs with multiViewOrder
  useEffect(() => {
    if (!tabs || tabs.length === 0) {
      setMultiViewOrder([]);
      return;
    }
    const openIds = tabs.map(t => t.id);
    setMultiViewOrder(prev => reconcileMultiViewOrder(openIds, prev));
  }, [tabs]);

  // Load saved multi-view order preference on startup and listen for external mode changes
  useEffect(() => {
    if (!isElectron()) return;
    (window as any).api?.multiViewGetMode?.().then((res: any) => {
      if (res?.order && Array.isArray(res.order) && res.order.length > 0) {
        setMultiViewOrder(prev => reconcileMultiViewOrder(tabs.map(t => t.id), res.order));
      }
    }).catch(() => {});

    const unsub = (window as any).api?.onMultiViewModeChanged?.((payload: any) => {
      const mode = typeof payload === "string" ? payload : payload?.mode;
      if (mode === "SINGLE" || mode === "MULTI") {
        setViewMode(mode);
        setTransitionState(mode);
        if (payload?.order && Array.isArray(payload.order)) {
          setMultiViewOrder(payload.order);
        }
        if (payload?.activeTabId) {
          setActiveTabId(payload.activeTabId);
        }
      }
    });
    return () => {
      if (typeof unsub === "function") unsub();
    };
  }, []);

  const exitMultiViewToSingle = async (targetId: string) => {
    if (!isElectron()) return;
    const token = ++transitionTokenRef.current;
    if (isDraggingPane) handleDragCancel();

    // 1. Immediately hide all native views so renderer shells animate cleanly without native painting interference
    try {
      await (window as any).api?.multiViewPrepareExit?.();
    } catch {}

    // 2. Set transition state & target tab
    setTransitionTargetTabId(targetId);
    setTransitionState("EXITING_MULTI");

    // 3. Check reduced-motion
    const prefersReduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const duration = prefersReduced ? 0 : 200;

    if (duration > 0) {
      await new Promise(r => setTimeout(r, duration));
    }

    if (token !== transitionTokenRef.current) return;

    // 4. Calculate Single bounds from browserRef
    const rect = browserRef.current?.getBoundingClientRect();
    const bounds = rect && rect.width > 100 && rect.height > 100
      ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
      : undefined;

    // 5. Canonical backend exitMultiView execution
    try {
      setActiveTabId(targetId);
      setViewMode("SINGLE");
      setTransitionState("SINGLE");
      setTransitionTargetTabId(null);
      await (window as any).api?.multiViewSetMode?.("SINGLE", targetId, bounds);
    } catch (e) {
      console.error("[multiView] exit failed:", e);
    }
  };

  const toggleMultiView = async () => {
    if (!isElectron()) return;
    if (viewMode === "MULTI" || transitionState === "ENTERING_MULTI") {
      // MULTI -> SINGLE
      const targetId = activeTabId || (multiViewOrder.length > 0 ? multiViewOrder[0] : (tabs.length > 0 ? tabs[0].id : ""));
      await exitMultiViewToSingle(targetId);
    } else {
      // SINGLE -> MULTI
      const token = ++transitionTokenRef.current;
      if (isDraggingPane) handleDragCancel();

      // 1. Immediately hide single native view
      (window as any).api?.tabsSetVisible?.(false).catch(() => {});

      // 2. Set transition state to ENTERING_MULTI
      setTransitionState("ENTERING_MULTI");

      // 3. Compute duration respecting prefers-reduced-motion
      const prefersReduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      const duration = prefersReduced ? 0 : 200;

      try {
        const res = await (window as any).api?.multiViewSetMode?.("MULTI");
        if (res?.order) setMultiViewOrder(res.order);
      } catch (e) {
        console.error("[multiView] enter failed:", e);
      }

      if (duration > 0) {
        await new Promise(r => setTimeout(r, duration));
      }

      if (token !== transitionTokenRef.current) return;

      setViewMode("MULTI");
      setTransitionState("MULTI");

      // 4. Position and show live native views at settled grid positions
      requestAnimationFrame(() => {
        if (token !== transitionTokenRef.current) return;
        const boundsMap = computeAllPaneBounds();
        (window as any).api?.multiViewUpdateBounds?.(boundsMap).catch(() => {});
      });
    }
  };

  const expandToSingle = async (tabId: string) => {
    await exitMultiViewToSingle(tabId);
  };

  const handleDragStart = (e: React.DragEvent, tabId: string) => {
    e.dataTransfer.setData("text/plain", tabId);
    e.dataTransfer.effectAllowed = "move";
    setIsDraggingPane(true);
    setDraggedTabId(tabId);
    setPreDragOrder([...multiViewOrder]);
    if (isElectron()) {
      (window as any).api?.multiViewDragStart?.().catch(() => {});
    }
  };

  const handleDragOver = (e: React.DragEvent, targetTabId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    if (!draggedTabId || draggedTabId === targetTabId) return;
    const fromIndex = multiViewOrder.indexOf(draggedTabId);
    const toIndex = multiViewOrder.indexOf(targetTabId);
    if (fromIndex !== -1 && toIndex !== -1 && fromIndex !== toIndex) {
      setMultiViewOrder(prev => reorderArray(prev, fromIndex, toIndex));
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (!draggedTabId) return;
    const finalOrder = [...multiViewOrder];
    setIsDraggingPane(false);
    setDraggedTabId(null);
    setPreDragOrder(null);

    requestAnimationFrame(() => {
      const boundsMap = computeAllPaneBounds();
      if (isElectron()) {
        (window as any).api?.multiViewDragEnd?.(finalOrder, boundsMap).catch(() => {});
      }
    });
  };

  const handleDragCancel = () => {
    const fallbackOrder = preDragOrder || multiViewOrder;
    setMultiViewOrder(fallbackOrder);
    setIsDraggingPane(false);
    setDraggedTabId(null);
    setPreDragOrder(null);

    requestAnimationFrame(() => {
      const boundsMap = computeAllPaneBounds();
      if (isElectron()) {
        (window as any).api?.multiViewDragCancel?.(boundsMap).catch(() => {});
      }
    });
  };

  const handleGridScroll = () => {
    if (isDraggingPane || viewMode !== "MULTI") return;
    if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    scrollRafRef.current = requestAnimationFrame(() => {
      const boundsMap = computeAllPaneBounds();
      if (isElectron()) {
        (window as any).api?.multiViewUpdateBounds?.(boundsMap).catch(() => {});
      }
    });
  };

  useEffect(()=>{
    if(view!=="browser" || !activeTabId){ setFocusMode(false); setFindOpen(false); return; }
    if(isElectron()) (window as any).api.browserGetZoom?.().then((result:any)=>setZoomPercent(result?.zoomPercent||100)).catch(()=>{});
    setZoomIndicator(null);
    setFindOpen(false); setFindQuery(""); setFindResult({activeMatchOrdinal:0,matches:0});
  },[activeTabId,view]);

  // Smooth auto-recovery: triggers a single subtle refresh for newly launched tabs after 1300ms
  // to automatically swap the Chromium DirectComposition buffer without requiring user effort
  useEffect(()=>{
    if(!isElectron() || view !== "browser" || !activeTabId) return;
    if(autoRefreshedTabsRef.current.has(activeTabId)) return;
    autoRefreshedTabsRef.current.add(activeTabId);
    const timer = setTimeout(()=>{
      if(isElectron() && activeTabId){
        const rect = browserRef.current?.getBoundingClientRect();
        const bounds = (rect && rect.width > 100 && rect.height > 100)
          ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
          : {
              x: collapsedSidebar ? 72 : 280,
              y: 144,
              width: Math.max(400, window.innerWidth - (collapsedSidebar ? 72 : 280)),
              height: Math.max(300, window.innerHeight - 144)
            };
        (window as any).api?.tabsReload?.(activeTabId, bounds).catch(()=>{});
      }
    }, 1300);
    return ()=> clearTimeout(timer);
  },[activeTabId, view, collapsedSidebar]);

  // Auto-scan storage metrics when opening storage view
  useEffect(()=>{
    if(view === "storage" && isElectron()){
      void refreshStorage();
    }
  },[view]);

  // Global browser navigation shortcuts (Phase O): F5 / Ctrl+R / Alt+Arrows /
  // Ctrl+Shift+R / Escape-stop / F11 / zoom. Desktop-UI focus context only —
  // website-focused keys are handled by main before-input-event (no duplicates).
  useEffect(()=>{
    const handleKeyDown = (e: KeyboardEvent) => {
      const isF5 = e.key === "F5";
      const isCtrlR = (e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "r" || e.key === "R");
      const isHardReload = (e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "r" || e.key === "R");
      const isF11 = e.key === "F11";
      const isEscape = e.key === "Escape";
      const isAltLeft = e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowLeft";
      const isAltRight = e.altKey && !e.ctrlKey && !e.metaKey && e.key === "ArrowRight";
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable));

      const isZoomIn = (e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+" || e.code === "NumpadAdd");
      const isZoomOut = (e.ctrlKey || e.metaKey) && (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract");
      const isZoomReset = (e.ctrlKey || e.metaKey) && (e.key === "0" || e.code === "Numpad0");

      if ((isF5 || isCtrlR) && view === "browser") {
        e.preventDefault();
        e.stopPropagation();
        void navReload();
      } else if (isHardReload && view === "browser" && activeTabId) {
        // Safe hard reload: cache bypass only — sessions/cookies/storage untouched.
        e.preventDefault();
        e.stopPropagation();
        if(isElectron()) (window as any).api?.browserHardReload?.().catch(()=>{});
      } else if ((isAltLeft || isAltRight) && view === "browser" && activeTabId && !isAnyModalOpen && !inEditable) {
        e.preventDefault();
        e.stopPropagation();
        if(isAltLeft) void navBack();
        else void navForward();
      } else if (isF11 && view === "browser" && activeTabId) {
        e.preventDefault();
        e.stopPropagation();
        if(isElectron()) (window as any).api?.toggleFullScreen?.();
        else setFocusMode(prev => !prev);
      } else if (isEscape && isDraggingPane) {
        e.preventDefault();
        e.stopPropagation();
        handleDragCancel();
      } else if (isEscape && focusMode) {
        e.preventDefault();
        e.stopPropagation();
        if(isElectron()) (window as any).api?.toggleFullScreen?.(false);
        setFocusMode(false);
      } else if (isEscape && !focusMode && view === "browser" && activeTabId && !isAnyModalOpen && !inEditable) {
        // Stop only an in-flight page load; Desktop dialogs/modals/forms keep priority.
        const loading = tabs.some(t=>t.id===activeTabId && t.isLoading);
        if(loading){
          e.preventDefault();
          e.stopPropagation();
          if(isElectron()) (window as any).api?.browserStop?.().catch(()=>{});
        }
      } else if (isZoomIn && view === "browser" && activeTabId) {
        e.preventDefault();
        e.stopPropagation();
        void changeZoom("in");
      } else if (isZoomOut && view === "browser" && activeTabId) {
        e.preventDefault();
        e.stopPropagation();
        void changeZoom("out");
      } else if (isZoomReset && view === "browser" && activeTabId) {
        e.preventDefault();
        e.stopPropagation();
        void changeZoom("reset");
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  },[view, activeTabId, focusMode, collapsedSidebar, tabs, isAnyModalOpen, isDraggingPane]);

  async function changeZoom(action:"in"|"out"|"reset"){
    if(!isElectron()) return;
    const result=await (window as any).api.browserZoom(action);
    if(result?.success) setZoomPercent(result.zoomPercent);
  }
  async function runFind(query:string,forward=true,findNext=false){
    setFindQuery(query);
    if(!isElectron()) return;
    await (window as any).api.browserFind(query,forward,findNext);
  }
  async function closeFind(){
    if(isElectron()) await (window as any).api.browserStopFind();
    setFindOpen(false); setFindQuery(""); setFindResult({activeMatchOrdinal:0,matches:0});
  }

  const filteredGroups = useMemo(()=> !search.trim()? groups : groups.filter(g=>g.name.toLowerCase().includes(search.toLowerCase())),[groups,search]);
  const filteredAccts = useMemo(()=> !search.trim()? accounts : accounts.filter(a=> a.name.toLowerCase().includes(search.toLowerCase()) || (a.notes||"").toLowerCase().includes(search.toLowerCase()) || groups.find(g=>g.id===a.groupId)?.name.toLowerCase().includes(search.toLowerCase())),[accounts,groups,search]);

  async function openAddGroup(){ 
    const maxGroups = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.groups;
    if (!isPro && maxGroups !== null && maxGroups !== undefined && groups.length >= maxGroups) {
      return alert(`Batas Grup Tercapai: Paket FREE dibatasi hingga ${maxGroups} grup. Upgrade ke PRO untuk menambah grup tanpa batas.`);
    }
    if(isElectron()){ try{ await (window as any).api?.tabsSetVisible?.(false); }catch{} await new Promise(r=>requestAnimationFrame(()=>setTimeout(r as any,16))); }
    setEditG(null); 
    setGName(""); 
    setGUrl(""); 
    setGDesc(""); 
    setGPreview(null); 
    setGError(""); 
    setShowG(true); 
  }

  async function fetchPreview(url:string){
    if(!url || url.trim()==="https://" || url.trim()==="") return;
    const normalizedInput = url.trim().replace(/^(https?:\/\/)+/gi, "https://");
    if(!isElectron() || !(window as any).api?.groupPreview){
      setGLoading(true); setGError("");
      try{
        const raw = normalizedInput.replace(/^(https?:\/\/)+/gi, "");
        const u = "https://" + raw;
        const h = new URL(u).hostname.replace(/^www\./,"");
        const base = h.split(".")[0];
        const suggested = base.charAt(0).toUpperCase()+base.slice(1);
        const fav = faviconFor(u);
        const preview = { url: u, hostname: h, domain: h, title: suggested, rawTitle:"", suggestedName: suggested, favicon: fav };
        setGPreview(preview);
        if(!editG && !gName.trim()) setGName(suggested);
        setGError("");
      }catch(e:any){
        setGError("Preview manual: isi nama Group secara manual");
        setGPreview(null);
      }
      setGLoading(false);
      return;
    }
    setGLoading(true); setGError("");
    try{
      const r = await (window as any).api.groupPreview(normalizedInput);
      setGPreview(r);
      if(!editG) setGName(r.suggestedName);
      setGError("");
    }catch(e:any){ 
      setGError(e.message||"Gagal deteksi"); 
      setGPreview(null); 
    }
    setGLoading(false);
  }

  async function openEditGroup(g:Group){ 
    if(isElectron()){ try{ await (window as any).api?.tabsSetVisible?.(false); }catch{} await new Promise(r=>requestAnimationFrame(()=>setTimeout(r as any,16))); }
    setEditG(g); 
    setGName(g.name); 
    setGUrl(g.url); 
    setGDesc(g.description||""); 
    setGPreview({ 
      url: g.url, 
      hostname: (()=>{ try{ return new URL(g.url).hostname }catch{ return g.url }})(), 
      domain: g.name, 
      title: g.name, 
      suggestedName: g.name, 
      favicon: g.icon || faviconFor(g.url) 
    }); 
    setGError(""); 
    setShowG(true); 
  }

  async function saveGroup(){
    let rawCheck = gUrl.trim();
    try{ validUrl(rawCheck); }catch(e:any){ return alert(e.message); }
    if(!gName.trim()) return alert("Nama Group wajib diisi");
    const url = validUrl(rawCheck);
    const fav = gPreview?.favicon || faviconFor(url);
    try {
      if(editG) {
        await store.updateGroup(editG.id, { name: gName.trim(), url, icon: fav || editG.icon, description: gDesc.trim() || undefined });
      } else { 
        const maxGroups = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.groups;
        if (!isPro && maxGroups !== null && maxGroups !== undefined && groups.length >= maxGroups) {
          return alert(`Batas Grup Tercapai: Paket FREE dibatasi hingga ${maxGroups} grup. Upgrade ke PRO untuk menambah grup tanpa batas.`);
        }
        const now = Date.now(); 
        await store.addGroup({ id: uid(), name: gName.trim(), url, icon: fav, description: gDesc.trim() || undefined, sort_order: groups.length, createdAt: now, updatedAt: now } as Group); 
      }
      setShowG(false); 
      setGPreview(null); 
      refresh();
    } catch(e:any) {
      if (e?.message?.includes("ENTITLEMENT_LIMIT_REACHED") || e?.message?.includes("limit reached")) {
        alert("Batas Grup Tercapai: Paket FREE dibatasi hingga 5 grup.");
      } else {
        alert(e?.message || "Gagal menyimpan grup");
      }
    }
  }

  async function delGroup(id:string){ 
    const g = groups.find(x=>x.id===id); 
    if(!g) return;
    if(confirmDel){
      setGroupToDelete(g);
    } else {
      await executeGroupDeleteWithCascade(g);
    }
  }

  async function executeGroupDeleteWithCascade(g: Group) {
    const childAccounts = accounts.filter(a => a.groupId === g.id);
    try {
      if (active && childAccounts.some(a => a.id === active.id)) closeBrowser();
      await store.deleteGroup(g.id);
      setGroupToDelete(null);
      if (sel === g.id) setSel(null);
      refresh();
      setBulkResultModal({
        title: "Grup Dihapus",
        message: `Grup "${g.name}" dan ${childAccounts.length} akun terkait berhasil dihapus. Referensi preset telah diperbarui secara otomatis.`,
      });
    } catch (e: any) {
      alert(e.message || "Gagal menghapus grup");
    }
  }

  // Preset Handlers
  async function openCreatePreset(initialAccountIds: string[] = []) {
    const maxPresets = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.presets;
    if (!isPro && maxPresets !== null && maxPresets !== undefined && presets.length >= maxPresets) {
      return alert(`Batas Preset Tercapai: Paket FREE dibatasi hingga ${maxPresets} preset. Upgrade ke PRO untuk membuat preset tanpa batas.`);
    }
    if (isElectron()) { try { await (window as any).api?.tabsSetVisible?.(false); } catch {} }
    setEditingPreset(null);
    setPresetNameInput("");
    setPresetColorInput(defaultColorForNewPreset());
    const initialItems = accounts
      .filter(a => initialAccountIds.includes(a.id))
      .map((a, idx) => ({ id: `psi_${a.id}_${Date.now()}_${idx}`, groupId: a.groupId, accountId: a.id }));
    setPresetSelectedAccounts(initialItems);
    setShowCreatePreset(true);
  }

  async function openEditPreset(p: Preset) {
    if (isElectron()) { try { await (window as any).api?.tabsSetVisible?.(false); } catch {} }
    setEditingPreset(p);
    setPresetNameInput(p.name);
    setPresetColorInput(isPresetColorToken(p.color) ? p.color : defaultPresetColorFor(p.id));
    const openTabsByAccount = new Map<string, Tab[]>();
    for (const t of tabs) {
      const list = openTabsByAccount.get(t.accountId) || [];
      list.push(t);
      openTabsByAccount.set(t.accountId, list);
    }
    const usedTabIds = new Set<string>();
    const items = p.items.map((it, idx) => {
      const availTabs = openTabsByAccount.get(it.account_id) || [];
      const match = availTabs.find(t => !usedTabIds.has(t.id) && (!it.url || t.url === it.url))
                 || availTabs.find(t => !usedTabIds.has(t.id));
      if (match) {
        usedTabIds.add(match.id);
        return {
          id: it.id || `psi_${it.account_id}_${idx}`,
          tabId: match.id,
          groupId: it.group_id,
          accountId: it.account_id,
          url: it.url || match.url,
        };
      }
      return {
        id: it.id || `psi_${it.account_id}_${idx}`,
        groupId: it.group_id,
        accountId: it.account_id,
        url: it.url,
      };
    });
    setPresetSelectedAccounts(items);
    setShowCreatePreset(true);
  }

  async function savePreset() {
    if (!presetNameInput.trim()) return alert("Nama preset wajib diisi");
    if (presetSelectedAccounts.length === 0) return alert("Pilih minimal satu akun untuk preset");
    const color = isPresetColorToken(presetColorInput) ? presetColorInput : defaultColorForNewPreset();
    try {
      if (editingPreset) {
        await store.updatePreset(editingPreset.id, { name: presetNameInput.trim(), items: presetSelectedAccounts, color });
      } else {
        const maxPresets = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.presets;
        if (!isPro && maxPresets !== null && maxPresets !== undefined && presets.length >= maxPresets) {
          return alert(`Batas Preset Tercapai: Paket FREE dibatasi hingga ${maxPresets} preset. Upgrade ke PRO untuk membuat preset tanpa batas.`);
        }
        await store.createPreset(presetNameInput.trim(), presetSelectedAccounts, color);
      }
      setShowCreatePreset(false);
      refresh();
    } catch (e: any) {
      if (e?.message?.includes("ENTITLEMENT_LIMIT_REACHED") || e?.message?.includes("limit reached")) {
        alert("Batas Preset Tercapai: Paket FREE dibatasi hingga 1 preset.");
      } else {
        alert(e.message || "Gagal menyimpan preset");
      }
    }
  }

  async function deletePresetConfirm(p: Preset) {
    if (!confirm(`Hapus Preset "${p.name}"? Grup dan Akun asli tidak akan terhapus.`)) return;
    try {
      await store.deletePreset(p.id);
      refresh();
    } catch (e: any) {
      alert(e.message || "Gagal menghapus preset");
    }
  }

  async function removePresetItem(presetId: string, itemIdOrAccountId: string) {
    try {
      await store.removePresetItem(presetId, itemIdOrAccountId);
      refresh();
    } catch (e: any) {
      alert(e.message || "Gagal menghapus item dari preset");
    }
  }

  async function launchPreset(preset: Preset) {
    if (!isElectron()) {
      return alert("Membuka preset tab terisolasi membutuhkan aplikasi desktop (Electron).");
    }
    if (resourceState.lockedPresetIds.has(preset.id)) {
      return alert("Preset ini Terkunci: Paket FREE hanya mengizinkan 1 preset aktif. Upgrade ke PRO untuk membuka preset ini.");
    }
    try {
      const defaultBounds = {
        x: collapsedSidebar ? 72 : 280,
        y: 144,
        width: Math.max(400, window.innerWidth - (collapsedSidebar ? 72 : 280)),
        height: Math.max(300, window.innerHeight - 144)
      };
      const rect = browserRef.current?.getBoundingClientRect();
      const bounds = (rect && rect.width > 100 && rect.height > 100)
        ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
        : defaultBounds;

      if (isElectron()) {
        await (window as any).api?.setBrowserSurfaceActive?.(true, bounds).catch(()=>{});
      }

      isOpeningTabRef.current = true;
      const res = await store.openPreset(preset.id, bounds);
      if (res?.activeTabId) {
        setActiveTabId(res.activeTabId);
      }
      if (res?.activeAccount) {
        setActive(res.activeAccount);
      } else if (preset.items[0]) {
        const currentAccounts = accountsRef.current.length > 0 ? accountsRef.current : accounts;
        const acc = currentAccounts.find(a => a.id === preset.items[0].account_id);
        if (acc) setActive(acc);
      }
      setView("browser");

      if (res?.activeTabId) {
        await (window as any).api?.tabsSetVisible?.(true, bounds).catch(()=>{});
      }

      if (res?.skippedCount > 0 && res?.openedCount > 0) {
        setBulkResultModal({
          title: "Preset Dibuka Sebagian",
          message: `${res.openedCount} akun dibuka, ${res.skippedCount} akun terkunci dilewati — Upgrade to PRO.`,
        });
      } else if (res?.openedCount === 0 && res?.skippedCount > 0) {
        alert("Tidak ada akun yang dapat dibuka: Semua akun dalam preset ini sedang Terkunci. Upgrade ke PRO untuk menggunakannya.");
      }
    } catch (e: any) {
      alert(e.message || "Gagal membuka preset");
    } finally {
      isOpeningTabRef.current = false;
    }
  }

  // Bulk Handlers
  function toggleAccountSelection(accountId: string) {
    setSelectedAccountIds(prev => 
      prev.includes(accountId) ? prev.filter(id => id !== accountId) : [...prev, accountId]
    );
  }

  function handleSelectAllVisible(visibleAccountIds: string[]) {
    const allSelected = visibleAccountIds.length > 0 && visibleAccountIds.every(id => selectedAccountIds.includes(id));
    if (allSelected) {
      setSelectedAccountIds(prev => prev.filter(id => !visibleAccountIds.includes(id)));
    } else {
      setSelectedAccountIds(prev => Array.from(new Set([...prev, ...visibleAccountIds])));
    }
  }

  async function executeBulkArchive() {
    if (selectedAccountIds.length === 0) return;
    if (!confirm(`Arsipkan ${selectedAccountIds.length} akun terpilih? Akun tidak akan dihapus dan dapat dipulihkan.`)) return;
    try {
      const res = await store.bulkArchiveAccounts(selectedAccountIds);
      setSelectedAccountIds([]);
      setIsBulkMode(false);
      refresh();
      setBulkResultModal({
        title: "Operasi Massal Berhasil",
        message: `Berhasil mengarsipkan ${res.archivedCount} akun.`,
      });
    } catch (e: any) {
      alert(e.message || "Gagal mengarsipkan akun");
    }
  }

  async function executeBulkDelete() {
    if (selectedAccountIds.length === 0) return;
    try {
      const res = await store.bulkDeleteAccounts(selectedAccountIds);
      setSelectedAccountIds([]);
      setShowBulkDeletePreview(false);
      setIsBulkMode(false);
      refresh();
      setBulkResultModal({
        title: "Penghapusan Massal Selesai",
        message: `Berhasil menghapus ${res.deletedCount} akun dari workspace.`,
        details: res.affectedPresets && res.affectedPresets.length > 0 ? [`Preset yang diperbarui: ${res.affectedPresets.join(", ")}`] : undefined,
      });
    } catch (e: any) {
      alert(e.message || "Gagal menghapus akun secara massal");
    }
  }

  async function executeBulkClearSessions() {
    if (selectedAccountIds.length === 0) return;
    try {
      const res = await store.bulkClearSessions(selectedAccountIds);
      setShowBulkClearSessionPreview(false);
      refresh();
      setBulkResultModal({
        title: "Pembersihan Sesi Selesai",
        message: `Berhasil membersihkan session/cookies untuk ${res.clearedCount} profil akun.`,
      });
    } catch (e: any) {
      alert(e.message || "Gagal membersihkan sesi akun");
    }
  }

  async function executeBulkAddToPreset() {
    if (selectedAccountIds.length === 0) return;
    const itemsToAdd = accounts
      .filter(a => selectedAccountIds.includes(a.id))
      .map(a => ({ groupId: a.groupId, accountId: a.id }));

    try {
      if (bulkTargetPresetId === "new") {
        if (!bulkNewPresetName.trim()) return alert("Nama preset baru wajib diisi");
        await store.createPreset(bulkNewPresetName.trim(), itemsToAdd);
      } else {
        await store.addPresetItems(bulkTargetPresetId, itemsToAdd);
      }
      setShowBulkAddToPreset(false);
      setSelectedAccountIds([]);
      setBulkNewPresetName("");
      refresh();
      setBulkResultModal({
        title: "Preset Diperbarui",
        message: `Berhasil menambahkan ${itemsToAdd.length} akun ke preset.`,
      });
    } catch (e: any) {
      alert(e.message || "Gagal menambahkan akun ke preset");
    }
  }

  async function openAddAccount(pref?:string){ 
    if(!groups.length) return alert("Buat Group terlebih dahulu"); 
    const maxAccounts = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.accounts;
    if (!isPro && maxAccounts !== null && maxAccounts !== undefined && accounts.length >= maxAccounts) {
      return alert(`Batas Akun Tercapai: Paket FREE dibatasi hingga ${maxAccounts} akun. Upgrade ke PRO untuk menambah akun tanpa batas.`);
    }
    if(isElectron()){ try{ await (window as any).api?.tabsSetVisible?.(false); }catch{} await new Promise(r=>requestAnimationFrame(()=>setTimeout(r as any,16))); }
    setEditA(null); 
    setAName(""); 
    setANotes(""); 
    setAPid("profile_" + uid()); 
    setAGid(pref || sel || groups[0].id); 
    setShowA(true); 
  }

  async function openEditAccount(a:Account){ 
    if(isElectron()){ try{ await (window as any).api?.tabsSetVisible?.(false); }catch{} await new Promise(r=>requestAnimationFrame(()=>setTimeout(r as any,16))); }
    setEditA(a); 
    setAName(a.name); 
    setAGid(a.groupId); 
    setANotes(a.notes||""); 
    setAPid(a.profileId); 
    setShowA(true); 
  }

  async function saveAccount(){ 
    if(!aGid) return alert("Group wajib"); 
    if(editA && !aName.trim()) return alert("Nama Account wajib diisi saat mengedit");
    if(!aPid.trim()) return alert("Profile ID wajib"); 
    if(accounts.some(x=>x.profileId===aPid.trim() && x.id!==editA?.id)) return alert("Profile ID harus unik"); 
    try {
      if(editA) {
        await store.updateAccount(editA.id, { name: aName.trim(), groupId: aGid, notes: aNotes.trim() || undefined, profileId: aPid.trim() }); 
      } else {
        const maxAccounts = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.accounts;
        if (!isPro && maxAccounts !== null && maxAccounts !== undefined && accounts.length >= maxAccounts) {
          return alert(`Batas Akun Tercapai: Paket FREE dibatasi hingga ${maxAccounts} akun. Upgrade ke PRO untuk menambah akun tanpa batas.`);
        }
        await store.addAccount({ id: uid(), groupId: aGid, name: aName.trim(), profileId: aPid.trim(), notes: aNotes.trim() || undefined, createdAt: Date.now(), lastAccessedAt: undefined, status: "profile_available" } as Account); 
      }
      setShowA(false); 
      refresh(); 
    } catch (e: any) {
      if (e?.message?.includes("ENTITLEMENT_LIMIT_REACHED") || e?.message?.includes("limit reached")) {
        alert("Batas Akun Tercapai: Paket FREE dibatasi hingga 10 akun.");
      } else {
        alert(e?.message || "Gagal menyimpan akun");
      }
    }
  }

  async function dupAccount(a:Account){ 
    const maxAccounts = (entitlement || DEFAULT_FREE_ENTITLEMENT)?.limits?.accounts;
    if (!isPro && maxAccounts !== null && maxAccounts !== undefined && accounts.length >= maxAccounts) {
      return alert(`Batas Akun Tercapai: Paket FREE dibatasi hingga ${maxAccounts} akun. Upgrade ke PRO untuk menambah akun tanpa batas.`);
    }
    try {
      await store.addAccount({ id: uid(), groupId: a.groupId, name: a.name + " Copy", profileId: "profile_" + uid(), notes: a.notes, createdAt: Date.now(), status: "profile_available" } as Account); 
      refresh(); 
    } catch (e: any) {
      if (e?.message?.includes("ENTITLEMENT_LIMIT_REACHED") || e?.message?.includes("limit reached")) {
        alert("Batas Akun Tercapai: Paket FREE dibatasi hingga 10 akun.");
      } else {
        alert(e?.message || "Gagal menduplikasi akun");
      }
    }
  }

  async function delAccount(id:string){ 
    const a = accounts.find(x=>x.id===id); 
    if(confirmDel && !confirm("Hapus akun \"" + a?.name + "\"? Session tetap tersimpan di disk.")) return; 
    if(active?.id===id) closeBrowser(); 
    await store.deleteAccount(id); 
    refresh(); 
  }

  async function clearAccount(a:Account){ 
    if(!confirm("Hapus data session untuk \"" + a.name + "\"? Cookies & storage akan dihapus.")) return; 
    try{ 
      await store.clearAccountData(a.profileId); 
      alert("Data session dibersihkan: " + a.name); 
    }catch(e:any){ 
      alert(e.message); 
    } 
  }

  // Tabs helpers
  async function openAccount(a:Account){
    incrementActionCount();
    const g = groups.find(x=>x.id===a.groupId); 
    if(!g) return alert("Group tidak ditemukan");
    
    if (resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId)) {
      return alert("Akun ini Terkunci — Upgrade ke PRO untuk membuka browser akun ini.");
    }

    // Close any blocking modals immediately so isAnyModalOpen becomes false
    setSelectedAccountDetails(null);
    setShowG(false);
    setShowA(false);
    setShowSet(false);
    setShowCreatePreset(false);
    setShowManageExtensions(false);
    setShowExtensionsMenu(false);
    setBulkResultModal(null);
    setGroupToDelete(null);

    // Compute bounds immediately (with safe fallback to window dimensions)
    const rect = browserRef.current?.getBoundingClientRect();
    const defaultBounds = {
      x: collapsedSidebar ? 72 : 280,
      y: 144,
      width: Math.max(400, window.innerWidth - (collapsedSidebar ? 72 : 280)),
      height: Math.max(300, window.innerHeight - 144)
    };
    const bounds = (rect && rect.width > 100 && rect.height > 100)
      ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
      : defaultBounds;

    if (isElectron()) {
      await (window as any).api?.setBrowserSurfaceActive?.(true, bounds).catch(()=>{});
    }

    const existing = tabs.find(t=>t.accountId===a.id);
    if(existing && isElectron()){
      setActive(a); 
      setActiveTabId(existing.id); 
      setView("browser"); 
      setAddr(existing.url || g.url);
      await (window as any).api.tabsSwitch(existing.id, bounds);
      await (window as any).api.tabsUpdateBounds?.(bounds).catch(()=>{});
      await (window as any).api.tabsSetVisible?.(true, bounds).catch(()=>{});
      return;
    }

    setActive(a); 
    setView("browser"); 
    setAddr(g.url);
    // Raise the guard BEFORE the IPC call so the syncBounds useEffect cannot
    // call tabsSetVisible(false) while activeTabId is still null.
    isOpeningTabRef.current = true;

    try{
      if(isElectron()){
        const res = await (window as any).api.tabsCreate(a, g, bounds);
        if(res?.tabId){ 
          setActiveTabId(res.tabId); 
          setTabs(prev=> {
            if(prev.some(t=>t.id===res.tabId)) return prev;
            return [...prev, { id: res.tabId, accountId: a.id, groupId: g.id, profileId: a.profileId, url: g.url, title: a.name, favicon: faviconFor(g.url), isLoading: true, canGoBack: false, canGoForward: false }];
          });
          await (window as any).api.tabsUpdateBounds?.(bounds).catch(()=>{});
          await (window as any).api.tabsSetVisible?.(true, bounds).catch(()=>{});
        }
      } else {
        await store.launchAccount(a, g.url);
      }
      refresh();
    }catch(e:any){ 
      alert(e.message); 
      setView("dashboard"); 
    } finally {
      // Always lower the guard, even on error
      isOpeningTabRef.current = false;
    }
    setAccounts(p=>p.map(x=>x.id===a.id?{...x, lastAccessedAt: Date.now(), lastOpenedAt: Date.now()}:x));
  }

  async function switchTab(tabId:string){
    const tab = tabs.find(t=>t.id===tabId); 
    if(!tab) return;
    const acc = accounts.find(a=>a.id===tab.accountId);
    if(acc) setActive(acc);
    setActiveTabId(tabId); 
    setView("browser");
    const rect = browserRef.current?.getBoundingClientRect();
    let bounds = { x: collapsedSidebar?72:280, y: 144, width: window.innerWidth - (collapsedSidebar?72:280), height: Math.max(300, window.innerHeight - 144) };
    if(rect) bounds = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
    if(isElectron()) {
      await (window as any).api?.setBrowserSurfaceActive?.(true, bounds).catch(()=>{});
      await (window as any).api.tabsSwitch(tabId, bounds);
      await (window as any).api.tabsUpdateBounds?.(bounds).catch(()=>{});
      await (window as any).api.tabsSetVisible?.(true, bounds).catch(()=>{});
    }
    const t = tabs.find(x=>x.id===tabId);
    if(t) setAddr(t.url);
  }

  async function closeTab(tabId:string){
    incrementActionCount();
    if(isElectron()) await (window as any).api.tabsClose(tabId);
    setTabs(prev=> prev.filter(t=>t.id!==tabId));
    if(activeTabId===tabId){
      const remaining = tabs.filter(t=>t.id!==tabId);
      if(remaining.length > 0){
        const next = remaining[remaining.length - 1];
        setActiveTabId(next.id);
        const acc = accounts.find(a=>a.id===next.accountId);
        if(acc) setActive(acc);
        setAddr(next.url);
        if(isElectron()){
          const rect = browserRef.current?.getBoundingClientRect();
          let bounds = { x: collapsedSidebar?72:280, y: 144, width: window.innerWidth - (collapsedSidebar?72:280), height: Math.max(300, window.innerHeight - 144) };
          if(rect) bounds = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
          await (window as any).api.tabsSwitch(next.id, bounds);
        }
      } else {
        setActiveTabId(null); 
        setView("dashboard"); 
        setActive(null);
        // Prompt feedback if milestone reached and not snoozed
        const state = getFeedbackState();
        if (!state.hasSubmitted && Date.now() > (state.snoozeUntil || 0) && (state.actionCount || 0) >= 3) {
          setTimeout(() => setShowFeedbackCard(true), 800);
        }
      }
    }
  }

  async function closeOthers(keepId:string){
    const toClose = tabs.filter(t=>t.id!==keepId);
    for(const t of toClose) if(isElectron()) await (window as any).api.tabsClose(t.id);
    const kept = tabs.find(t=>t.id===keepId);
    setTabs(kept?[kept]:[]);
    if(kept) switchTab(keepId);
  }

  async function duplicateTab(tabId:string){
    const tab = tabs.find(t=>t.id===tabId); 
    if(!tab) return;
    const acc = accounts.find(a=>a.id===tab.accountId); 
    const grp = groups.find(g=>g.id===tab.groupId);
    if(!acc || !grp) return;
    if(!isPro){
      alert("Paket FREE memakai 1 tab per akun. Upgrade ke PRO untuk membuka beberapa tab pada akun yang sama.");
      return;
    }
    if(isElectron()){
      const rect = browserRef.current?.getBoundingClientRect();
      let bounds = { x: collapsedSidebar?72:280, y: 144, width: window.innerWidth - (collapsedSidebar?72:280), height: Math.max(300, window.innerHeight - 144) };
      if(rect) bounds = { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) };
      const res = await (window as any).api.tabsDuplicate(tabId, bounds);
      if(res?.tabId){
        setTabs(prev=> [...prev, { id: res.tabId, accountId: acc.id, groupId: grp.id, profileId: acc.profileId, url: tab.url, title: tab.title + " Copy", favicon: tab.favicon, isLoading: true, canGoBack: false, canGoForward: false }]);
        setActiveTabId(res.tabId);
      }
    }
  }

  function togglePin(tabId:string){
    setTabs(prev=> prev.map(t=> t.id===tabId ? { ...t, pinned: !t.pinned } : t));
  }

  async function closeBrowser(){ 
    if(activeTabId) await closeTab(activeTabId);
    else { 
      try{ if(isElectron()) await (window as any).api.browserClose(); }catch{} 
      setView("dashboard"); 
      setActive(null); 
      setBState(null); 
    }
  }

  const [storageMeasuredAt, setStorageMeasuredAt] = useState<number | null>(null);
  async function refreshStorage(forceRefresh = false){
    if(!isElectron()) return;
    setIsRefreshingStorage(true);
    try{
      // Phase P: ONE canonical snapshot request (0 walks on warm cache).
      const vm = await (window as any).api.getStorageSnapshot(forceRefresh);
      setAllStorage(vm.allStorage);
      setHealth(vm.health);
      setOrphans(vm.orphans);
      setStorageInfo(vm.storageInfo);
      setStorageMeasuredAt(vm.measuredAt || Date.now());
    }catch(e:any){
      alert(e.message);
    }finally{
      setTimeout(() => setIsRefreshingStorage(false), 450);
    }
  }

  async function handleClearAllCache(){
    if(!isElectron()) return;
    if(!confirm("Membersihkan seluruh cache browser akan menghapus file sementara (gambar & script) pada semua akun.\n\nSesi login, cookies, dan akun Anda 100% AMAN (tidak akan logout). Lanjutkan?")) return;
    setIsClearingAllCache(true);
    try{
      const res = await (window as any).api.clearAllCache();
      alert(res?.message || "Seluruh cache berhasil dibersihkan.");
      await refreshStorage();
    }catch(e:any){
      alert(e?.message || "Gagal membersihkan cache");
    }finally{
      setIsClearingAllCache(false);
    }
  }

  async function handleDeleteAllOrphans(){
    if(!isElectron() || orphans.length === 0) return;
    if(!confirm(`Hapus seluruh ${orphans.length} direktori profil orphan dari disk?\n\nFolder-folder ini adalah sisa akun lama dan aman untuk dihapus karena tidak digunakan akun manapun. Tindakan ini tidak dapat dibatalkan.\n\nLanjutkan?`)) return;
    setIsDeletingAllOrphans(true);
    try{
      const res = await (window as any).api.deleteAllOrphans();
      alert(res?.message || "Seluruh orphan berhasil dihapus.");
      setOrphans([]);
      await refreshStorage();
    }catch(e:any){
      alert(e?.message || "Gagal menghapus orphans");
    }finally{
      setIsDeletingAllOrphans(false);
    }
  }

  async function handleClearCache(profileId:string){
    if(!confirm("Membersihkan cache browser tidak akan menghapus data login. Lanjutkan?")) return;
    try{ 
      await (window as any).api.clearCache(profileId); 
      alert("Cache berhasil dibersihkan"); 
      refreshStorage(); 
    }catch(e:any){ 
      alert(e.message); 
    }
  }

  async function handleDeleteProfile(profileId:string){
    const acc = accounts.find(a=>a.profileId===profileId);
    if(!confirm("Profil browser ini mungkin berisi sesi aktif. Penghapusan tidak dapat dibatalkan.\n\nProfile: " + profileId + "\nAccount: " + (acc?.name||"-") + "\n\nLanjutkan?")) return;
    if(!confirm("Konfirmasi kedua: Yakin ingin menghapus permanen direktori profil browser ini?")) return;
    try{ 
      await (window as any).api.deleteProfile(profileId); 
      alert("Profil berhasil dihapus"); 
      refresh(); 
      refreshStorage(); 
    }catch(e:any){ 
      alert(e.message); 
    }
  }

  async function handleOpenFolder(profileId:string){
    try{ 
      await (window as any).api.openProfileFolder(profileId); 
    }catch(e:any){ 
      alert(e.message); 
    }
  }

  async function navBack(){ 
    try{ 
      if(isElectron()){ 
        const s = await (window as any).api.browserBack(); 
        if(s) setBState(s as any);
      } 
    }catch(e:any){ 
      console.warn("navBack", e.message); 
    } 
  }

  async function navForward(){ 
    try{ 
      if(isElectron()){ 
        const s = await (window as any).api.browserForward(); 
        setBState(s);
      } 
    }catch{} 
  }

  async function navReload(){ 
    let tabId = activeTabId; 
    if(!tabId && tabs.length > 0) {
      tabId = tabs[0].id;
      setActiveTabId(tabId);
      const firstTab = tabs[0];
      const currentAccounts = accountsRef.current.length > 0 ? accountsRef.current : accounts;
      const acc = currentAccounts.find(a=>a.id===firstTab.accountId);
      if(acc) setActive(acc);
      if(firstTab.url) setAddr(firstTab.url);
    }
    if(!tabId || !isElectron()) {
      if(isElectron()) await (window as any).api.browserReload(); 
      return;
    }
    setIsReloadingTab(true);
    try{
      const rect = browserRef.current?.getBoundingClientRect();
      const defaultBounds = {
        x: collapsedSidebar ? 72 : 280,
        y: 144,
        width: Math.max(400, window.innerWidth - (collapsedSidebar ? 72 : 280)),
        height: Math.max(300, window.innerHeight - 144)
      };
      const bounds = (rect && rect.width > 100 && rect.height > 100)
        ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
        : defaultBounds;

      await (window as any).api.tabsSetVisible?.(true, bounds).catch(()=>{});
      await (window as any).api.tabsReload(tabId, bounds).catch(()=>{});
    }finally{
      setTimeout(()=> setIsReloadingTab(false), 500);
    }
  }

  async function navGo(targetUrl?: string){ 
    if(!isPro) return;
    let u = (typeof targetUrl === "string" ? targetUrl : addr).trim(); 
    if(!u) return; 
    try{ 
      const v = validUrl(u); 
      isAddrFocusedRef.current = false;
      if(activeTabId && isElectron()) await (window as any).api.tabsNavigate(activeTabId, v); 
      else if(isElectron()) await (window as any).api.browserNavigate(v);
    }catch(e:any){ 
      alert(e.message);
    } 
  }

  const groupStats = groups.map(g=>({
    group: g,
    count: accounts.filter(a=>a.groupId===g.id).length,
    last: Math.max(0, ...accounts.filter(a=>a.groupId===g.id).map(a=>(a.lastAccessedAt||a.lastOpenedAt||0)))
  }));
  const dashGroups = useMemo(() => {
    let list = [...filteredGroups];
    if (dashFilter === "active") list = list.filter(g => tabs.some(t => t.groupId === g.id));
    else if (dashFilter === "fav") list = list.filter(g => favoriteGroupIds.includes(g.id));
    else if (dashFilter === "recent") {
      const lastFor = (g: Group) => Math.max(0, ...accounts.filter(a=>a.groupId===g.id).map(a=>(a.lastAccessedAt||a.lastOpenedAt||0)));
      list.sort((a,b) => lastFor(b) - lastFor(a));
    }
    return list;
  }, [filteredGroups, dashFilter, favoriteGroupIds, tabs, accounts]);
  const dashStats = dashGroups.map(g=>({
    group: g,
    count: accounts.filter(a=>a.groupId===g.id).length,
    last: Math.max(0, ...accounts.filter(a=>a.groupId===g.id).map(a=>(a.lastAccessedAt||a.lastOpenedAt||0)))
  }));
  const searchResults = search.trim() ? (sel ? filteredAccts.filter(a=>a.groupId===sel) : filteredAccts) : [];
  const sortedTabs = [...tabs].sort((a,b)=> (a.pinned?0:1)-(b.pinned?0:1));

  return (
    <div className="app-shell h-screen flex flex-col bg-bg text-text-primary select-none" style={{fontFamily:"Poppins, sans-serif"}} onClick={()=>setContextMenu(null)}>
      {/* Window Titlebar */}
      <div className="drag-window h-9 bg-chrome border-b border-border flex items-center px-3 gap-2 shrink-0 pr-[140px]">
        <div className="flex items-center gap-2 text-xs tracking-wide text-text-primary min-w-0 overflow-hidden">
          <img src={appIconImg} alt="Icon" className="w-4 h-4 rounded object-contain shadow-sm shrink-0" />
          <span className="font-bold tracking-tight truncate">ACCOUNT</span>
          <span className="font-semibold text-accent tracking-widest text-[11px] truncate">MANAGER</span>
          {focusMode ? (
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-accent/20 border border-accent/50 text-accent font-bold tracking-wider animate-pulse ml-1 flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-accent" />
              FULL SCREEN
            </span>
          ) : (
            <span className="text-[9px] px-1.5 py-0.2 rounded bg-surface border border-accent/30 text-accent font-mono ml-1">PORTABLE</span>
          )}
        </div>

        {/* In-titlebar navigation controls during Focus Mode */}
        {focusMode && active && (
          <div className="no-drag flex-1 flex items-center justify-center gap-1.5 min-w-0 px-2">
            <button
              onClick={()=>void navBack()}
              title="Kembali"
              className="ui-btn ui-btn-icon !w-6 !h-6 !min-w-0 !p-0 rounded-lg shrink-0"
            >
              <ArrowLeft size={12} />
            </button>
            <button
              onClick={()=>void navForward()}
              title="Maju"
              className="ui-btn ui-btn-icon !w-6 !h-6 !min-w-0 !p-0 rounded-lg shrink-0"
            >
              <ArrowRight size={12} />
            </button>
            <button
              onClick={()=>void navReload()}
              title="Muat Ulang (F5)"
              className="ui-btn ui-btn-icon !w-6 !h-6 !min-w-0 !p-0 rounded-lg shrink-0"
            >
              <RotateCw size={11} className={isReloadingTab ? 'animate-spin' : ''} />
            </button>
            <div className="h-4 w-px bg-border mx-1 hidden sm:block shrink-0" />
            <div className="text-[11px] text-text-secondary max-w-xs truncate hidden sm:flex items-center gap-1 font-medium">
              <span className="text-accent shrink-0">{active.name}</span>
              <span className="text-text-muted">•</span>
              <span className="text-text-muted font-mono text-[10px] truncate">{addr || "https://..."}</span>
            </div>
          </div>
        )}

        {!focusMode && (
          <div className="ml-auto text-[10px] text-text-muted hidden xl:flex items-center gap-2 shrink-0">
            <span className="font-semibold text-text-secondary">GRUP</span>
            <span>•</span>
            <span className="font-semibold text-text-secondary">AKUN</span>
            <span>•</span>
            <span className="text-accent font-medium">SESI TERISOLASI</span>
          </div>
        )}

        {/* Compact titlebar utilities (Phase N): tab count, updates, help, settings, profile */}
        {!focusMode && (
          <div className="no-drag flex items-center gap-1.5 ml-auto shrink-0">
            <span className="text-[11px] text-text-muted hidden md:block whitespace-nowrap tabular-nums" title={`${tabs.length} tab terbuka`}>{tabs.length} tab</span>

            <div className="relative hidden sm:block">
              <button
                onClick={() => void setUpdatePanelOpen(!showUpdatePanel)}
                title="Check for Updates"
                className={`ui-btn ui-btn-icon relative ${
                  updateState.status === "AVAILABLE" || updateState.updateAvailable ? "!bg-accent/10 !text-accent" :
                  updateState.status === "CHECKING" ? "!text-accent animate-pulse" :
                  updateState.status === "READY" ? "!bg-success/10 !text-success" :
                  updateState.status === "FAILED" ? "!bg-danger/10 !text-danger" :
                  ""
                }`}
              >
                <Download size={13} />
                {(updateState.updateAvailable || updateState.status === "AVAILABLE" || updateState.status === "READY") && (
                  <span className="absolute -top-1 -right-1 h-2 w-2 rounded-full bg-accent border border-bg-2" />
                )}
              </button>

              {showUpdatePanel && (
                <div className="fixed right-3 top-12 w-72 max-w-[calc(100vw-24px)] rounded-dialog bg-surface border border-border shadow-card p-3 z-50 animate-slide-up text-left">
                  <div className="flex items-center justify-between mb-2">
                    <div className="text-xs font-semibold text-text-primary">Update</div>
                    <button onClick={() => void setUpdatePanelOpen(false)} className="text-text-muted hover:text-text-primary"><X size={13} /></button>
                  </div>
                  <div className="text-[11px] text-text-muted mb-1">Installed: {updateState.currentVersion || "0.0.0"}</div>
                  <div className="text-[11px] text-text-muted mb-2">Latest: {updateState.latestVersion || updateState.currentVersion || "0.0.0"}</div>
                  {updateState.releaseNotes?.length ? (
                    <ul className="list-disc pl-4 space-y-1 text-[11px] text-text-secondary mb-3">
                      {updateState.releaseNotes.slice(0, 3).map((note: string, i: number) => <li key={i}>{note}</li>)}
                    </ul>
                  ) : (
                    <div className="text-[11px] text-text-muted mb-3">No release notes available.</div>
                  )}
                  {updateState.status === "FAILED" && updateState.error && (
                    <div className="text-[11px] text-danger mb-3 p-1.5 rounded bg-danger/10 border border-danger/20 font-mono text-[10px] break-words">{updateState.error}</div>
                  )}
                  {updateFeedback && (
                    <div className={`text-[11px] mb-3 flex items-center gap-1.5 ${updateState.updateAvailable ? "text-accent" : "text-success"}`}>
                      <CheckCircle2 size={13} className="shrink-0" />
                      <span>{updateFeedback}</span>
                    </div>
                  )}
                  {(updateState.status === "DOWNLOADING" || updateState.status === "VERIFYING") && (
                    <div className="mb-3">
                      <div className="flex items-center justify-between text-[11px] text-text-secondary mb-1">
                        <span>{updateState.status === "VERIFYING" ? "Memverifikasi..." : "Mengunduh..."}</span>
                        <span className="font-mono font-semibold">{updateState.progress || 0}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-border/50 overflow-hidden">
                        <div className="h-full bg-accent transition-all duration-200" style={{ width: `${Math.max(5, updateState.progress || 0)}%` }} />
                      </div>
                    </div>
                  )}
                  {updateState.status === "APPLYING" && (
                    <div className="mb-3 flex items-center gap-1.5 text-[11px] text-text-secondary">
                      <RefreshCw size={12} className="animate-spin text-accent shrink-0" />
                      <span>Menutup aplikasi untuk memasang update… Jangan tutup manual.</span>
                    </div>
                  )}
                  <div className="flex gap-2">
                    <button
                      onClick={handleManualCheckForUpdate}
                      disabled={isCheckingUpdate || updateState.status === "DOWNLOADING" || updateState.status === "VERIFYING"}
                      className="flex-1 h-8 rounded-input bg-surface border border-border text-[11px] font-medium text-text-primary hover:border-accent/30 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5"
                    >
                      {isCheckingUpdate ? (
                        <>
                          <RefreshCw size={12} className="animate-spin text-accent" />
                          <span>Memeriksa...</span>
                        </>
                      ) : (
                        "Check"
                      )}
                    </button>
                    {(updateState.updateAvailable || updateState.status === "AVAILABLE") && updateState.status !== "READY" && (
                      <button
                        onClick={handleDownloadUpdate}
                        disabled={updateState.status === "DOWNLOADING" || updateState.status === "VERIFYING"}
                        className="flex-1 h-8 rounded-input bg-accent text-accent-ink text-[11px] font-semibold hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-1.5"
                      >
                        {updateState.status === "DOWNLOADING" || updateState.status === "VERIFYING" ? (
                          <>
                            <RefreshCw size={12} className="animate-spin text-accent-ink" />
                            <span>{updateState.status === "VERIFYING" ? "Verifikasi..." : `${updateState.progress || 0}%`}</span>
                          </>
                        ) : (
                          "Download"
                        )}
                      </button>
                    )}
                    {updateState.status === "READY" && (
                      <button onClick={handleApplyUpdate} className="flex-1 h-8 rounded-input bg-success text-sidebar text-[11px] font-semibold hover:brightness-110 transition-colors">Restart & Update</button>
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={()=>setShowWelcome(true)}
              title="Help / Guide"
              className="ui-btn ui-btn-icon hidden sm:inline-flex"
            >
              <HelpCircle size={14} />
            </button>

            <button
              onClick={async()=>{
                setShowSet(true);
                if(isElectron() && (window as any).api?.getPortableInfo){
                  try{ setPortableInfo(await (window as any).api.getPortableInfo()); }catch{}
                  try{ setStorageInfo(await (window as any).api.getStorageInfo()); }catch{}
                }
              }}
              title="Settings"
              className="ui-btn ui-btn-icon"
            >
              <Settings size={14} />
            </button>

            {/* Active Tab Proxy Indicator */}
            {(() => {
              const activeTab = tabs.find(t => t.id === activeTabId);
              const activeAcc = accounts.find(a => a.id === activeTab?.accountId);
              if (!activeAcc) return null;
              return (
                <div className="flex items-center">
                  <AccountProxySelector
                    account={activeAcc}
                    onUpdate={async (proxyConfig) => {
                      await store.updateAccount(activeAcc.id, { proxyConfig });
                      refresh();
                    }}
                  />
                </div>
              );
            })()}

            {/* Extensions Button & Menu (restored for v1.4.0) */}
            <div className="relative">
              <button
                onClick={() => {
                  setShowExtensionsMenu(!showExtensionsMenu);
                  refreshExtensions();
                }}
                title="Extensions"
                className={`ui-btn ui-btn-icon ${
                  showExtensionsMenu ? "!bg-accent/15 !text-accent" : ""
                }`}
              >
                <Puzzle size={14} />
              </button>

              {showExtensionsMenu && (
                <div
                  className="absolute right-0 top-9 w-64 rounded-xl bg-surface border border-border shadow-card p-2 z-50 animate-slide-up text-left"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-2 py-1.5 text-xs font-semibold text-text-primary flex items-center justify-between border-b border-border/50 pb-2">
                    <span className="flex items-center gap-1.5">
                      <Puzzle size={14} className="text-accent" /> Extensions
                    </span>
                    <span className="text-[10px] uppercase font-mono px-1.5 py-0.2 rounded bg-accent/15 text-accent font-medium">
                      Global
                    </span>
                  </div>

                  <div className="py-1 max-h-56 overflow-y-auto space-y-1">
                    {installedExtensions.filter((e) => e.enabled).length === 0 ? (
                      <div className="p-3 text-center text-xs text-text-muted">
                        No extensions enabled
                      </div>
                    ) : (
                      installedExtensions
                        .filter((e) => e.enabled)
                        .map((ext) => (
                          <button
                            key={ext.installId}
                            onClick={async (e) => {
                              setShowExtensionsMenu(false);
                              if (ext.action?.defaultPopup && isElectron()) {
                                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                                await (window as any).api.extensionsOpenPopup(ext.installId, {
                                  x: Math.round(rect.left),
                                  y: Math.round(rect.top),
                                  width: Math.round(rect.width),
                                  height: Math.round(rect.height),
                                });
                              } else {
                                setShowManageExtensions(true);
                              }
                            }}
                            className="w-full text-left p-2 rounded-lg hover:bg-surface-2 transition-colors flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-text-primary truncate">{ext.name}</div>
                              <div className="text-[10px] text-text-muted font-mono">v{ext.version}</div>
                            </div>
                            {ext.action?.defaultPopup && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent/20 text-accent font-medium shrink-0">
                                Popup
                              </span>
                            )}
                          </button>
                        ))
                    )}
                  </div>

                  <div className="border-t border-border/50 pt-1.5 mt-1">
                    <button
                      onClick={() => {
                        setShowExtensionsMenu(false);
                        setShowManageExtensions(true);
                      }}
                      className="w-full py-1.5 px-2 rounded-lg text-xs text-accent hover:bg-accent/10 font-medium flex items-center justify-between gap-1.5 transition-colors"
                    >
                      <span className="flex items-center gap-1.5">
                        <SettingsIcon size={12} /> Manage Extensions
                      </span>
                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-accent/20 text-accent font-bold border border-accent/30">
                        ID
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {currentUser ? (
              <div className="relative">
                <button
                  onClick={()=>setShowUserDropdown(!showUserDropdown)}
                  title={currentUser.display_name || "Account"}
                  className="h-7 pl-1 pr-1.5 rounded-md bg-surface border border-accent/40 hover:border-accent flex items-center gap-1.5 transition-all shadow-sm"
                >
                  {currentUser.avatar_url ? (
                    <img src={currentUser.avatar_url} alt="Avatar" className="w-5 h-5 rounded-full object-cover" />
                  ) : (
                    <div className="w-5 h-5 rounded-full bg-accent text-accent-ink font-bold text-[10px] flex items-center justify-center">
                      {currentUser.display_name?.charAt(0)?.toUpperCase() || "U"}
                    </div>
                  )}
                  <span className="text-[11px] font-medium text-text-primary max-w-[80px] truncate hidden lg:block">{currentUser.display_name}</span>
                  {isEntitlementResolving ? (
                    <span className="text-[9px] px-1 py-0.5 rounded bg-surface border border-border text-text-muted font-mono uppercase font-semibold hidden lg:block">
                      MEMERIKSA
                    </span>
                  ) : isPro ? (
                    <span className="text-[9px] px-1 py-0.5 rounded bg-accent/20 border border-accent/40 text-accent font-mono uppercase font-semibold shadow-gold-glow hidden lg:block">
                      {entitlement?.license?.plan && entitlement.license.plan !== "FREE" ? entitlement.license.plan : "PRO"}
                    </span>
                  ) : (
                    <span className="text-[9px] px-1 py-0.5 rounded bg-surface border border-border text-text-muted font-mono uppercase font-semibold hidden lg:block">
                      FREE
                    </span>
                  )}
                  <ChevronDown size={12} className="text-text-muted" />
                </button>

                {showUserDropdown && (
                  <div className="absolute right-0 top-9 w-60 rounded-dialog bg-surface border border-border shadow-card p-3 z-50 animate-slide-up text-left">
                    <div className="text-xs font-semibold text-text-primary truncate">{currentUser.display_name}</div>
                    <div className="text-[11px] text-text-muted truncate mb-2">{currentUser.email}</div>
                    <div className="h-px bg-border my-2"></div>
                    <button
                      onClick={handleLogout}
                      className="w-full py-1.5 px-2 rounded-input text-xs font-medium text-danger hover:bg-danger/10 flex items-center gap-2 transition-colors"
                    >
                      <LogOut size={13} /> {t.logout || "Log Out"}
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <button
                onClick={handleGoogleLogin}
                disabled={isLoggingIn}
                title="Continue with Google"
                className="ui-btn ui-btn-secondary h-8 px-3 text-[11px] whitespace-nowrap"
              >
                <User size={13} className="text-accent" />
                <span className="hidden md:block">{isLoggingIn ? "Memproses..." : "Lanjutkan dengan Google"}</span>
              </button>
            )}
          </div>
        )}

        {/* Focus Mode Right Controls: Menu and Exit Focus */}
        {focusMode && (
          <div className="no-drag flex items-center gap-2 ml-auto shrink-0">
            <button
              onClick={()=>{ if(isElectron()) (window as any).api.browserShowMenu({ isFocusMode: true }); }}
              title="Menu Browser"
              className="ui-btn ui-btn-icon"
            >
              <MoreVertical size={13} />
            </button>
            <button
              onClick={()=>{
                if(isElectron()) (window as any).api?.toggleFullScreen?.(false);
                setFocusMode(false);
              }}
              title="Keluar dari Full Screen (Pintasan: Esc atau F11)"
              className="ui-btn ui-btn-primary h-8 px-3 rounded-full text-xs whitespace-nowrap"
            >
              <X size={13} />
              <span>Keluar Full Screen (Esc / F11)</span>
            </button>
          </div>
        )}
      </div>

      {/* Welcome Dialog */}
      {showWelcome && (
        <div className="fixed inset-0 bg-bg/95 backdrop-blur-md flex items-center justify-center z-[60] p-4 animate-fade-in">
          <div className="w-full max-w-xl rounded-dialog bg-surface border border-accent/40 shadow-card p-8 batik-corner animate-slide-up text-center relative">
            <div className="w-24 h-20 mx-auto flex items-center justify-center relative">
              <img src={logoFolderImg} alt="Account Manager Logo" className="w-24 h-20 object-contain drop-shadow-[0_0_24px_rgba(212,175,55,0.45)] animate-fade-in" />
            </div>
            <div className="text-2xl font-bold tracking-tight mt-3">
              <span className="text-text-primary">ACCOUNT</span>{" "}
              <span className="text-accent tracking-wider font-semibold">MANAGER</span>
            </div>
            <div className="text-xs font-semibold text-accent/90 tracking-widest uppercase mt-1">
              MANAGE MULTIPLE ACCOUNTS. STAY ORGANIZED. STAY PRODUCTIVE.
            </div>
            <div className="text-sm text-text-muted mt-2.5 leading-relaxed max-w-md mx-auto">
              A portable desktop application for managing multiple website accounts with isolated browser profiles.
            </div>
            <div className="mt-4 p-2.5 rounded-xl bg-bg/80 border border-border inline-flex items-center gap-2 text-xs font-mono text-text-secondary">
              <span className="text-accent font-semibold">One Group</span> 
              <ChevronRight size={13} className="text-text-muted" /> 
              <span className="text-accent font-semibold">Multiple Accounts</span> 
              <ChevronRight size={13} className="text-text-muted" /> 
              <span className="text-accent font-semibold">Independent Profiles</span>
            </div>

            {!currentUser && (
              <button 
                onClick={handleGoogleLogin} 
                disabled={isLoggingIn}
                className="ui-btn ui-btn-secondary mt-5 w-full h-11 text-sm"
              >
                <User size={16} className="text-accent" />
                <span>{isLoggingIn ? "Memproses Google..." : "Lanjutkan dengan Google"}</span>
              </button>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3">
              <button 
                onClick={()=>{ try{ localStorage.setItem("welcomeSeen","1"); }catch{} setShowWelcome(false); openAddGroup(); }} 
                className="h-11 rounded-input gold-btn-gradient text-accent-ink font-semibold shadow-gold-glow flex items-center justify-center gap-2"
              >
                <Plus size={16} /> Create First Group
              </button>
              <button 
                onClick={loadDemo} 
                className="ui-btn ui-btn-secondary h-11 w-full"
              >
                <Sparkles size={16} className="text-accent" /> Explore Demo
              </button>
            </div>
            <div className="mt-4 text-xs text-text-muted flex items-center justify-center gap-2">
              <ShieldCheck size={13} className="text-accent" />
              <span>No passwords stored • Local-first • 100% Isolated Sessions</span>
            </div>
            <button onClick={()=>{ try{ localStorage.setItem("welcomeSeen","1"); }catch{} setShowWelcome(false); }} className="mt-3 text-xs text-text-muted hover:text-text-primary transition-colors">
              Skip
            </button>
          </div>
        </div>
      )}

      {/* Main Body */}
      <div className="flex-1 flex min-h-0">
        {/* Left Sidebar */}
        {!focusMode && <div className={`shrink-0 bg-chrome border-r border-border flex flex-col transition-all duration-200 ${collapsedSidebar?"w-[72px]":"w-[280px]"}`} style={{borderRadius:"0 16px 16px 0"}}>
          {/* Brand Identity Header in Sidebar */}
          <div className="p-3 border-b border-border/80 bg-bg-2/50 flex items-center gap-3 shrink-0">
            <img src={logoFolderImg} alt="Logo" className="w-9 h-8 object-contain shrink-0 drop-shadow-[0_0_10px_rgba(212,175,55,0.35)]" />
            {!collapsedSidebar && (
              <div className="min-w-0 flex-1">
                <div className="font-bold text-sm tracking-tight leading-none flex items-center gap-1.5">
                  <span className="text-text-primary">ACCOUNT</span>
                  <span className="text-accent tracking-wider font-semibold text-xs">MANAGER</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-accent/15 text-accent border border-accent/25 font-mono">PORTABLE</span>
                </div>
                <div className="text-[10px] text-text-muted mt-1 truncate font-medium">Manajemen Akun &amp; Ruang Kerja</div>
              </div>
            )}
          </div>

          {/* Sidebar collapse control */}
          <div className="px-3 pt-2 pb-1 flex items-center justify-between gap-2 shrink-0">
            {!collapsedSidebar && currentUser && <StudioStreakBadge key={currentUser.id} t={t} tier={unlockTier} />}
            <button
              onClick={()=>{
                const next = !collapsedSidebar;
                setCollapsedSidebar(next);
                try { localStorage.setItem("collapsedSidebar", next ? "1" : "0"); } catch {}
                if (isElectron()) {
                  (window as any).api?.sidebarSetCollapsed?.(next).catch(() => {});
                }
              }}
              title={collapsedSidebar ? "Expand sidebar" : "Collapse sidebar"}
              className="ui-btn ui-btn-quiet !w-8 !h-8 !min-w-0 !p-0 rounded-lg"
            >
              {collapsedSidebar ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
          </div>

          <div className="px-3 py-2 flex-1 overflow-y-auto">
            {!collapsedSidebar && (
              <div className="flex items-center mb-2 px-2">
                <span className="text-[11px] font-semibold tracking-[0.12em] text-text-muted">NAVIGASI</span>
              </div>
            )}

            {/* Dashboard Link */}
            <button 
              onClick={()=>{ setSel(null); setView("dashboard"); }} 
              title="Dashboard - All Accounts"
              className={`ui-btn ui-btn-nav w-full !justify-start gap-3 px-2.5 py-2.5 ${sel===null && view==="dashboard" ? "ui-btn-nav-active" : ""}`}
              style={{}}
            >
              <span className="shrink-0">
                <LayoutDashboard size={16} />
              </span>
              {!collapsedSidebar && (
                <>
                  <span className="flex-1 text-left text-sm font-medium">Beranda</span>
                  <span className="text-[11px] min-w-6 text-center px-2 py-0.5 rounded-full bg-surface text-text-secondary font-mono">
                    {accounts.length}
                  </span>
                </>
              )}
            </button>

            {/* Presets Link (Phase 8.5) */}
            <button 
              onClick={()=>{ 
                setView("presets"); 
                setSel(null); 
                refresh();
              }} 
              title="Presets - Saved Tab Groups"
              className={`ui-btn ui-btn-nav w-full !justify-start gap-3 px-2.5 py-2.5 mt-2 ${view==="presets" ? "ui-btn-nav-active" : ""}`}
              style={{}}
            >
              <span className="shrink-0">
                <BookmarkCheck size={16} />
              </span>
              {!collapsedSidebar && (
                <>
                  <span className="flex-1 text-left text-sm font-medium">Preset</span>
                  <span className="text-[11px] min-w-6 text-center px-2 py-0.5 rounded-full bg-surface text-text-secondary font-mono">
                    {presets.length}
                  </span>
                </>
              )}
            </button>

            {/* Storage Link */}
            <button 
              onClick={()=>{
                setView("storage");
                setSel(null);
              }}
              title="Storage Manager"
              className={`ui-btn ui-btn-nav w-full !justify-start gap-3 px-2.5 py-2.5 mt-2 ${view==="storage" ? "ui-btn-nav-active" : ""}`}
              style={{}}
            >
              <span className="shrink-0">
                <HardDrive size={16} />
              </span>
              {!collapsedSidebar && (
                <>
                  <span className="flex-1 text-left text-sm font-medium">Penyimpanan</span>
                  <span className="w-2 h-2 rounded-full bg-accent"></span>
                </>
              )}
            </button>

            {/* Creative Studio Link */}
            <button 
              onClick={()=>{
                setView("studio");
                setSel(null);
              }}
              title="Creative Studio (AI Video, Flow & Storytelling)"
              className={`ui-btn ui-btn-nav w-full !justify-start gap-3 px-2.5 py-2.5 mt-2 ${view==="studio" ? "ui-btn-nav-active" : ""}`}
              style={{}}
            >
              <span className="shrink-0">
                <Film size={16} />
              </span>
              {!collapsedSidebar && (
                <>
                  <span className="flex-1 text-left text-sm font-medium">Creative Studio</span>
                  {currentUser && <StudioQuotaBadge key={currentUser.id} />}
                </>
              )}
            </button>

            {/* Ruang Kerja Saya */}
            <div className="flex items-center justify-between mt-4 mb-1 px-2">
              {!collapsedSidebar && <span className="text-[11px] font-semibold tracking-[0.12em] text-text-muted">RUANG KERJA SAYA</span>}
            </div>
            {/* Groups List with Drag and Drop Reordering */}
            <div className="space-y-3">
              {(search.trim() ? filteredGroups : groups).map(g=>{
                const list = accounts.filter(a=>a.groupId===g.id);
                const filt = search.trim() ? list.filter(a=>searchResults.some(s=>s.id===a.id)) : list;
                if(search.trim() && filt.length===0 && !g.name.toLowerCase().includes(search.toLowerCase())) return null;
                const isCol = collapsedGroups[g.id] ?? false;
                const fav = faviconFor(g.url);
                const isSel = sel===g.id;
                const isDragging = draggedGid === g.id;
                const isDragOver = dragOverGid === g.id;

                return (
                  <div 
                    key={g.id} 
                    draggable={!search.trim()}
                    onDragStart={(e)=>{
                      e.dataTransfer.setData("text/plain", g.id);
                      e.dataTransfer.effectAllowed = "move";
                      setDraggedGid(g.id);
                    }}
                    onDragOver={(e)=>{
                      e.preventDefault();
                      e.dataTransfer.dropEffect = "move";
                      if(draggedGid && draggedGid !== g.id){
                        setDragOverGid(g.id);
                      }
                    }}
                    onDragLeave={()=>{
                      if(dragOverGid === g.id) setDragOverGid(null);
                    }}
                    onDrop={(e)=>{
                      e.preventDefault();
                      if(draggedGid && draggedGid !== g.id){
                        handleGroupReorder(draggedGid, g.id);
                      }
                      setDraggedGid(null);
                      setDragOverGid(null);
                    }}
                    onDragEnd={()=>{
                      setDraggedGid(null);
                      setDragOverGid(null);
                    }}
                    className={`rounded-xl transition-all duration-200 ${isDragging ? "opacity-35 border-2 border-dashed border-accent scale-[0.98]" : isDragOver ? "bg-accent/15 border-2 border-accent shadow-gold-glow scale-[1.02]" : isSel ? "bg-surface border border-border" : "hover:border-border/60"}`}
                  >
                    <div className="flex items-center gap-1.5 px-1.5 py-1.5 group/header">
                      {!collapsedSidebar && !search.trim() && (
                        <div 
                          title="Drag to reorder" 
                          className="cursor-grab active:cursor-grabbing text-text-muted hover:text-accent p-0.5 opacity-40 group-hover/header:opacity-100 transition-opacity"
                        >
                          <GripVertical size={13} />
                        </div>
                      )}
                      {!collapsedSidebar && (
                        <button 
                          onClick={()=>setCollapsedGroups(p=>({...p, [g.id]: !isCol}))} 
                          className="ui-btn ui-btn-icon !w-7 !h-7 !min-w-0 !p-0 rounded-md"
                        >
                          {isCol ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        </button>
                      )}
                      <button 
                        onClick={()=>{ setSel(g.id); setView("dashboard"); }} 
                        className="flex-1 flex items-center gap-2.5 text-left min-w-0"
                      >
                        <div className="w-8 h-8 rounded-lg bg-surface border border-border flex items-center justify-center overflow-hidden shrink-0">
                          {fav ? <img src={fav} alt="" className="w-5 h-5 object-contain" onError={(e)=>{(e.target as HTMLImageElement).style.display="none";}} /> : null}
                          <span className={`text-[11px] font-semibold text-text-primary ${fav?"hidden":""}`}>{groupInitials(g.name)}</span>
                        </div>
                        {!collapsedSidebar && (
                          <span className="flex-1 min-w-0">
                            <div className="text-sm font-medium text-text-primary truncate flex items-center gap-1.5">
                              <span className="truncate">{g.name}</span>
                              {resourceState.lockedGroupIds.has(g.id) && (
                                <span className="text-[9px] font-semibold text-warning bg-warning/10 border border-warning/30 px-1 py-0.2 rounded shrink-0 flex items-center gap-0.5" title="Locked — Upgrade to PRO">
                                  <Lock size={8} /> Locked
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-text-muted truncate">{list.length} akun</div>
                          </span>
                        )}
                      </button>
                      {!collapsedSidebar && (
                        <span className="text-[11px] min-w-6 text-center px-2 py-0.5 rounded-full bg-surface font-mono text-text-muted">
                          {list.length}
                        </span>
                      )}
                    </div>

                    {!collapsedSidebar && !isCol && (
                      <div className="pl-8 pr-2 pb-2 space-y-1">
                        {(search.trim() ? filt : list).map(a=>{
                          const tabForAcc = tabs.find(t=>t.accountId===a.id);
                          const isAct = active?.id===a.id && view==="browser" && activeTabId===tabForAcc?.id;
                          const isAccLocked = resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId);
                          return (
                            <div 
                              key={a.id} 
                              className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border transition-all duration-150 ${isAct ? "bg-accent/10 border-accent/30 text-accent" : "border-transparent hover:bg-surface-2 hover:border-border text-text-secondary"}`}
                            >
                              <span className={`w-2 h-2 rounded-full shrink-0 ${isAct ? "bg-accent shadow-gold-glow" : isAccLocked ? "bg-warning" : "bg-text-muted"}`}></span>
                              <button onClick={()=>openAccount(a)} className={`flex-1 text-left truncate text-xs font-medium flex items-center gap-1 ${isAccLocked ? "opacity-75 text-warning" : ""}`}>
                                <span className="truncate">{a.name}</span>
                                {isAccLocked && (
                                  <span className="text-[8px] font-medium text-warning bg-warning/15 px-1 py-0.2 rounded shrink-0 flex items-center gap-0.5">
                                    <Lock size={7} /> Locked
                                  </span>
                                )}
                              </button>
                              {tabForAcc && (
                                <span className="w-2 h-2 rounded-full bg-success" title="Tab is active"></span>
                              )}
                            </div>
                          );
                        })}
                        <button 
                          onClick={()=>openAddAccount(g.id)} 
                          className="ui-btn ui-btn-quiet w-full !justify-start px-2 py-1.5 text-xs"
                        >
                          <Plus size={12} /> Tambah Akun
                        </button>
                      </div>
                    )}

                    {!collapsedSidebar && (
                      <div className="flex gap-1 px-2 pb-2">
                        <button 
                          onClick={()=>openEditGroup(g)} 
                          className="ui-btn ui-btn-secondary flex-1 !h-8 text-xs"
                        >
                          <Pencil size={11} /> Edit
                        </button>
                        <button 
                          onClick={()=>delGroup(g.id)} 
                          className="ui-btn ui-btn-danger flex-1 !h-8 text-xs"
                        >
                          <Trash2 size={11} /> Delete
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Sidebar Footer */}
          <div className="p-3 border-t border-border space-y-3">
            {!collapsedSidebar && (
              <>
                <button onClick={openAddGroup} className="ui-btn ui-btn-primary w-full h-10 text-sm">
                  <Plus size={15} /> Buat Grup Baru
                </button>
              </>
            )}
            {collapsedSidebar && (
              <button 
                onClick={openAddGroup} 
                title="Add Group"
                className="ui-btn ui-btn-primary w-full h-9"
              >
                <Plus size={16} />
              </button>
            )}
            {!collapsedSidebar && (
              <div className="rounded-card bg-surface border border-border p-3 batik-corner">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-accent flex items-center gap-1.5">
                    <ShieldCheck size={14} /> Mode Aman
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-success/20 text-success">Aktif</span>
                </div>
                <div className="text-[11px] text-text-muted mt-1 leading-relaxed">
                  Data tersimpan secara lokal. Tidak ada password yang disimpan.
                </div>
              </div>
            )}
            {/* Bug Reporter entry (Phase J) */}
            {!collapsedSidebar ? (
              <button
                onClick={() => openBugReporter()}
                className="ui-btn ui-btn-secondary w-full h-9 text-xs"
              >
                <Bug size={14} /> Bantuan &amp; Lapor Masalah
              </button>
            ) : (
              <button
                onClick={() => openBugReporter()}
                title="Bantuan & Lapor Masalah"
                className="ui-btn ui-btn-secondary w-full h-9"
              >
                <Bug size={16} />
              </button>
            )}
          </div>
        </div>}

        {/* Content Area */}
        <div className="flex-1 flex flex-col min-w-0 bg-bg relative">
          {/* Creative Studio stays mounted while the user works elsewhere, so a
              running Auto-Pilot keeps its Flow webview alive. */}
          {studioMounted && (
            <div
              className={`absolute inset-0 flex flex-col min-h-0 bg-bg ${
                view === "studio" ? "z-20" : "opacity-0 pointer-events-none"
              }`}
              aria-hidden={view !== "studio"}
            >
              <CreativeStudioView
                accounts={accounts}
                groups={groups}
                onOpenTtsSettings={() => {
                  setSettingsTab("tts");
                  setShowSet(true);
                }}
                onOpenAccountTab={(accId) => {
                  const acc = accounts.find((a) => a.id === accId);
                  if (acc) {
                    openAccount(acc);
                  }
                }}
                onAutoPilotRunningChange={setStudioAutoPilotRunning}
              />
            </div>
          )}

          {view !== "studio" && studioAutoPilotRunning && (
            <button
              onClick={() => setView("studio")}
              className="absolute top-3 right-3 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface/95 border border-accent/60 text-accent text-[11px] font-bold shadow-lg hover:bg-accent/10"
              title="Auto-Pilot masih berjalan di Creative Studio"
            >
              <span className="relative flex w-2 h-2">
                <span className="absolute inline-flex w-full h-full rounded-full bg-accent opacity-70 animate-ping" />
                <span className="relative inline-flex w-2 h-2 rounded-full bg-accent" />
              </span>
              Auto-Pilot live
            </button>
          )}

          {/* Storage View */}
          {view === "storage" ? (
            <div className="flex-1 overflow-y-auto bg-bg">
              <div className="px-6 py-5 border-b border-border bg-bg-2 batik-header">
                <div className="font-semibold text-text-primary text-lg flex items-center gap-2">
                  <HardDrive size={20} className="text-accent" />
                  <span>Storage Manager</span>
                </div>
                <div className="text-xs text-text-muted mt-1 flex items-center gap-1.5">
                  <span>Dedicated Storage</span>
                  <span>•</span>
                  <span>Dark Luxury</span>
                  <span>•</span>
                  <span>On-demand scan</span>
                </div>
                <div className="text-[11px] text-text-muted mt-1 flex items-center gap-1.5 flex-wrap">
                  <span>{t.storageEstimateNote || "Estimasi penggunaan data profil. Cache browser sementara tidak termasuk."}</span>
                  {storageMeasuredAt ? (
                    <span>• {(t.storageUpdated || "Diperbarui") + " " + new Date(storageMeasuredAt).toLocaleTimeString()}</span>
                  ) : null}
                </div>
              </div>

              <div className="p-6 space-y-6">
                {/* Summary Card */}
                <div className="rounded-card bg-surface border border-border p-5 batik-corner">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs tracking-widest text-text-muted">TOTAL STORAGE</div>
                      <div className="text-2xl font-semibold text-text-primary font-mono tabular-nums mt-0.5">
                        {(allStorage?.totalHuman && allStorage.totalHuman !== "0 KB") ? allStorage.totalHuman : storageInfo?.stats?.total?.human || allStorage?.totalHuman || "Local Data"}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <button 
                        onClick={handleClearAllCache}
                        disabled={isClearingAllCache || isRefreshingStorage}
                        title="Hapus file cache browser (gambar & script) di semua akun tanpa mengeluarkan sesi login."
                        className="h-8 px-3 rounded-input bg-surface border border-warning/40 text-warning hover:bg-warning/10 font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-75"
                      >
                        <Eraser size={13} className={isClearingAllCache ? "animate-spin text-warning" : ""} />
                        <span>{isClearingAllCache ? "Membersihkan..." : "Clear All Cache"}</span>
                      </button>
                      <button
                        onClick={() => refreshStorage(true)}
                        disabled={isRefreshingStorage}
                        className="h-8 px-4 rounded-input bg-accent text-accent-ink font-semibold text-xs flex items-center gap-1.5 hover:brightness-110 shadow-gold-glow disabled:opacity-75 transition-all cursor-pointer"
                      >
                        <RefreshCw size={13} className={isRefreshingStorage ? "animate-spin" : "transition-transform duration-300"} />
                        <span>{isRefreshingStorage ? "Memindai..." : "Refresh Storage"}</span>
                      </button>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                    <div className="bg-bg rounded-xl p-3 border border-border">
                      <div className="text-text-muted">Browser Profiles</div>
                      <div className="font-mono text-text-primary mt-0.5">{storageInfo?.stats?.profiles?.human || allStorage?.totalHuman || "N/A"}</div>
                      <div className="text-text-muted text-[10px]">{allStorage?.groups?.reduce((s:any,g:any)=>s+g.accounts.length,0)||accounts.length} Accounts</div>
                    </div>
                    <div className="bg-bg rounded-xl p-3 border border-border">
                      <div className="text-text-muted">Application Data</div>
                      <div className="font-mono text-text-primary mt-0.5">{storageInfo?.stats?.applicationData?.human || "N/A"}</div>
                    </div>
                    <div className="bg-bg rounded-xl p-3 border border-border">
                      <div className="text-text-muted">Icon Cache</div>
                      <div className="font-mono text-text-primary mt-0.5">{storageInfo?.stats?.iconCache?.human || "N/A"}</div>
                    </div>
                    <div className="bg-bg rounded-xl p-3 border border-border">
                      <div className="text-text-muted">Database</div>
                      <div className="font-mono text-text-primary mt-0.5">{storageInfo?.stats?.database?.human || "SQLite"}</div>
                    </div>
                  </div>
                </div>

                {/* Storage Search & Filters */}
                <div className="flex gap-3">
                  <div className="flex-1 relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
                      <Search size={14} />
                    </span>
                    <input 
                      value={storageSearch} 
                      onChange={e=>setStorageSearch(e.target.value)} 
                      placeholder="Search profiles or accounts..." 
                      className="w-full h-9 pl-9 pr-3 rounded-input bg-surface border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent" 
                    />
                  </div>
                  <select 
                    value={storageSort} 
                    onChange={e=>setStorageSort(e.target.value as any)} 
                    className="h-9 px-3 rounded-input bg-surface border border-border text-sm text-text-primary focus:outline-none focus:border-accent"
                  >
                    <option value="largest">Largest First</option>
                    <option value="smallest">Smallest First</option>
                    <option value="recent">Recently accessed</option>
                    <option value="group">Group Name</option>
                    <option value="name">Account name</option>
                  </select>
                  <button 
                    onClick={async()=>{ 
                      if(isElectron()){
                        const h = await (window as any).api.checkProfiles(); 
                        setHealth(h); 
                        const o = await (window as any).api.getOrphans(); 
                        setOrphans(o); 
                      }
                    }} 
                    className="h-9 px-4 rounded-input bg-surface border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 flex items-center gap-1.5 transition-colors"
                  >
                    <Activity size={13} /> Check Health
                  </button>
                </div>

                {/* Health Overview */}
                {health && (
                  <div className="rounded-card bg-bg border border-border p-4">
                    <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                      <Shield size={15} className="text-accent" /> PROFILE HEALTH
                    </div>
                    <div className="mt-2 flex gap-2 text-xs">
                      <span className="px-2.5 py-1 rounded-full bg-success/10 border border-success/20 text-success flex items-center gap-1">
                        <CheckCircle2 size={12} /> {health.healthy} healthy
                      </span>
                      {health.missing > 0 && (
                        <span className="px-2.5 py-1 rounded-full bg-warning/10 border border-warning/20 text-warning flex items-center gap-1">
                          <AlertTriangle size={12} /> {health.missing} missing
                        </span>
                      )}
                      <span className="px-2.5 py-1 rounded-full bg-surface border border-border text-text-muted">
                        {health.total} total
                      </span>
                    </div>
                  </div>
                )}

                {/* Orphans */}
                {orphans.length > 0 && (
                  <div className="rounded-card bg-warning/5 border border-warning/20 p-4">
                    <div className="flex items-center justify-between gap-4 flex-wrap">
                      <div>
                        <div className="font-medium text-warning text-sm flex items-center gap-2">
                          <AlertTriangle size={15} /> Orphaned Profiles ({orphans.length})
                        </div>
                        <div className="text-xs text-text-muted mt-1">
                          Direktori profil di disk tanpa metadata akun terkait. Aman untuk dihapus karena tidak digunakan akun manapun.
                        </div>
                      </div>
                      <button 
                        onClick={handleDeleteAllOrphans}
                        disabled={isDeletingAllOrphans}
                        className="h-8 px-3 rounded-input bg-danger/15 border border-danger/40 text-danger hover:bg-danger hover:text-white font-semibold text-xs flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-75"
                      >
                        <Trash2 size={13} className={isDeletingAllOrphans ? "animate-spin" : ""} />
                        <span>{isDeletingAllOrphans ? "Menghapus..." : `Hapus Semua (${orphans.length})`}</span>
                      </button>
                    </div>
                    <div className="mt-3 space-y-2 max-h-48 overflow-y-auto">
                      {orphans.map((o:any)=>(
                        <div key={o.profileId} className="flex items-center justify-between text-xs bg-bg border border-border rounded-xl px-3 py-2">
                          <span className="font-mono text-text-primary">{o.profileId}</span>
                          <span className="text-text-muted">{o.human}</span>
                          <div className="flex gap-1.5">
                            <button 
                              onClick={()=>handleOpenFolder(o.profileId)} 
                              className="px-2 py-1 rounded bg-surface border border-border text-text-muted hover:text-text-primary transition-colors"
                            >
                              Open Folder
                            </button>
                            <button 
                              onClick={async()=>{ 
                                if(confirm("Hapus orphan " + o.profileId + "? Tidak dapat dibatalkan.")){ 
                                  try{ 
                                    await (window as any).api.deleteProfile(o.profileId); 
                                    setOrphans(prev=>prev.filter(x=>x.profileId!==o.profileId)); 
                                    refreshStorage();
                                  }catch(e:any){ 
                                    alert(e.message); 
                                  } 
                                } 
                              }} 
                              className="px-2 py-1 rounded bg-danger/10 border border-danger/20 text-danger hover:bg-danger/20 transition-colors"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Groups Storage Breakdown */}
                <div className="space-y-3">
                  {(allStorage?.groups||[]).filter((g:any)=> !storageSearch || g.group.name.toLowerCase().includes(storageSearch.toLowerCase()) || g.accounts.some((a:any)=>a.account.name.toLowerCase().includes(storageSearch.toLowerCase()))).sort((a:any,b:any)=>{
                    if(storageSort==="largest") return b.totalBytes - a.totalBytes;
                    if(storageSort==="smallest") return a.totalBytes - b.totalBytes;
                    if(storageSort==="recent") return Math.max(...b.accounts.map((x:any)=>x.account.lastAccessedAt||0)) - Math.max(...a.accounts.map((x:any)=>x.account.lastAccessedAt||0));
                    if(storageSort==="group") return a.group.name.localeCompare(b.group.name);
                    if(storageSort==="name") return a.group.name.localeCompare(b.group.name);
                    return 0;
                  }).map((g:any)=>{
                    const isExpanded = expandedGroups[g.group.id] ?? true;
                    const sortedAccounts = [...g.accounts].sort((a:any,b:any)=>{
                      if(storageSort==="largest") return b.storage.bytes - a.storage.bytes;
                      if(storageSort==="smallest") return a.storage.bytes - b.storage.bytes;
                      if(storageSort==="recent") return (b.account.lastAccessedAt||0)-(a.account.lastAccessedAt||0);
                      if(storageSort==="name") return a.account.name.localeCompare(b.account.name);
                      return 0;
                    }).filter((a:any)=> !storageSearch || a.account.name.toLowerCase().includes(storageSearch.toLowerCase()) || g.group.name.toLowerCase().includes(storageSearch.toLowerCase()));

                    return (
                      <div key={g.group.id} className="rounded-card bg-surface border border-border overflow-hidden">
                        <button 
                          onClick={()=>setExpandedGroups(p=>({...p, [g.group.id]:!isExpanded}))} 
                          className="w-full flex items-center gap-3 p-4 hover:bg-surface-2 transition-colors"
                        >
                          <span className="text-text-muted">
                            {isExpanded ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                          </span>
                          <img src={faviconFor(g.group.url)} alt="" className="w-6 h-6 rounded object-contain bg-bg border border-border p-0.5" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                          <span className="flex-1 text-left">
                            <div className="font-medium text-text-primary">{g.group.name}</div>
                            <div className="text-xs text-text-muted">{g.accounts.length} Accounts • {g.human}</div>
                          </span>
                          <span className="font-mono text-accent text-sm">{g.human}</span>
                        </button>

                        {isExpanded && (
                          <div className="border-t border-border divide-y divide-border">
                            {sortedAccounts.map(({account, storage}:any)=>{
                              const isSelected = selectedAccountDetails?.accountId===account.id;
                              return (
                                <div 
                                  key={account.id} 
                                  className={`p-3 flex items-center gap-3 hover:bg-bg transition-colors ${isSelected?"bg-accent/5":""}`} 
                                  onClick={()=>setSelectedAccountDetails({ account, storage, group: g.group })}
                                >
                                  <span className={`w-2 h-2 rounded-full shrink-0 ${storage.status==="missing_profile"?"bg-warning":storage.status==="profile_error"?"bg-danger":"bg-success"}`}></span>
                                  <div className="flex-1 min-w-0">
                                    <div className="text-sm font-medium text-text-primary truncate">{account.name}</div>
                                    <div className="text-xs text-text-muted truncate">Last: {timeAgo(account.lastAccessedAt||account.lastOpenedAt)} • {storage.status}</div>
                                  </div>
                                  <div className="text-right">
                                    <div className="text-sm font-mono text-text-primary">{storage.human}</div>
                                    <div className="text-xs text-text-muted">{storage.profileId.slice(0,12)}...</div>
                                  </div>
                                  <button 
                                    onClick={(e)=>{ e.stopPropagation(); setSelectedAccountDetails({ account, storage, group: g.group }); }} 
                                    className="ui-btn ui-btn-secondary h-8 px-3 text-xs"
                                  >
                                    Details
                                  </button>
                                </div>
                              );
                            })}
                            {sortedAccounts.length===0 && (
                              <div className="p-4 text-xs text-text-muted text-center">No matching accounts</div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Account Details Modal / Card */}
                {selectedAccountDetails && (
                  <div className="rounded-card bg-surface border border-accent/30 p-5 batik-corner">
                    <div className="flex justify-between items-center">
                      <div className="font-semibold text-text-primary flex items-center gap-2">
                        <Info size={16} className="text-accent" /> ACCOUNT DETAILS
                      </div>
                      <button onClick={()=>setSelectedAccountDetails(null)} className="text-text-muted hover:text-text-primary">
                        <X size={16} />
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      <div><div className="text-xs text-text-muted">Account</div><div className="font-medium text-text-primary">{selectedAccountDetails.account.name}</div></div>
                      <div><div className="text-xs text-text-muted">Group</div><div className="font-medium text-text-primary">{selectedAccountDetails.group.name}</div></div>
                      <div><div className="text-xs text-text-muted">Profile ID</div><div className="font-mono text-accent text-xs">{selectedAccountDetails.storage.profileId}</div></div>
                      <div><div className="text-xs text-text-muted">Profile Storage</div><div className="font-mono text-text-primary">{selectedAccountDetails.storage.human}</div></div>
                      <div><div className="text-xs text-text-muted">Created</div><div className="text-xs text-text-primary">{new Date(selectedAccountDetails.account.createdAt).toLocaleDateString()}</div></div>
                      <div><div className="text-xs text-text-muted">Last Accessed</div><div className="text-xs text-text-primary">{selectedAccountDetails.account.lastAccessedAt ? new Date(selectedAccountDetails.account.lastAccessedAt).toLocaleString() : "Never"}</div></div>
                    </div>
                    <div className="mt-4 grid grid-cols-2 md:grid-cols-3 gap-2">
                      <button onClick={()=>{ openAccount(selectedAccountDetails.account); }} className="ui-btn ui-btn-primary h-8 text-xs">
                        <Play size={12} className="fill-current" /> Open Account
                      </button>
                      <button onClick={()=>handleOpenFolder(selectedAccountDetails.storage.profileId)} className="ui-btn ui-btn-secondary h-8 text-xs">
                        <FolderOpen size={12} /> Open Folder
                      </button>
                      <button onClick={()=>handleClearCache(selectedAccountDetails.storage.profileId)} className="ui-btn ui-btn-secondary h-8 text-xs">
                        <Eraser size={12} /> Clear Cache
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : view === "presets" ? (
            /* Presets View (Phase 8.5) */
            <div className="flex-1 flex flex-col min-h-0 bg-bg overflow-y-auto">
              <div className="px-6 py-5 border-b border-border bg-bg-2 batik-header">
                <div className="flex justify-between items-center gap-4">
                  <div>
                    <div className="text-xl font-bold text-text-primary flex items-center gap-2">
                      <BookmarkCheck size={22} className="text-accent" />
                      <span>{t.presets || "Tab Presets"}</span>
                      <span className="text-xs px-2.5 py-0.5 rounded-full bg-surface border border-border text-accent font-mono">
                        {presets.length} presets
                      </span>
                    </div>
                    <div className="text-xs text-text-muted mt-1">
                      Koleksi tab grup tersimpan untuk membuka multi-akun browser secara instan dan efisien.
                    </div>
                  </div>
                  <button 
                    onClick={() => openCreatePreset()}
                    className="h-9 px-4 rounded-input gold-btn-gradient text-accent-ink font-semibold text-sm shadow-gold-glow flex items-center gap-1.5 hover:brightness-110 transition-all"
                  >
                    <Plus size={15} /> Buat Preset Baru
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-6 flex-1">
                {presets.length === 0 ? (
                  <div className="rounded-card bg-surface border border-border p-12 text-center max-w-lg mx-auto mt-8">
                    <div className="w-16 h-16 rounded-2xl bg-bg border border-border mx-auto flex items-center justify-center text-accent shadow-gold-glow">
                      <BookmarkCheck size={32} />
                    </div>
                    <div className="mt-4 text-base font-semibold text-text-primary">Belum Ada Preset Tersimpan</div>
                    <div className="text-xs text-text-muted mt-1.5 leading-relaxed">
                      Simpan kombinasi akun dari berbagai grup ke dalam Preset untuk meluncurkan beberapa tab akun sekaligus dalam 1 klik.
                    </div>
                    <button 
                      onClick={() => openCreatePreset()}
                      className="mt-5 h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-xs inline-flex items-center gap-1.5 shadow-gold-glow hover:brightness-110 transition-all"
                    >
                      <Plus size={14} /> Buat Preset Pertama
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-5">
                    {presets.map(preset => {
                      const itemCount = preset.items.length;
                      return (
                        <div 
                          key={preset.id}
                          className={`rounded-card bg-surface border p-5 batik-corner flex flex-col transition-all duration-200 ${
                            resourceState.lockedPresetIds.has(preset.id)
                              ? "border-warning/30 opacity-90"
                              : "border-border hover:border-accent/40 hover:shadow-gold-glow"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="font-bold text-text-primary text-base flex items-center gap-2 truncate">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  title={`Preset color: ${PRESET_COLOR_STYLES[effectivePresetColor(preset)].label}`}
                                  style={{ backgroundColor: PRESET_COLOR_STYLES[effectivePresetColor(preset)].dot }}
                                />
                                <span className="truncate">{preset.name}</span>
                                {resourceState.lockedPresetIds.has(preset.id) && (
                                  <span className="text-[10px] font-semibold text-warning bg-warning/15 border border-warning/30 px-1.5 py-0.5 rounded flex items-center gap-1 shrink-0">
                                    <Lock size={10} /> Locked — Upgrade to PRO
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-text-muted mt-0.5 font-mono">
                                Diperbarui {timeAgo(preset.updatedAt)} • {itemCount} Akun
                              </div>
                            </div>
                            <span className="px-2.5 py-0.5 rounded-full bg-accent/10 border border-accent/30 text-accent font-mono text-xs font-semibold shrink-0">
                              {itemCount} tabs
                            </span>
                          </div>

                          {/* List of Accounts in Preset */}
                          <div className="mt-4 flex-1 space-y-2 bg-bg/60 p-3 rounded-xl border border-border/80 max-h-48 overflow-y-auto">
                            {preset.items.map((it, itemIdx) => {
                              const acc = accounts.find(a => a.id === it.account_id);
                              const grp = groups.find(g => g.id === it.group_id);
                              const fav = faviconFor(grp?.url || "");
                              return (
                                <div key={it.id || `${preset.id}_${it.group_id}_${it.account_id}_${itemIdx}`} className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-surface border border-border/60 text-xs">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    <img src={fav} alt="" className="w-4 h-4 rounded object-contain shrink-0" onError={e=>{(e.target as HTMLElement).style.display="none"}} />
                                    <span className="font-medium text-text-primary truncate">{acc?.name || "Akun Terhapus"}</span>
                                    <span className="text-[10px] text-text-muted px-1.5 py-0.2 rounded bg-bg border border-border truncate">
                                      {grp?.name || "Grup"}
                                    </span>
                                    {it.url && (
                                      <span className="text-[9px] text-accent/90 bg-accent/10 border border-accent/25 px-1.5 py-0.5 rounded truncate max-w-[130px] flex items-center gap-1 shrink-0" title={it.url}>
                                        <span>📌</span> <span className="truncate">{it.url.replace(/^https?:\/\//, '')}</span>
                                      </span>
                                    )}
                                  </div>
                                  <button 
                                    onClick={() => removePresetItem(preset.id, it.id || it.account_id)}
                                    title="Hapus dari preset"
                                    className="w-5 h-5 rounded hover:bg-danger/10 text-text-muted hover:text-danger flex items-center justify-center transition-colors shrink-0"
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              );
                            })}
                            {itemCount === 0 && (
                              <div className="text-xs text-text-muted text-center py-4 italic">
                                Belum ada akun dalam preset ini.
                              </div>
                            )}
                          </div>

                          {/* Preset Actions */}
                          <div className="mt-4 pt-3 border-t border-border/50 flex items-center gap-2">
                            <button 
                              onClick={() => launchPreset(preset)}
                              disabled={resourceState.lockedPresetIds.has(preset.id) || itemCount === 0}
                              className={`flex-1 h-9 rounded-input font-semibold text-xs flex items-center justify-center gap-1.5 transition-all ${
                                resourceState.lockedPresetIds.has(preset.id)
                                  ? "bg-surface border border-warning/40 text-warning opacity-75 cursor-not-allowed"
                                  : "bg-gradient-to-br from-accent to-accent-2 text-accent-ink shadow-gold-glow hover:brightness-110 disabled:opacity-50"
                              }`}
                            >
                              {resourceState.lockedPresetIds.has(preset.id) ? (
                                <>
                                  <Lock size={12} /> Locked — Upgrade to PRO
                                </>
                              ) : (
                                <>
                                  <Play size={13} className="fill-current" /> Buka Semua Tab ({itemCount})
                                </>
                              )}
                            </button>
                            <button 
                              onClick={() => openEditPreset(preset)}
                              title="Edit Preset"
                              className="h-9 px-3 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 flex items-center justify-center gap-1 transition-colors"
                            >
                              <Pencil size={12} /> Edit
                            </button>
                            <button 
                              onClick={() => deletePresetConfirm(preset)}
                              title="Hapus Preset"
                              className="h-9 px-3 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-danger hover:border-danger/30 flex items-center justify-center transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : view === "studio" ? (
            /* Rendered by the persistent studio mount above. */
            null
          ) : (
            <>
              {/* Top Tabs Bar */}
              {!focusMode && tabs.length > 0 && (
            <div className="h-10 bg-bg-2 border-b border-border flex items-center gap-1 px-2 shrink-0">
              <div className="flex-1 flex items-center gap-1 min-w-0 overflow-x-auto">
              {sortedTabs.map(tab=>{
                const acc = accounts.find(a=>a.id===tab.accountId);
                const grp = groups.find(g=>g.id===tab.groupId);
                const fav = tab.favicon || faviconFor(grp?.url||"");
                const isActive = tab.id===activeTabId;
                // Phase H: subtle preset identity — dot only for preset-origin tabs.
                const accent = presetAccent(tab);
                const presetTip = tab.presetId ? `Preset: ${tab.presetName || presets.find(p=>p.id===tab.presetId)?.name || tab.presetId}` : undefined;

                return (
                  <div 
                    key={tab.id} 
                    onClick={()=>switchTab(tab.id)} 
                    onContextMenu={(e)=>{ e.preventDefault(); setContextMenu({tabId:tab.id, x:e.clientX, y:e.clientY}); }} 
                    title={presetTip}
                    className={`group/tab flex items-center gap-2 h-8 px-3 rounded-full border text-xs whitespace-nowrap cursor-pointer transition-all duration-150 ${isActive ? "bg-accent/15 border-accent/45 text-text-primary" : tab.isSleeping ? "bg-transparent border-transparent text-text-muted/80 hover:bg-surface/60 hover:text-text-primary" : "bg-transparent border-transparent text-text-muted hover:bg-surface/60 hover:text-text-primary"}`} 
                    style={isActive ? { boxShadow:"0 0 12px rgba(212,175,55,0.2)" } : {}}
                  >
                    {tab.pinned && (
                      <Pin size={11} className="text-accent fill-current" />
                    )}
                    {accent && (
                      <span title={presetTip} className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: accent.dot }} />
                    )}
                    <img src={fav} alt="" className={`w-4 h-4 rounded object-contain ${tab.isSleeping ? "grayscale opacity-70" : ""}`} onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                    <span className="font-medium max-w-[120px] truncate">{acc?.name || tab.title}</span>
                    {tab.isSleeping && (
                      <span title={t.tabSleepingBadge || "Tidur (Hemat RAM)"} className="text-[10px] text-accent/90 font-mono font-bold bg-accent/10 px-1 py-0.2 rounded border border-accent/20">💤</span>
                    )}
                    <span className="text-[10px] text-text-muted hidden md:inline truncate max-w-[80px]">({grp?.name})</span>
                    {tab.isLoading && (
                      <RotateCw size={11} className="animate-spin text-accent" />
                    )}
                    {!tab.pinned && (
                      <button 
                        onClick={(e)=>{ e.stopPropagation(); closeTab(tab.id); }} 
                        className="ui-btn ui-btn-quiet !w-5 !h-5 !min-w-0 !p-0 rounded-full ml-0.5"
                      >
                        <X size={11} />
                      </button>
                    )}
                  </div>
                );
              })}
              </div>

              {/* Right utility zone: fixed outside the tab scroller — Multi View, Close Tab, then chevron (right-most). */}
              <div className="flex items-center gap-1 pl-2 shrink-0">
                <button
                  onClick={() => void toggleMultiView()}
                  className={`ui-btn ${viewMode === "MULTI" ? "ui-btn-seg-active" : "ui-btn-seg"} h-8 px-3 text-xs`}
                  title={
                    viewMode === "MULTI"
                      ? (t.singleViewTooltip || "Kembali ke Tampilan Tunggal (Single View)")
                      : (t.multiViewTooltip || "Tampilkan semua tab dalam Multi View")
                  }
                  aria-label="Multi View"
                >
                  <LayoutGrid size={13} className={viewMode === "MULTI" ? "text-accent" : ""} />
                  <span className="hidden sm:inline">Multi View</span>
                </button>
                <button 
                  onClick={()=>{ if(tabs.length>0 && activeTabId) closeTab(activeTabId); }} 
                  className="ui-btn ui-btn-quiet h-8 px-2 text-xs shrink-0"
                  title="Tutup tab aktif"
                >
                  <X size={12} /> Tutup Tab
                </button>
                <button
                  onClick={() => {
                    const next = !appSettings.browserChromeCollapsed;
                    const s = { ...appSettings, browserChromeCollapsed: next };
                    setAppSettings(s);
                    if (isElectron()) {
                      (window as any).api.saveSettings(s).catch(() => {});
                    }
                  }}
                  className="ui-btn ui-btn-icon h-8 w-8 shrink-0"
                  title={appSettings.browserChromeCollapsed ? "Tampilkan toolbar" : "Sembunyikan toolbar"}
                  aria-label={appSettings.browserChromeCollapsed ? "Tampilkan toolbar" : "Sembunyikan toolbar"}
                >
                  {appSettings.browserChromeCollapsed ? (
                    <ChevronDown size={14} className="text-text-secondary" />
                  ) : (
                    <ChevronUp size={14} className="text-text-secondary" />
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Tab Context Menu */}
          {contextMenu && (
            <div 
              className="fixed bg-surface border border-border rounded-xl shadow-card py-1 z-50 min-w-[180px] animate-fade-in" 
              style={{ left: contextMenu.x, top: contextMenu.y }} 
              onClick={()=>setContextMenu(null)}
            >
              <button 
                onClick={()=>{
                  const id=contextMenu.tabId;
                  setContextMenu(null);
                  if(isElectron()) {
                    const rect = browserRef.current?.getBoundingClientRect();
                    const bounds = (rect && rect.width > 100 && rect.height > 100)
                      ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
                      : undefined;
                    (window as any).api.tabsReload(id, bounds);
                  }
                }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-primary flex items-center gap-2"
              >
                <RotateCw size={13} /> Reload Tab
              </button>
              <button 
                onClick={()=>{ const id=contextMenu.tabId; setContextMenu(null); duplicateTab(id); }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-primary flex items-center gap-2"
              >
                <Copy size={13} /> Duplicate Tab
              </button>
              <button 
                onClick={()=>{ const id=contextMenu.tabId; setContextMenu(null); togglePin(id); }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-primary flex items-center gap-2"
              >
                {tabs.find(t=>t.id===contextMenu.tabId)?.pinned ? <><PinOff size={13} /> Unpin Tab</> : <><Pin size={13} /> Pin Tab</>}
              </button>
              {contextMenu.tabId !== activeTabId && !tabs.find(t=>t.id===contextMenu.tabId)?.isSleeping && (
                <button 
                  onClick={async()=>{ 
                    const id=contextMenu.tabId; 
                    setContextMenu(null); 
                    if(isElectron() && (window as any).api?.tabsSleep) {
                      await (window as any).api.tabsSleep(id);
                    }
                  }} 
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-accent flex items-center gap-2"
                >
                  <Activity size={13} /> {t.sleepThisTab || "Tidurkan Tab Ini (Hemat RAM)"}
                </button>
              )}
              <div className="h-px bg-border my-1"></div>
              <button 
                onClick={()=>{ 
                  const id=contextMenu.tabId; 
                  setContextMenu(null); 
                  const t=tabs.find(x=>x.id===id); 
                  if(t){ 
                    const grp=groups.find(g=>g.id===t.groupId); 
                    if(grp) (window as any).api.browserOpenExternal(grp.url); 
                  } 
                }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-primary flex items-center gap-2"
              >
                <ExternalLink size={13} /> Open externally
              </button>
              {tabs.find(t=>t.id===contextMenu.tabId)?.presetId && (
                <button 
                  onClick={async()=>{ 
                    const id=contextMenu.tabId; 
                    setContextMenu(null); 
                    if(isElectron() && (window as any).api?.tabsCloseByPreset){
                      const tab = tabs.find(x=>x.id===id);
                      if(tab?.presetId) await (window as any).api.tabsCloseByPreset(tab.presetId);
                    }
                  }} 
                  className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-primary flex items-center gap-2"
                >
                  <Layers size={13} /> {t.closePresetTabs || "Tutup Semua Tab dari Preset Ini"}
                </button>
              )}
              <button 
                onClick={()=>{ const id=contextMenu.tabId; setContextMenu(null); closeTab(id); }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-danger flex items-center gap-2"
              >
                <X size={13} /> Close Tab
              </button>
              <button 
                onClick={()=>{ const id=contextMenu.tabId; setContextMenu(null); closeOthers(id); }} 
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-bg text-text-muted"
              >
                Close other tabs
              </button>
            </div>
          )}

          {/* Browser View */}
          {view==="browser" && active ? (
            <>
              {/* Browser Navigation Bar */}
              {!focusMode && !appSettings.browserChromeCollapsed && <div className="h-11 bg-bg-2 border-b border-border flex items-center gap-2 px-3 shrink-0">
                <div className="flex gap-1">
                  <button 
                    onClick={navBack} 
                    title="Back" 
                    className="w-8 h-8 rounded-input bg-surface border border-border flex items-center justify-center hover:border-accent/30 text-text-secondary hover:text-text-primary transition-colors"
                  >
                    <ArrowLeft size={15} />
                  </button>
                  <button 
                    onClick={navForward} 
                    title="Forward" 
                    className="w-8 h-8 rounded-input bg-surface border border-border flex items-center justify-center hover:border-accent/30 text-text-secondary hover:text-text-primary transition-colors"
                  >
                    <ArrowRight size={15} />
                  </button>
                  <button 
                    onClick={navReload} 
                    title="Reload" 
                    className="w-8 h-8 rounded-input bg-surface border border-border flex items-center justify-center hover:border-accent/30 text-text-secondary hover:text-text-primary transition-colors"
                  >
                    <RotateCw size={14} />
                  </button>
                  <button 
                    onClick={navReload} 
                    title="Sync Login — reload to apply popup QR/login session" 
                    className="h-8 px-3 rounded-input bg-accent text-accent-ink font-semibold text-xs flex items-center gap-1.5 shadow-gold-glow hover:brightness-110"
                  >
                    <RefreshCw size={13} /> Sync
                  </button>
                </div>

                <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-surface border border-border">
                  <img src={faviconFor(groups.find(g=>g.id===active.groupId)?.url||"")} alt="" className="w-4 h-4 rounded" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                  <span className="text-xs font-medium text-text-primary">{groups.find(g=>g.id===active.groupId)?.name}</span>
                  <span className="text-xs text-text-muted">/</span>
                  <span className="text-xs text-accent font-medium">{active.name}</span>
                  {tabs.find(t=>t.id===activeTabId)?.pinned && (
                    <span className="text-[10px] bg-accent text-accent-ink px-1.5 py-0.2 rounded-full font-bold">PINNED</span>
                  )}
                </div>

                <div className="flex-1 flex gap-2 max-w-2xl mx-2">
                  <div className="flex-1 flex items-center h-8 px-3 rounded-input bg-surface border border-border focus-within:border-accent focus-within:ring-1 focus-within:ring-accent/20 transition-all">
                    <input 
                      value={addr} 
                      readOnly={!isPro}
                      onMouseDown={() => { if (isPro) isAddrFocusedRef.current = true; }}
                      onFocus={() => { if (isPro) isAddrFocusedRef.current = true; }}
                      onBlur={() => {
                        if (isPro) {
                          isAddrFocusedRef.current = false;
                          setTimeout(() => {
                            if (!isAddrFocusedRef.current && bState?.url) setAddr(bState.url);
                          }, 200);
                        }
                      }}
                      onChange={e => isPro && setAddr(e.target.value)} 
                      onKeyDown={e => isPro && e.key === "Enter" && navGo()} 
                      className={`flex-1 bg-transparent outline-none text-sm text-text-primary placeholder:text-text-muted select-text ${!isPro ? "cursor-default text-text-secondary" : ""}`} 
                      placeholder="https://..." 
                      title={!isPro ? "Bilah alamat bebas hanya untuk PRO. Buka akun untuk memakai sesi tersimpan." : "Ketik URL website untuk bernavigasi (PRO)"}
                    />
                    {isPro && (
                      <button 
                        onMouseDown={e => e.preventDefault()}
                        onClick={() => navGo(addr)} 
                        className="text-xs px-2.5 py-0.5 rounded-full bg-accent text-accent-ink font-semibold hover:bg-accent-hover transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        <span>Go</span> <ArrowRight size={11} />
                      </button>
                    )}
                  </div>
                </div>

                <button
                  onClick={()=>{ if(isElectron()) (window as any).api.browserShowMenu({ isFocusMode: focusMode }); }}
                  title="Browser menu"
                  className="w-8 h-8 rounded-input bg-surface border border-border flex items-center justify-center text-text-secondary hover:text-text-primary hover:border-accent/30"
                >
                  <MoreVertical size={15}/>
                </button>

                <button 
                  onClick={()=>{ 
                    const u = bState?.url || groups.find(g=>g.id===active.groupId)?.url || ""; 
                    if(u) (window as any).api.browserOpenExternal(u); 
                  }} 
                  className="h-8 px-3 rounded-input bg-surface border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 transition-colors hidden md:flex items-center gap-1.5"
                >
                  <ExternalLink size={13} />
                  <span>Open externally</span>
                </button>

                <button 
                  onClick={closeBrowser} 
                  title="Close browser view" 
                  className="h-8 px-3 rounded-input bg-surface border border-border text-xs text-text-secondary hover:text-danger hover:border-danger/30 transition-colors flex items-center gap-1"
                >
                  <X size={14} />
                </button>
              </div>}

              {/* Status Ribbon */}
              {!focusMode && !appSettings.browserChromeCollapsed && <div className="h-6 bg-surface/60 border-b border-border flex items-center gap-2 px-3 text-[11px] text-text-muted font-mono">
                <ShieldCheck size={12} className="text-success" />
                <span>persist:account_{active.profileId}</span>
                <span className="hidden sm:inline">•</span>
                <span className="hidden sm:inline truncate max-w-sm">{tabs.find(t=>t.id===activeTabId)?.title || bState?.title || ""}</span>
                <span className="ml-auto w-2 h-2 rounded-full bg-success"></span>
                <span className="text-success font-sans">Isolated Session</span>
                <span className="hidden lg:inline text-text-muted">• Zoom {zoomPercent}% • History preserved</span>
              </div>}

              {findOpen && (
                <div className="h-10 shrink-0 bg-bg-2 border-b border-border flex items-center justify-end gap-2 px-3">
                  <input
                    ref={findInputRef}
                    value={findQuery}
                    onChange={event=>void runFind(event.target.value,true,false)}
                    onKeyDown={event=>{
                      if(event.key==="Enter"){ event.preventDefault(); void runFind(findQuery,!event.shiftKey,true); }
                      else if(event.key==="Escape"){ event.preventDefault(); void closeFind(); }
                    }}
                    placeholder="Search this page..."
                    className="w-64 h-8 px-3 rounded-input bg-surface border border-border text-sm outline-none focus:border-accent"
                  />
                  <span className="w-14 text-center text-xs text-text-muted font-mono">{findResult.activeMatchOrdinal} / {findResult.matches}</span>
                  <button onClick={()=>void runFind(findQuery,false,true)} className="w-8 h-8 rounded-input bg-surface border border-border">↑</button>
                  <button onClick={()=>void runFind(findQuery,true,true)} className="w-8 h-8 rounded-input bg-surface border border-border">↓</button>
                  <button onClick={()=>void closeFind()} className="w-8 h-8 rounded-input bg-surface border border-border flex items-center justify-center"><X size={13}/></button>
                </div>
              )}

              {/* WebContentsView Mount Placeholder with Rich Visuals & Interactive Refresh Guidance */}
              <div ref={browserRef} className="flex-1 bg-bg relative overflow-hidden select-none">
                {/* Phase O: transient zoom indicator (auto-dismiss, theme-aware, non-blocking) */}
                {zoomIndicator && (
                  <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 pointer-events-none animate-fade-in">
                    <div className="px-3.5 py-1.5 rounded-full bg-surface border border-border text-text-primary text-xs font-mono font-semibold tabular-nums shadow-card">
                      {zoomIndicator.percent}%
                    </div>
                  </div>
                )}
                {/* Ambient glowing radial backdrop */}
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_38%,rgba(217,119,6,0.14),rgba(15,14,13,0.96)_75%)] pointer-events-none" />
                
                {/* Subtle decorative grid overlay */}
                <div className="absolute inset-0 opacity-[0.035] bg-[linear-gradient(to_right,#808080_1px,transparent_1px),linear-gradient(to_bottom,#808080_1px,transparent_1px)] bg-[size:32px_32px] pointer-events-none" />

                {/* Crash Overlay — shown when renderer process is killed by Chromium */}
                {crashedTabId && crashedTabId === activeTabId && (
                  <div className="absolute inset-0 z-50 flex items-center justify-center bg-bg/95 backdrop-blur-md animate-fade-in p-6">
                    <div className="text-center p-8 max-w-md w-full rounded-2xl bg-surface border border-red-500/30 shadow-2xl">
                      <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/30 mx-auto flex items-center justify-center text-red-400 shadow-lg shadow-red-500/10 mb-4">
                        <AlertTriangle size={32} />
                      </div>
                      <div className="text-lg font-bold text-text-primary">Tab Mengalami Gangguan</div>
                      <div className="text-xs text-text-muted mt-2 leading-relaxed">
                        Proses halaman ini ditutup oleh Chromium (crash sandbox). Data profil akun Anda tetap aman.
                      </div>
                      <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                        <button
                          className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-accent text-accent-ink text-xs font-bold hover:bg-accent-hover shadow-gold-glow flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer"
                          onClick={()=>{
                            setCrashedTabId(null);
                            if(isElectron()) {
                              const rect = browserRef.current?.getBoundingClientRect();
                              const bounds = (rect && rect.width > 100 && rect.height > 100)
                                ? { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
                                : undefined;
                              void (window as any).api.tabsReload(activeTabId, bounds).catch(()=>{});
                            }
                          }}
                        >
                          <RefreshCw size={14} /> Muat Ulang Sekarang
                        </button>
                        <button
                          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-surface-2 border border-border text-xs text-text-secondary hover:text-text-primary transition-all cursor-pointer"
                          onClick={()=>{
                            setCrashedTabId(null);
                            setView("dashboard");
                          }}
                        >
                          Kembali ke Beranda
                        </button>
                        <button
                          className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-surface-2 border border-border text-xs text-text-secondary hover:text-text-primary transition-all cursor-pointer flex items-center justify-center gap-1.5"
                          onClick={()=>{
                            openBugReporter({
                              category: "CRASH",
                              anonymousReason: currentUser ? null : "CRASH_BEFORE_AUTH",
                            });
                          }}
                        >
                          <Bug size={14} /> Laporkan Masalah Ini
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Active Browser Placeholder & Interactive Guidance Screen */}
                {/* Suppressed when showExtensionsMenu is true so the dropdown */}
                {/* can float over a plain dark background without the placeholder */}
                {viewMode === "SINGLE" && !showExtensionsMenu && (
                <div className="absolute inset-0 flex items-center justify-center p-6 z-10">
                  <div className="text-center max-w-lg w-full flex flex-col items-center">
                    
                    {/* Visual Glowing Sphere / Shield Graphic */}
                    <div className="relative mb-5">
                      {/* Soft outer glow ring */}
                      <div className="absolute -inset-4 rounded-full bg-gradient-to-tr from-amber-500/25 via-yellow-500/15 to-amber-600/25 blur-xl animate-pulse" />
                      
                      {/* Main emblem */}
                      <div className="relative w-20 h-20 rounded-2xl bg-gradient-to-b from-surface to-bg-2 border border-accent/40 shadow-gold-glow flex items-center justify-center text-accent">
                        <Globe size={38} className="animate-pulse text-accent" />
                        <div className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-surface border border-accent/60 flex items-center justify-center text-success shadow-md">
                          <ShieldCheck size={16} />
                        </div>
                      </div>
                    </div>

                    {/* Modern Status Badge */}
                    <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-accent/10 border border-accent/30 text-accent text-xs font-medium mb-3 shadow-sm">
                      <span className="w-2 h-2 rounded-full bg-success animate-ping" />
                      <span>Sesi Browser Terisolasi Siap</span>
                    </div>

                    {/* Main Title & Typographic Hierarchy */}
                    <h2 className="text-xl sm:text-2xl font-bold text-text-primary tracking-tight">
                      {active.name}
                    </h2>
                    
                    <p className="text-xs sm:text-sm text-text-muted mt-1.5 max-w-sm leading-relaxed">
                      {groups.find(g=>g.id===active.groupId)?.name ? (
                        <span>Grup: <strong className="text-text-primary">{groups.find(g=>g.id===active.groupId)?.name}</strong> • </span>
                      ) : null}
                      Profil terisolasi telah aktif. Klik tombol di bawah atau gunakan pintasan untuk menampilkan halaman.
                    </p>

                    {/* Interactive Action Card */}
                    <div className="mt-5 w-full max-w-md p-4 rounded-2xl bg-surface/85 border border-border/80 backdrop-blur-md shadow-card">
                      
                      {/* Target URL indicator */}
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-bg border border-border/60 text-xs text-text-secondary mb-3.5 overflow-hidden">
                        <span className="text-[10px] uppercase tracking-wider font-mono text-text-muted shrink-0">Target URL</span>
                        <span className="font-mono text-accent truncate text-left flex-1" title={addr || groups.find(g=>g.id===active.groupId)?.url || ""}>
                          {addr || groups.find(g=>g.id===active.groupId)?.url || "https://..."}
                        </span>
                        <button 
                          onClick={()=>{ 
                            const u = addr || groups.find(g=>g.id===active.groupId)?.url || ""; 
                            if(u && isElectron()) (window as any).api.browserOpenExternal(u); 
                          }}
                          title="Buka di browser eksternal"
                          className="text-text-muted hover:text-accent shrink-0 p-1 transition-colors"
                        >
                          <ExternalLink size={13} />
                        </button>
                      </div>

                      {/* Primary Call to Action Button */}
                      <button
                        onClick={()=>void navReload()}
                        disabled={isReloadingTab}
                        className="w-full py-3 px-5 rounded-xl bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-500 text-sidebar font-bold text-sm shadow-gold-glow hover:brightness-110 hover:shadow-gold-glow-lg active:scale-[0.98] transition-all flex items-center justify-center gap-2.5 group cursor-pointer disabled:opacity-85"
                      >
                        <RotateCw size={17} className={`transition-transform ${isReloadingTab ? 'animate-spin' : 'group-hover:rotate-180 duration-500'}`} />
                        <span>{isReloadingTab ? "Menyinkronkan Tampilan..." : "Tampilkan / Muat Ulang Halaman"}</span>
                      </button>

                      {/* Keyboard shortcut hint */}
                      <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-text-muted">
                        <span>Pintasan cepat:</span>
                        <kbd className="px-2 py-0.5 rounded bg-surface-2 border border-border font-mono text-text-primary text-[10px] shadow-sm">F5</kbd>
                        <span>atau</span>
                        <kbd className="px-2 py-0.5 rounded bg-surface-2 border border-border font-mono text-text-primary text-[10px] shadow-sm">Ctrl + R</kbd>
                      </div>

                    </div>

                    {/* Security & Isolation Footnote */}
                    <div className="mt-4 flex items-center justify-center gap-4 text-[11px] text-text-muted flex-wrap">
                      <span className="flex items-center gap-1.5">
                        <ShieldCheck size={13} className="text-success" />
                        <span>Partisi: <strong className="font-mono text-text-secondary">persist:account_{active.profileId.slice(0, 10)}...</strong></span>
                      </span>
                      <span>•</span>
                      <span className="flex items-center gap-1.5">
                        <Layers size={13} className="text-accent" />
                        <span>Tab {tabs.findIndex(t=>t.id===activeTabId)+1} dari {tabs.length}</span>
                      </span>
                    </div>

                  </div>
                </div>
                )}

                {/* Multi View Responsive Ordered Grid */}
                {(viewMode === "MULTI" || transitionState === "ENTERING_MULTI" || transitionState === "EXITING_MULTI") && (
                  <div
                    ref={multiGridRef}
                    onScroll={handleGridScroll}
                    className="absolute inset-0 overflow-y-auto overflow-x-hidden p-4 z-20"
                  >
                    {multiViewOrder.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-center p-6">
                        <div className="w-14 h-14 rounded-2xl bg-surface border border-border flex items-center justify-center text-text-muted mb-3 shadow-card">
                          <LayoutGrid size={28} />
                        </div>
                        <h3 className="text-sm font-bold text-text-primary">Tidak Ada Tab Terbuka</h3>
                        <p className="text-xs text-text-muted mt-1 max-w-sm">
                          Buka akun dari bilah samping untuk menampilkan halaman di Multi View.
                        </p>
                      </div>
                    ) : (
                      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-5 max-w-full pb-8 justify-items-center">
                        {multiViewOrder.map(tabId => {
                          const tab = tabs.find(t => t.id === tabId);
                          if (!tab) return null;
                          const acc = accounts.find(a => a.id === tab.accountId);
                          const grp = groups.find(g => g.id === tab.groupId);
                          const fav = tab.favicon || faviconFor(grp?.url || "");
                          const isFocused = tab.id === activeTabId;
                          const isBeingDragged = tab.id === draggedTabId;
                          const isTarget = tab.id === transitionTargetTabId;
                          const isExiting = transitionState === "EXITING_MULTI";
                          const isEntering = transitionState === "ENTERING_MULTI";

                          let cardTransitionClasses = "transition-all duration-200 ease-out";
                          if (isExiting) {
                            if (isTarget) {
                              cardTransitionClasses += " scale-[1.04] opacity-100 z-30 shadow-2xl ring-2 ring-accent";
                            } else {
                              cardTransitionClasses += " scale-90 opacity-0 pointer-events-none";
                            }
                          } else if (isEntering) {
                            cardTransitionClasses += " animate-multi-enter";
                          } else if (isBeingDragged) {
                            cardTransitionClasses += " opacity-40 scale-[0.98]";
                          } else {
                            cardTransitionClasses += " opacity-100";
                          }

                          return (
                            <div
                              key={tab.id}
                              onDragOver={(e) => handleDragOver(e, tab.id)}
                              onDrop={handleDrop}
                              onClick={() => {
                                if (transitionState !== "MULTI") return;
                                if (activeTabId !== tab.id) {
                                  switchTab(tab.id);
                                }
                              }}
                              className={`w-full max-w-[420px] min-w-[260px] flex flex-col rounded-2xl border overflow-hidden shadow-lg select-none ${
                                isFocused
                                  ? "border-accent ring-2 ring-accent/30 shadow-gold-glow"
                                  : "border-border hover:border-accent/40"
                              } ${cardTransitionClasses}`}
                            >
                              {/* Desktop-owned Pane Header (36px, strictly OUTSIDE website bounds) */}
                              <div
                                className={`h-9 px-3 flex items-center justify-between gap-2 border-b select-none shrink-0 ${
                                  isFocused ? "bg-accent/15 border-accent/30 text-text-primary" : "bg-surface/90 border-border text-text-secondary"
                                }`}
                              >
                                {/* Left: Drag Handle, Favicon, Title, Group */}
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  <button
                                    draggable
                                    onDragStart={(e) => handleDragStart(e, tab.id)}
                                    onDragEnd={() => {
                                      if (isDraggingPane) handleDragCancel();
                                    }}
                                    className="cursor-grab active:cursor-grabbing text-text-muted hover:text-accent p-0.5 rounded shrink-0 focus:outline-none"
                                    title="Seret untuk mengubah urutan tab (Drag to reorder)"
                                    aria-label="Seret untuk mengubah urutan tab"
                                  >
                                    <GripVertical size={14} />
                                  </button>
                                  <img
                                    src={fav}
                                    alt=""
                                    className="w-4 h-4 rounded object-contain shrink-0"
                                    onError={(e) => { (e.target as HTMLElement).style.display = "none"; }}
                                  />
                                  <span className="font-semibold text-xs text-text-primary truncate">
                                    {acc?.name || tab.title || "Tab"}
                                  </span>
                                  {grp?.name && (
                                    <span className="text-[10px] text-text-muted px-1.5 py-0.5 rounded bg-bg/70 border border-border/60 truncate shrink-0">
                                      {grp.name}
                                    </span>
                                  )}
                                  {tab.isLoading && (
                                    <RotateCw size={11} className="animate-spin text-accent shrink-0" />
                                  )}
                                </div>

                                {/* Right: Expand to Single, Close Tab */}
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      expandToSingle(tab.id);
                                    }}
                                    className="p-1 rounded-lg text-text-muted hover:text-accent hover:bg-surface transition-colors"
                                    title={t.expandToSingle || "Perbesar ke Tampilan Penuh (Single View)"}
                                    aria-label={t.expandToSingle || "Perbesar ke Tampilan Penuh (Single View)"}
                                  >
                                    <Maximize2 size={13} />
                                  </button>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      closeTab(tab.id);
                                    }}
                                    className="p-1 rounded-lg text-text-muted hover:text-danger hover:bg-surface transition-colors"
                                    title="Tutup tab"
                                    aria-label="Tutup tab"
                                  >
                                    <X size={13} />
                                  </button>
                                </div>
                              </div>

                              {/* 9:16 Content Area: Native WebContentsView bounds attach strictly here */}
                              <div
                                ref={(el) => {
                                  if (el) paneRefs.current.set(tab.id, el);
                                  else paneRefs.current.delete(tab.id);
                                }}
                                className="w-full aspect-[9/16] bg-bg relative overflow-hidden flex flex-col items-center justify-center"
                              >
                                {/* Desktop-owned Lightweight Shell Content (shown during drag, transitions, or sleeping) */}
                                {(isDraggingPane || transitionState !== "MULTI" || tab.isSleeping) && (
                                  <div className="absolute inset-0 bg-surface/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center z-10 pointer-events-none">
                                    <div className="w-12 h-12 rounded-2xl bg-surface-2 border border-border flex items-center justify-center text-text-muted mb-2 shadow-card">
                                      {fav ? (
                                        <img src={fav} alt="" className="w-6 h-6 object-contain" onError={(e) => { (e.target as HTMLElement).style.display = "none"; }} />
                                      ) : (
                                        <Globe size={24} className="text-accent" />
                                      )}
                                    </div>
                                    <span className="text-xs font-semibold text-text-primary max-w-[200px] truncate">
                                      {acc?.name || tab.title}
                                    </span>
                                    <span className="text-[11px] text-text-muted mt-0.5 max-w-[180px] truncate">
                                      {isDraggingPane ? "Memindahkan posisi..." : (tab.isSleeping ? "Tab sedang tidur" : (grp?.name || "Memuat tampilan..."))}
                                    </span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Dashboard View */
            <>
              <div className="px-6 py-5 border-b border-border bg-bg-2 batik-header">
                {sel ? (()=>{ 
                  const g = groups.find(x=>x.id===sel)!; 
                  if(!g) return null; 
                  const fav = faviconFor(g.url); 
                  return (
                    <div className="flex justify-between items-center gap-4">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-card bg-surface border border-border flex items-center justify-center overflow-hidden shrink-0">
                          <img src={fav} alt="" className="w-7 h-7 object-contain" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                        </div>
                        <div>
                          <div className="font-semibold text-text-primary flex items-center gap-2 text-base">
                            {g.name}
                            <span className="text-xs px-2 py-0.5 rounded-full bg-surface border border-border text-text-muted font-mono">
                              {accounts.filter(a=>a.groupId===g.id).length} accounts
                            </span>
                          </div>
                          <a href={g.url} target="_blank" rel="noreferrer" className="text-xs text-accent hover:underline flex items-center gap-1 mt-0.5">
                            <span>{g.url}</span> <ExternalLink size={11} />
                          </a>
                          {g.description && <div className="text-xs text-text-muted mt-1">{g.description}</div>}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button 
                          onClick={() => {
                            setIsBulkMode(!isBulkMode);
                            if (isBulkMode) setSelectedAccountIds([]);
                          }}
                          className={`h-9 px-3 rounded-input text-xs font-semibold flex items-center gap-1.5 transition-all ${
                            isBulkMode ? "bg-accent text-accent-ink shadow-gold-glow" : "bg-surface border border-border text-text-secondary hover:text-text-primary hover:border-accent/30"
                          }`}
                        >
                          <CheckSquare size={14} />
                          <span>{isBulkMode ? "Batal Pilih" : "Pilih Mode"}</span>
                        </button>
                        <button 
                          onClick={()=>openAddAccount(g.id)} 
                          className="h-9 px-4 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110 flex items-center gap-1.5"
                        >
                          <Plus size={15} /> Add Account
                        </button>
                      </div>
                    </div>
                  ); 
                })(                ) : (
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <div className="text-2xl font-bold tracking-tight text-text-primary">Beranda</div>
                      <div className="text-[13px] text-text-muted mt-1">Kelola grup, akun, dan profil dalam sesi browser yang terisolasi.</div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <button 
                        onClick={() => {
                          setIsBulkMode(!isBulkMode);
                          if (isBulkMode) setSelectedAccountIds([]);
                        }}
                        className={`ui-btn ui-btn-secondary h-10 px-4 text-sm ${isBulkMode ? "!bg-accent/15 !text-accent" : ""}`}
                      >
                        <CheckSquare size={15} />
                        <span>{isBulkMode ? "Batal Pilih" : "Pilih Mode"}</span>
                      </button>
                      <button 
                        onClick={openAddGroup} 
                        className="ui-btn ui-btn-primary h-10 px-5 text-sm"
                      >
                        <Plus size={16} /> Buat Grup
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-bg scroll-smooth">
                {/* Search Results */}
                {search.trim() && (
                  <div>
                    <div className="text-xs font-semibold tracking-widest text-text-muted mb-3 flex items-center gap-1.5">
                      <Search size={13} /> HASIL PENCARIAN "{search}" ({searchResults.length})
                    </div>
                    {searchResults.length === 0 ? (
                      <div className="text-sm text-text-muted">Tidak ditemukan akun yang cocok.</div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                        {searchResults.map(a=>{ 
                          const g = groups.find(x=>x.id===a.groupId); 
                          const fav = faviconFor(g?.url||""); 
                          return (
                            <div key={a.id} className="rounded-card bg-surface border border-border p-4 batik-corner hover:border-accent/30 hover:shadow-gold-glow transition-all duration-200">
                              <div className="flex gap-3">
                                <div className="w-10 h-10 rounded-xl bg-bg border border-border flex items-center justify-center overflow-hidden">
                                  <img src={fav} className="w-5 h-5 object-contain" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="font-semibold text-text-primary truncate">{a.name}</div>
                                  <div className="text-xs text-text-muted truncate">{g?.name}</div>
                                </div>
                              </div>
                              <div className="mt-2.5 flex items-center justify-between gap-1">
                                <span className="text-[11px] text-text-muted font-medium flex items-center gap-1 font-mono">
                                  <Globe size={11} className="text-accent" /> Lokasi IP:
                                </span>
                                <AccountProxySelector
                                  account={a}
                                  onUpdate={async (proxyConfig) => {
                                    await store.updateAccount(a.id, { proxyConfig });
                                    refresh();
                                  }}
                                />
                              </div>
                              <button 
                                onClick={()=>openAccount(a)} 
                                className="mt-3 w-full h-8 rounded-input bg-accent text-accent-ink font-semibold text-sm hover:brightness-110 flex items-center justify-center gap-1.5 transition-all shadow-gold-glow"
                              >
                                <Play size={13} className="fill-current" /> Open Session
                              </button>
                            </div>
                          ); 
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Normal Dashboard Grid */}
                {!search.trim() && (
                  <>
                    {sel === null && (
                      <>
                        {/* Stat cards */}
                        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
                          <div className="rounded-card bg-surface border border-border p-4 flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-bg border border-border flex items-center justify-center text-accent shrink-0"><Layers size={20} /></div>
                            <div className="min-w-0">
                              <div className="text-xl font-bold text-text-primary tabular-nums">{groups.length}</div>
                              <div className="text-[11px] text-text-muted truncate">Grup Ruang Kerja</div>
                            </div>
                          </div>
                          <div className="rounded-card bg-surface border border-border p-4 flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-bg border border-border flex items-center justify-center text-accent shrink-0"><User size={20} /></div>
                            <div className="min-w-0">
                              <div className="text-xl font-bold text-text-primary tabular-nums">{accounts.length}</div>
                              <div className="text-[11px] text-text-muted truncate">Total Akun</div>
                            </div>
                          </div>
                          <div className="rounded-card bg-surface border border-border p-4 flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-bg border border-border flex items-center justify-center text-accent shrink-0"><BookmarkCheck size={20} /></div>
                            <div className="min-w-0">
                              <div className="text-xl font-bold text-text-primary tabular-nums">{presets.length}</div>
                              <div className="text-[11px] text-text-muted truncate">Preset Tersimpan</div>
                            </div>
                          </div>
                          <div className="rounded-card bg-surface border border-border p-4 flex items-center gap-3">
                            <div className="w-11 h-11 rounded-xl bg-bg border border-border flex items-center justify-center text-accent shrink-0"><HardDrive size={20} /></div>
                            <div className="min-w-0">
                              <div className="text-xl font-bold text-text-primary tabular-nums truncate">{(allStorage?.totalHuman && allStorage.totalHuman !== "0 KB") ? allStorage.totalHuman : (storageInfo?.stats?.total?.human || "—")}</div>
                              <div className="text-[11px] text-text-muted truncate">Penggunaan Penyimpanan</div>
                            </div>
                          </div>
                        </div>

                        {/* Filter pills + search */}
                        <div className="flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            {([{id:"all",label:"Semua"},{id:"active",label:"Aktif"},{id:"recent",label:"Terbaru"},{id:"fav",label:"Favorit"}] as const).map(f => (
                              <button
                                key={f.id}
                                onClick={() => setDashFilter(f.id)}
                                className={`ui-btn h-9 px-4 text-xs rounded-full ${dashFilter === f.id ? "ui-btn-seg-active" : "ui-btn-seg"}`}
                              >
                                {f.id === "fav" ? <Star size={12} /> : null}
                                {f.label}
                              </button>
                            ))}
                          </div>
                          <div className="relative">
                            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" />
                            <input
                              value={search}
                              onChange={(e) => setSearch(e.target.value)}
                              placeholder="Cari grup, akun, atau profil..."
                              className="h-10 w-64 max-w-[60vw] rounded-full bg-surface pl-9 pr-3 text-sm text-text-primary placeholder:text-text-muted border border-border focus:border-accent/60 focus:outline-none"
                            />
                          </div>
                        </div>
                      </>
                    )}
                    {/* Groups Overview: dashboard only, never inside Group Detail */}
                    {sel === null && <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                      {dashStats.map(({group, count, last})=>{ 
                        const fav = faviconFor(group.url); 
                        return (
                          <div 
                            key={group.id} 
                            className="rounded-card bg-surface border border-border p-5 batik-corner hover:border-accent/40 hover:shadow-gold-glow transition-all duration-200 group/card flex flex-col"
                          >
                            <div className="flex gap-3 items-stretch">
                              <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-bg border border-border/80 flex items-center justify-center overflow-hidden shrink-0 shadow-inner relative group-hover/card:border-accent/40 transition-colors">
                                <img 
                                  src={group.icon || fav} 
                                  alt="" 
                                  className="w-9 h-9 sm:w-10 sm:h-10 object-contain drop-shadow-md transition-transform group-hover/card:scale-105" 
                                  onError={(e)=>{
                                    const target = e.target as HTMLImageElement;
                                    target.style.display = "none";
                                    const fb = target.nextElementSibling as HTMLElement;
                                    if(fb) fb.style.display = "flex";
                                  }} 
                                />
                                <div className="hidden w-full h-full items-center justify-center font-bold text-2xl text-accent bg-accent/10">
                                  {groupInitials(group.name)}
                                </div>
                              </div>
                              <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                                <div>
                                  <div className="flex items-start justify-between gap-1">
                                    <div className="font-semibold text-text-primary truncate text-base leading-tight">{group.name}</div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        onClick={(e) => { e.stopPropagation(); toggleFavoriteGroup(group.id); }}
                                        title="Favorit"
                                        className="ui-btn ui-btn-quiet !w-6 !h-6 !min-w-0 !p-0 rounded-md"
                                      >
                                        <Star size={13} className={favoriteGroupIds.includes(group.id) ? "text-accent fill-accent" : "text-text-muted"} />
                                      </button>
                                      <span className={`text-xs px-2 py-0.5 rounded-full border font-mono shrink-0 ${count?"bg-success/10 border-success/20 text-success":"bg-text-muted/10 border-border text-text-muted"}`}>
                                        {count}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="text-xs text-text-muted truncate mt-0.5">
                                    {new URL(group.url.startsWith("http")?group.url:"https://"+group.url).hostname}
                                  </div>
                                </div>
                                <div className="text-xs text-text-muted line-clamp-2 mt-1">
                                  {group.description || "Tanpa deskripsi tambahan"}
                                </div>
                                                                  <div className="text-[11px] text-text-muted font-mono mt-1">
                                  Terakhir: {last ? timeAgo(last) : "Never"} • <span className="tabular-nums">{count}</span> akun
                                </div>
                              </div>
                            </div>

                            <div className="mt-4 grid grid-cols-2 gap-2 pt-2 border-t border-border/50">
                              <button 
                                onClick={()=>setSel(group.id)} 
                                className="ui-btn ui-btn-secondary h-9 rounded-full text-[11px] px-2"
                              >
                                <ExternalLink size={12} /> Buka Grup
                              </button>
                              <button 
                                onClick={()=>openAddAccount(group.id)} 
                                className="ui-btn ui-btn-primary h-9 rounded-full text-[11px] px-2"
                              >
                                <Plus size={13} /> Tambah Akun
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {/* Add Group Card */}
                      <button 
                        onClick={openAddGroup} 
                        className="rounded-card border-2 border-dashed border-border p-5 flex flex-col items-center justify-center min-h-[180px] hover:border-accent/40 hover:bg-accent/5 text-text-muted hover:text-text-primary transition-all duration-200"
                      >
                        <span className="w-10 h-10 rounded-xl bg-surface border border-border flex items-center justify-center text-accent shadow-sm">
                          <Plus size={20} />
                        </span>
                        <span className="mt-2 text-sm font-semibold text-text-primary">Buat Grup Baru</span>
                        <span className="text-xs text-text-muted mt-0.5">Situs web apapun</span>
                      </button>
                    </div>}

                    {/* When a group is selected: Show Accounts in that Group */}
                    {sel !== null ? (
                      <div>
                        <div className="text-xs font-semibold tracking-widest text-text-muted mb-3 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span>{"AKUN DI " + groups.find(g=>g.id===sel)?.name.toUpperCase()}</span>
                            {isBulkMode && (
                              <span className="text-[10px] px-2 py-0.5 rounded-full bg-accent/20 text-accent font-semibold">
                                Mode Pilih Aktif
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            {isBulkMode && (
                              <button 
                                onClick={() => {
                                  const list = accounts.filter(a=>a.groupId===sel);
                                  handleSelectAllVisible(list.map(a=>a.id));
                                }}
                                className="text-xs text-accent hover:underline flex items-center gap-1 font-semibold"
                              >
                                <ListChecks size={13} /> {t.selectAllVisible || "Pilih Semua Terlihat"}
                              </button>
                            )}
                            <button onClick={()=>setSel(null)} className="text-xs text-accent hover:underline flex items-center gap-1 font-semibold">
                              ← Kembali ke Dashboard
                            </button>
                          </div>
                        </div>

                        {(()=>{ 
                          const list = accounts.filter(a=>a.groupId===sel); 
                          if(!list.length) return (
                            <div className="rounded-card bg-surface border border-border p-8 text-center">
                              <div className="w-12 h-12 rounded-xl bg-bg border border-border mx-auto flex items-center justify-center text-text-muted">
                                <User size={24} />
                              </div>
                              <div className="mt-2 text-sm font-semibold text-text-primary">Belum ada akun di grup ini</div>
                              <div className="text-xs text-text-muted mt-1">Buat akun untuk memulai sesi browser terisolasi.</div>
                              <button 
                                onClick={()=>openAddAccount(sel)} 
                                className="mt-4 h-8 px-4 rounded-input bg-accent text-accent-ink font-semibold text-xs inline-flex items-center gap-1.5 shadow-gold-glow"
                              >
                                <Plus size={13} /> Add Account
                              </button>
                            </div>
                          ); 

                          return (
                            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                              {list.map(a=>{ 
                                const g = groups.find(x=>x.id===a.groupId); 
                                const fav = faviconFor(g?.url||""); 
                                const tabForAcc = tabs.find(t=>t.accountId===a.id); 
                                const isSelected = selectedAccountIds.includes(a.id);

                                return (
                                  <div 
                                    key={a.id} 
                                    onClick={() => { if (isBulkMode) toggleAccountSelection(a.id); }}
                                    className={`rounded-card bg-surface border p-4 flex flex-col transition-all duration-200 batik-corner relative ${
                                      isBulkMode ? "cursor-pointer" : ""
                                    } ${
                                      isSelected 
                                        ? "border-accent shadow-gold-glow bg-accent/5 ring-1 ring-accent/30" 
                                        : "border-border hover:border-accent/30 hover:shadow-gold-glow"
                                    }`}
                                  >
                                    <div className="flex gap-3 items-start">
                                      {isBulkMode && (
                                        <button 
                                          onClick={(e) => { e.stopPropagation(); toggleAccountSelection(a.id); }}
                                          className="mt-1 w-5 h-5 rounded border border-accent/60 flex items-center justify-center bg-bg text-accent shrink-0"
                                        >
                                          {isSelected ? <CheckSquare size={16} className="text-accent fill-accent/20" /> : <Square size={16} className="text-text-muted" />}
                                        </button>
                                      )}
                                      <div className="w-10 h-10 rounded-xl bg-bg border border-border flex items-center justify-center overflow-hidden shrink-0">
                                        <img src={fav} alt="" className="w-5 h-5 object-contain" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                                      </div>
                                      <div className="flex-1 min-w-0">
                                        <div className="font-semibold text-text-primary truncate text-sm flex items-center gap-1.5">
                                          <span>{a.name}</span> 
                                          {(resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId)) && (
                                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-warning/15 border border-warning/30 text-warning font-medium flex items-center gap-1">
                                              <Lock size={10} /> Locked — Upgrade to PRO
                                            </span>
                                          )}
                                          {tabForAcc && <span className="w-2 h-2 rounded-full bg-success" title="Tab aktif"></span>}
                                          {a.status === "archived" && (
                                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-text-muted/20 text-text-muted font-mono">
                                              Arsip
                                            </span>
                                          )}
                                        </div>
                                        <div className="text-xs text-text-muted truncate">{g?.name}</div>
                                        <div className="text-[11px] font-mono text-text-muted/60 truncate">persist:account_{a.profileId}</div>
                                      </div>
                                      <span className={`w-2 h-2 rounded-full mt-2 shrink-0 ${
                                        resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId) ? "bg-warning" : "bg-success"
                                      }`} title={resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId) ? "Locked" : "Profile Ready"}></span>
                                    </div>

                                    <div className="mt-2 text-[11px] text-text-muted font-mono tabular-nums">
                                      Last: {timeAgo(a.lastAccessedAt||a.lastOpenedAt)} {tabForAcc && "• (Tab Open)"}
                                    </div>

                                    <div className="mt-2.5 flex items-center justify-between gap-1">
                                      <span className="text-[11px] text-text-muted font-medium flex items-center gap-1 font-mono">
                                        <Globe size={11} className="text-accent" /> Lokasi IP:
                                      </span>
                                      <AccountProxySelector
                                        account={a}
                                        onUpdate={async (proxyConfig) => {
                                          await store.updateAccount(a.id, { proxyConfig });
                                          refresh();
                                        }}
                                      />
                                    </div>

                                    <div className="mt-3 grid grid-cols-2 gap-2">
                                      <button 
                                        onClick={(e)=>{ e.stopPropagation(); openAccount(a); }} 
                                        className={`col-span-2 h-9 rounded-input font-semibold text-sm transition-all flex items-center justify-center gap-1.5 ${
                                          resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId)
                                            ? "bg-surface border border-warning/40 text-warning hover:bg-warning/10"
                                            : "bg-gradient-to-br from-accent to-accent-2 text-accent-ink shadow-gold-glow hover:brightness-110"
                                        }`}
                                      >
                                        {resourceState.lockedAccountIds.has(a.id) || resourceState.lockedGroupIds.has(a.groupId) ? (
                                          <>
                                            <Lock size={13} /> Locked — Upgrade to PRO
                                          </>
                                        ) : (
                                          <>
                                            <Play size={13} className="fill-current" /> Open {tabForAcc ? "(Switch Tab)" : "Session"}
                                          </>
                                        )}
                                      </button>
                                      <button 
                                        onClick={(e)=>{ e.stopPropagation(); openEditAccount(a); }} 
                                        className="h-8 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 transition-colors flex items-center justify-center gap-1"
                                      >
                                        <Pencil size={11} /> Edit
                                      </button>
                                      <button 
                                        onClick={(e)=>{ e.stopPropagation(); clearAccount(a); }} 
                                        className="h-8 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 transition-colors flex items-center justify-center gap-1"
                                      >
                                        <Eraser size={11} /> Clear
                                      </button>
                                      <button 
                                        onClick={(e)=>{ e.stopPropagation(); dupAccount(a); }} 
                                        className="h-8 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary hover:border-accent/30 transition-colors flex items-center justify-center gap-1"
                                      >
                                        <Copy size={11} /> Duplicate
                                      </button>
                                      <button 
                                        onClick={(e)=>{ e.stopPropagation(); delAccount(a.id); }} 
                                        className="h-8 rounded-input bg-transparent border border-danger/30 text-danger text-xs hover:bg-danger/10 transition-colors flex items-center justify-center gap-1"
                                      >
                                        <Trash2 size={11} /> Delete
                                      </button>
                                    </div>
                                  </div>
                                ); 
                              })}
                            </div>
                          ); 
                        })()}
                      </div>
                    ) : (
                      /* When no group is selected (Default Dashboard): Show Account Manager Hub */
                      <div className="pt-2">
                        <div className="text-xs font-semibold tracking-widest text-text-muted mb-3 flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Globe size={13} className="text-accent" />
                            <span>ACCOUNT MANAGER HUB • OFFICIAL UPDATES & TIPS</span>
                            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-accent/15 border border-accent/30 text-accent">
                              LIVE
                            </span>
                          </div>
                          <div className="flex items-center gap-3">
                            <button
                              onClick={() => {
                                setWebHubLoading(true);
                                setWebHubOffline(false);
                                setWebHubKey(k => k + 1);
                              }}
                              className="text-xs text-text-muted hover:text-accent flex items-center gap-1 transition-colors"
                              title="Muat ulang konten web"
                            >
                              <RotateCw size={12} className={webHubLoading ? "animate-spin text-accent" : ""} />
                              <span>Muat Ulang</span>
                            </button>
                            <button
                              onClick={() => {
                                const url = "https://accountmanager.my.id/";
                                if (isElectron() && (window as any).api?.browserOpenExternal) {
                                  (window as any).api.browserOpenExternal(url);
                                } else {
                                  window.open(url, "_blank");
                                }
                              }}
                              className="text-xs text-accent hover:underline flex items-center gap-1 font-medium"
                              title="Buka situs web di browser luar"
                            >
                              <ExternalLink size={12} />
                              <span>Buka di Browser</span>
                            </button>
                          </div>
                        </div>

                        {/* Web Embed Frame Container with slide-up viewport clearance */}
                        <div className="w-full h-[calc(100vh-140px)] min-h-[640px] rounded-card bg-surface border border-border overflow-hidden shadow-card relative flex flex-col">
                          {/* Offline Fallback State */}
                          {webHubOffline ? (
                            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-surface">
                              <div className="w-14 h-14 rounded-2xl bg-bg border border-border/80 flex items-center justify-center text-text-muted mb-3 shadow-inner">
                                <WifiOff size={26} className="text-warning/80" />
                              </div>
                              <div className="text-sm font-semibold text-text-primary">
                                Halaman Web Tidak Dapat Dimuat
                              </div>
                              <div className="text-xs text-text-muted max-w-md mt-1 mb-4 leading-relaxed">
                                Tidak dapat terhubung ke <span className="font-mono text-accent">https://accountmanager.my.id/</span>. Periksa koneksi internet Anda atau coba lagi.
                              </div>
                              <button
                                onClick={() => {
                                  setWebHubOffline(false);
                                  setWebHubLoading(true);
                                  setWebHubKey(k => k + 1);
                                }}
                                className="h-8 px-4 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-xs flex items-center gap-1.5 shadow-gold-glow hover:brightness-110 transition-all"
                              >
                                <RotateCw size={13} />
                                <span>Coba Lagi</span>
                              </button>
                            </div>
                          ) : (
                            <>
                              {/* Loading Skeleton */}
                              {webHubLoading && (
                                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-surface/90 backdrop-blur-sm gap-3">
                                  <div className="w-8 h-8 rounded-full border-2 border-accent border-t-transparent animate-spin"></div>
                                  <div className="text-xs font-semibold text-text-primary tracking-wide flex items-center gap-2">
                                    <Globe size={14} className="text-accent" />
                                    <span>Memuat Account Manager Hub...</span>
                                  </div>
                                  <div className="text-[11px] text-text-muted font-mono">
                                    https://accountmanager.my.id/
                                  </div>
                                </div>
                              )}

                              <iframe
                                key={webHubKey}
                                src="https://accountmanager.my.id/?embedded=desktop"
                                title="Account Manager Hub"
                                className="w-full h-full border-0 bg-transparent flex-1"
                                onLoad={() => setWebHubLoading(false)}
                                onError={() => {
                                  setWebHubLoading(false);
                                  setWebHubOffline(true);
                                }}
                                allow="clipboard-read; clipboard-write"
                              />
                            </>
                          )}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Floating Bottom Action Bar for Bulk Operations (Phase 8.5) */}
              {isBulkMode && selectedAccountIds.length > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 bg-surface/95 backdrop-blur-md border border-accent/50 shadow-2xl rounded-2xl px-5 py-3.5 flex items-center gap-4 animate-slide-up">
                  <div className="flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-accent text-accent-ink font-bold text-xs flex items-center justify-center">
                      {selectedAccountIds.length}
                    </span>
                    <span className="text-xs font-semibold text-text-primary">
                      {selectedAccountIds.length} {t.accountsCount || "akun"} terpilih
                    </span>
                  </div>

                  <div className="w-px h-6 bg-border mx-1"></div>

                  <div className="flex items-center gap-2">
                    <button 
                      onClick={() => {
                        setBulkTargetPresetId("new");
                        setBulkNewPresetName("");
                        setShowBulkAddToPreset(true);
                      }}
                      className="h-8 px-3 rounded-input bg-accent/15 border border-accent/40 text-accent hover:bg-accent hover:text-accent-ink text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <BookmarkCheck size={13} /> {t.addToPreset || "Tambah ke Preset"}
                    </button>

                    <button 
                      onClick={executeBulkArchive}
                      className="h-8 px-3 rounded-input bg-surface border border-border hover:border-accent/40 text-text-secondary hover:text-text-primary text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Archive size={13} /> {t.archive || "Arsipkan"}
                    </button>

                    <button 
                      onClick={() => setShowBulkClearSessionPreview(true)}
                      className="h-8 px-3 rounded-input bg-surface border border-warning/40 text-warning hover:bg-warning/10 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Eraser size={13} /> {t.clearSessions || "Bersihkan Sesi"}
                    </button>

                    <button 
                      onClick={() => setShowBulkDeletePreview(true)}
                      className="h-8 px-3 rounded-input bg-danger/10 border border-danger/40 text-danger hover:bg-danger hover:text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Trash2 size={13} /> {t.delete || "Hapus"}
                    </button>

                    <button 
                      onClick={() => setSelectedAccountIds([])}
                      title="Batal pilih"
                      className="w-7 h-7 rounded-full hover:bg-bg flex items-center justify-center text-text-muted hover:text-text-primary transition-colors ml-1"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
            </>
          )}
        </div>
      </div>

      {/* Add / Edit Group Modal */}
      {showG && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={()=>setShowG(false)}>
          <div onClick={e=>e.stopPropagation()} className="w-full max-w-lg rounded-dialog bg-surface border border-border shadow-card p-6 batik-corner animate-slide-up">
            <div className="h-px bg-gradient-to-r from-transparent via-accent/30 to-transparent mb-4"></div>
            <div className="font-semibold text-text-primary text-base flex items-center gap-2">
              <Layers size={18} className="text-accent" />
              <span>{editG ? "Edit Group" : "Add New Group"}</span>
            </div>
            <div className="text-xs text-text-muted mt-1">Masukkan URL website — sistem akan otomatis mendeteksi nama & favicon.</div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-text-secondary">Website URL *</label>
                <div className="flex gap-2 mt-1">
                  <input 
                    value={gUrl} 
                    onChange={e=>setGUrl(e.target.value)} 
                    onBlur={()=>fetchPreview(gUrl)} 
                    placeholder="https://www.canva.com atau qwen.ai" 
                    className="flex-1 h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                  />
                  <button 
                    onClick={()=>fetchPreview(gUrl)} 
                    disabled={gLoading} 
                    className="h-9 px-4 rounded-input bg-accent text-accent-ink font-semibold text-xs disabled:opacity-50 hover:brightness-110 transition-colors flex items-center gap-1.5 shadow-gold-glow"
                  >
                    {gLoading ? <RotateCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    <span>Detect</span>
                  </button>
                </div>
                {gError && <div className="text-xs text-danger mt-1">{gError}</div>}
              </div>

              {gPreview && (
                <div className="rounded-card bg-bg border border-accent/20 p-3 flex gap-3 animate-fade-in">
                  <img src={gPreview.favicon} alt="" className="w-10 h-10 rounded-lg bg-surface border border-border object-contain p-1" onError={(e)=>{(e.target as HTMLImageElement).style.display="none"}} />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-semibold text-text-primary truncate">{gPreview.title}</div>
                    <div className="text-xs text-accent truncate">{gPreview.domain} • {gPreview.hostname}</div>
                    <div className="text-[11px] text-text-muted truncate">Suggested: {gPreview.suggestedName}</div>
                  </div>
                  <div className="w-2 h-2 rounded-full bg-success mt-2"></div>
                </div>
              )}

              {gPreview && (
                <div>
                  <label className="text-xs font-medium text-text-secondary">Group Name * (dapat diedit)</label>
                  <input 
                    autoFocus
                    value={gName} 
                    onChange={e=>setGName(e.target.value)} 
                    placeholder={gPreview?.suggestedName || "Nama Group"} 
                    className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                  />
                </div>
              )}

              <div>
                <label className="text-xs font-medium text-text-secondary">Description (opsional)</label>
                <textarea 
                  value={gDesc} 
                  onChange={e=>setGDesc(e.target.value)} 
                  rows={2} 
                  placeholder="Keterangan singkat grup workspace" 
                  className="mt-1 w-full px-3 py-2 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button onClick={()=>setShowG(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-sm text-text-secondary hover:border-accent/30 transition-colors">
                Cancel
              </button>
              <button 
                onClick={saveGroup} 
                disabled={!gPreview && !editG && !gName} 
                className="h-9 px-5 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
              >
                <CheckCircle2 size={14} />
                <span>{editG ? "Save Changes" : "Create Group"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Account Modal */}
      {showA && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={()=>setShowA(false)}>
          <div onClick={e=>e.stopPropagation()} className="w-full max-w-lg rounded-dialog bg-surface border border-border shadow-card p-6 batik-corner animate-slide-up">
            <div className="h-px bg-gradient-to-r from-transparent via-accent/30 to-transparent mb-4"></div>
            <div className="font-semibold text-text-primary text-base flex items-center gap-2">
              <User size={18} className="text-accent" />
              <span>{editA ? "Edit Account" : "Add New Account"}</span>
            </div>
            <div className="text-xs text-text-muted mt-1">Setiap akun memiliki browser profile terpisah dan mandiri.</div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-text-secondary">Account Name {editA ? "*" : "(optional)"}</label>
                <input 
                  autoFocus
                  value={aName} 
                  onChange={e=>setAName(e.target.value)} 
                  placeholder={editA ? "Account name" : `${groups.find(g=>g.id===aGid)?.name || "Group"} 1 (automatic)`} 
                  className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                />
              </div>
              <div>
                <label className="text-xs font-medium text-text-secondary">Group *</label>
                <select 
                  value={aGid} 
                  onChange={e=>setAGid(e.target.value)} 
                  className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all"
                >
                  {groups.map(g=>(
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-text-secondary">Profile ID *</label>
                <input 
                  value={aPid} 
                  onChange={e=>setAPid(e.target.value)} 
                  className="mt-1 w-full h-9 px-3 rounded-input bg-bg border border-border text-sm font-mono text-text-primary focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                />
                <div className="text-[11px] text-text-muted mt-1 font-mono">
                  Partition: persist:account_{aPid || "..."}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-text-secondary">Notes (opsional)</label>
                <textarea 
                  value={aNotes} 
                  onChange={e=>setANotes(e.target.value)} 
                  rows={2} 
                  placeholder="Catatan tambahan..."
                  className="mt-1 w-full px-3 py-2 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all" 
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button onClick={()=>setShowA(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-sm text-text-secondary hover:border-accent/30 transition-colors">
                Cancel
              </button>
              <button 
                onClick={saveAccount} 
                className="h-9 px-5 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110 transition-all flex items-center gap-1.5"
              >
                <CheckCircle2 size={14} />
                <span>{editA ? "Save Changes" : "Create Account"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Settings Modal */}
      {showSet && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={()=>setShowSet(false)}>
          <div onClick={e=>e.stopPropagation()} className="w-full max-w-3xl rounded-dialog bg-surface border border-border shadow-card p-0 batik-corner animate-slide-up max-h-[90vh] flex flex-col overflow-hidden">
            <div className="h-px bg-gradient-to-r from-transparent via-accent/30 to-transparent"></div>
            <div className="px-6 pt-5 pb-3 border-b border-border flex justify-between items-center">
              <div>
                <div className="font-semibold text-text-primary text-lg flex items-center gap-2">
                  <Settings size={18} className="text-accent" /> {t.settings}
                </div>
                <div className="text-xs text-text-muted">{t.appName} • Dark Luxury Configuration</div>
              </div>
              <button onClick={()=>setShowSet(false)} className="text-text-muted hover:text-text-primary">
                <X size={18} />
              </button>
            </div>

            <div className="flex flex-1 min-h-0">
              {/* Settings Sidebar */}
              <div className="w-48 bg-bg border-r border-border p-2 space-y-1">
                <button onClick={()=>setSettingsTab("general")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="general"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Settings size={14} /> {t.generalTab}
                </button>
                <button onClick={()=>setSettingsTab("appearance")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="appearance"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Sparkles size={14} /> {t.appearanceTab || "TAMPILAN"}
                </button>
                <button onClick={()=>{ setSettingsTab("storage"); if(isElectron()) (window as any).api.getStorageInfo().then((i:any)=>setStorageInfo(i)); }} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="storage"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <HardDrive size={14} /> {t.storageTab}
                </button>
                <button onClick={()=>setSettingsTab("privacy")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="privacy"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <ShieldCheck size={14} /> {t.privacyTab}
                </button>
                <button onClick={()=>setSettingsTab("backup")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="backup"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Database size={14} /> {t.backupTab}
                </button>
                <button onClick={()=>{ setSettingsTab("license"); loadLicenseInfo(); }} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="license"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <ShieldCheck size={14} /> {t.licenseTab || "LISENSI"}
                </button>
                <button onClick={()=>{ setSettingsTab("extensions"); refreshExtensions(); }} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="extensions"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Puzzle size={14} /> {t.extensionsTab || "EKSTENSI"}
                </button>
                <button onClick={()=>setSettingsTab("tts")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="tts"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Mic size={14} /> TTS & SUARA
                </button>
                <button onClick={()=>setSettingsTab("about")} className={`w-full text-left px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 ${settingsTab==="about"?"bg-surface border border-accent/30 text-accent":"text-text-muted hover:bg-surface hover:text-text-primary"}`}>
                  <Info size={14} /> {t.aboutTab}
                </button>
              </div>

              {/* Settings Content */}
              <div className="flex-1 overflow-y-auto p-5">
                {settingsTab==="general" && (
                  <div className="space-y-4">
                    {/* Language Switcher */}
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Globe size={14} className="text-accent" /> {t.language}
                      </div>
                      <div className="text-xs text-text-muted mt-1">{t.languageDesc}</div>
                      <div className="mt-3 grid grid-cols-3 gap-2">
                        <button 
                          onClick={() => changeLanguage("id")}
                          className={`h-9 px-3 rounded-input border text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${lang === "id" ? "bg-accent text-accent-ink border-accent shadow-gold-glow font-semibold" : "bg-surface border-border text-text-secondary hover:border-accent/30"}`}
                        >
                          <span>🇮🇩</span> <span>Indonesia</span>
                        </button>
                        <button 
                          onClick={() => changeLanguage("en")}
                          className={`h-9 px-3 rounded-input border text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${lang === "en" ? "bg-accent text-accent-ink border-accent shadow-gold-glow font-semibold" : "bg-surface border-border text-text-secondary hover:border-accent/30"}`}
                        >
                          <span>🇬🇧</span> <span>English</span>
                        </button>
                        <button 
                          onClick={() => changeLanguage("zh")}
                          className={`h-9 px-3 rounded-input border text-xs font-medium flex items-center justify-center gap-1.5 transition-all ${lang === "zh" ? "bg-accent text-accent-ink border-accent shadow-gold-glow font-semibold" : "bg-surface border-border text-text-secondary hover:border-accent/30"}`}
                        >
                          <span>🇨🇳</span> <span>中文 (Mandarin)</span>
                        </button>
                      </div>
                    </div>

                    {/* Portable Mode — Spec Requirement #5/#56 */}
                    <div className="rounded-card bg-bg border border-accent/30 p-4 batik-corner">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Shield size={14} className="text-accent" /> {t.applicationMode}
                      </div>
                      <div className="mt-2 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-success shadow-gold-glow"></span>
                        <span className="text-sm font-semibold text-accent">● {t.portableMode}</span>
                        <span className="text-xs text-text-muted">— {t.localFirstPortable}</span>
                      </div>
                      <div className="mt-3">
                        <div className="text-xs font-semibold text-text-primary">{t.workspaceLocation}</div>
                        <div className="font-mono text-xs text-accent mt-1 break-all bg-surface border border-border rounded-input px-2 py-1.5">{portableInfo?.dataRoot || portableInfo?.workspaceLocation || storageInfo?.appData || dbPath || "Loading..."}</div>
                        <div className="text-[11px] text-text-muted mt-1">{t.workspaceLocationDesc}</div>
                      </div>
                      <button onClick={async()=>{ if(isElectron() && (window as any).api?.openWorkspaceFolder) await (window as any).api.openWorkspaceFolder(); }} className="mt-2 h-8 px-3 rounded-input bg-surface border border-border text-xs text-text-primary hover:border-accent/30 flex items-center gap-1.5">
                        <FolderOpen size={13} /> {t.openWorkspaceFolder}
                      </button>
                    </div>

                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm">{t.startupBehavior}</div>
                      <div className="text-xs text-text-muted mt-1">{t.startupDesc}</div>
                      <div className="mt-3 space-y-2">
                        <label className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-surface cursor-pointer text-sm">
                          <input type="radio" checked={appSettings.startup==="dashboard"} onChange={async()=>{ const s={...appSettings, startup:"dashboard"}; setAppSettings(s); setRestoreTabs(false); if(isElectron()) await (window as any).api.saveSettings(s); try{ localStorage.setItem("restoreTabs","false"); }catch{} }} />
                          <span className="text-text-primary">{t.openDashboard}</span>
                        </label>
                        <label className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-surface cursor-pointer text-sm">
                          <input type="radio" checked={appSettings.startup==="restoreTabs"} onChange={async()=>{ const s={...appSettings, startup:"restoreTabs"}; setAppSettings(s); setRestoreTabs(true); if(isElectron()) await (window as any).api.saveSettings(s); try{ localStorage.setItem("restoreTabs","true"); }catch{} }} />
                          <span className="text-text-primary">{t.restoreTabs}</span>
                        </label>
                      </div>
                    </div>

                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Download size={14} className="text-accent" /> {t.downloadLocation}
                      </div>
                      <div className="text-xs text-text-muted mt-1">{t.downloadLocationDesc}</div>
                      <div className="mt-3 space-y-2">
                        <label className="flex items-center gap-2.5 p-2 rounded-xl hover:bg-surface cursor-pointer text-sm">
                          <input 
                            type="checkbox" 
                            checked={appSettings.rememberLastDownloadLocation !== false} 
                            onChange={async(e)=>{ 
                              const s = { ...appSettings, rememberLastDownloadLocation: e.target.checked }; 
                              setAppSettings(s); 
                              if(isElectron()) await (window as any).api.saveSettings(s); 
                            }} 
                          />
                          <span className="text-text-primary">{t.rememberLastDownload}</span>
                        </label>
                        {appSettings.lastDownloadLocation && (
                          <div className="text-[11px] text-text-muted px-2 flex items-center gap-1.5 break-all">
                            <span className="shrink-0">{t.lastDownloadFolder}</span> 
                            <span className="font-mono text-accent bg-surface px-2 py-0.5 rounded border border-border">{appSettings.lastDownloadLocation}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Memory Optimization / Sleeping Tabs */}
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Activity size={14} className="text-accent" /> {t.memoryOptimization}
                      </div>
                      <div className="text-xs text-text-muted mt-1">{t.memoryOptimizationDesc}</div>
                      <div className="mt-3 space-y-3">
                        <label className="flex items-start gap-2.5 p-2 rounded-xl hover:bg-surface cursor-pointer text-sm">
                          <input 
                            type="checkbox" 
                            className="mt-0.5"
                            checked={appSettings.sleepingTabsEnabled !== false} 
                            onChange={async(e)=>{ 
                              const s = { ...appSettings, sleepingTabsEnabled: e.target.checked }; 
                              setAppSettings(s); 
                              if(isElectron()) await (window as any).api.saveSettings(s); 
                            }} 
                          />
                          <div>
                            <div className="text-text-primary font-medium">{t.sleepingTabsToggle}</div>
                            <div className="text-[11px] text-text-muted mt-0.5">{t.sleepingTabsToggleDesc}</div>
                          </div>
                        </label>

                        {appSettings.sleepingTabsEnabled !== false && (
                          <div className="pl-7 pt-1">
                            <div className="text-xs font-semibold text-text-primary mb-2">{t.sleepingTabsTimeout}</div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {[
                                { min: 15, label: t.min15 },
                                { min: 30, label: t.min30 },
                                { min: 60, label: t.min60 },
                                { min: 120, label: t.min120 }
                              ].map(opt => (
                                <button
                                  key={opt.min}
                                  type="button"
                                  onClick={async()=>{
                                    const s = { ...appSettings, sleepingTabTimeoutMinutes: opt.min };
                                    setAppSettings(s);
                                    if(isElectron()) await (window as any).api.saveSettings(s);
                                  }}
                                  className={`h-8 px-2 rounded-input border text-xs font-medium transition-all ${
                                    (appSettings.sleepingTabTimeoutMinutes ?? 30) === opt.min
                                      ? "bg-accent text-accent-ink border-accent font-semibold shadow-gold-glow"
                                      : "bg-surface border-border text-text-secondary hover:border-accent/30"
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {settingsTab==="appearance" && (
                  <div className="space-y-4">
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm">{t.appearance}</div>
                      <div className="text-xs text-text-muted mt-1">{t.appearanceDesc}</div>
                      <div className="mt-3 flex gap-2">
                        <button onClick={async()=>{ const s={...appSettings, appearance:"dark"}; setAppSettings(s); if(isElectron()) await (window as any).api.saveSettings(s); }} className={`flex-1 h-9 rounded-input border text-sm font-medium ${appTheme==="dark"?"bg-accent text-accent-ink border-accent shadow-gold-glow":"bg-surface border-border text-text-secondary"}`}>
                          {t.themeDark}
                        </button>
                        <button onClick={async()=>{ const s={...appSettings, appearance:"light"}; setAppSettings(s); if(isElectron()) await (window as any).api.saveSettings(s); }} className={`flex-1 h-9 rounded-input border text-sm font-medium ${appTheme==="light"?"bg-accent text-accent-ink border-accent shadow-gold-glow":"bg-surface border-border text-text-secondary"}`}>
                          {t.themeLight}
                        </button>
                      </div>
                    </div>

                    <ThemeGallery
                      appearance={themeAppearance}
                      onChange={updateAppearanceSettings}
                      onReset={()=>updateAppearanceSettings({
                        themeId: APPEARANCE_DEFAULTS.themeId,
                        visualStyle: APPEARANCE_DEFAULTS.visualStyle,
                        backgroundEnabled: APPEARANCE_DEFAULTS.backgroundEnabled,
                        backgroundId: APPEARANCE_DEFAULTS.backgroundId,
                        overlayId: APPEARANCE_DEFAULTS.overlayId,
                        backgroundIntensity: APPEARANCE_DEFAULTS.backgroundIntensity,
                        glowIntensity: APPEARANCE_DEFAULTS.glowIntensity,
                        blurIntensity: APPEARANCE_DEFAULTS.blurIntensity,
                      })}
                      t={t}
                    />

                    <StudioSkinPicker
                      t={t}
                      streakDays={winstreakDays}
                      tier={unlockTier}
                      appliedThemeId={activeThemeId}
                      onThemeChange={(themeId)=>updateAppearanceSettings({ themeId })}
                    />
                  </div>
                )}

                {settingsTab==="storage" && (
                  <div className="space-y-4 text-xs">
                    <div className="rounded-card bg-bg border border-accent/20 p-3">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2"><FolderOpen size={14} className="text-accent"/> Workspace Locations</div>
                      <div className="mt-2 space-y-2">
                        <div><span className="text-text-muted">Workspace:</span> <span className="font-mono text-accent break-all">{portableInfo?.dataRoot || storageInfo?.appData || dbPath}</span></div>
                        <div><span className="text-text-muted">Database:</span> <span className="font-mono break-all">{portableInfo?.databaseDir || (storageInfo?.appData+"/database")}</span></div>
                        <div><span className="text-text-muted">Profiles:</span> <span className="font-mono break-all">{portableInfo?.profilesDir || storageInfo?.profiles}</span></div>
                        <div><span className="text-text-muted">Icons:</span> <span className="font-mono break-all">{portableInfo?.iconsDir || ""}</span></div>
                        <div><span className="text-text-muted">Backups:</span> <span className="font-mono break-all">{portableInfo?.backupsDir || ""}</span></div>
                      </div>
                      <button onClick={async()=>{ if(isElectron() && (window as any).api?.openWorkspaceFolder) await (window as any).api.openWorkspaceFolder(); }} className="mt-3 h-8 px-3 rounded-input bg-accent text-accent-ink font-semibold text-xs flex items-center gap-1.5 shadow-gold-glow">
                        <FolderOpen size={13} /> Open Workspace Folder
                      </button>
                    </div>
                    <div className="rounded-card bg-bg border border-border p-3">
                      <div className="font-medium text-text-primary text-sm">Lokasi Data Aplikasi</div>
                      <div className="font-mono text-text-muted mt-1 break-all">{storageInfo?.appData || portableInfo?.dataRoot || dbPath || "userData"}</div>
                    </div>
                    <div className="rounded-card bg-bg border border-border p-3">
                      <div className="font-medium text-text-primary text-sm">Lokasi Profil Browser</div>
                      <div className="font-mono text-text-muted mt-1 break-all">{storageInfo?.profiles || portableInfo?.profilesDir || "userData/profiles"}</div>
                    </div>
                  </div>
                )}

                {settingsTab==="privacy" && (
                  <div className="space-y-4">
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Lock size={15} className="text-accent" /> Privacy & Security
                      </div>
                      <div className="mt-2 text-xs text-text-muted leading-relaxed space-y-2">
                        <p><strong className="text-text-primary">Account Manager is local-first.</strong> Your workspace metadata is stored locally in the portable Data folder.</p>
                        <p>Account Manager does not require an application account and does not intentionally collect website passwords, cookies, authentication tokens, or browsing data.</p>
                        <p>Authentication is performed directly by you on the target website in an isolated browser profile.</p>
                        <p className="text-[11px] italic">Logs and icon cache are stored locally; no credentials are logged. Profile data stays on your device.</p>
                      </div>
                    </div>
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm">Website Terms</div>
                      <div className="text-xs text-text-muted mt-2 leading-relaxed">
                        Users are responsible for complying with the terms, policies, and authentication requirements of the websites they access through Account Manager.
                        Account Manager is not affiliated with Google, Canva, Leonardo AI, Grok, CapCut, Qwen, Kimi, Dola, or any third-party service.
                      </div>
                    </div>
                  </div>
                )}

                {settingsTab==="backup" && (
                  <div className="space-y-4">
                    {/* Card 1: Metadata Workspace Backup */}
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
                        <Database size={15} className="text-accent" />
                        <span>Ekspor & Impor Metadata Workspace (.awmbackup)</span>
                      </div>
                      <div className="text-xs text-text-muted mt-1 leading-relaxed">
                        Mencadangkan daftar Grup, Akun, Preset Tab, dan Pengaturan. Format ini berprinsip <span className="text-text-secondary font-medium">Zero-Credential</span> (kata sandi dan cookie sesi login tidak diekspor demi keamanan) sehingga aman untuk dibagikan atau dipindahkan ke perangkat lain.
                      </div>
                      <div className="grid grid-cols-2 gap-3 mt-4">
                        <button
                          type="button"
                          onClick={async()=>{
                            if(!isElectron()) return alert("Fitur ini membutuhkan aplikasi Desktop");
                            try {
                              const r = await (window as any).api.backupExport();
                              if(!r.canceled && r.filePath){
                                setBulkResultModal({
                                  title: "Ekspor Workspace Berhasil",
                                  message: `Berhasil mencadangkan ${r.groups ?? 0} grup, ${r.accounts ?? 0} akun, dan ${r.presets ?? 0} preset tab.`,
                                  details: [`File tersimpan di: ${r.filePath}`]
                                });
                              }
                            } catch(err: any) {
                              alert("Gagal mengekspor workspace: " + (err?.message || err));
                            }
                          }}
                          className="h-10 rounded-input bg-gradient-to-br from-accent to-accent-2 text-accent-ink font-semibold text-xs shadow-gold-glow flex items-center justify-center gap-1.5 hover:brightness-110 transition-all"
                        >
                          <Database size={13} /> Ekspor Workspace (.awmbackup)
                        </button>
                        <button
                          type="button"
                          onClick={async()=>{
                            if(!isElectron()) return alert("Fitur ini membutuhkan aplikasi Desktop");
                            try {
                              const sel = await (window as any).api.backupSelect();
                              if(sel.canceled || !sel.filePath) return;
                              setBackupFilePath(sel.filePath);
                              const preview = await (window as any).api.backupPreview(sel.filePath);
                              setBackupPreview(preview);
                            } catch(e:any) {
                              alert("Gagal membaca file cadangan: " + (e?.message || e));
                            }
                          }}
                          className="h-10 rounded-input bg-surface border border-border text-xs text-text-primary hover:border-accent/40 hover:bg-surface-elevated flex items-center justify-center gap-1.5 transition-all"
                        >
                          <FolderOpen size={13} /> Impor Workspace (.awmbackup)
                        </button>
                      </div>
                    </div>

                    {/* Card 2: Full Portable Data & Session Backup */}
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
                        <FolderOpen size={15} className="text-accent" />
                        <span>Pencadangan Penuh & Sesi Login (Mode Portabel)</span>
                      </div>
                      <div className="text-xs text-text-muted mt-1 leading-relaxed">
                        Aplikasi Account Manager beroperasi penuh secara mandiri (self-contained). Seluruh data kerja termasuk <span className="text-text-secondary font-medium">sesi login aktif, cookie browser, ekstensi, dan cache</span> tersimpan di dalam folder <span className="font-mono text-text-secondary">Data</span>.
                      </div>
                      <div className="mt-3 p-3 rounded-xl bg-surface border border-border/80 text-xs flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[11px] text-text-muted">Lokasi Folder Data Portabel:</div>
                          <div className="font-mono text-accent text-[11px] truncate mt-0.5" title={portableInfo?.dataRoot || "Data"}>
                            {portableInfo?.dataRoot || "Data"}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async()=>{
                            if(isElectron() && (window as any).api?.openWorkspaceFolder){
                              await (window as any).api.openWorkspaceFolder();
                            } else {
                              alert("Lokasi folder data: " + (portableInfo?.dataRoot || "Data"));
                            }
                          }}
                          className="h-8 px-3 rounded-input bg-accent/20 border border-accent/40 text-accent font-semibold text-xs hover:bg-accent/30 flex items-center gap-1.5 shrink-0 transition-all"
                        >
                          <ExternalLink size={12} /> Buka Folder Data
                        </button>
                      </div>
                      <div className="mt-2.5 text-[11px] text-text-muted leading-relaxed">
                        <span className="font-semibold text-accent">Tips:</span> Untuk memindahkan aplikasi ke laptop/PC lain tanpa perlu login ulang ke akun Anda, cukup salin seluruh folder aplikasi beserta folder <span className="font-mono text-text-secondary">Data</span> ini ke flashdisk atau disk eksternal.
                      </div>
                    </div>
                  </div>
                )}

                {settingsTab==="license" && (
                  <div className="space-y-4">
                    {!currentUser ? (
                      <div className="rounded-card bg-bg border border-accent/30 p-5 text-center shadow-card">
                        <ShieldCheck size={26} className="text-accent mx-auto" />
                        <div className="font-semibold text-text-primary mt-3">Masuk untuk mengelola lisensi</div>
                        <div className="text-xs text-text-muted mt-1 max-w-md mx-auto">
                          Aktivasi lisensi terikat ke akun Anda. Masuk terlebih dahulu agar status dan kuota perangkat dapat diverifikasi oleh server.
                        </div>
                        <button
                          onClick={handleGoogleLogin}
                          disabled={isLoggingIn}
                          className="mt-4 h-9 px-4 rounded-input bg-accent text-accent-ink font-semibold text-xs disabled:opacity-50 shadow-gold-glow"
                        >
                          {isLoggingIn ? "Sedang masuk..." : "Masuk dengan Google"}
                        </button>
                      </div>
                    ) : (<>
                    {entitlement ? (<>
                    {/* Plan & Status Card */}
                    <div className="rounded-card bg-bg border border-accent/30 p-4 batik-corner shadow-card">
                      <div className="flex justify-between items-start">
                        <div>
                          <div className="text-xs text-text-muted font-medium">Paket Akun Saat Ini</div>
                          <div className="text-xl font-bold text-accent flex items-center gap-2 mt-0.5">
                            <span>{licenseView.plan}</span>
                            <span className={`text-[10px] uppercase font-semibold px-2 py-0.5 rounded-full border ${
                              licenseView.status === "ACTIVE"
                                ? "bg-success/10 border-success/30 text-success"
                                : licenseView.status === "EXPIRED"
                                ? "bg-warning/10 border-warning/30 text-warning"
                                : "bg-danger/10 border-danger/30 text-danger"
                            }`}>
                              {licenseView.status}
                            </span>
                          </div>
                        </div>
                        <div className="text-right text-xs">
                          <div className="text-text-muted">Status Server:</div>
                          <div className="font-semibold text-text-primary mt-0.5 flex items-center justify-end gap-2">
                            <span>{licenseView.devicePending ? "Akun Terverifikasi" : licenseView.verifiedAt ? "Terverifikasi Otomatis" : "Local / Offline"}</span>
                            <button
                              type="button"
                              onClick={() => loadLicenseInfo(currentUser)}
                              disabled={isEntitlementResolving}
                              title="Verifikasi ulang status lisensi dari server"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-surface border border-border text-[10px] text-accent hover:bg-accent/10 disabled:opacity-50"
                            >
                              <RotateCw size={10} className={isEntitlementResolving ? "animate-spin" : ""} />
                              <span>{isEntitlementResolving ? "Memeriksa..." : "Cek Ulang"}</span>
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-3 mt-4 pt-3 border-t border-border/60 text-xs">
                        <div>
                          <span className="text-text-muted">Masa Berlaku:</span>
                          <div className="font-semibold text-text-primary mt-0.5">
                            {licenseView.expiresAt
                              ? new Date(licenseView.expiresAt).toLocaleDateString()
                              : (licenseView.licenseType === "LIFETIME" || licenseView.plan !== "FREE")
                              ? "Permanen / Lifetime"
                              : "Gratis (Tanpa kedaluwarsa)"}
                          </div>
                        </div>
                        <div>
                          <span className="text-text-muted">Limit Perangkat:</span>
                          <div className="font-semibold text-text-primary mt-0.5">
                            {licenseView.deviceLimit !== null && licenseView.deviceLimit !== undefined
                              ? `Maks. ${licenseView.deviceLimit} Perangkat`
                              : "Unlimited Perangkat"}
                          </div>
                        </div>
                      </div>
                      {licenseView.devicePending && (
                        <div className="mt-3 pt-3 border-t border-border/60 text-[11px] text-warning">
                          Perangkat ini belum terdaftar pada lisensi. Fitur dan kuota PRO tetap terkunci sampai perangkat berhasil didaftarkan.
                        </div>
                      )}
                    </div>

                    {licenseFeedback && !licenseFeedback.success && (
                      <div className="rounded-card bg-danger/10 border border-danger/30 p-3.5 text-xs text-danger space-y-2">
                        <div className="flex items-start gap-2">
                          <span className="shrink-0">⚠️</span>
                          <span>{licenseFeedback.msg}</span>
                        </div>
                        {deviceLimitReached && (
                          <button
                            onClick={handleOpenAccountPortal}
                            className="h-8 px-3 rounded-input bg-surface border border-accent/40 text-accent text-xs hover:bg-accent/10 transition-colors"
                          >
                            Buka Portal Akun & Kelola Perangkat
                          </button>
                        )}
                      </div>
                    )}

                    {/* Resource Limits & Usage Card (Phase 10) */}
                    <div className="rounded-card bg-bg border border-border p-4 shadow-sm">
                      <div className="text-xs text-text-muted font-medium mb-3">Kapasitas & Batas Sumber Daya (Resource Limits)</div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                        <div className="p-2.5 rounded-lg bg-surface border border-border/70">
                          <div className="text-text-muted font-medium">Akun (Accounts)</div>
                          <div className="text-sm font-bold text-text-primary mt-1">
                            {entitlement?.limits?.accounts !== null && entitlement?.limits?.accounts !== undefined
                              ? `${accounts.length} / ${entitlement.limits.accounts}`
                              : `${accounts.length} (Unlimited)`}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-surface border border-border/70">
                          <div className="text-text-muted font-medium">Grup (Groups)</div>
                          <div className="text-sm font-bold text-text-primary mt-1">
                            {entitlement?.limits?.groups !== null && entitlement?.limits?.groups !== undefined
                              ? `${groups.length} / ${entitlement.limits.groups}`
                              : `${groups.length} (Unlimited)`}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-surface border border-border/70">
                          <div className="text-text-muted font-medium">Preset</div>
                          <div className="text-sm font-bold text-text-primary mt-1">
                            {entitlement?.limits?.presets !== null && entitlement?.limits?.presets !== undefined
                              ? `${presets.length} / ${entitlement.limits.presets}`
                              : `${presets.length} (Unlimited)`}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-lg bg-surface border border-border/70">
                          <div className="text-text-muted font-medium">Perangkat (Devices)</div>
                          <div className="text-sm font-bold text-text-primary mt-1">
                            {entitlement?.limits?.devices !== null && entitlement?.limits?.devices !== undefined
                              ? `${entitlement?.device?.registered ? 1 : 0} / ${entitlement.limits.devices}`
                              : "Belum terverifikasi"}
                          </div>
                        </div>
                      </div>
                    </div>
                    </>) : (
                      <div className="rounded-card bg-warning/10 border border-warning/30 p-4 text-xs text-warning">
                        Status lisensi belum terverifikasi. Sambungkan ke server dan coba verifikasi kembali; akses PRO tidak diberikan sampai pemeriksaan berhasil.
                      </div>
                    )}

                    {/* Activate License Card */}
                    <div className="rounded-card bg-bg border border-border p-4">
                      <div className="font-medium text-text-primary text-sm flex items-center gap-2">
                        <Key size={14} className="text-accent" /> Aktivasi Kunci Lisensi
                      </div>
                      <div className="text-xs text-text-muted mt-1">
                        Masukkan kode lisensi untuk mengaktifkan fitur PRO / LIFETIME pada perangkat ini.
                      </div>
                      
                      <div className="flex gap-2 mt-3">
                        <input 
                          value={licenseKeyInput}
                          onChange={e => setLicenseKeyInput(e.target.value.toUpperCase())}
                          placeholder="Contoh: AM-PRO-XXXX-XXXX-XXXX"
                          className="flex-1 h-9 px-3 rounded-input bg-surface border border-border text-xs font-mono text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent focus:ring-1 focus:ring-accent/20 transition-all uppercase"
                        />
                        <button 
                          onClick={handleActivateLicense}
                          disabled={isActivatingLicense || !licenseKeyInput.trim()}
                          className="h-9 px-4 rounded-input bg-accent text-accent-ink font-semibold text-xs disabled:opacity-50 hover:brightness-110 transition-colors flex items-center gap-1.5 shadow-gold-glow"
                        >
                          {isActivatingLicense ? <RotateCw size={13} className="animate-spin" /> : <Sparkles size={13} />}
                          <span>Aktifkan</span>
                        </button>
                      </div>

                      {licenseFeedback && (
                        <div className="mt-2.5 space-y-2">
                          <div className={`p-2.5 rounded-input text-xs flex items-center gap-2 ${
                            licenseFeedback.success
                              ? "bg-success/10 border border-success/30 text-success"
                              : "bg-danger/10 border border-danger/30 text-danger"
                          }`}>
                            <span className="shrink-0">{licenseFeedback.success ? "✓" : "⚠️"}</span>
                            <span>{licenseFeedback.msg}</span>
                          </div>
                          {deviceLimitReached && (
                            <button
                              onClick={handleOpenAccountPortal}
                              className="h-8 px-3 rounded-input bg-surface border border-accent/40 text-accent text-xs hover:bg-accent/10 transition-colors"
                            >
                              Buka Portal Akun & Kelola Perangkat
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Deactivate Device Action */}
                    {entitlement?.device?.registered && (
                    <div className="rounded-card bg-bg border border-border p-3.5 flex justify-between items-center text-xs">
                      <div>
                        <div className="font-medium text-text-primary">Lepas Lisensi dari Perangkat Ini</div>
                        <div className="text-text-muted text-[11px] mt-0.5">Membebaskan kuota aktivasi perangkat pada lisensi akun Anda.</div>
                      </div>
                      <button 
                        onClick={handleDeactivateDevice}
                        className="h-8 px-3 rounded-input bg-surface border border-danger/40 text-danger text-xs hover:bg-danger/10 transition-colors"
                      >
                        Lepas Lisensi
                      </button>
                    </div>
                    )}

                    <div className="text-[11px] text-text-muted italic px-1 leading-relaxed">
                      * Sistem lisensi bersifat server-authoritative. Seluruh data grup, akun, dan profil browser lokal tetap tersimpan aman di komputer Anda tanpa terhapus saat lisensi kedaluwarsa.
                    </div>
                    </>)}
                  </div>
                )}

                {settingsTab==="extensions" && (
                  <div className="space-y-4">
                    <div className="flex items-center justify-between pb-3 border-b border-border">
                      <div>
                        <div className="font-semibold text-text-primary text-sm flex items-center gap-2">
                          <Puzzle size={16} className="text-accent" />
                          <span>{t.extensions || "Ekstensi Browser"}</span>
                          <span className="px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-accent/20 text-accent border border-accent/40">
                            FREE
                          </span>
                        </div>
                        <div className="text-xs text-text-muted mt-0.5">
                          {t.extensionsDesc || "Kelola ekstensi Chrome yang terpasang secara global untuk semua profil akun."}
                        </div>
                      </div>
                      <button
                        onClick={() => {
                          setShowSet(false);
                          setShowManageExtensions(true);
                        }}
                        className="h-8 px-3 rounded-input font-semibold text-xs flex items-center gap-1.5 bg-accent text-accent-ink shadow-gold-glow hover:brightness-110 transition-all"
                      >
                        <Plus size={13} /> Pasang Ekstensi
                      </button>
                    </div>

                    {/* Stats summary */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl bg-surface border border-border">
                        <div className="text-xs text-text-muted">Total Terpasang</div>
                        <div className="text-lg font-bold text-text-primary mt-0.5">{installedExtensions.length}</div>
                      </div>
                      <div className="p-3 rounded-xl bg-surface border border-border">
                        <div className="text-xs text-text-muted">Ekstensi Aktif</div>
                        <div className="text-lg font-bold text-accent mt-0.5">
                          {installedExtensions.filter((e) => e.enabled).length}
                        </div>
                      </div>
                    </div>

                    {/* Extension List */}
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-text-primary">Daftar Ekstensi</div>
                      {installedExtensions.length === 0 ? (
                        <div className="p-6 rounded-xl bg-surface/50 border border-border border-dashed text-center space-y-2">
                          <Puzzle size={24} className="mx-auto text-text-muted opacity-40" />
                          <div className="text-xs font-medium text-text-secondary">Belum ada ekstensi yang terpasang</div>
                          <div className="text-[11px] text-text-muted max-w-sm mx-auto">
                            Anda dapat mengimpor folder ekstensi Chrome (unpacked) untuk digunakan di semua profil akun Anda secara terisolasi.
                          </div>
                          <button
                            onClick={() => {
                              setShowSet(false);
                              setShowManageExtensions(true);
                            }}
                            className="mt-2 h-8 px-3 rounded-input bg-surface border border-accent/40 text-accent font-semibold text-xs inline-flex items-center gap-1.5 hover:bg-accent/10"
                          >
                            <Plus size={12} /> Buka Pengelola Ekstensi
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                          {installedExtensions.map((ext) => (
                            <div
                              key={ext.installId}
                              className="p-3 rounded-xl bg-surface border border-border flex items-center justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="font-semibold text-text-primary flex items-center gap-2">
                                  <span className="truncate">{ext.name}</span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-surface-2 text-text-muted">
                                    v{ext.version}
                                  </span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-surface-2 text-text-muted">
                                    MV{ext.manifestVersion}
                                  </span>
                                  {ext.compatibilityStatus !== "COMPATIBLE" && (
                                    <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-accent/20 text-accent">
                                      {ext.compatibilityStatus === "PARTIAL" ? "Partial" : "Unsupported"}
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-text-muted truncate mt-0.5">
                                  {ext.description || "Tanpa deskripsi"}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                    ext.enabled
                                      ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                                      : "bg-surface-2 text-text-muted border border-border"
                                  }`}
                                >
                                  {ext.enabled ? "Aktif" : "Nonaktif"}
                                </span>
                              </div>
                            </div>
                          ))}

                          <button
                            onClick={() => {
                              setShowSet(false);
                              setShowManageExtensions(true);
                            }}
                            className="w-full py-2 rounded-xl bg-surface border border-accent/30 text-accent font-semibold text-xs hover:bg-accent/10 transition-colors flex items-center justify-center gap-1.5 mt-2"
                          >
                            <Puzzle size={13} /> Kelola Seluruh Ekstensi (Tambah / Hapus / Update)
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {settingsTab==="tts" && <TtsSettingsPanel />}

                {settingsTab==="about" && (
                  <div className="space-y-5 text-center">
                    <div className="w-20 h-16 mx-auto flex items-center justify-center">
                      <img src={logoFolderImg} alt="Logo" className="w-20 h-16 object-contain drop-shadow-[0_0_16px_rgba(212,175,55,0.4)]" />
                    </div>
                    <div>
                      <div className="font-bold text-xl tracking-tight">
                        <span className="text-text-primary">ACCOUNT</span>{" "}
                        <span className="text-accent tracking-wider font-semibold">MANAGER</span>
                      </div>
                      <div className="text-xs font-semibold text-accent tracking-widest mt-0.5">PORTABLE EDITION • v{updateState.currentVersion || "0.0.0"}</div>
                      <div className="text-xs text-text-muted mt-1.5 max-w-md mx-auto leading-relaxed">
                        {t.subtitle}
                      </div>
                    </div>

                    <div className="rounded-card bg-bg border border-border p-3.5 text-left text-xs text-text-muted leading-relaxed space-y-1">
                      <div className="font-medium text-text-primary flex items-center justify-between">
                        <span>Workspace Path</span>
                        <span className="text-accent font-semibold">{t.portableMode}</span>
                      </div>
                      <div className="font-mono text-accent break-all text-[11px] bg-surface p-2 rounded-input border border-border mt-1">{portableInfo?.dataRoot || storageInfo?.appData || ""}</div>
                    </div>

                    <div className="text-[11px] text-text-muted leading-relaxed whitespace-pre-line">
                      {t.architectureSummary}
                    </div>

                    <div className="pt-2">
                      <button
                        onClick={() => {
                          setShowSet(false);
                          setView("dashboard");
                          setShowFeedbackCard(true);
                        }}
                        className="w-full h-10 rounded-input bg-surface border border-accent/40 text-accent hover:bg-accent/10 font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer"
                      >
                        <Star size={14} className="fill-accent text-accent" /> Beri Rating & Ulasan Aplikasi
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 py-3 border-t border-border flex justify-end">
              <button onClick={()=>setShowSet(false)} className="h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-sm shadow-gold-glow hover:brightness-110">
                {t.close}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 1. Create / Edit Preset Modal (Phase 8.5) */}
      {showCreatePreset && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setShowCreatePreset(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-xl rounded-dialog bg-surface border border-accent/40 shadow-card p-6 batik-corner animate-slide-up flex flex-col max-h-[85vh]">
            <div className="font-semibold text-text-primary text-base flex items-center justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2">
                <BookmarkCheck size={18} className="text-accent" />
                <span>{editingPreset ? "Edit Preset Tab" : "Buat Preset Tab Baru"}</span>
              </div>
              <button onClick={() => setShowCreatePreset(false)} className="text-text-muted hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-4 flex-1 overflow-y-auto pr-1">
              <div>
                <label className="text-xs font-medium text-text-secondary">Nama Preset *</label>
                <input 
                  value={presetNameInput}
                  onChange={e => setPresetNameInput(e.target.value)}
                  placeholder="Contoh: Morning Routine, Sosmed Daily, Kerja Utama..."
                  className="w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent mt-1"
                />
              </div>

              {/* Preset Color (Phase H) */}
              <div>
                <label className="text-xs font-medium text-text-secondary">Warna Preset</label>
                <div className="mt-1.5 flex items-center gap-2 flex-wrap" role="radiogroup" aria-label="Warna preset">
                  {PRESET_COLOR_TOKENS.map(token => {
                    const style = PRESET_COLOR_STYLES[token];
                    const selected = presetColorInput === token;
                    return (
                      <button
                        key={token}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        title={style.label}
                        onClick={() => setPresetColorInput(token)}
                        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setPresetColorInput(token); } }}
                        className={`w-7 h-7 rounded-full flex items-center justify-center transition-all focus:outline-none ${
                          selected ? "ring-2 ring-accent ring-offset-2 ring-offset-bg scale-110" : "hover:scale-110 opacity-80 hover:opacity-100"
                        }`}
                        style={{ backgroundColor: style.dot }}
                      >
                        {selected && <CheckCircle2 size={13} className="text-black/70" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Tab yang Sedang Terbuka (PRO Feature) */}
              {tabs.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
                      <Globe size={13} className="text-accent" />
                      <label className="text-xs font-semibold text-text-primary">
                        Tab yang Sedang Terbuka ({tabs.length})
                      </label>
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-accent/15 border border-accent/30 text-accent">
                        PRO
                      </span>
                    </div>
                    {isPro && (
                      <button
                        type="button"
                        onClick={() => {
                          const allOpenSelected = tabs.length > 0 && tabs.every(t =>
                            presetSelectedAccounts.some(it => it.tabId === t.id)
                          );
                          if (allOpenSelected) {
                            const openTabIds = new Set(tabs.map(t => t.id));
                            setPresetSelectedAccounts(prev =>
                              prev.filter(it => !it.tabId || !openTabIds.has(it.tabId))
                            );
                          } else {
                            setPresetSelectedAccounts(prev => {
                              const next = [...prev];
                              for (const t of tabs) {
                                const exists = next.some(it => it.tabId === t.id);
                                if (!exists) {
                                  next.push({
                                    id: `psi_${t.id}`,
                                    tabId: t.id,
                                    groupId: t.groupId,
                                    accountId: t.accountId,
                                    url: t.url,
                                  });
                                }
                              }
                              return next;
                            });
                          }
                        }}
                        className="text-[11px] text-accent hover:underline font-medium"
                      >
                        {tabs.length > 0 && tabs.every(t => presetSelectedAccounts.some(it => it.tabId === t.id))
                          ? "Batal Pilih Semua Tab"
                          : "Pilih Semua Tab Terbuka"}
                      </button>
                    )}
                  </div>

                  {!isPro ? (
                    <div
                      onClick={() => setShowProUpgradeModal(true)}
                      className="p-3 rounded-xl border border-warning/40 bg-warning/5 hover:bg-warning/10 cursor-pointer transition-all flex items-center justify-between gap-3 group"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-warning/15 border border-warning/30 flex items-center justify-center text-warning shrink-0">
                          <Lock size={15} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                            <span>⭐ Fitur PRO: Simpan Tab Terbuka & URL Aktif</span>
                          </div>
                          <div className="text-[11px] text-text-muted truncate mt-0.5">
                            Tersedia {tabs.length} tab aktif. Upgrade ke PRO untuk menyimpan halaman aktif tab langsung ke Preset!
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-bold text-accent px-2.5 py-1 rounded bg-accent/15 border border-accent/30 shrink-0 group-hover:brightness-110">
                        Lihat PRO →
                      </span>
                    </div>
                  ) : (
                    <div className="space-y-1.5 bg-bg/60 p-2.5 rounded-xl border border-accent/25 max-h-48 overflow-y-auto">
                      {tabs.map(t => {
                        const acc = accounts.find(a => a.id === t.accountId);
                        const grp = groups.find(g => g.id === t.groupId);
                        const isSelected = presetSelectedAccounts.some(
                          it => it.tabId === t.id
                        );
                        return (
                          <div
                            key={`open_tab_${t.id}`}
                            onClick={() => {
                              setPresetSelectedAccounts(prev => {
                                if (isSelected) {
                                  return prev.filter(it => it.tabId !== t.id);
                                } else {
                                  return [...prev, { id: `psi_${t.id}`, tabId: t.id, groupId: t.groupId, accountId: t.accountId, url: t.url }];
                                }
                              });
                            }}
                            className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-all ${
                              isSelected
                                ? "bg-accent/15 border-accent/50 text-text-primary shadow-sm"
                                : "bg-surface border-border text-text-secondary hover:border-accent/30"
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              {isSelected ? (
                                <CheckSquare size={14} className="text-accent shrink-0" />
                              ) : (
                                <Square size={14} className="text-text-muted shrink-0" />
                              )}
                              <img
                                src={t.favicon || faviconFor(t.url || grp?.url || "")}
                                alt=""
                                className="w-3.5 h-3.5 object-contain shrink-0 rounded"
                                onError={e => { (e.target as HTMLElement).style.display = "none"; }}
                              />
                              <span className="font-semibold text-text-primary truncate">
                                {acc?.name || t.title || "Akun"}
                              </span>
                              <span className="text-[10px] text-text-muted px-1.5 py-0.2 rounded bg-bg border border-border truncate shrink-0">
                                {grp?.name || "Grup"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 max-w-[50%]">
                              <span
                                className="text-[10px] text-accent/90 bg-accent/10 border border-accent/20 px-1.5 py-0.5 rounded truncate max-w-[200px]"
                                title={t.url}
                              >
                                📌 {t.url.replace(/^https?:\/\//, '')}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-xs font-medium text-text-secondary">Pilih Akun yang Termasuk ({presetSelectedAccounts.length} dipilih)</label>
                </div>
                
                <div className="space-y-3 bg-bg/60 p-3 rounded-xl border border-border max-h-60 overflow-y-auto">
                  {groups.map(g => {
                    const gAccounts = accounts.filter(a => a.groupId === g.id);
                    if (gAccounts.length === 0) return null;
                    const fav = faviconFor(g.url);
                    return (
                      <div key={g.id} className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-text-muted uppercase flex items-center gap-1.5 px-1">
                          <img src={fav} alt="" className="w-3.5 h-3.5 object-contain" onError={e=>{(e.target as HTMLElement).style.display="none"}} />
                          <span>{g.name}</span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {gAccounts.map(a => {
                            const matchingItems = presetSelectedAccounts.filter(it => it.accountId === a.id);
                            const isSelected = matchingItems.length > 0;
                            return (
                              <div 
                                key={a.id} 
                                onClick={() => {
                                  setPresetSelectedAccounts(prev => 
                                    isSelected 
                                      ? prev.filter(it => it.accountId !== a.id)
                                      : [...prev, { id: `psi_${a.id}_${Date.now()}`, groupId: g.id, accountId: a.id }]
                                  );
                                }}
                                className={`flex items-center justify-between gap-2 p-2 rounded-lg border text-xs cursor-pointer transition-all ${
                                  isSelected ? "bg-accent/15 border-accent/50 text-text-primary" : "bg-surface border-border text-text-secondary hover:border-accent/30"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1">
                                  {isSelected ? <CheckSquare size={14} className="text-accent shrink-0" /> : <Square size={14} className="text-text-muted shrink-0" />}
                                  <span className="font-medium truncate">{a.name}</span>
                                </div>
                                {matchingItems.length > 1 ? (
                                  <span className="text-[9px] text-accent font-semibold bg-accent/20 border border-accent/40 px-1.5 py-0.5 rounded font-mono shrink-0">
                                    📌 {matchingItems.length} Tab
                                  </span>
                                ) : matchingItems[0]?.url ? (
                                  <span className="text-[9px] text-accent/90 bg-accent/15 border border-accent/30 px-1 py-0.2 rounded font-mono shrink-0 truncate max-w-[90px]" title={matchingItems[0].url}>
                                    📌 URL
                                  </span>
                                ) : null}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-border flex justify-end gap-2">
              <button onClick={() => setShowCreatePreset(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary">
                Batal
              </button>
              <button onClick={savePreset} className="h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-xs shadow-gold-glow hover:brightness-110">
                Simpan Preset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Add to Preset Modal (Phase 8.5) */}
      {showBulkAddToPreset && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setShowBulkAddToPreset(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-dialog bg-surface border border-accent/40 shadow-card p-6 batik-corner animate-slide-up">
            <div className="font-semibold text-text-primary text-base flex items-center gap-2 pb-3 border-b border-border">
              <BookmarkCheck size={18} className="text-accent" />
              <span>Tambahkan {selectedAccountIds.length} Akun ke Preset</span>
            </div>

            <div className="mt-4 space-y-3">
              <div className="text-xs text-text-secondary">Pilih Preset tujuan:</div>
              
              <div className="space-y-2 max-h-52 overflow-y-auto">
                <label className={`flex items-center gap-3 p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
                  bulkTargetPresetId === "new" ? "bg-accent/15 border-accent/50 text-text-primary" : "bg-bg border-border text-text-secondary"
                }`}>
                  <input 
                    type="radio" 
                    name="presetTarget" 
                    value="new" 
                    checked={bulkTargetPresetId === "new"}
                    onChange={() => setBulkTargetPresetId("new")}
                    className="text-accent"
                  />
                  <span className="font-semibold text-accent">+ Buat Preset Baru</span>
                </label>

                {presets.map(p => (
                  <label key={p.id} className={`flex items-center justify-between p-2.5 rounded-xl border text-xs cursor-pointer transition-all ${
                    bulkTargetPresetId === p.id ? "bg-accent/15 border-accent/50 text-text-primary" : "bg-bg border-border text-text-secondary"
                  }`}>
                    <div className="flex items-center gap-2.5">
                      <input 
                        type="radio" 
                        name="presetTarget" 
                        value={p.id} 
                        checked={bulkTargetPresetId === p.id}
                        onChange={() => setBulkTargetPresetId(p.id)}
                        className="text-accent"
                      />
                      <span className="font-medium text-text-primary">{p.name}</span>
                    </div>
                    <span className="text-[10px] text-text-muted font-mono bg-surface px-2 py-0.5 rounded-full border border-border">
                      {p.items.length} akun
                    </span>
                  </label>
                ))}
              </div>

              {bulkTargetPresetId === "new" && (
                <div className="mt-3 pt-2">
                  <label className="text-xs font-medium text-text-secondary">Nama Preset Baru *</label>
                  <input 
                    value={bulkNewPresetName}
                    onChange={e => setBulkNewPresetName(e.target.value)}
                    placeholder="Contoh: Kerja Harian..."
                    className="w-full h-9 px-3 rounded-input bg-bg border border-border text-sm text-text-primary mt-1 focus:outline-none focus:border-accent"
                  />
                </div>
              )}
            </div>

            <div className="mt-5 pt-3 border-t border-border flex justify-end gap-2">
              <button onClick={() => setShowBulkAddToPreset(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary">
                Batal
              </button>
              <button onClick={executeBulkAddToPreset} className="h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-xs shadow-gold-glow hover:brightness-110">
                Tambahkan
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Bulk Delete Preview Modal (Phase 8.5) */}
      {showBulkDeletePreview && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setShowBulkDeletePreview(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-lg rounded-dialog bg-surface border border-danger/40 shadow-card p-6 batik-corner animate-slide-up">
            <div className="font-semibold text-danger text-base flex items-center gap-2 pb-3 border-b border-border">
              <ShieldAlert size={18} className="text-danger" />
              <span>Konfirmasi Penghapusan Massal</span>
            </div>

            <div className="mt-4 space-y-3 text-xs text-text-secondary">
              <div className="p-3 rounded-xl bg-danger/10 border border-danger/30 text-danger leading-relaxed">
                ⚠️ Anda akan menghapus <strong>{selectedAccountIds.length} akun</strong> sekaligus dari workspace.
              </div>

              <div className="space-y-1 bg-bg p-3 rounded-xl border border-border max-h-40 overflow-y-auto">
                <div className="text-[11px] font-semibold text-text-muted uppercase mb-1">Daftar Akun yang Dihapus:</div>
                {selectedAccountIds.map(aid => {
                  const acc = accounts.find(a => a.id === aid);
                  const grp = groups.find(g => g.id === acc?.groupId);
                  return (
                    <div key={aid} className="flex justify-between items-center py-0.5 text-text-primary">
                      <span>• {acc?.name || aid}</span>
                      <span className="text-text-muted text-[10px]">({grp?.name || "Grup"})</span>
                    </div>
                  );
                })}
              </div>

              <div className="text-[11px] text-text-muted italic leading-relaxed">
                * Akun yang dihapus akan otomatis dibersihkan dari seluruh Preset yang merujuknya. Preset itu sendiri tetap aman. Folder profil di disk tetap aman.
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-border flex justify-end gap-2">
              <button onClick={() => setShowBulkDeletePreview(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary">
                Batal
              </button>
              <button onClick={executeBulkDelete} className="h-9 px-5 rounded-input bg-danger text-white font-semibold text-xs shadow-md hover:brightness-110">
                Ya, Hapus {selectedAccountIds.length} Akun
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. Bulk Clear Session Warning Modal (Phase 8.5) */}
      {showBulkClearSessionPreview && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setShowBulkClearSessionPreview(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-dialog bg-surface border border-warning/40 shadow-card p-6 batik-corner animate-slide-up">
            <div className="font-semibold text-warning text-base flex items-center gap-2 pb-3 border-b border-border">
              <AlertTriangle size={18} className="text-warning" />
              <span>Peringatan Pembersihan Sesi</span>
            </div>

            <div className="mt-4 space-y-3 text-xs text-text-secondary">
              <div className="p-3 rounded-xl bg-warning/10 border border-warning/30 text-warning leading-relaxed">
                Pembersihan sesi akan menghapus cookies, local storage, dan session login dari <strong>{selectedAccountIds.length} profil akun</strong> yang dipilih. Anda mungkin perlu login ulang pada website terkait.
              </div>

              <div className="text-[11px] text-text-muted">
                Tindakan ini tidak menghapus metadata grup atau akun dari aplikasi.
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-border flex justify-end gap-2">
              <button onClick={() => setShowBulkClearSessionPreview(false)} className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary">
                Batal
              </button>
              <button onClick={executeBulkClearSessions} className="h-9 px-5 rounded-input bg-warning text-accent-ink font-semibold text-xs shadow-md hover:brightness-110">
                Bersihkan {selectedAccountIds.length} Sesi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Group Delete Cascade Warning Modal (Phase 8.5) */}
      {groupToDelete && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setGroupToDelete(null)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-dialog bg-surface border border-danger/40 shadow-card p-6 batik-corner animate-slide-up">
            <div className="font-semibold text-danger text-base flex items-center gap-2 pb-3 border-b border-border">
              <ShieldAlert size={18} className="text-danger" />
              <span>Hapus Grup & Akun Terkait</span>
            </div>

            <div className="mt-4 space-y-3 text-xs text-text-secondary">
              <div className="p-3 rounded-xl bg-danger/10 border border-danger/30 text-danger leading-relaxed">
                Menghapus grup <strong>"{groupToDelete.name}"</strong> akan otomatis menghapus <strong>{accounts.filter(a => a.groupId === groupToDelete.id).length} akun anak</strong> di dalamnya secara berantai (cascade).
              </div>

              <div className="text-[11px] text-text-muted leading-relaxed">
                Seluruh referensi akun anak pada Preset yang ada akan dibersihkan secara otomatis. Preset itu sendiri tetap utuh.
              </div>
            </div>

            <div className="mt-5 pt-3 border-t border-border flex justify-end gap-2">
              <button onClick={() => setGroupToDelete(null)} className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary">
                Batal
              </button>
              <button onClick={() => executeGroupDeleteWithCascade(groupToDelete)} className="h-9 px-5 rounded-input bg-danger text-white font-semibold text-xs shadow-md hover:brightness-110">
                Hapus Grup & Semua Akunnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Bulk Result Summary Modal (Phase 8.5) */}
      {bulkResultModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setBulkResultModal(null)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-dialog bg-surface border border-accent/40 shadow-card p-6 batik-corner animate-slide-up text-center">
            <div className="w-12 h-12 rounded-full bg-accent/20 border border-accent/40 mx-auto flex items-center justify-center text-accent">
              <CheckCircle2 size={24} />
            </div>
            <div className="mt-3 text-base font-bold text-text-primary">{bulkResultModal.title}</div>
            <div className="mt-1.5 text-xs text-text-muted leading-relaxed">{bulkResultModal.message}</div>
            {bulkResultModal.details && bulkResultModal.details.length > 0 && (
              <div className="mt-3 p-2.5 rounded-lg bg-bg text-[11px] text-text-secondary border border-border text-left">
                {bulkResultModal.details.map((d, i) => <div key={i}>{d}</div>)}
              </div>
            )}
            <button onClick={() => setBulkResultModal(null)} className="mt-5 w-full h-9 rounded-input bg-accent text-accent-ink font-semibold text-xs shadow-gold-glow hover:brightness-110">
              Selesai
            </button>
          </div>
        </div>
      )}

      {/* 6.5. Backup Import Confirmation Modal */}
      {backupPreview && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setBackupPreview(null)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-lg rounded-dialog bg-surface border border-accent/40 shadow-card p-6 batik-corner animate-slide-up flex flex-col">
            <div className="flex items-start justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-accent/20 border border-accent/40 flex items-center justify-center text-accent shadow-gold-glow shrink-0">
                  <FolderOpen size={18} />
                </div>
                <div>
                  <div className="font-bold text-text-primary text-base">Pratinjau Impor Workspace</div>
                  <div className="text-xs text-text-muted">Konfirmasi data sebelum dimasukkan ke aplikasi</div>
                </div>
              </div>
              <button onClick={() => setBackupPreview(null)} className="text-text-muted hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            {/* File summary */}
            <div className="my-4 p-3.5 rounded-xl bg-bg border border-border space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-muted">Tanggal Cadangan:</span>
                <span className="font-medium text-text-primary">
                  {backupPreview.createdAt ? new Date(backupPreview.createdAt).toLocaleString("id-ID") : "-"}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-text-muted">Versi Cadangan:</span>
                <span className="font-mono text-text-primary">v{backupPreview.appVersion || "1.0.0"}</span>
              </div>
              <div className="pt-2 border-t border-border/50 grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-lg bg-surface border border-border/60">
                  <div className="text-lg font-bold text-accent">{backupPreview.groups ?? 0}</div>
                  <div className="text-[11px] text-text-muted">Grup</div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface border border-border/60">
                  <div className="text-lg font-bold text-accent">{backupPreview.accounts ?? 0}</div>
                  <div className="text-[11px] text-text-muted">Akun</div>
                </div>
                <div className="p-2.5 rounded-lg bg-surface border border-border/60">
                  <div className="text-lg font-bold text-accent">{backupPreview.presets ?? 0}</div>
                  <div className="text-[11px] text-text-muted">Preset Tab</div>
                </div>
              </div>
            </div>

            {/* Strategy selection */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-text-primary">Strategi Penanganan Konflik Data:</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: "skip", title: "Lewati", desc: "Pertahankan data lokal jika ada yang sama" },
                  { id: "replace", title: "Timpa", desc: "Perbarui data lokal dengan file cadangan" },
                  { id: "new", title: "Salinan Baru", desc: "Impor semua sebagai item baru" }
                ].map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setBackupStrategy({ group: opt.id as any, account: opt.id as any, preset: opt.id as any })}
                    className={`p-2.5 rounded-xl border text-left flex flex-col justify-between transition-all ${
                      backupStrategy.group === opt.id 
                        ? "bg-accent/15 border-accent text-accent shadow-sm" 
                        : "bg-bg border-border text-text-muted hover:border-accent/30 hover:text-text-primary"
                    }`}
                  >
                    <div className="font-semibold text-xs text-text-primary flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${backupStrategy.group === opt.id ? "bg-accent" : "bg-border"}`} />
                      {opt.title}
                    </div>
                    <div className="text-[10px] mt-1 text-text-muted leading-tight">{opt.desc}</div>
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-3 text-[11px] text-text-muted leading-relaxed bg-bg/50 p-2.5 rounded-lg border border-border/50">
              <span className="font-semibold text-accent">Aman & Terlindungi:</span> Cadangan keselamatan otomatis dibuat sebelum data ditulis. Jika terjadi kegagalan, data awal Anda tidak akan hilang.
            </div>

            {/* Actions */}
            <div className="mt-5 pt-3 border-t border-border flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setBackupPreview(null)}
                className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await (window as any).api.backupImport(backupFilePath, backupStrategy);
                    setBackupPreview(null);
                    await refresh();
                    setBulkResultModal({
                      title: "Impor Workspace Berhasil",
                      message: `Berhasil memulihkan ${res.groups ?? 0} grup, ${res.accounts ?? 0} akun, dan ${res.presets ?? 0} preset tab ke dalam workspace Anda.`,
                      details: res.safetyDir ? [`Cadangan keselamatan tersimpan di: ${res.safetyDir}`] : undefined
                    });
                  } catch (err: any) {
                    alert("Gagal mengimpor workspace: " + (err?.message || err));
                  }
                }}
                className="h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-xs shadow-gold-glow hover:brightness-110 flex items-center gap-1.5"
              >
                <FolderOpen size={13} />
                <span>Mulai Impor Sekarang</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7b. Bug Reporter Modal (Phase J) */}
      {showBugReporter && (
        <BugReportModal
          onClose={() => setShowBugReporter(false)}
          currentUser={currentUser}
          initialCategory={bugInitialCategory}
          defaultAnonymousReason={bugAnonReason}
        />
      )}

      {/* 8. Floating Feedback & Rating Toast / Mini Card on Dashboard (Phase 15) */}
      {/* Manage Extensions Modal (Phase 12.2, restored for v1.4.0) */}
      <ManageExtensionsModal
        isOpen={showManageExtensions}
        onClose={() => setShowManageExtensions(false)}
        onExtensionsChanged={refreshExtensions}
      />

      {view === "dashboard" && showFeedbackCard && (
        <FeedbackCard
          onClose={() => {
            saveFeedbackState({ snoozeUntil: Date.now() + 7 * 86400 * 1000 });
            setShowFeedbackCard(false);
          }}
          onSubmitted={() => {
            saveFeedbackState({ hasSubmitted: true });
          }}
          currentUser={currentUser}
        />
      )}

      {/* 9. PRO Feature Showcase / Upgrade Modal (Phase 16) */}
      {showProUpgradeModal && (
        <div className="fixed inset-0 bg-black/75 backdrop-blur-sm flex items-center justify-center z-50 p-4 animate-fade-in" onClick={() => setShowProUpgradeModal(false)}>
          <div onClick={e => e.stopPropagation()} className="w-full max-w-md rounded-dialog bg-surface border border-accent/50 shadow-card p-6 batik-corner animate-slide-up flex flex-col">
            <div className="flex items-start justify-between pb-3 border-b border-border">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-accent/20 border border-accent/40 flex items-center justify-center text-accent shadow-gold-glow shrink-0">
                  <Sparkles size={18} />
                </div>
                <div>
                  <div className="font-bold text-text-primary text-base flex items-center gap-1.5">
                    <span>Fitur Eksklusif PRO Plan</span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-accent/20 text-accent border border-accent/30">PRO</span>
                  </div>
                  <div className="text-xs text-text-muted">Tingkatkan produktivitas multi-akun Anda</div>
                </div>
              </div>
              <button onClick={() => setShowProUpgradeModal(false)} className="text-text-muted hover:text-text-primary">
                <X size={16} />
              </button>
            </div>

            <div className="my-5 space-y-3.5">
              <div className="p-3 rounded-xl bg-bg/80 border border-border/80 flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0 mt-0.5">
                  <BookmarkCheck size={14} />
                </div>
                <div className="text-xs">
                  <div className="font-semibold text-text-primary">Simpan Tab Terbuka & URL Aktif</div>
                  <div className="text-text-muted mt-0.5 leading-relaxed">
                    Preset akan mengingat URL spesifik halaman yang sedang Anda buka. Saat diluncurkan, tab langsung menuju ke halaman kerja tanpa perlu navigasi ulang.
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-bg/80 border border-border/80 flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0 mt-0.5">
                  <Layers size={14} />
                </div>
                <div className="text-xs">
                  <div className="font-semibold text-text-primary">Preset & Akun Tanpa Batas</div>
                  <div className="text-text-muted mt-0.5 leading-relaxed">
                    Bebas membuat puluhan grup, ratusan akun, dan unlimited preset tab sesuai alur kerja harian Anda.
                  </div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-bg/80 border border-border/80 flex items-start gap-3">
                <div className="w-7 h-7 rounded-lg bg-accent/10 border border-accent/20 flex items-center justify-center text-accent shrink-0 mt-0.5">
                  <ShieldCheck size={14} />
                </div>
                <div className="text-xs">
                  <div className="font-semibold text-text-primary">Manajemen Ekstensi & Multi-Device</div>
                  <div className="text-text-muted mt-0.5 leading-relaxed">
                    Pasang ekstensi Chrome kustom dan sinkronkan lisensi Anda di berbagai perangkat kerja.
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-border flex items-center justify-end gap-2">
              <button
                onClick={() => setShowProUpgradeModal(false)}
                className="h-9 px-4 rounded-input bg-bg border border-border text-xs text-text-secondary hover:text-text-primary"
              >
                Tutup
              </button>
              <button
                onClick={() => {
                  setShowProUpgradeModal(false);
                  setShowSet(true);
                  setSettingsTab("license");
                  loadLicenseInfo();
                }}
                className="h-9 px-5 rounded-input bg-accent text-accent-ink font-semibold text-xs shadow-gold-glow hover:brightness-110 flex items-center gap-1.5"
              >
                <Sparkles size={13} />
                <span>Upgrade ke PRO</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
