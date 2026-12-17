import {useMemo,useState} from 'react';
import {missingFrameChain,readTimedShot,sceneBoardInput,supportsNodeCapability,
  type CanvasWorkflowRun,type DiscoveredModel,type ProviderBinding,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {ProviderConnectionSummary} from '../../../videoStudioService';

type Route=Required<ProviderBinding>;
const routeKey=(r:ProviderBinding)=>JSON.stringify([r.connectionId,r.modelId,r.operationId]);
export type FrameOrder={boardId:string;needed:number[];image:Route};
export type FramePreview={skip?:{checked:boolean;available:number;select(value:boolean):void};error?:string;order?:FrameOrder;needed?:number[];selection?:{
  key:string;select(key:string):void;options:{key:string;label:string;route:Route}[];
}};

export function useSceneFrames(models:DiscoveredModel[],providers:ProviderConnectionSummary[]){
  const [directScope,setDirectScope]=useState('');
  const [keys,setKeys]=useState<Record<string,string>>({});
  const options=useMemo(()=>models.flatMap(m=>{
    const provider=providers.find(p=>p.id===m.connectionId);
    if(!provider)return [];
    return m.capabilities.flatMap(c=>{
      if(!c.verified||c.status==='rejected'||!c.operationId||!supportsNodeCapability('image.generate',c.id))return [];
      const route={connectionId:m.connectionId,modelId:m.remoteId,operationId:c.operationId};
      return [{route,key:routeKey(route),label:provider.name+' · '+m.displayName}];
    });
  }),[models,providers]);
  function selection(project:VideoProject,boardId:string){
    const scope=JSON.stringify([project.id,boardId]);
    const bound=new Set<string>();
    for(const node of project.graph.nodes){
      if(!node.providerBinding || node.capabilityId!=='image.generate')continue;
      try{if(readTimedShot(node)?.boardId===boardId)bound.add(routeKey(node.providerBinding));}catch{/* diagnosed when submitting */}
    }
    const key=keys[scope]??(bound.size===1?[...bound][0]:'');
    return {options,key,select:(key:string)=>setKeys(old=>({...old,[scope]:key}))};
  }
  function preview(project:VideoProject,nodeId:string,three=false):FramePreview{
    try{
      const scene=sceneBoardInput(project,nodeId);
      if(!scene)return {};
      const scope=JSON.stringify([project.id,project.headRevision,nodeId,scene.boardId]);
      const skip=three && scene.missing.length ? {
        checked:scope===directScope,available:scene.frames.length,
        select:(value:boolean)=>setDirectScope(value?scope:'')
      }:undefined;
      if((skip?.checked?scene.frames.length:scene.sequences.length)>27)
        return {skip,error:'整片最多使用 27 张首帧，请选择按镜建模。'};
      if(skip?.checked || !scene.missing.length)return {skip};
      const needed=missingFrameChain(project,scene.boardId,scene.missing);
      const choice=selection(project,scene.boardId);
      const image=options.find(o=>o.key===choice.key)?.route;
      return {skip,needed,selection:choice,...(image&&{order:{boardId:scene.boardId,needed,image}})};
    }catch(e){return {error:(e as Error).message};}
  }
  return {selection,preview,threePreview:(project:VideoProject,id:string)=>preview(project,id,true)};
}

export function ThreeFramePicker({preview,disabled}:{preview:FramePreview;disabled:boolean}){
  const {skip}=preview;
  return <>
    {skip&&<label className="three-skip-frames">
      <input type="checkbox" checked={skip.checked} disabled={disabled} onChange={e=>skip.select(e.target.checked)}/>
      跳过补图，直接用 Three.js 生成
    </label>}
    {skip?.checked&&!preview.error
      ? <p>{skip.available?'使用分镜文字和已有的 '+skip.available+' 张参考图。':'仅使用分镜文字、时间和运镜。'}不调用图片模型。</p>
      : <SceneFramePicker preview={preview} disabled={disabled}/>}
  </>;
}

export function SceneFramePicker({preview,disabled}:{preview?:FramePreview;disabled:boolean}){
  if(preview?.error)return <p role="alert">{preview.error}</p>;
  if(!preview?.selection||!preview.needed)return null;
  const {options,key,select}=preview.selection;
  return <>
    <p>建模前补 {preview.needed.length} 张首帧（第 {preview.needed.join('、')} 镜）。按顺序将上一镜图片和本镜提示词发给图片模型，上传图优先。生图可能另行计费，请保持页面打开。</p>
    {options.length?<select disabled={disabled} aria-label="建模首帧模型" value={preview.order?key:''} onChange={e=>select(e.target.value)}>
      <option value="">选择首帧图片模型</option>
      {options.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
    </select>:<p>请配置支持参考图的图片模型，或在分镜表上传缺少的图片。</p>}
  </>;
}

// Only a live authorization can cross the workflow boundary. The restored run
// ID after a reload is useful for monitoring but cannot authorize a model call.
export function verifyFrameRun(run:CanvasWorkflowRun,expected:{id:string;projectId:string;revision:string;nodeId:string;boardId:string;ids:string[]}){
  if(run.id!==expected.id||run.projectId!==expected.projectId||run.project.id!==expected.projectId||
    run.baseRevision!==expected.revision||run.project.headRevision!==expected.revision||
    JSON.stringify(run.plan.executeNodeIds)!==JSON.stringify(expected.ids))throw Error('首帧任务与授权范围不符，未启动建模。');
  if(run.status!=='succeeded'||!expected.ids.every(id=>run.completedNodeIds.includes(id)))
    throw Error('首帧任务未全部成功，已保留完成的图片，未启动建模。');
  const scene=sceneBoardInput(run.project,expected.nodeId);
  if(!scene||scene.boardId!==expected.boardId||scene.missing.length)throw Error('首帧尚未全部就绪，未启动建模。');
}
