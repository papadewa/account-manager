const { contextBridge, ipcRenderer } = require("electron");
console.log("[preload.cjs] loading, contextBridge available:", !!contextBridge);
contextBridge.exposeInMainWorld("api", {
  getGroups: () => ipcRenderer.invoke("db:getGroups"),
  addGroup: (g) => ipcRenderer.invoke("db:addGroup", g),
  updateGroup: (id, patch) => ipcRenderer.invoke("db:updateGroup", id, patch),
  deleteGroup: (id) => ipcRenderer.invoke("db:deleteGroup", id),
  reorderGroups: (ids) => ipcRenderer.invoke("db:reorderGroups", ids),
  getAccounts: () => ipcRenderer.invoke("db:getAccounts"),
  getAccountsByGroup: (gid) => ipcRenderer.invoke("db:getAccountsByGroup", gid),
  addAccount: (a) => ipcRenderer.invoke("db:addAccount", a),
  updateAccount: (id, patch) => ipcRenderer.invoke("db:updateAccount", id, patch),
  deleteAccount: (id) => ipcRenderer.invoke("db:deleteAccount", id),
  launchAccount: (account, groupUrl) => ipcRenderer.invoke("session:launch", account, groupUrl),
  clearAccountData: (profileId) => ipcRenderer.invoke("session:clear", profileId),
  listSessions: () => ipcRenderer.invoke("session:list"),
  exportDB: () => ipcRenderer.invoke("db:export"),
  importDB: (data) => ipcRenderer.invoke("db:import", data),
  getDBPath: () => ipcRenderer.invoke("db:path"),
  getProfilePath: (pid) => ipcRenderer.invoke("db:profilePath", pid),
  onDBChanged: (cb) => ipcRenderer.on("db:changed", () => cb()),
  // User Authentication
  authGetUser: () => ipcRenderer.invoke("auth:getUser"),
  authGetSession: () => ipcRenderer.invoke("auth:getSession"),
  authRestoreSession: () => ipcRenderer.invoke("auth:restoreSession"),
  authStartGoogleLogin: () => ipcRenderer.invoke("auth:startGoogleLogin"),
  authLoginDev: (email, displayName) => ipcRenderer.invoke("auth:loginDev", email, displayName),
  authLogout: () => ipcRenderer.invoke("auth:logout"),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (s) => ipcRenderer.invoke("settings:save", s),
  getSettingsPath: () => ipcRenderer.invoke("settings:path"),
  themeUpdateOverlay: (theme) => ipcRenderer.invoke("theme:updateOverlay", theme),
  getStorageInfo: () => ipcRenderer.invoke("storage:info"),
  getStorageSnapshot: (forceRefresh) => ipcRenderer.invoke("storage:getSnapshot", forceRefresh),
  getStoragePaths: () => ipcRenderer.invoke("storage:paths"),
  backupExport: () => ipcRenderer.invoke("backup:export"),
  backupSelect: () => ipcRenderer.invoke("backup:select"),
  backupPreview: (filePath) => ipcRenderer.invoke("backup:preview", filePath),
  backupImport: (filePath, strategy) => ipcRenderer.invoke("backup:import", filePath, strategy),
  getAllStorage: () => ipcRenderer.invoke("storage:all"),
  checkProfiles: () => ipcRenderer.invoke("storage:check"),
  getOrphans: () => ipcRenderer.invoke("storage:orphans"),
  clearCache: (profileId) => ipcRenderer.invoke("storage:clearCache", profileId),
  clearAllCache: () => ipcRenderer.invoke("storage:clearAllCache"),
  deleteProfile: (profileId) => ipcRenderer.invoke("storage:deleteProfile", profileId),
  deleteAllOrphans: () => ipcRenderer.invoke("storage:deleteAllOrphans"),
  openProfileFolder: (profileId) => ipcRenderer.invoke("storage:openFolder", profileId),
  getAccountStorage: (account) => ipcRenderer.invoke("storage:account", account),
  tabsList: () => ipcRenderer.invoke("tabs:list"),
  tabsActive: () => ipcRenderer.invoke("tabs:active"),
  tabsCreate: (account, group, bounds) => ipcRenderer.invoke("tabs:create", account, group, bounds),
  tabsCreateSleeping: (account, group, savedUrl, savedTitle) => ipcRenderer.invoke("tabs:createSleeping", account, group, savedUrl, savedTitle),
  tabsSwitch: (tabId, bounds) => ipcRenderer.invoke("tabs:switch", tabId, bounds),
  tabsClose: (tabId) => ipcRenderer.invoke("tabs:close", tabId),
  tabsCloseOthers: (keepId) => ipcRenderer.invoke("tabs:closeOthers", keepId),
  tabsCloseByPreset: (presetId) => ipcRenderer.invoke("tabs:closeByPreset", presetId),
  tabsDuplicate: (tabId, bounds) => ipcRenderer.invoke("tabs:duplicate", tabId, bounds),
  tabsReload: (tabId, bounds) => ipcRenderer.invoke("tabs:reload", tabId, bounds),
  tabsNavigate: (tabId, url) => ipcRenderer.invoke("tabs:navigate", tabId, url),
  tabsUpdateBounds: (bounds) => ipcRenderer.invoke("tabs:updateBounds", bounds),
  tabsHideAll: () => ipcRenderer.invoke("tabs:hideAll"),
  tabsSetVisible: (visible, bounds) => ipcRenderer.invoke("tabs:setVisible", visible, bounds),
  appOverlaySet: (locked) => ipcRenderer.invoke("appOverlay:set", locked),
  tabsSleep: (tabId) => ipcRenderer.invoke("tabs:sleep", tabId),
  sidebarSetCollapsed: (collapsed) => ipcRenderer.invoke("sidebar:setCollapsed", collapsed),
  // Canonical Desktop Surface API
  setBrowserSurfaceActive: (active, bounds) => ipcRenderer.invoke("browserSurface:setActive", active, bounds),
  getBrowserSurfaceActive: () => ipcRenderer.invoke("browserSurface:getActive"),
  // Multi View APIs
  multiViewSetMode: (mode, targetActiveTabId, singleBounds) => ipcRenderer.invoke("multiView:setMode", mode, targetActiveTabId, singleBounds),
  multiViewGetMode: () => ipcRenderer.invoke("multiView:getMode"),
  multiViewUpdateBounds: (panes) => ipcRenderer.invoke("multiView:updateBounds", panes),
  multiViewDragStart: () => ipcRenderer.invoke("multiView:dragStart"),
  multiViewDragEnd: (newOrder, panes) => ipcRenderer.invoke("multiView:dragEnd", newOrder, panes),
  multiViewDragCancel: () => ipcRenderer.invoke("multiView:dragCancel"),
  multiViewExpand: (tabId, singleBounds) => ipcRenderer.invoke("multiView:expand", tabId, singleBounds),
  multiViewPrepareExit: () => ipcRenderer.invoke("multiView:prepareExit"),
  multiViewGetVisibleCount: () => ipcRenderer.invoke("multiView:getVisibleCount"),
  onMultiViewModeChanged: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on("multiView:modeChanged", listener);
    return () => {
      ipcRenderer.removeListener("multiView:modeChanged", listener);
    };
  },
  onTabsUpdated: (cb) => ipcRenderer.on("tabs:updated", (_e, tabs) => cb(tabs)),
  onTabsActive: (cb) => ipcRenderer.on("tabs:active", (_e, tab) => cb(tab)),
  groupPreview: (url) => ipcRenderer.invoke("group:preview", url),
  groupFetchFavicon: (hostname) => ipcRenderer.invoke("group:fetchFavicon", hostname),
  getPortableInfo: () => ipcRenderer.invoke("portable:info"),
  openWorkspaceFolder: () => ipcRenderer.invoke("portable:openWorkspace"),
  browserOpen: (account, groupUrl, bounds) => ipcRenderer.invoke("browser:open", account, groupUrl, bounds),
  browserClose: () => ipcRenderer.invoke("browser:close"),
  browserBack: () => ipcRenderer.invoke("browser:back"),
  browserForward: () => ipcRenderer.invoke("browser:forward"),
  browserReload: () => ipcRenderer.invoke("browser:reload"),
  browserZoom: (action) => ipcRenderer.invoke("browser:zoom", action),
  browserStop: () => ipcRenderer.invoke("browser:stop"),
  browserHardReload: () => ipcRenderer.invoke("browser:hardReload"),
  browserGetZoom: () => ipcRenderer.invoke("browser:getZoom"),
  browserFind: (query, forward=true, findNext=false) => ipcRenderer.invoke("browser:find", query, forward, findNext),
  browserStopFind: () => ipcRenderer.invoke("browser:stopFind"),
  browserPrint: () => ipcRenderer.invoke("browser:print"),
  browserShowMenu: (opts) => ipcRenderer.invoke("browser:showMenu", opts),
  toggleFullScreen: (flag) => ipcRenderer.invoke("browser:toggleFullScreen", flag),
  isFullScreen: () => ipcRenderer.invoke("browser:isFullScreen"),
  onBrowserCommand: (cb) => ipcRenderer.on("browser:command", (_e, command) => cb(command)),
  onBrowserZoomChanged: (cb) => ipcRenderer.on("browser:zoom-changed", (_e, state) => cb(state)),
  onBrowserFindResult: (cb) => ipcRenderer.on("browser:find-result", (_e, result) => cb(result)),
  browserNavigate: (url) => ipcRenderer.invoke("browser:navigate", url),
  browserOpenExternal: (url) => ipcRenderer.invoke("browser:openExternal", url),
  browserGetState: () => ipcRenderer.invoke("browser:getState"),
  onBrowserState: (cb) => ipcRenderer.on("browser:state", (_e, s) => cb(s)),
  platformCheckUpdate: (currentVersion) => ipcRenderer.invoke("platform:checkUpdate", currentVersion),
  platformGetUpdateState: () => ipcRenderer.invoke("platform:getUpdateState"),
  platformDownloadUpdate: () => ipcRenderer.invoke("platform:downloadUpdate"),
  platformApplyUpdate: () => ipcRenderer.invoke("platform:applyUpdate"),
  platformCancelUpdate: () => ipcRenderer.invoke("platform:cancelUpdate"),
  onUpdateState: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on("update:state", listener);
    return () => {
      ipcRenderer.removeListener("update:state", listener);
    };
  },
  platformVerifyLicense: (licenseKey) => ipcRenderer.invoke("platform:verifyLicense", licenseKey),
  platformActivateLicense: (licenseKey, deviceName) => ipcRenderer.invoke("platform:activateLicense", licenseKey, deviceName),
  platformDeactivateDevice: () => ipcRenderer.invoke("platform:deactivateDevice"),
  platformGetCachedEntitlement: () => ipcRenderer.invoke("platform:getCachedEntitlement"),
  platformFetchLicenseMe: () => ipcRenderer.invoke("platform:fetchLicenseMe"),
  platformFetchMyLicenses: () => ipcRenderer.invoke("platform:fetchMyLicenses"),
  platformOpenAccountPortal: () => ipcRenderer.invoke("platform:openAccountPortal"),
  // Presets (Phase 8.5)
  presetList: () => ipcRenderer.invoke("preset:list"),
  presetGet: (id) => ipcRenderer.invoke("preset:get", id),
  presetCreate: (name, items, color) => ipcRenderer.invoke("preset:create", name, items, color),
  presetUpdate: (id, patch) => ipcRenderer.invoke("preset:update", id, patch),
  presetDelete: (id) => ipcRenderer.invoke("preset:delete", id),
  presetAddItems: (presetId, items) => ipcRenderer.invoke("preset:addItems", presetId, items),
  presetRemoveItem: (presetId, accountId) => ipcRenderer.invoke("preset:removeItem", presetId, accountId),
  presetOpen: (presetId, bounds) => ipcRenderer.invoke("preset:open", presetId, bounds),
  // Bulk Operations (Phase 8.5)
  bulkDeleteAccounts: (accountIds) => ipcRenderer.invoke("bulk:deleteAccounts", accountIds),
  bulkArchiveAccounts: (accountIds) => ipcRenderer.invoke("bulk:archiveAccounts", accountIds),
  bulkDeleteGroups: (groupIds) => ipcRenderer.invoke("bulk:deleteGroups", groupIds),
  bulkArchiveGroups: (groupIds) => ipcRenderer.invoke("bulk:archiveGroups", groupIds),
  bulkClearSessions: (accountIds) => ipcRenderer.invoke("bulk:clearSessions", accountIds),
  bulkDeleteProfiles: (profileIds) => ipcRenderer.invoke("bulk:deleteProfiles", profileIds),
  // Extensions (Phase 12.2, restored for v1.4.0)
  extensionsList: () => ipcRenderer.invoke("extensions:list"),
  extensionsInspectFolder: (folderPath) => ipcRenderer.invoke("extensions:inspectFolder", folderPath),
  extensionsConfirmInstall: (stagingId, globalConfirmed) => ipcRenderer.invoke("extensions:confirmInstall", stagingId, globalConfirmed),
  extensionsToggleEnable: (installId, enabled) => ipcRenderer.invoke("extensions:toggleEnable", installId, enabled),
  extensionsRemove: (installId) => ipcRenderer.invoke("extensions:remove", installId),
  extensionsUpdateManual: (installId, folderPath, allowDowngrade) => ipcRenderer.invoke("extensions:updateManual", installId, folderPath, allowDowngrade),
  extensionsOpenPopup: (installId, anchorBounds) => ipcRenderer.invoke("extensions:openPopup", installId, anchorBounds),
  extensionsClosePopup: () => ipcRenderer.invoke("extensions:closePopup"),
  extensionsSelectFolder: () => ipcRenderer.invoke("extensions:selectFolder"),
  // Proxy & VPN
  proxyGetCountries: () => ipcRenderer.invoke("proxy:getCountries"),
  proxyTestCountry: (countryCode) => ipcRenderer.invoke("proxy:testCountry", countryCode),
  proxyGetCurrentIp: (profileId) => ipcRenderer.invoke("proxy:getCurrentIp", profileId),
  // Feedback & In-App Rating (Phase 15)
  feedbackSubmit: (payload) => ipcRenderer.invoke("feedback:submit", payload),
  // Bug Reporter (Phase J) — minimal surface: preview, submit, sanitized error forward
  bugGetDiagnostics: () => ipcRenderer.invoke("bug:getDiagnostics"),
  bugSubmitReport: (fields) => ipcRenderer.invoke("bug:submitReport", fields),
  bugRecordError: (evt) => ipcRenderer.invoke("bug:recordError", evt),
  // Creative Studio & Shell IPC Bridge
  openPath: (p) => ipcRenderer.invoke("shell:openPath", p),
  showItemInFolder: (p) => ipcRenderer.invoke("shell:showItemInFolder", p),
  studioRenderMaster: (payload) => ipcRenderer.invoke("studio:renderMaster", payload),
  studioCheckFlowStatus: (accountId) => ipcRenderer.invoke("studio:flow:checkStatus", accountId),
  studioCheckFlowCanvasReady: (accountId) => ipcRenderer.invoke("studio:flow:canvasReady", accountId),
  studioCheckFlowReadiness: (accountId) => ipcRenderer.invoke("studio:flow:checkReadiness", accountId),
  studioGetFlowWebviewHealth: (accountId) => ipcRenderer.invoke("studio:flow:getWebviewHealth", accountId),
  studioGetGoogleIdentity: (accountId) => ipcRenderer.invoke("studio:flow:getGoogleIdentity", accountId),
  studioListTtsVoices: () => ipcRenderer.invoke("studio:tts:listVoices"),
  studioGetElevenLabsStatus: () => ipcRenderer.invoke("studio:tts:elevenlabs:status"),
  studioSaveElevenLabsKey: (key) => ipcRenderer.invoke("studio:tts:elevenlabs:saveKey", key),
  studioClearElevenLabsKey: () => ipcRenderer.invoke("studio:tts:elevenlabs:clearKey"),
  studioListElevenLabsVoices: () => ipcRenderer.invoke("studio:tts:elevenlabs:listVoices"),
  studioGetCartesiaStatus: () => ipcRenderer.invoke("studio:tts:cartesia:status"),
  studioSaveCartesiaKey: (key) => ipcRenderer.invoke("studio:tts:cartesia:saveKey", key),
  studioClearCartesiaKey: () => ipcRenderer.invoke("studio:tts:cartesia:clearKey"),
  studioListCartesiaVoices: () => ipcRenderer.invoke("studio:tts:cartesia:listVoices"),
  studioGetMusicSession: (accountId) => ipcRenderer.invoke("studio:music:session", accountId),
  studioAutoLoginMusic: (accountId) => ipcRenderer.invoke("studio:music:autoLogin", accountId),
  studioRegisterFlowWebview: (payload) => ipcRenderer.invoke("studio:flow:registerWebview", payload),
  studioUnregisterFlowWebview: (payload) => ipcRenderer.invoke("studio:flow:unregisterWebview", payload),
  studioSubmitFlowGeneration: (payload) => ipcRenderer.invoke("studio:flow:submit", payload),
  studioGetQuotaStatus: () => ipcRenderer.invoke("studio:quota:status"),
  studioStreakTouch: () => ipcRenderer.invoke("studio:streak:touch"),
  studioListFlowJobs: (projectId) => ipcRenderer.invoke("studio:flow:listJobs", projectId),
  studioGetFlowJob: (jobId) => ipcRenderer.invoke("studio:flow:getJob", jobId),
  studioCancelFlowJob: (jobId) => ipcRenderer.invoke("studio:flow:cancelJob", jobId),
  studioRetryFlowDownload: (jobId) => ipcRenderer.invoke("studio:flow:retryDownload", jobId),
  onStudioFlowJobUpdated: (callback) => {
    const handler = (_e, job) => callback(job);
    ipcRenderer.on("studio:flowJobUpdated", handler);
    return () => ipcRenderer.removeListener("studio:flowJobUpdated", handler);
  },
  onStudioFlowFileDownloaded: (callback) => {
    const handler = (_e, data) => callback(data);
    ipcRenderer.on("studio:flowFileDownloaded", handler);
    return () => ipcRenderer.removeListener("studio:flowFileDownloaded", handler);
  },
  // Creative Director agent
  directorSkills: () => ipcRenderer.invoke("studio:director:skills"),
  directorGenerate: (payload) => ipcRenderer.invoke("studio:director:generate", payload),
  // Auto-Pilot End-to-End Pipeline
  studioStartAutoPilot: (payload) => ipcRenderer.invoke("studio:autoPilot:start", payload),
  studioCancelAutoPilot: () => ipcRenderer.invoke("studio:autoPilot:cancel"),
  studioGetAutoPilotSession: () => ipcRenderer.invoke("studio:autoPilot:getSession"),
  studioRebuildMusicCues: (projectId, accountId) =>
    ipcRenderer.invoke("studio:music:rebuild", { projectId, accountId }),
  studioRegenerateMusicCue: (payload) => ipcRenderer.invoke("studio:music:regenerateCue", payload),
  studioStartExecution: (payload) => ipcRenderer.invoke("studio:execution:start", payload),
  studioPreflightExecution: (payload) => ipcRenderer.invoke("studio:execution:preflight", payload),
  studioCancelExecution: (executionId) => ipcRenderer.invoke("studio:execution:cancel", executionId),
  studioRetryExecution: (executionId) => ipcRenderer.invoke("studio:execution:retry", executionId),
  studioGetExecution: (executionId) => ipcRenderer.invoke("studio:execution:get", executionId),
  studioListExecutions: (projectId, limit) => ipcRenderer.invoke("studio:execution:list", projectId, limit),
  studioGetActiveExecution: (projectId) => ipcRenderer.invoke("studio:execution:active", projectId),
  onStudioExecutionEvent: (callback) => {
    const handler = (_event, data) => callback(data);
    ipcRenderer.on("studio:execution:event", handler);
    return () => ipcRenderer.removeListener("studio:execution:event", handler);
  },
  onStudioAutoPilotProgress: (callback) => {
    const handler = (_e, data) => callback(data);
    ipcRenderer.on("studio:autoPilotProgress", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotProgress", handler);
  },
  onStudioAutoPilotCompleted: (callback) => {
    const handler = (_e, data) => callback(data);
    ipcRenderer.on("studio:autoPilotCompleted", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotCompleted", handler);
  },
  onStudioAutoPilotError: (callback) => {
    const handler = (_e, err) => callback(err);
    ipcRenderer.on("studio:autoPilotError", handler);
    return () => ipcRenderer.removeListener("studio:autoPilotError", handler);
  },

  // Studio Projects API
  studioListProjects: () => ipcRenderer.invoke("studio:projects:list"),
  studioGetProject: (id) => ipcRenderer.invoke("studio:projects:get", id),
  studioSaveProject: (project) => ipcRenderer.invoke("studio:projects:save", project),
  studioDeleteProject: (id) => ipcRenderer.invoke("studio:projects:delete", id),

  // Studio Assets API
  studioListAssets: (projectId) => ipcRenderer.invoke("studio:assets:list", projectId),
  studioGetAsset: (id) => ipcRenderer.invoke("studio:assets:get", id),
  studioDeleteAsset: (payload) => ipcRenderer.invoke("studio:assets:delete", payload),
  studioRegisterAsset: (payload) => ipcRenderer.invoke("studio:assets:register", payload),
  studioImportMedia: (kind) => ipcRenderer.invoke("studio:media:import", kind),
  studioCheckMedia: (paths) => ipcRenderer.invoke("studio:media:stat", paths),
  studioBuildProxy: (path) => ipcRenderer.invoke("studio:media:proxy", path),
  studioDetectBgm: (path) => ipcRenderer.invoke("studio:media:detectBgm", path),
  studioPruneJobs: (olderThanDays) => ipcRenderer.invoke("studio:jobs:prune", olderThanDays),
  studioAssignAssetToShot: (payload) => ipcRenderer.invoke("studio:assets:assignToShot", payload),
  purgeLoggedOutAccounts: () => ipcRenderer.invoke("accounts:purgeLoggedOut"),

  // Studio Baseline API
  studioGetFlowBaseline: (jobId) => ipcRenderer.invoke("studio:flow:getBaseline", jobId),

  // Studio Recovery API (Phase 15C & 15C.1)
  studioSetActiveAuthContext: (ctx) => ipcRenderer.invoke("studio:auth:setActiveContext", ctx),
  studioGetActiveAuthContext: () => ipcRenderer.invoke("studio:auth:getActiveContext"),
  studioClearActiveAuthContext: () => ipcRenderer.invoke("studio:auth:clearActiveContext"),
  studioListRecoveryJobs: () => ipcRenderer.invoke("studio:jobs:listRecovery"),
  studioGetJob: (jobId) => ipcRenderer.invoke("studio:jobs:get", jobId),
  studioResumeJob: (jobId) => ipcRenderer.invoke("studio:jobs:resume", jobId),
  studioRetryJob: (jobId) => ipcRenderer.invoke("studio:jobs:retry", jobId),
  studioVerifyJob: (jobId) => ipcRenderer.invoke("studio:jobs:verify", jobId),
  studioCancelJob: (jobId) => ipcRenderer.invoke("studio:jobs:cancel", jobId),
  studioDismissJob: (jobId) => ipcRenderer.invoke("studio:jobs:dismiss", jobId),
  studioGetJobCheckpoints: (jobId) => ipcRenderer.invoke("studio:jobs:getCheckpoints", jobId),
  studioGetJobEvents: (jobId) => ipcRenderer.invoke("studio:jobs:getEvents", jobId),
  studioGetCorruptionReport: () => ipcRenderer.invoke("studio:jobs:getCorruptionReport"),

  // Generic invoke bridge
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
});
