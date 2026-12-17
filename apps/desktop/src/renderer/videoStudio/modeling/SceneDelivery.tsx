import {SceneFramePicker,type FramePreview,type FrameOrder} from './SceneFrames';
import type {FullSceneAutomationTask} from '../../../canvas/scene/fullSceneAutomationTypes';
import {useEffect,useState} from 'react';
import {Box,Play} from 'lucide-react';
import type {StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {NODE_TASK_POLICY} from '../agents/nodeTaskDefaults';
import './sceneDelivery.css';

export function blankBlender(node:StudioNode, engine:string) {
  return node.capabilityId==='model.generate' && node.params.modelingPlan===undefined &&
    (node.params.modelingEngine ?? engine)!=='three' && !node.jobId && node.params.creationGoal!=='object-to-3d';
}

export function SceneDelivery({scenes,preferredId,modelName,disabled,apply,pausedId,revised:changed,authorize,brief,frames}:{
  scenes:StudioNode[];preferredId?:string;modelName?:string;disabled:boolean;
  apply:boolean;pausedId?:string;revised?:boolean;frames?:(nodeId:string)=>FramePreview;authorize:(nodeId:string,order?:FrameOrder)=>void;brief:string;
}){
  const [selection,setSelection]=useState('');
  const node=scenes.find(n=>n.id===(selection||preferredId)) ?? (scenes.length===1?scenes[0]:undefined);
  const preview=node&&frames?.(node.id);
  const resume=!!pausedId && node?.id===pausedId;
  const revised=resume&&changed;
  const goal=node?.params.sourceRequest??node?.params.prompt??brief;
  const valid=typeof goal==='string' && !!goal.trim() && goal.length<=20000;
  return <section className="scene-delivery" aria-label="Blender 自动创作">
    <div><Box size={15}/><strong>Blender 自动创作</strong></div>
    {scenes.length>1?<select aria-label="本次创作场景" value={node?.id??''} onChange={e=>setSelection(e.target.value)}>
      <option value="" disabled>选择本次创作的场景</option>
      {scenes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
    </select>:<b>{node?.title}</b>}
    <p>{modelName??'请在对话栏选择支持看图的 Pi 或 Codex 模型'}</p>
    {node&&!valid&&<p role="alert">请先补充场景创作目标。</p>}
    <p>{revised?'场景已更新。将从当前版本渲染':resume?'从已保存的源码启动新任务，自动修复和渲染':'自动建模、渲染'}，将关联分镜参考图和渲染关键帧交给所选模型，复核后回填 MP4。可能计费。</p>
    <SceneFramePicker preview={preview} disabled={disabled}/>
    <details><summary>本次授权范围</summary>
      {valid&&<p>{goal}</p>}
      <p>仅允许在本场景执行 Blender 脚本、自动保存修订并添加成片。最多修复 {NODE_TASK_POLICY.maxRepairs} 次，模型请求 {NODE_TASK_POLICY.maxToolCalls+1} 次，限时 {NODE_TASK_POLICY.maxDurationMs/60000} 分钟。可随时停止。</p>
    </details>
    <button type="button" disabled={disabled||!node||!valid||!modelName||!!preview?.error||!!preview?.needed&&!preview.order} onClick={()=>node&&authorize(node.id,preview?.order)}>
      <Play size={13}/>{apply?'应用并授权自动创作':revised?'授权从当前版本继续':resume?'授权修复并继续':'授权自动创作'}
    </button>
  </section>;
}


export function SceneActivity({task}:{task:FullSceneAutomationTask}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),1000);
    return ()=>clearInterval(timer);
  },[]);
  const elapsed=Math.max(0,Math.floor((now-Date.parse(task.updatedAt))/1000));
  return <>
    <span>模型请求 {task.modelCalls??0} · 工具调用 {task.toolCalls} · 修复 {task.repairs}</span>
    {Number.isFinite(elapsed) && <span>距上次进度更新 {Math.floor(elapsed/60)} 分 {elapsed%60} 秒</span>}
    <span>后台任务运行中，可拖动画布浏览。编辑将在任务结束后恢复。</span>
  </>;
}
