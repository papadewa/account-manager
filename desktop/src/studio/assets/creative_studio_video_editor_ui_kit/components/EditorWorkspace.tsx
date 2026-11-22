import React from "react";
import {MediaLibrary,MediaAsset} from "./MediaLibrary";
import {PreviewMonitor} from "./PreviewMonitor";
import {Inspector} from "./Inspector";
import {Timeline,TimelineTrack,TimelineClip} from "./Timeline";
export function EditorWorkspace({assets,tracks,selectedName,onImport,onSelectMedia,onClipSelect,onRegenerate,onReplace}:{
  assets:MediaAsset[]; tracks:TimelineTrack[]; selectedName?:string;
  onImport?:()=>void; onSelectMedia?:(a:MediaAsset)=>void; onClipSelect?:(c:TimelineClip)=>void;
  onRegenerate?:()=>void; onReplace?:()=>void;
}) {
  return <main className="cs-editor" style={{display:"grid",gridTemplateRows:"minmax(360px,1fr) minmax(220px,38vh)",gap:10,padding:10}}>
    <section style={{display:"grid",gridTemplateColumns:"minmax(220px, .95fr) minmax(360px,1.45fr) minmax(270px,1fr)",gap:10,minHeight:0}}>
      <MediaLibrary assets={assets} onImport={onImport} onSelect={onSelectMedia}/>
      <PreviewMonitor/>
      <Inspector selectedName={selectedName} onRegenerate={onRegenerate} onReplace={onReplace}/>
    </section>
    <Timeline tracks={tracks} onClipSelect={onClipSelect}/>
  </main>;
}
