export interface Group {
  id: string;
  name: string;
  url: string; // website_url
  icon?: string;
  description?: string;
  sort_order: number;
  createdAt: number;
  updatedAt: number;
  status?: string;
  accountNameSequence?: number;
}
export interface AccountProxyConfig {
  enabled: boolean;
  countryCode: string; // "DIRECT" | "US" | "SG" | "JP" | "DE" | "GB" | "FR" | "CA" | "ID" | "CUSTOM"
  countryName?: string;
  type?: "http" | "https" | "socks5" | "direct";
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  lastTestedIp?: string;
  lastTestedAt?: number;
}

export interface Account {
  id: string;
  groupId: string;
  name: string;
  profileId: string;
  profile_path?: string;
  notes?: string;
  icon?: string;
  status?: "profile_available" | "active" | "expired" | "error" | "archived" | string;
  createdAt: number;
  updatedAt?: number;
  lastAccessedAt?: number; // alias lastOpenedAt
  lastOpenedAt?: number;
  proxyConfig?: AccountProxyConfig;
}

export interface PresetItem {
  id?: string;
  preset_id: string;
  group_id: string;
  account_id: string;
  url?: string;
}

export type { PresetColorToken } from "../../../shared/presetColor";
import type { PresetColorToken } from "../../../shared/presetColor";

export interface Preset {
  id: string;
  name: string;
  items: PresetItem[];
  createdAt: number;
  updatedAt: number;
  color?: PresetColorToken;
}

export interface UserProfile {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  provider: "google" | "email";
  createdAt: number;
  lastLoginAt: number;
}

export type BrowserState = {
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
};

