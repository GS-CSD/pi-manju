import {useEffect,useState} from "react";
import type {VideoStudioBridge} from "../../../videoStudioBridge";

type Props = {
  bridge:VideoStudioBridge;
  projectId:string;
  name:string;
  disabled:boolean;
  load(file:File):void;
};

// Never silently send a deleted script or restore its bindings and connections.
export function ScriptRecovery({bridge,projectId,name,disabled,load}:Props) {
  const [copy,setCopy]=useState<{text:string;date:string}>();
  useEffect(()=>{
    let active=true;
    async function findCopy(){
      if(!bridge.loadNodeHistory || !bridge.getNodeHistoryDetail)return;
      const title=name.replace(/\.(md|markdown|txt)$/i,"").trim().slice(0,100);
      const page=await bridge.loadNodeHistory({projectId,limit:100});
      const entry=page.entries.find(item=>item.projectId===projectId && item.kind==="deleted" && item.title===title);
      if(!active || !entry)return;
      const detail=await bridge.getNodeHistoryDetail({projectId,sequence:entry.sequence});
      if(!active || detail?.projectId!==projectId || detail.kind!=="deleted" || detail.nodeId!==entry.nodeId)return;
      const {node}=(detail.snapshot??{}) as {node?:{id?:string;capabilityId?:string;params?:Record<string,unknown>}};
      const text=node?.params?.prompt;
      if(node?.id===entry.nodeId && node.capabilityId==="script.write" && node.params?.importedFileName===name &&
          typeof text==="string" && text.trim())setCopy({text,date:entry.createdAt});
    }
    void findCopy().catch(()=>{/* A fresh upload remains available. */});
    return ()=>{active=false;};
  },[bridge,projectId,name]);
  if(!copy)return null;
  return <section className="studio-script-recovery" aria-label="可恢复的剧本">
    <strong>{name} · {copy.text.length.toLocaleString()} 字</strong>
    <details><summary>查看本项目删除前的原文 · {new Date(copy.date).toLocaleDateString()}</summary>
      <pre>{copy.text}</pre>
    </details>
    <button className="studio-secondary-button" type="button" disabled={disabled}
      onClick={()=>load(new File([copy.text],name,{type:"text/plain"}))}>从历史重新载入剧本</button>
    <small>仅新建剧本节点，发送后才调用模型。</small>
  </section>;
}
