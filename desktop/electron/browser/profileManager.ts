import { session } from "electron";
import fs from "fs";
import path from "path";
import { app } from "electron";
import { validateProfileId } from "../security/validation.js";
import { getProfilesDir } from "../portable.js";

function ensureInsideProfileRoot(p:string){
  const root = path.resolve(getProfilesDir());
  const resolved = path.resolve(p);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error("Path traversal blocked: outside profiles directory");
  }
  return resolved;
}

export function partitionFor(profileId:string){ validateProfileId(profileId); return `persist:account_${profileId}`; }
export function profilePathFor(profileId:string){ validateProfileId(profileId); const p=path.join(getProfilesDir(), profileId); return ensureInsideProfileRoot(p); }

export class ProfileManager {
  ensureProfileDir(profileId:string){
    validateProfileId(profileId);
    const dir=profilePathFor(profileId);
    try{ fs.mkdirSync(dir,{recursive:true}); }catch(e:any){ throw new Error("Unable to create browser profile directory: "+e.message); }
    return dir;
  }
  hasProfile(profileId:string){
    validateProfileId(profileId);
    const dir=profilePathFor(profileId);
    return fs.existsSync(dir);
  }
  getSession(profileId:string){
    validateProfileId(profileId);
    const part=partitionFor(profileId);
    return session.fromPartition(part);
  }
  /**
   * Chromium keeps the cookie/localStorage store in memory and only writes it
   * on a flush. A force-quit therefore loses a freshly rotated login cookie
   * (Dola rotates its session cookie while a chat is open), and the next start
   * lands on the provider's logged-out page. Flush explicitly after use and
   * before quitting so a saved login really survives the restart.
   */
  async flushSession(profileId:string){
    validateProfileId(profileId);
    try{
      const ses = session.fromPartition(partitionFor(profileId));
      await ses.cookies.flushStore();
      ses.flushStorageData?.();
      return true;
    }catch{
      return false;
    }
  }
  async clearProfile(profileId:string){
    validateProfileId(profileId);
    const part=partitionFor(profileId);
    const ses=session.fromPartition(part);
    try{
      await ses.clearStorageData({storages:["cookies","localstorage","indexdb","cachestorage","serviceworkers"]});
      await ses.clearCache();
      return true;
    } catch(e:any){
      throw new Error("Failed to clear profile: "+e.message);
    }
  }
  getStatus(profileId:string){
    validateProfileId(profileId);
    const dir=profilePathFor(profileId);
    if(!fs.existsSync(dir)) return "missing_profile";
    // check if locked? try to access
    try{
      fs.accessSync(dir, fs.constants.R_OK|fs.constants.W_OK);
      return "profile_available";
    }catch{
      return "profile_error";
    }
  }
}
export const profileManager = new ProfileManager();