// Window API
declare global {
  interface Window {
    api: {
      getGroups: () => Promise<Group[]>;
      addGroup: (g: Group) => Promise<Group>;
      updateGroup: (id:string, patch:Partial<Group>) => Promise<Group>;
      deleteGroup: (id:string) => Promise<void>;
      reorderGroups: (orderedIds:string[]) => Promise<void>;
      getAccounts: () => Promise<Account[]>;
      getAccountsByGroup: (gid:string) => Promise<Account[]>;
      addAccount: (a:Account) => Promise<Account>;
      updateAccount: (id:string, patch:Partial<Account>) => Promise<Account>;
      deleteAccount: (id:string) => Promise<void>;
      launchAccount: (account:Account, groupUrl:string) => Promise<any>;
      clearAccountData: (profileId:string) => Promise<any>;
      listSessions: () => Promise<any>;
      exportDB: () => Promise<{groups:Group[], accounts:Account[], presets?:Preset[]}>;
      importDB: (data:any) => Promise<any>;
      getDBPath: () => Promise<string>;
      getProfilePath: (profileId:string) => Promise<string>;
      onDBChanged: (cb:()=>void) => void;
      // Backup & Portable
      backupExport?: () => Promise<{ canceled: boolean; filePath?: string; groups?: number; accounts?: number; presets?: number }>;
      backupSelect?: () => Promise<{ canceled: boolean; filePath?: string }>;
      backupPreview?: (filePath: string) => Promise<any>;
      backupImport?: (filePath: string, strategy: any) => Promise<{ success: boolean; safetyDir?: string; groups: number; accounts: number; presets: number }>;
      getPortableInfo?: () => Promise<any>;
      openWorkspaceFolder?: () => Promise<{ success: boolean; path?: string }>;
      // integrated browser
      browserOpen: (account:Account, groupUrl:string, bounds:{x:number,y:number,width:number,height:number}) => Promise<any>;
      browserClose: () => Promise<any>;
      browserBack: () => Promise<any>;
      browserForward: () => Promise<any>;
      browserReload: () => Promise<any>;
      browserZoom: (action:"in"|"out"|"reset") => Promise<any>;
      browserGetZoom: () => Promise<{success:boolean;zoomPercent:number}>;
      browserFind: (query:string,forward?:boolean,findNext?:boolean) => Promise<any>;
      browserStopFind: () => Promise<any>;
      browserPrint: () => Promise<any>;
      browserShowMenu: () => Promise<any>;
      onBrowserCommand: (cb:(command:any)=>void) => void;
      onBrowserZoomChanged: (cb:(state:any)=>void) => void;
      onBrowserFindResult: (cb:(result:any)=>void) => void;
      browserNavigate: (url:string) => Promise<any>;
      browserOpenExternal: (url:string) => Promise<any>;
      browserGetState: () => Promise<BrowserState | null>;
      onBrowserState: (cb:(s:BrowserState)=>void)=>void;
      tabsSleep?: (tabId: string) => Promise<{ success: boolean; alreadySleeping?: boolean; reason?: string }>;
      // Presets (Phase 8.5)
      presetList?: () => Promise<Preset[]>;
      presetGet?: (id:string) => Promise<Preset | null>;
      presetCreate?: (name:string, items?: { id?: string; groupId: string; accountId: string; url?: string }[], color?: PresetColorToken) => Promise<Preset>;
      presetUpdate?: (id:string, patch:{ name?: string; items?: { id?: string; groupId: string; accountId: string; url?: string }[]; color?: PresetColorToken }) => Promise<Preset>;
      presetDelete?: (id:string) => Promise<boolean>;
      presetAddItems?: (presetId:string, items: { id?: string; groupId: string; accountId: string; url?: string }[]) => Promise<Preset>;
      presetRemoveItem?: (presetId:string, itemIdOrAccountId:string) => Promise<Preset>;
      presetOpen?: (presetId:string, bounds?: any) => Promise<{ openedCount: number }>;
      // Bulk Operations (Phase 8.5)
      bulkDeleteAccounts?: (accountIds: string[]) => Promise<{ deletedCount: number; affectedPresets: string[]; failedIds: string[] }>;
      bulkArchiveAccounts?: (accountIds: string[]) => Promise<{ archivedCount: number; failedIds: string[] }>;
      bulkDeleteGroups?: (groupIds: string[]) => Promise<{ deletedGroupsCount: number; deletedAccountsCount: number; affectedPresets: string[]; failedIds: string[] }>;
      bulkArchiveGroups?: (groupIds: string[]) => Promise<{ archivedCount: number; failedIds: string[] }>;
      bulkClearSessions?: (accountIds: string[]) => Promise<{ clearedCount: number; failedIds: string[] }>;
      bulkDeleteProfiles?: (profileIds: string[]) => Promise<{ deletedCount: number; failedIds: string[] }>;
      // Online Platform & Auth (Phase 7/8/9)
      platformCheckUpdate?: (currentVersion?: string) => Promise<any>;
      platformGetUpdateState?: () => Promise<any>;
      platformDownloadUpdate?: () => Promise<any>;
      platformApplyUpdate?: () => Promise<any>;
      platformCancelUpdate?: () => Promise<any>;
      onUpdateState?: (cb: (state: any) => void) => () => void;
      // Canonical Desktop Surface API
      setBrowserSurfaceActive?: (active: boolean) => Promise<{ success: boolean; surfaceActive: boolean }>;
      getBrowserSurfaceActive?: () => Promise<{ success: boolean; surfaceActive: boolean }>;
      // Multi View APIs
      multiViewSetMode?: (mode: "SINGLE" | "MULTI", targetActiveTabId?: string, singleBounds?: any) => Promise<{ success: boolean; mode: "SINGLE" | "MULTI"; order: string[]; activeTabId?: string | null }>;
      multiViewGetMode?: () => Promise<{ mode: "SINGLE" | "MULTI"; order: string[] }>;
      multiViewUpdateBounds?: (panes: Record<string, { x: number; y: number; width: number; height: number }>) => Promise<{ success: boolean }>;
      multiViewDragStart?: () => Promise<{ success: boolean }>;
      multiViewDragEnd?: (newOrder: string[], panes?: Record<string, { x: number; y: number; width: number; height: number }>) => Promise<{ success: boolean; order: string[] }>;
      multiViewDragCancel?: (panes?: Record<string, { x: number; y: number; width: number; height: number }>) => Promise<{ success: boolean; order: string[] }>;
      multiViewExpand?: (tabId: string, singleBounds?: any) => Promise<{ success: boolean; activeTabId: string }>;
      multiViewPrepareExit?: () => Promise<{ success: boolean }>;
      multiViewGetVisibleCount?: () => Promise<{ count: number; isOverlayLocked: boolean; mode: "SINGLE" | "MULTI" }>;
      onMultiViewModeChanged?: (cb: (payload: { mode: "SINGLE" | "MULTI"; order?: string[]; activeTabId?: string | null }) => void) => () => void;
      platformVerifyLicense?: (licenseKey?: string) => Promise<any>;
      platformActivateLicense?: (licenseKey: string, deviceName?: string) => Promise<any>;
      platformDeactivateDevice?: () => Promise<boolean>;
      platformGetCachedEntitlement?: () => Promise<any>;
      platformFetchLicenseMe?: () => Promise<any>;
      platformFetchMyLicenses?: () => Promise<any[]>;
      platformOpenAccountPortal?: () => Promise<{ success: boolean }>;
      authGetUser?: () => Promise<any>;
      authGetSession?: () => Promise<any>;
      authRestoreSession?: () => Promise<any>;
      authStartGoogleLogin?: () => Promise<any>;
      authLoginDev?: (email: string, displayName?: string) => Promise<any>;
      authLogout?: () => Promise<boolean>;
      // Extensions (Phase 12.2, restored for v1.4.0)
      extensionsList?: () => Promise<ExtensionRecord[]>;
      extensionsInspectFolder?: (folderPath: string) => Promise<ExtensionInspection>;
      extensionsConfirmInstall?: (stagingId: string, globalConfirmed: boolean) => Promise<ExtensionRecord>;
      extensionsToggleEnable?: (installId: string, enabled: boolean) => Promise<ExtensionRecord>;
      extensionsRemove?: (installId: string) => Promise<boolean>;
      extensionsUpdateManual?: (installId: string, folderPath: string, allowDowngrade?: boolean) => Promise<ExtensionRecord>;
      extensionsOpenPopup?: (installId: string, anchorBounds?: any) => Promise<{ success: boolean }>;
      extensionsClosePopup?: () => Promise<{ success: boolean }>;
      extensionsSelectFolder?: () => Promise<{ canceled: boolean; folderPath?: string }>;
      // Proxy & VPN
      proxyGetCountries?: () => Promise<Array<{ code: string; name: string; flag: string }>>;
      proxyTestCountry?: (countryCode: string) => Promise<{ success: boolean; ip?: string; latency?: number; error?: string }>;
      proxyGetCurrentIp?: (profileId: string) => Promise<{ ip?: string; country?: string; direct?: boolean; error?: string }>;
      studioDeleteAsset?: (payload: any) => Promise<boolean>;
      purgeLoggedOutAccounts?: () => Promise<{ purgedCount: number; purgedIds: string[]; retainedCount: number }>;
    }
  }
}

