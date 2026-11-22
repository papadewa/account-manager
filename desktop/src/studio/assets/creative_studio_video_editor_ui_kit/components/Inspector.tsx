import React, {useState} from "react";
import {Panel} from "./Panel";
import {Tabs} from "./Tabs";
const tabs=[{id:"clip",label:"Clip"},{id:"transform",label:"Transform"},{id:"effects",label:"Efek"},{id:"audio",label:"Audio"},{id:"transition",label:"Transisi"},{id:"ai",label:"AI Tools"}];
export function Inspector({selectedName, prompt, onRegenerate, onReplace}: {
  selectedName?:string; prompt?:string; onRegenerate?:()=>void; onReplace?:()=>void;
}) {
  const [tab,setTab]=useState("clip");
  return <Panel title="Inspector">
    <Tabs items={tabs} value={tab} onChange={setTab}/>
    <div style={{padding:14}}>
      {tab==="clip" && <>
        <strong>{selectedName || "Belum ada clip dipilih"}</strong>
        <div className="cs-caption" style={{marginTop:5}}>Properti clip · Sumber media · Durasi</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8,marginTop:14}}>
          <label>Mulai<input className="cs-input" defaultValue="00:00.0"/></label>
          <label>Durasi<input className="cs-input" defaultValue="00:05.0"/></label>
        </div>
      </>}
      {tab==="transform" && <div className="cs-muted">Posisi · Skala · Rotasi · Opacity</div>}
      {tab==="effects" && <div className="cs-muted">Efek warna · Blur · Adjustment</div>}
      {tab==="audio" && <div className="cs-muted">Volume · Fade in/out · Ducking</div>}
      {tab==="transition" && <div className="cs-muted">Jenis transisi · Durasi · Arah</div>}
      {tab==="ai" && <>
        <span className="cs-chip cs-chip--ai">AI Generation</span>
        <p className="cs-muted">{prompt || "Prompt footage terpilih akan ditampilkan di sini."}</p>
        <div style={{display:"flex",gap:8,flexWrap:"wrap"}}>
          <button className="cs-button cs-button--outline" onClick={onRegenerate}>↻ Regenerate Shot</button>
          <button className="cs-button cs-button--primary" onClick={onReplace}>⇄ Ganti Footage</button>
        </div>
      </>}
    </div>
  </Panel>;
}
