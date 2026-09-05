export function uid(){ return Math.random().toString(36).slice(2,10)+Date.now().toString(36); }
export function groupColor(name:string){
  let h=0; for(let i=0;i<name.length;i++) h=(h*31+name.charCodeAt(i))%360;
  return `hsl(${h} 70% 55%)`;
}
export function timeAgo(ts?:number){
  if(!ts) return "Never";
  const d=Date.now()-ts;
  const s=Math.floor(d/1000);
  if(s<60) return "just now";
  const m=Math.floor(s/60); if(m<60) return m+"m ago";
  const hr=Math.floor(m/60); if(hr<24) return hr+"h ago";
  const days=Math.floor(hr/24); return days+"d ago";
}
export function isElectron(){ return typeof window!=="undefined" && !!(window as any).api; }