export interface ExtensionRecord {
  installId: string;
  extensionId: string | null;
  name: string;
  version: string;
  manifestVersion: 2 | 3;
  description: string;
  relativeManagedPath: string;
  enabled: boolean;
  installTimestamp: number;
  updateTimestamp: number;
  sourceType: "unpacked";
  treeHash: string;
  permissions: string[];
  hostPermissions: string[];
  compatibilityStatus: "COMPATIBLE" | "PARTIAL" | "UNSUPPORTED";
  compatibilityWarnings: string[];
  lastLoadError: string | null;
  hasStableKey: boolean;
  idStabilityRisk: boolean;
  tamperState: "CLEAN" | "TAMPERED" | "UNVERIFIED";
  action: { title?: string; icon?: string; defaultPopup?: string } | null;
}

export interface ExtensionInspection {
  stagingId: string;
  stagingPath: string;
  manifest: {
    valid: boolean;
    name: string;
    version: string;
    manifestVersion: 2 | 3;
    description: string;
    hasStableKey: boolean;
    idStabilityRisk: boolean;
    permissions: string[];
    hostPermissions: string[];
    contentScriptSites: string[];
    allFrames: boolean;
    highRiskPermissions: string[];
    action: { title?: string; defaultPopup?: string; icon?: string } | null;
    compatibilityStatus: "COMPATIBLE" | "PARTIAL" | "UNSUPPORTED";
    compatibilityWarnings: string[];
    rejectionReason?: string;
  };
  treeHash: string;
  fileCount: number;
  totalSizeBytes: number;
}
