import React from "react";
import {Panel} from "./Panel";
export type TimelineClip={id:string;name:string;kind:"video"|"audio"|"text"|"sfx";selected?:boolean;width?:string};
export type TimelineTrack={id:string;name:string;kind:string;clips:TimelineClip[]};
export function Timeline({tracks, onClipSelect}: {
  tracks:TimelineTrack[]; onClipSelect?:(clip:TimelineClip)=>void;
}) {
  const cls=(kind:string)=>kind==="audio"?"cs-clip--audio":kind==="text"||kind==="sfx"?"cs-clip--text":"";
  return <Panel title="Timeline" actions={<div style={{display:"flex",gap:6}}><button className="cs-button">Snap</button><button className="cs-button">Ripple Edit</button><button className="cs-button">−</button><button className="cs-button">＋</button></div>}>
    <div className="cs-timeline">
      <div style={{padding:"8px 12px",color:"#A6B0C0",fontSize:11,background:"#111722"}}>00:00　　00:02　　00:04　　00:06　　00:08　　00:10　　00:12　　00:14</div>
      {tracks.map(track=><div className="cs-track" key={track.id}>
        <div className="cs-track__label"><span>{track.name}</span></div>
        <div className="cs-track__content">
          {track.clips.map(clip=><button key={clip.id} onClick={()=>onClipSelect?.(clip)}
            className={`cs-clip ${cls(clip.kind)} ${clip.selected?"cs-clip--selected":""}`}
            style={{width:clip.width || "180px",flex:"0 0 auto",cursor:"pointer"}}>
            <span className="cs-clip__name">{clip.name}</span>
            {clip.kind==="audio" && <span className="cs-waveform" aria-hidden="true"/>}
          </button>)}
        </div>
      </div>)}
    </div>
  </Panel>;
}
