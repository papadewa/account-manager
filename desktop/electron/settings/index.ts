import { app } from "electron";
import fs from "fs";
import path from "path";
import { getSettingsDir, getDataRoot } from "../portable.js";

export interface AppSettings {
  appearance: "dark" | "system";
  startup: "dashboard" | "restoreTabs" | "restoreTabsNoLaunch";
  language?: "id" | "en" | "zh";
  confirmDeleteGroup: boolean;
  confirmDeleteAccount: boolean;
  confirmDeleteProfile: boolean;
  confirmClearCache: boolean;
  rememberLastDownloadLocation?: boolean;
  lastDownloadLocation?: string;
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
};

function settingsPath(){
  const canonical = path.join(getSettingsDir(), "settings.json");
  const legacy = path.join(app.getPath("userData"), "settings.json");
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
  if(s.appearance === "dark" || s.appearance === "system") out.appearance = s.appearance;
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
