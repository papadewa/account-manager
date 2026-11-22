import React from "react";
export type TabItem = {id:string; label:string; icon?:React.ReactNode};
export function Tabs({items, value, onChange}: {
  items:TabItem[]; value:string; onChange:(id:string)=>void;
}) {
  return <div className="cs-tabs" role="tablist">
    {items.map(item=><button key={item.id} className="cs-tab" role="tab"
      aria-selected={value===item.id} onClick={()=>onChange(item.id)}>
      {item.icon}{item.label}
    </button>)}
  </div>;
}
