import React from "react";
import {Panel} from "./Panel";
export function PreviewMonitor({src, aspectRatio="9 / 16", timecode="00:00.0", duration="00:00.0", onPlay}: {
  src?:string; aspectRatio?:string; timecode?:string; duration?:string; onPlay?:()=>void;
}) {
  return <Panel title="Preview Monitor" actions={<span className="cs-chip">{aspectRatio==="9 / 16"?"9:16 Portrait":"Preview"}</span>}>
    <div style={{background:"#080B11",minHeight:300,display:"grid",placeItems:"center",padding:16}}>
      <div style={{aspectRatio, height:"min(48vh,440px)",maxWidth:"100%",background:"#111722",border:"1px solid #333C4D",borderRadius:6,overflow:"hidden",display:"grid",placeItems:"center"}}>
        {src ? <video src={src} controls={false} style={{width:"100%",height:"100%",objectFit:"contain"}}/> :
          <span className="cs-muted">Tidak ada klip pada posisi ini</span>}
      </div>
    </div>
    <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:12}}>
      <span className="cs-caption">{timecode} / {duration}</span>
      <button className="cs-button cs-button--primary" onClick={onPlay} aria-label="Play preview">▶</button>
      <span className="cs-caption">Fit · 100%</span>
    </div>
  </Panel>;
}
