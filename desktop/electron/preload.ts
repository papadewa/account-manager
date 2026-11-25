import { contextBridge, ipcRenderer } from "electron";
console.log("[preload] loading, contextBridge available:", !!contextBridge);
try {
  console.log("[preload] exposing api...");
} catch(e){ console.error("[preload] log fail", e); }
contextBridge.exposeInMainWorld("api", {
  getGroups: () => ipcRenderer.invoke("db:getGroups"),
  addGroup: (g:any) => ipcRenderer.invoke("db:addGroup", g),
  updateGroup: (id:string, patch:any) => ipcRenderer.invoke("db:updateGroup", id, patch),
  deleteGroup: (id:string) => ipcRenderer.invoke("db:deleteGroup", id),
  reorderGroups: (ids:string[]) => ipcRenderer.invoke("db:reorderGroups", ids),
  getAccounts: () => ipcRenderer.invoke("db:getAccounts"),
  getAccountsByGroup: (gid:string) => ipcRenderer.invoke("db:getAccountsByGroup", gid),
  addAccount: (a:any) => ipcRenderer.invoke("db:addAccount", a),
  updateAccount: (id:string, patch:any) => ipcRenderer.invoke("db:updateAccount", id, patch),
  deleteAccount: (id:string) => ipcRenderer.invoke("db:deleteAccount", id),
  launchAccount: (account:any, groupUrl:string) => ipcRenderer.invoke("session:launch", account, groupUrl),
  clearAccountData: (profileId:string) => ipcRenderer.invoke("session:clear", profileId),
  listSessions: () => ipcRenderer.invoke("session:list"),
  exportDB: () => ipcRenderer.invoke("db:export"),
  importDB: (data:any) => ipcRenderer.invoke("db:import", data),
  getDBPath: () => ipcRenderer.invoke("db:path"),
  getProfilePath: (pid:string) => ipcRenderer.invoke("db:profilePath", pid),
  onDBChanged: (cb:()=>void) => ipcRenderer.on("db:changed", ()=>cb()),
  // User Authentication
  authGetUser: () => ipcRenderer.invoke("auth:getUser"),
  authGetSession: () => ipcRenderer.invoke("auth:getSession"),
  authRestoreSession: () => ipcRenderer.invoke("auth:restoreSession"),
  authStartGoogleLogin: () => ipcRenderer.invoke("auth:startGoogleLogin"),
  authLoginDev: (email: string, displayName?: string) => ipcRenderer.invoke("auth:loginDev", email, displayName),
  authLogout: () => ipcRenderer.invoke("auth:logout"),
  // Settings & Storage & Backup
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (s:any) => ipcRenderer.invoke("settings:save", s),
  getSettingsPath: () => ipcRenderer.invoke("settings:path"),
  themeUpdateOverlay: (theme:string) => ipcRenderer.invoke("theme:updateOverlay", theme),
  getStorageInfo: () => ipcRenderer.invoke("storage:info"),
  getStorageSnapshot: (forceRefresh?: boolean) => ipcRenderer.invoke("storage:getSnapshot", forceRefresh),
  getStoragePaths: () => ipcRenderer.invoke("storage:paths"),
  backupExport: () => ipcRenderer.invoke("backup:export"),
  backupSelect: () => ipcRenderer.invoke("backup:select"),
  backupPreview: (filePath:string) => ipcRenderer.invoke("backup:preview", filePath),
  backupImport: (filePath:string, strategy:any) => ipcRenderer.invoke("backup:import", filePath, strategy),
  // Storage Manager
  getAllStorage: () => ipcRenderer.invoke("storage:all"),
  checkProfiles: () => ipcRenderer.invoke("storage:check"),
  getOrphans: () => ipcRenderer.invoke("storage:orphans"),
  clearCache: (profileId:string) => ipcRenderer.invoke("storage:clearCache", profileId),
  clearAllCache: () => ipcRenderer.invoke("storage:clearAllCache"),
  deleteProfile: (profileId:string) => ipcRenderer.invoke("storage:deleteProfile", profileId),
  deleteAllOrphans: () => ipcRenderer.invoke("storage:deleteAllOrphans"),
  openProfileFolder: (profileId:string) => ipcRenderer.invoke("storage:openFolder", profileId),
  getAccountStorage: (account:any) => ipcRenderer.invoke("storage:account", account),
  // Tabs workspace
  tabsList: () => ipcRenderer.invoke("tabs:list"),
  tabsActive: () => ipcRenderer.invoke("tabs:active"),
  tabsCreate: (account:any, group:any, bounds:any) => ipcRenderer.invoke("tabs:create", account, group, bounds),
  tabsCreateSleeping: (account:any, group:any, savedUrl?:string, savedTitle?:string) => ipcRenderer.invoke("tabs:createSleeping", account, group, savedUrl, savedTitle),
  tabsSwitch: (tabId:string, bounds:any) => ipcRenderer.invoke("tabs:switch", tabId, bounds),
  tabsClose: (tabId:string) => ipcRenderer.invoke("tabs:close", tabId),
  tabsCloseOthers: (keepId:string) => ipcRenderer.invoke("tabs:closeOthers", keepId),
  tabsCloseByPreset: (presetId:string) => ipcRenderer.invoke("tabs:closeByPreset", presetId),
  tabsDuplicate: (tabId:string, bounds:any) => ipcRenderer.invoke("tabs:duplicate", tabId, bounds),
  tabsReload: (tabId?:string, bounds?:any) => ipcRenderer.invoke("tabs:reload", tabId, bounds),
  tabsNavigate: (tabId:string, url:string) => ipcRenderer.invoke("tabs:navigate", tabId, url),
  tabsUpdateBounds: (bounds:any) => ipcRenderer.invoke("tabs:updateBounds", bounds),
  tabsHideAll: () => ipcRenderer.invoke("tabs:hideAll"),
  tabsSetVisible: (visible:boolean, bounds?:any) => ipcRenderer.invoke("tabs:setVisible", visible, bounds),
  appOverlaySet: (locked:boolean) => ipcRenderer.invoke("appOverlay:set", locked),
  tabsSleep: (tabId:string) => ipcRenderer.invoke("tabs:sleep", tabId),
  sidebarSetCollapsed: (collapsed: boolean) => ipcRenderer.invoke("sidebar:setCollapsed", collapsed),
  // Canonical Desktop Surface API
  setBrowserSurfaceActive: (active: boolean, bounds?: any) => ipcRenderer.invoke("browserSurface:setActive", active, bounds),
  getBrowserSurfaceActive: () => ipcRenderer.invoke("browserSurface:getActive"),
  // Multi View APIs
  multiViewSetMode: (mode: "SINGLE" | "MULTI", targetActiveTabId?: string, singleBounds?: any) => ipcRenderer.invoke("multiView:setMode", mode, targetActiveTabId, singleBounds),
  multiViewGetMode: () => ipcRenderer.invoke("multiView:getMode"),
  multiViewUpdateBounds: (panes: Record<string, any>) => ipcRenderer.invoke("multiView:updateBounds", panes),
  multiViewDragStart: () => ipcRenderer.invoke("multiView:dragStart"),
  multiViewDragEnd: (newOrder: string[], panes?: Record<string, any>) => ipcRenderer.invoke("multiView:dragEnd", newOrder, panes),
  multiViewDragCancel: () => ipcRenderer.invoke("multiView:dragCancel"),
  multiViewExpand: (tabId: string, singleBounds?: any) => ipcRenderer.invoke("multiView:expand", tabId, singleBounds),
  multiViewPrepareExit: () => ipcRenderer.invoke("multiView:prepareExit"),
  multiViewGetVisibleCount: () => ipcRenderer.invoke("multiView:getVisibleCount"),
  onMultiViewModeChanged: (cb: (payload: any) => void) => {
    const listener = (_e: any, payload: any) => cb(payload);
    ipcRenderer.on("multiView:modeChanged", listener);
    return () => {
      ipcRenderer.removeListener("multiView:modeChanged", listener);
    };
  },
  onTabsUpdated: (cb:(tabs:any)=>void) => ipcRenderer.on("tabs:updated", (_e,tabs)=>cb(tabs)),
  onTabsActive: (cb:(tab:any)=>void) => ipcRenderer.on("tabs:active", (_e,tab)=>cb(tab)),
  onTabsCrashed: (cb:(info:any)=>void) => ipcRenderer.on("tabs:crashed", (_e,info)=>cb(info)),
  groupPreview: (url:string) => ipcRenderer.invoke("group:preview", url),
  groupFetchFavicon: (hostname:string) => ipcRenderer.invoke("group:fetchFavicon", hostname),
  getPortableInfo: () => ipcRenderer.invoke("portable:info"),
  openWorkspaceFolder: () => ipcRenderer.invoke("portable:openWorkspace"),
  browserOpen: (account:any, groupUrl:string, bounds:any) => ipcRenderer.invoke("browser:open", account, groupUrl, bounds),
  browserClose: () => ipcRenderer.invoke("browser:close"),
  browserBack: () => ipcRenderer.invoke("browser:back"),
  browserForward: () => ipcRenderer.invoke("browser:forward"),
  browserReload: () => ipcRenderer.invoke("browser:reload"),
  browserZoom: (action:"in"|"out"|"reset") => ipcRenderer.invoke("browser:zoom", action),
  browserStop: () => ipcRenderer.invoke("browser:stop"),
  browserHardReload: () => ipcRenderer.invoke("browser:hardReload"),
  browserGetZoom: () => ipcRenderer.invoke("browser:getZoom"),
  browserFind: (query:string, forward=true, findNext=false) => ipcRenderer.invoke("browser:find", query, forward, findNext),
  browserStopFind: () => ipcRenderer.invoke("browser:stopFind"),
  browserPrint: () => ipcRenderer.invoke("browser:print"),
  browserShowMenu: (opts?: any) => ipcRenderer.invoke("browser:showMenu", opts),
  toggleFullScreen: (flag?: boolean) => ipcRenderer.invoke("browser:toggleFullScreen", flag),
  isFullScreen: () => ipcRenderer.invoke("browser:isFullScreen"),
  onBrowserCommand: (cb:(command:any)=>void) => ipcRenderer.on("browser:command", (_e,command)=>cb(command)),
  onBrowserZoomChanged: (cb:(state:any)=>void) => ipcRenderer.on("browser:zoom-changed", (_e,state)=>cb(state)),
  onBrowserFindResult: (cb:(result:any)=>void) => ipcRenderer.on("browser:find-result", (_e,result)=>cb(result)),
  browserNavigate: (url:string) => ipcRenderer.invoke("browser:navigate", url),
  browserGetState: () => ipcRenderer.invoke("browser:getState"),
  onBrowserState: (cb:(s:any)=>void) => ipcRenderer.on("browser:state", (_e,s)=>cb(s)),
  platformCheckUpdate: (currentVersion?: string) => ipcRenderer.invoke("platform:checkUpdate", currentVersion),
  platformGetUpdateState: () => ipcRenderer.invoke("platform:getUpdateState"),
  platformDownloadUpdate: () => ipcRenderer.invoke("platform:downloadUpdate"),
  platformApplyUpdate: () => ipcRenderer.invoke("platform:applyUpdate"),
  platformCancelUpdate: () => ipcRenderer.invoke("platform:cancelUpdate"),
  onUpdateState: (cb: (state: any) => void) => {
    const listener = (_e: any, state: any) => cb(state);
    ipcRenderer.on("update:state", listener);
    return () => {
      ipcRenderer.removeListener("update:state", listener);
    };
  },
  platformVerifyLicense: (licenseKey?: string) => ipcRenderer.invoke("platform:verifyLicense", licenseKey),
  platformActivateLicense: (licenseKey: string, deviceName?: string) => ipcRenderer.invoke("platform:activateLicense", licenseKey, deviceName),
  platformDeactivateDevice: () => ipcRenderer.invoke("platform:deactivateDevice"),
  platformGetCachedEntitlement: () => ipcRenderer.invoke("platform:getCachedEntitlement"),
  platformFetchLicenseMe: () => ipcRenderer.invoke("platform:fetchLicenseMe"),
  platformFetchMyLicenses: () => ipcRenderer.invoke("platform:fetchMyLicenses"),
  platformOpenAccountPortal: () => ipcRenderer.invoke("platform:openAccountPortal"),
  // Presets (Phase 8.5)
  presetList: () => ipcRenderer.invoke("preset:list"),
  presetGet: (id: string) => ipcRenderer.invoke("preset:get", id),
  presetCreate: (name: string, items?: any[], color?: string) => ipcRenderer.invoke("preset:create", name, items, color),
  presetUpdate: (id: string, patch: any) => ipcRenderer.invoke("preset:update", id, patch),
  presetDelete: (id: string) => ipcRenderer.invoke("preset:delete", id),
  presetAddItems: (presetId: string, items: any[]) => ipcRenderer.invoke("preset:addItems", presetId, items),
  presetRemoveItem: (presetId: string, accountId: string) => ipcRenderer.invoke("preset:removeItem", presetId, accountId),
  presetOpen: (presetId: string, bounds?: any) => ipcRenderer.invoke("preset:open", presetId, bounds),
  // Bulk Operations (Phase 8.5)
  bulkDeleteAccounts: (accountIds: string[]) => ipcRenderer.invoke("bulk:deleteAccounts", accountIds),
  bulkArchiveAccounts: (accountIds: string[]) => ipcRenderer.invoke("bulk:archiveAccounts", accountIds),
  bulkDeleteGroups: (groupIds: string[]) => ipcRenderer.invoke("bulk:deleteGroups", groupIds),
  bulkArchiveGroups: (groupIds: string[]) => ipcRenderer.invoke("bulk:archiveGroups", groupIds),
  bulkClearSessions: (accountIds: string[]) => ipcRenderer.invoke("bulk:clearSessions", accountIds),
  bulkDeleteProfiles: (profileIds: string[]) => ipcRenderer.invoke("bulk:deleteProfiles", profileIds),
  // Extensions (Phase 12.2, restored for v1.4.0)
  extensionsList: () => ipcRenderer.invoke("extensions:list"),
  extensionsInspectFolder: (folderPath: string) => ipcRenderer.invoke("extensions:inspectFolder", folderPath),
  extensionsConfirmInstall: (stagingId: string, globalConfirmed: boolean) => ipcRenderer.invoke("extensions:confirmInstall", stagingId, globalConfirmed),
  extensionsToggleEnable: (installId: string, enabled: boolean) => ipcRenderer.invoke("extensions:toggleEnable", installId, enabled),
  extensionsRemove: (installId: string) => ipcRenderer.invoke("extensions:remove", installId),
  extensionsUpdateManual: (installId: string, folderPath: string, allowDowngrade?: boolean) => ipcRenderer.invoke("extensions:updateManual", installId, folderPath, allowDowngrade),
  extensionsOpenPopup: (installId: string, anchorBounds?: any) => ipcRenderer.invoke("extensions:openPopup", installId, anchorBounds),
  extensionsClosePopup: () => ipcRenderer.invoke("extensions:closePopup"),
  extensionsSelectFolder: () => ipcRenderer.invoke("extensions:selectFolder"),
  // Proxy & VPN
  proxyGetCountries: () => ipcRenderer.invoke("proxy:getCountries"),
  proxyTestCountry: (countryCode: string) => ipcRenderer.invoke("proxy:testCountry", countryCode),
  proxyGetCurrentIp: (profileId: string) => ipcRenderer.invoke("proxy:getCurrentIp", profileId),
  // Feedback & In-App Rating (Phase 15)
  feedbackSubmit: (payload: { rating: number; comment?: string; display_name?: string }) => ipcRenderer.invoke("feedback:submit", payload),
  // Bug Reporter (Phase J) — minimal surface: preview, submit, sanitized error forward
  bugGetDiagnostics: () => ipcRenderer.invoke("bug:getDiagnostics"),
  bugSubmitReport: (fields: any) => ipcRenderer.invoke("bug:submitReport", fields),
  bugRecordError: (evt: any) => ipcRenderer.invoke("bug:recordError", evt),
  // Creative Studio & Shell IPC Bridge
  openPath: (p: string) => ipcRenderer.invoke("shell:openPath", p),
  showItemInFolder: (p: string) => ipcRenderer.invoke("shell:showItemInFolder", p),
  studioRenderMaster: (payload: any) => ipcRenderer.invoke("studio:renderMaster", payload),
  studioCheckFlowStatus: (accountId: string) => ipcRenderer.invoke("studio:flow:checkStatus", accountId),
  studioCheckFlowCanvasReady: (accountId: string) => ipcRenderer.invoke("studio:flow:canvasReady", accountId),
  studioCheckFlowReadiness: (accountId: string) => ipcRenderer.invoke("studio:flow:checkReadiness", accountId),
  studioGetFlowWebviewHealth: (accountId: string) => ipcRenderer.invoke("studio:flow:getWebviewHealth", accountId),
  studioGetGoogleIdentity: (accountId: string) => ipcRenderer.invoke("studio:flow:getGoogleIdentity", accountId),
  studioListTtsVoices: () => ipcRenderer.invoke("studio:tts:listVoices"),
  studioGetElevenLabsStatus: () => ipcRenderer.invoke("studio:tts:elevenlabs:status"),
  studioSaveElevenLabsKey: (key: string) => ipcRenderer.invoke("studio:tts:elevenlabs:saveKey", key),
  studioClearElevenLabsKey: () => ipcRenderer.invoke("studio:tts:elevenlabs:clearKey"),
  studioListElevenLabsVoices: () => ipcRenderer.invoke("studio:tts:elevenlabs:listVoices"),
  studioGetCartesiaStatus: () => ipcRenderer.invoke("studio:tts:cartesia:status"),
  studioSaveCartesiaKey: (key: string) => ipcRenderer.invoke("studio:tts:cartesia:saveKey", key),
  studioClearCartesiaKey: () => ipcRenderer.invoke("studio:tts:cartesia:clearKey"),
  studioListCartesiaVoices: () => ipcRenderer.invoke("studio:tts:cartesia:listVoices"),
  studioGetMusicSession: (accountId: string) => ipcRenderer.invoke("studio:music:session", accountId),
  studioAutoLoginMusic: (accountId: string) => ipcRenderer.invoke("studio:music:autoLogin", accountId),
  studioRegisterFlowWebview: (payload: { accountId: string; webContentsId: number; provider?: string }) => ipcRenderer.invoke("studio:flow:registerWebview", payload),
  studioUnregisterFlowWebview: (payload: { accountId: string; provider?: string }) => ipcRenderer.invoke("studio:flow:unregisterWebview", payload),
  studioSubmitFlowGeneration: (payload: any) => ipcRenderer.invoke("studio:flow:submit", payload),
  studioGetQuotaStatus: () => ipcRenderer.invoke("studio:quota:status"),
  studioStreakTouch: () => ipcRenderer.invoke("studio:streak:touch"),
  studioListFlowJobs: (projectId?: string) => ipcRenderer.invoke("studio:flow:listJobs", projectId),
  studioGetFlowJob: (jobId: string) => ipcRenderer.invoke("studio:flow:getJob", jobId),
  studioCancelFlowJob: (jobId: string) => ipcRenderer.invoke("studio:flow:cancelJob", jobId),
  studioRetryFlowDownload: (jobId: string) => ipcRenderer.invoke("studio:flow:retryDownload", jobId),
  onStudioFlowJobUpdated: (callback: (job: any) => void) => {
    const handler = (_e: any, job: any) => callback(job);
    ipcRenderer.on("studio:flowJobUpdated", handler);
    return () => ipcRenderer.removeListener("studio:flowJobUpdated", handler);
  },
  onStudioFlowFileDownloaded: (callback: (data: any) => void) => {
    const handler = (_e: any, data: any) => callback(data);
    ipcRenderer.on("studio:flowFileDownloaded", handler);
    return () => ipcRenderer.removeListener("studio:flowFileDownloaded", handler);
  },
  // Creative Director agent
  directorSkills: () => ipcRenderer.invoke("studio:director:skills"),
  directorGenerate: (payload: any) => ipcRenderer.invoke("studio:director:generate", payload),
  // Auto-Pilot End-to-End Pipeline
  studioStartAutoPilot: (payload: { project: any; accountId: string }) => ipcRenderer.invoke("studio:autoPilot:start", payload),
  studioCancelAutoPilot: () => ipcRenderer.invoke("studio:autoPilot:cancel"),
  studioGetAutoPilotSession: () => ipcRenderer.invoke("studio:autoPilot:getSession"),
  studioRebuildMusicCues: (projectId: string, accountId: string) =>
    ipcRenderer.invoke("studio:music:rebuild", { projectId, accountId }),
  studioRegenerateMusicCue: (payload: {
    projectId: string;
    cueId: string;
    accountId: string;
    mood?: string;
    prompt?: string;
    project?: any;
  }) => ipcRenderer.invoke("studio:music:regenerateCue", payload),
  // Canonical workflow execution API
  studioStartExecution: (payload: { project: any; accountId: string; expectedProjectRevision?: number }) =>
    ipcRenderer.invoke("studio:execution:start", payload),
  studioPreflightExecution: (payload: { project: any; accountId: string }) =>
    ipcRenderer.invoke("studio:execution:preflight", payload),
  studioCancelExecution: (executionId: string) => ipcRenderer.invoke("studio:execution:cancel", executionId),
  studioRetryExecution: (executionId: string) => ipcRenderer.invoke("studio:execution:retry", executionId),
  studioGetExecution: (executionId: string) => ipcRenderer.invoke("studio:execution:get", executionId),
  studioListExecutions: (projectId: string, limit?: number) => ipcRenderer.invoke("studio:execution:list", projectId, limit),
  studioGetActiveExecution: (projectId: string) => ipcRenderer.invoke("studio:execution:active", projectId),
  onStudioExecutionEvent: (callback: (data: any) => void) => {
    const handler = (_event: any, data: any) => callback(data);
    ipcRenderer.on("studio:execution:event", handler);
    return () => ipcRenderer.removeListener("studio:execution:event", handler);
  },
  onStudioAutoPilotProgress: (callback: (data: any) => void) => {
    const handler = (_e: any, data: any) => callback(data);
    ipcRenderer.on("studio:autoPilotProgress", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotProgress", handler);
  },
  onStudioAutoPilotCompleted: (callback: (data: any) => void) => {
    const handler = (_e: any, data: any) => callback(data);
    ipcRenderer.on("studio:autoPilotCompleted", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotCompleted", handler);
  },
  onStudioAutoPilotError: (callback: (err: any) => void) => {
    const handler = (_e: any, err: any) => callback(err);
    ipcRenderer.on("studio:autoPilotError", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotError", handler);
  },

  // Studio Projects API
  studioListProjects: () => ipcRenderer.invoke("studio:projects:list"),
  studioGetProject: (id: string) => ipcRenderer.invoke("studio:projects:get", id),
  studioSaveProject: (project: any) => ipcRenderer.invoke("studio:projects:save", project),
  studioDeleteProject: (payload: string | { id: string; deleteFiles?: boolean }) =>
    ipcRenderer.invoke("studio:projects:delete", payload),

  // Studio Assets API
  studioListAssets: (projectId?: string) => ipcRenderer.invoke("studio:assets:list", projectId),
  studioGetAsset: (id: string) => ipcRenderer.invoke("studio:assets:get", id),
  studioDeleteAsset: (payload: any) => ipcRenderer.invoke("studio:assets:delete", payload),
  studioRegisterAsset: (payload: any) => ipcRenderer.invoke("studio:assets:register", payload),
  studioImportMedia: (kind: "video" | "audio" | "image") => ipcRenderer.invoke("studio:media:import", kind),
  studioCheckMedia: (paths: string[]) => ipcRenderer.invoke("studio:media:stat", paths),
  studioBuildProxy: (path: string) => ipcRenderer.invoke("studio:media:proxy", path),
  studioDetectBgm: (path: string) => ipcRenderer.invoke("studio:media:detectBgm", path),
  studioPruneJobs: (olderThanDays?: number) => ipcRenderer.invoke("studio:jobs:prune", olderThanDays),
  studioAssignAssetToShot: (payload: { assetId: string; projectId: string; shotId: string }) =>
    ipcRenderer.invoke("studio:assets:assignToShot", payload),
  purgeLoggedOutAccounts: () => ipcRenderer.invoke("accounts:purgeLoggedOut"),

  // Studio Baseline API
  studioGetFlowBaseline: (jobId: string) => ipcRenderer.invoke("studio:flow:getBaseline", jobId),

  // Studio Recovery API (Phase 15C & 15C.1)
  studioSetActiveAuthContext: (ctx: { projectId?: string; accountProfileId?: string }) => ipcRenderer.invoke("studio:auth:setActiveContext", ctx),
  studioGetActiveAuthContext: () => ipcRenderer.invoke("studio:auth:getActiveContext"),
  studioClearActiveAuthContext: () => ipcRenderer.invoke("studio:auth:clearActiveContext"),
  studioListRecoveryJobs: () => ipcRenderer.invoke("studio:jobs:listRecovery"),
  studioGetJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:get", jobId),
  studioResumeJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:resume", jobId),
  studioRetryJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:retry", jobId),
  studioVerifyJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:verify", jobId),
  studioCancelJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:cancel", jobId),
  studioDismissJob: (jobId: string) => ipcRenderer.invoke("studio:jobs:dismiss", jobId),
  studioGetJobCheckpoints: (jobId: string) => ipcRenderer.invoke("studio:jobs:getCheckpoints", jobId),
  studioGetJobEvents: (jobId: string) => ipcRenderer.invoke("studio:jobs:getEvents", jobId),
  studioGetCorruptionReport: () => ipcRenderer.invoke("studio:jobs:getCorruptionReport"),

  // Generic invoke bridge
  invoke: (channel: string, ...args: any[]) => ipcRenderer.invoke(channel, ...args),
});
