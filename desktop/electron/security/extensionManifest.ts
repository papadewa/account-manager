import fs from "fs";
import path from "path";

/**
 * Technical guardrail constants for extension folder import.
 * Configurable safeguards, not rigid business limits.
 */
export const DEFAULT_MAX_EXTENSION_FILE_COUNT = 1000;
export const DEFAULT_MAX_EXTENSION_TOTAL_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_MAX_SINGLE_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB
export const DEFAULT_MAX_PATH_DEPTH = 15;

export type CompatibilityStatus = "COMPATIBLE" | "PARTIAL" | "UNSUPPORTED";

export interface ExtensionActionMetadata {
  title?: string;
  defaultPopup?: string;
  icon?: string;
}

export interface ExtensionManifestValidationResult {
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
  action: ExtensionActionMetadata | null;
  backgroundType: "mv2_page" | "mv2_scripts" | "mv3_service_worker" | "none";
  compatibilityStatus: CompatibilityStatus;
  compatibilityWarnings: string[];
  rejectionReason?: string;
}

/**
 * Recognized sensitive permissions requiring prominent user disclosure.
 */
const HIGH_RISK_PERMISSIONS = new Set([
  "<all_urls>",
  "*://*/*",
  "http://*/*",
  "https://*/*",
  "webRequest",
  "webRequestBlocking",
  "tabs",
  "scripting",
  "cookies",
  "management",
  "nativeMessaging",
  "privacy",
  "proxy",
  "debugger",
  "declarativeNetRequest",
  "declarativeNetRequestFeedback",
  "declarativeWebRequest",
]);

/**
 * Validates manifest.json contents from an unpacked extension directory.
 */
