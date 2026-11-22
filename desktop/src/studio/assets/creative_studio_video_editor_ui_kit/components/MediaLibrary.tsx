import React from "react";
import {Panel} from "./Panel";
export type MediaAsset = {id:string; name:string; type:"video"|"image"|"audio"; duration?:string; thumbnail?:string; used?:boolean};
export function MediaLibrary({assets, onImport, onSelect}: {
  assets:MediaAsset[]; onImport?:()=>void; onSelect?:(asset:MediaAsset)=>void;
}) {
  return <Panel title="Media Proyek" actions={<button className="cs-button cs-button--primary" onClick={onImport}>＋ Impor Media</button>}>
    <div style={{padding:12}}>
      <input className="cs-input" placeholder="Cari media..." aria-label="Cari media"/>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(112px,1fr))",gap:10,marginTop:12}}>
        {assets.map(asset=><button key={asset.id} onClick={()=>onSelect?.(asset)}
          style={{textAlign:"left",background:"transparent",border:0,color:"inherit",cursor:"pointer",minWidth:0}}>
          <div style={{aspectRatio:"16/10",borderRadius:8,overflow:"hidden",background:"#252D3A",border:"1px solid #333C4D"}}>
            {asset.thumbnail ? <img src={asset.thumbnail} alt="" style={{width:"100%",height:"100%",objectFit:"cover"}}/> :
              <div style={{height:"100%",display:"grid",placeItems:"center",color:"#A6B0C0"}}>{asset.type.toUpperCase()}</div>}
          </div>
          <div style={{fontSize:11,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",marginTop:5}}>{asset.name}</div>
          <div className="cs-caption">{asset.duration || asset.type}{asset.used ? " • Digunakan" : ""}</div>
        </button>)}
      </div>
    </div>
  </Panel>;
}
