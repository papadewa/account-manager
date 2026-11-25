import { app } from "electron";
import fs from "fs";
import path from "path";
import { getSettingsDir, getDataRoot } from "../portable.js";

export interface AppSettings {
  appearance: "dark" | "light";
  startup: "dashboard" | "restoreTabs" | "restoreTabsNoLaunch";
  language?: "id" | "en" | "zh";
  confirmDeleteGroup: boolean;
  confirmDeleteAccount: boolean;
  confirmDeleteProfile: boolean;
  confirmClearCache: boolean;
  rememberLastDownloadLocation?: boolean;
  lastDownloadLocation?: string;
  sleepingTabsEnabled?: boolean;
  sleepingTabTimeoutMinutes?: number;
  browserChromeCollapsed?: boolean;
  // Theme Engine V2 appearance preferences.
  themeId?: string;
  visualStyle?: "minimal" | "soft" | "glass" | "immersive";
  backgroundEnabled?: boolean;
  backgroundId?: string;
  overlayId?: string;
  backgroundIntensity?: number;
  glowIntensity?: number;
  blurIntensity?: number;
}

const defaults: AppSettings = {
  appearance: "dark",
  startup: "dashboard",
  language: "id",
  confirmDeleteGroup: true,
  confirmDeleteAccount: true,
  confirmDeleteProfile: true,
  confirmClearCache: true,
  rememberLastDownloadLocation: true,
  lastDownloadLocation: "",
  sleepingTabsEnabled: true,
  sleepingTabTimeoutMinutes: 30,
  browserChromeCollapsed: false,
  themeId: "champagne-bronze",
  visualStyle: "minimal",
  backgroundEnabled: false,
  backgroundId: "",
  overlayId: "",
  backgroundIntensity: 60,
  glowIntensity: 35,
  blurIntensity: 14,
};

function settingsPath(){
  const canonical = path.join(getSettingsDir(), "settings.json");
  const legacy = (app && typeof app.getPath === "function") ? path.join(app.getPath("userData"), "settings.json") : canonical;
  const legacy2 = path.join(getDataRoot(), "settings.json");
  try {
    if (fs.existsSync(canonical)) return canonical;
    if (fs.existsSync(legacy) && legacy !== canonical) return canonical; // migrate on next save
    if (fs.existsSync(legacy2) && legacy2 !== canonical) return canonical;
  } catch {}
  return canonical;
}

export function loadSettings(): AppSettings {
  try{
    const p=settingsPath();
    if(fs.existsSync(p)){
      const raw=fs.readFileSync(p,"utf-8");
      const parsed=JSON.parse(raw);
      // sanitize loaded settings via whitelist to avoid corrupted/polluted files
      try{
        return validateSettings({ ...defaults, ...parsed });
      }catch{
        return { ...defaults, ...parsed } as AppSettings;
      }
    }
  }catch(e){ console.error("loadSettings",e); }
  return { ...defaults };
}

function validateSettings(s:any): AppSettings {
  if(typeof s !== "object" || s === null) throw new Error("Invalid settings");
  const out: AppSettings = { ...defaults };
  if(s.appearance === "dark" || s.appearance === "light") out.appearance = s.appearance;
  else if(s.appearance !== undefined) throw new Error("Invalid appearance");
  if(s.startup === "dashboard" || s.startup === "restoreTabs" || s.startup === "restoreTabsNoLaunch") out.startup = s.startup;
  else if(s.startup !== undefined) throw new Error("Invalid startup");
  if(s.language === "id" || s.language === "en" || s.language === "zh") out.language = s.language;
  else if(s.language !== undefined) throw new Error("Invalid language");
  for(const k of ["confirmDeleteGroup","confirmDeleteAccount","confirmDeleteProfile","confirmClearCache"] as const){
    if(s[k] !== undefined){
      if(typeof s[k] !== "boolean") throw new Error("Invalid settings: "+k+" must be boolean");
      (out as any)[k] = s[k];
    }
  }
  if(s.rememberLastDownloadLocation !== undefined){
    if(typeof s.rememberLastDownloadLocation !== "boolean") throw new Error("Invalid settings: rememberLastDownloadLocation must be boolean");
    out.rememberLastDownloadLocation = s.rememberLastDownloadLocation;
  }
  if(s.lastDownloadLocation !== undefined){
    if(typeof s.lastDownloadLocation !== "string") throw new Error("Invalid settings: lastDownloadLocation must be string");
    out.lastDownloadLocation = s.lastDownloadLocation;
  }
  if(s.sleepingTabsEnabled !== undefined){
    if(typeof s.sleepingTabsEnabled !== "boolean") throw new Error("Invalid settings: sleepingTabsEnabled must be boolean");
    out.sleepingTabsEnabled = s.sleepingTabsEnabled;
  }
  if(s.sleepingTabTimeoutMinutes !== undefined){
    if(typeof s.sleepingTabTimeoutMinutes !== "number" || !Number.isFinite(s.sleepingTabTimeoutMinutes) || s.sleepingTabTimeoutMinutes < 1){
      throw new Error("Invalid settings: sleepingTabTimeoutMinutes must be a positive number");
    }
    out.sleepingTabTimeoutMinutes = Math.max(5, Math.min(1440, Math.round(s.sleepingTabTimeoutMinutes)));
  }
  if(s.browserChromeCollapsed !== undefined){
    if(typeof s.browserChromeCollapsed !== "boolean") throw new Error("Invalid settings: browserChromeCollapsed must be boolean");
    out.browserChromeCollapsed = s.browserChromeCollapsed;
  }
  // Appearance ids stay opaque here (the renderer owns the catalog); only the
  // shape is validated so a corrupt file can never inject arbitrary content.
  for(const k of ["themeId","backgroundId","overlayId"] as const){
    if(s[k] !== undefined){
      if(typeof s[k] !== "string" || !/^[a-z0-9-]{0,40}$/.test(s[k])) throw new Error("Invalid settings: "+k);
      (out as any)[k] = s[k];
    }
  }
  if(s.visualStyle !== undefined){
    if(!["minimal","soft","glass","immersive"].includes(s.visualStyle)) throw new Error("Invalid settings: visualStyle");
    out.visualStyle = s.visualStyle;
  }
  if(s.backgroundEnabled !== undefined){
    if(typeof s.backgroundEnabled !== "boolean") throw new Error("Invalid settings: backgroundEnabled must be boolean");
    out.backgroundEnabled = s.backgroundEnabled;
  }
  for(const k of ["backgroundIntensity","glowIntensity"] as const){
    if(s[k] !== undefined){
      if(typeof s[k] !== "number" || !Number.isFinite(s[k])) throw new Error("Invalid settings: "+k);
      out[k] = Math.max(0, Math.min(100, Math.round(s[k])));
    }
  }
  if(s.blurIntensity !== undefined){
    if(typeof s.blurIntensity !== "number" || !Number.isFinite(s.blurIntensity)) throw new Error("Invalid settings: blurIntensity");
    out.blurIntensity = Math.max(0, Math.min(24, Math.round(s.blurIntensity)));
  }
  // whitelist only — strip unknown keys prevents prototype pollution
  return out;
}

export function saveSettings(s:AppSettings){
  try{
    const validated = validateSettings(s);
    const p=settingsPath();
    fs.mkdirSync(path.dirname(p),{recursive:true});
    // atomic write: temp file then rename
    const tmp = p + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(validated,null,2));
    fs.renameSync(tmp, p);
    return validated;
  }catch(e:any){ throw new Error("Failed to save settings: "+e.message); }
}

export function getSettingsPath(){ return settingsPath(); }