export function validateExtensionManifest(
  manifestRaw: any,
  extensionRootPath?: string
): ExtensionManifestValidationResult {
  const warnings: string[] = [];

  if (!manifestRaw || typeof manifestRaw !== "object" || Array.isArray(manifestRaw)) {
    return {
      valid: false,
      name: "Unknown",
      version: "0.0.0",
      manifestVersion: 2,
      description: "",
      hasStableKey: false,
      idStabilityRisk: true,
      permissions: [],
      hostPermissions: [],
      contentScriptSites: [],
      allFrames: false,
      highRiskPermissions: [],
      action: null,
      backgroundType: "none",
      compatibilityStatus: "UNSUPPORTED",
      compatibilityWarnings: ["Manifest JSON is malformed or not an object."],
      rejectionReason: "Manifest JSON is malformed or not an object.",
    };
  }

  const manifestVersion = manifestRaw.manifest_version;
  if (manifestVersion !== 2 && manifestVersion !== 3) {
    return {
      valid: false,
      name: String(manifestRaw.name || "Unknown"),
      version: String(manifestRaw.version || "0.0.0"),
      manifestVersion: 2,
      description: "",
      hasStableKey: false,
      idStabilityRisk: true,
      permissions: [],
      hostPermissions: [],
      contentScriptSites: [],
      allFrames: false,
      highRiskPermissions: [],
      action: null,
      backgroundType: "none",
      compatibilityStatus: "UNSUPPORTED",
      compatibilityWarnings: [`Unsupported manifest_version: ${manifestVersion}. Only Manifest V2 and V3 are recognized.`],
      rejectionReason: `Unsupported manifest_version: ${manifestVersion}. Only Manifest V2 and V3 are recognized.`,
    };
  }

  const name = String(manifestRaw.name || "").trim();
  if (!name) {
    return {
      valid: false,
      name: "Unnamed Extension",
      version: String(manifestRaw.version || "0.0.0"),
      manifestVersion,
      description: "",
      hasStableKey: false,
      idStabilityRisk: true,
      permissions: [],
      hostPermissions: [],
      contentScriptSites: [],
      allFrames: false,
      highRiskPermissions: [],
      action: null,
      backgroundType: "none",
      compatibilityStatus: "UNSUPPORTED",
      compatibilityWarnings: ["Manifest is missing required 'name' field."],
      rejectionReason: "Manifest is missing required 'name' field.",
    };
  }

  const version = String(manifestRaw.version || "").trim();
  if (!version) {
    return {
      valid: false,
      name,
      version: "0.0.0",
      manifestVersion,
      description: "",
      hasStableKey: false,
      idStabilityRisk: true,
      permissions: [],
      hostPermissions: [],
      contentScriptSites: [],
      allFrames: false,
      highRiskPermissions: [],
      action: null,
      backgroundType: "none",
      compatibilityStatus: "UNSUPPORTED",
      compatibilityWarnings: ["Manifest is missing required 'version' field."],
      rejectionReason: "Manifest is missing required 'version' field.",
    };
  }

  const description = String(manifestRaw.description || "").trim();
  const hasStableKey = Boolean(manifestRaw.key && typeof manifestRaw.key === "string");
  const idStabilityRisk = !hasStableKey;
  if (idStabilityRisk) {
    warnings.push("Manifest does not contain a stable 'key'. Extension identity is derived from install path; stored data may orphan if the extension is relocated.");
  }

  // Parse permissions and host permissions
  const rawPermissions: string[] = Array.isArray(manifestRaw.permissions) ? manifestRaw.permissions.map(String) : [];
  const rawHostPermissions: string[] = Array.isArray(manifestRaw.host_permissions) ? manifestRaw.host_permissions.map(String) : [];

  const permissions: string[] = [];
  const hostPermissions: string[] = [...rawHostPermissions];

  for (const p of rawPermissions) {
    if (p.includes("://") || p === "<all_urls>") {
      if (!hostPermissions.includes(p)) hostPermissions.push(p);
    } else {
      permissions.push(p);
    }
  }

  // Content script sites and all_frames
  const contentScriptSites: string[] = [];
  let allFrames = false;
  if (Array.isArray(manifestRaw.content_scripts)) {
    for (const cs of manifestRaw.content_scripts) {
      if (Array.isArray(cs.matches)) {
        for (const m of cs.matches) {
          if (!contentScriptSites.includes(m)) contentScriptSites.push(m);
        }
      }
      if (cs.all_frames) allFrames = true;
    }
  }

  // High risk permissions
  const highRiskPermissions: string[] = [];
  const allPermsToCheck = [...permissions, ...hostPermissions, ...contentScriptSites];
  for (const item of allPermsToCheck) {
    for (const hr of HIGH_RISK_PERMISSIONS) {
      if (item.toLowerCase() === hr.toLowerCase() || item.toLowerCase().includes(hr.toLowerCase())) {
        if (!highRiskPermissions.includes(item)) highRiskPermissions.push(item);
      }
    }
  }

  // Background declarations
  let backgroundType: "mv2_page" | "mv2_scripts" | "mv3_service_worker" | "none" = "none";
  if (manifestRaw.background && typeof manifestRaw.background === "object") {
    if (manifestRaw.background.service_worker) {
      backgroundType = "mv3_service_worker";
    } else if (manifestRaw.background.page) {
      backgroundType = "mv2_page";
    } else if (Array.isArray(manifestRaw.background.scripts)) {
      backgroundType = "mv2_scripts";
    }
  }

  // Action / Browser action metadata
  let action: ExtensionActionMetadata | null = null;
  const actionRaw = manifestRaw.action || manifestRaw.browser_action;
  if (actionRaw && typeof actionRaw === "object") {
    action = {};
    if (actionRaw.default_title) action.title = String(actionRaw.default_title);
    if (actionRaw.default_popup) action.defaultPopup = String(actionRaw.default_popup).replace(/^\/+/, "");
    if (actionRaw.default_icon) {
      if (typeof actionRaw.default_icon === "string") {
        action.icon = actionRaw.default_icon.replace(/^\/+/, "");
      } else if (typeof actionRaw.default_icon === "object") {
        const sizes = Object.keys(actionRaw.default_icon).map(Number).sort((a, b) => b - a);
        if (sizes.length > 0) {
          action.icon = String(actionRaw.default_icon[sizes[0]]).replace(/^\/+/, "");
        }
      }
    }
  }

  // Validate referenced files if root path is provided
  if (extensionRootPath && fs.existsSync(extensionRootPath)) {
    const checkFile = (relPath: string, label: string) => {
      const normalized = path.normalize(relPath).replace(/^[\\\/]+/, "");
      if (normalized.startsWith("..") || path.isAbsolute(normalized)) {
        warnings.push(`Path escape attempt detected in ${label}: "${relPath}"`);
        return false;
      }
      const full = path.join(extensionRootPath, normalized);
      if (!fs.existsSync(full)) {
        warnings.push(`Referenced ${label} not found on disk: "${relPath}"`);
        return false;
      }
      return true;
    };

    if (action?.defaultPopup) {
      checkFile(action.defaultPopup, "action popup");
    }

    if (Array.isArray(manifestRaw.content_scripts)) {
      for (const cs of manifestRaw.content_scripts) {
        if (Array.isArray(cs.js)) {
          for (const js of cs.js) checkFile(js, "content script JS");
        }
        if (Array.isArray(cs.css)) {
          for (const css of cs.css) checkFile(css, "content script CSS");
        }
      }
    }

    if (manifestRaw.background) {
      if (manifestRaw.background.page) checkFile(manifestRaw.background.page, "background page");
      if (Array.isArray(manifestRaw.background.scripts)) {
        for (const s of manifestRaw.background.scripts) checkFile(s, "background script");
      }
      if (manifestRaw.background.service_worker) {
        checkFile(manifestRaw.background.service_worker, "background service worker");
      }
    }
  }

  // Compatibility classification
  let compatibilityStatus: CompatibilityStatus = "COMPATIBLE";

  if (manifestVersion === 3) {
    compatibilityStatus = "PARTIAL";
    if (backgroundType === "mv3_service_worker") {
      warnings.push("Manifest V3 background service worker runs under partial compatibility in Electron. Content scripts, action popups, and options pages are supported.");
    } else {
      // Foreground / content-script only MV3 is partially supported
      warnings.push("Manifest V3 extension runs with partial support (foreground and content scripts only).");
    }
  } else if (manifestVersion === 2) {
    // MV2 is supported where required APIs exist
    compatibilityStatus = "COMPATIBLE";
  }

  return {
    valid: true,
    name,
    version,
    manifestVersion,
    description,
    hasStableKey,
    idStabilityRisk,
    permissions,
    hostPermissions,
    contentScriptSites,
    allFrames,
    highRiskPermissions,
    action,
    backgroundType,
    compatibilityStatus,
    compatibilityWarnings: warnings,
  };
}
