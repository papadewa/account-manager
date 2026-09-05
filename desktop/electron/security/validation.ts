export function validateGroupName(n:string){ if(!n || !n.trim()) throw new Error("Group name required"); if(n.trim().length>100) throw new Error("Group name too long"); if(/\.\./.test(n) || n.includes("/") || n.includes("\\")) throw new Error("Invalid group name"); }
export function validateUrl(u:string){
  if(!u || !u.trim()) throw new Error("URL required");
  let raw=u.trim().replace(/^(https?:\/\/)+/i, "https://");
  // reject obvious invalid like "not-a-url" without dot and protocol
  if(!raw.includes(".") && !raw.includes("://") && raw!=="localhost"){
    // allow single word only if it already has protocol? still reject
    if(!raw.startsWith("http://") && !raw.startsWith("https://")){
      // require at least one dot for hostname
      throw new Error("Invalid URL: "+u+" (hostname must contain '.' )");
    }
  }
  let url=raw;
  if(!url.startsWith("http://") && !url.startsWith("https://")) url="https://"+url;
  try{
    const p=new URL(url);
    if(!["http:","https:"].includes(p.protocol)) throw new Error("Only http/https");
    if(p.hostname.length<3) throw new Error("Invalid hostname");
    if(!p.hostname.includes(".") && p.hostname!=="localhost") throw new Error("Invalid hostname: must contain '.'");
    if(p.hostname.includes("..")) throw new Error("Invalid hostname");
    return p.toString();
  }catch(e:any){
    if(e.message.includes("Invalid")) throw e;
    throw new Error("Invalid URL: "+u);
  }
}
export function validateAccountName(n:string){ if(!n || !n.trim()) throw new Error("Account name required"); if(n.trim().length>100) throw new Error("Account name too long"); }
export function validateProfileId(pid:string){ if(!pid || !pid.trim()) throw new Error("Profile ID required"); if(!/^[a-zA-Z0-9_\-]{3,64}$/.test(pid.trim())) throw new Error("Profile ID must be 3-64 chars: letters, numbers, _ -"); if(pid.includes("..")||pid.includes("/")||pid.includes("\\")) throw new Error("Invalid Profile ID"); return pid.trim(); }
export function sanitizePath(p:string){ if(p.includes("..")) throw new Error("Path traversal not allowed"); return p; }
