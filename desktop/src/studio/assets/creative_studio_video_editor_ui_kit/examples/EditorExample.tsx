import React from "react";
import "../styles/video-editor.css";
import {EditorWorkspace} from "../components";

const assets = [
  {id:"m1",name:"shot_01.mp4",type:"video" as const,duration:"00:05.2",used:true},
  {id:"m2",name:"shot_02.mp4",type:"video" as const,duration:"00:08.0"},
  {id:"m3",name:"narasi_v1.wav",type:"audio" as const,duration:"00:28.0"},
];
const tracks = [
  {id:"v2",name:"V2 · Overlay",kind:"video",clips:[{id:"c1",name:"overlay.mp4",kind:"video" as const,width:"220px"}]},
  {id:"v1",name:"V1 · Footage",kind:"video",clips:[
    {id:"c2",name:"shot_01.mp4",kind:"video" as const,width:"190px",selected:true},
    {id:"c3",name:"shot_02.mp4",kind:"video" as const,width:"220px"},
    {id:"c4",name:"shot_03.mp4",kind:"video" as const,width:"180px"}]},
  {id:"t1",name:"T1 · Teks",kind:"text",clips:[{id:"c5",name:"Judul pembuka",kind:"text" as const,width:"320px"}]},
  {id:"a1",name:"A1 · Narasi",kind:"audio",clips:[{id:"c6",name:"narasi_v1.wav",kind:"audio" as const,width:"480px"}]},
  {id:"a2",name:"A2 · Musik",kind:"audio",clips:[{id:"c7",name:"bgm_horror.mp3",kind:"audio" as const,width:"480px"}]},
];
export default function VideoEditorExample(){
  return <EditorWorkspace assets={assets} tracks={tracks} selectedName="shot_01.mp4"
    onImport={()=>console.log("Connect to existing import action")}
    onRegenerate={()=>console.log("Connect to existing Google Flow regeneration")}
    onReplace={()=>console.log("Connect to existing validated replace-media workflow")}
  />;
}
