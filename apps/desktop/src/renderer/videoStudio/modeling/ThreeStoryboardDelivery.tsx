import {useState} from 'react';
import {sceneBoardInput,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {ThreeFramePicker,type FramePreview} from './SceneFrames';

export function threeSceneRequest(project:VideoProject,node:StudioNode){
  const board=sceneBoardInput(project,node.id);
  const prefix='请用 Three.js 编写或修改建模节点 '+node.id+' 的完整场景代码。';
  const request=[prefix,'读取当前目标与源码，调用 studio_web_scene_draft 提交 v3 three-program。',board?.text??node.params.sourceRequest].filter(Boolean).join('\n');
  if(request.length>19800)throw Error('当前分镜内容过长，请先精简分镜描述或按镜建模。');
  return {request,source:{projectId:project.id,nodeId:node.id,prefix}};
}

export function ThreeStoryboardDelivery({scenes,preferredId,disabled,preview,modelName,start}:{
  scenes:StudioNode[];preferredId?:string;disabled:boolean;preview:(id:string)=>FramePreview;
  modelName?:string;start:(node:StudioNode)=>void;
}){
  const [choice,setChoice]=useState('');
  const node=scenes.find(n=>n.id===(choice||preferredId))??(scenes.length===1?scenes[0]:undefined);
  const frames=node&&preview(node.id);
  return <section className="scene-delivery" aria-label="Three.js 分镜建模">
    <strong>Three.js 分镜建模</strong>
    {scenes.length>1?<select disabled={disabled} aria-label="本次 Three.js 场景" value={node?.id??''} onChange={e=>setChoice(e.target.value)}>
      <option value="" disabled>选择要继续的场景</option>
      {scenes.map(n=><option key={n.id} value={n.id}>{n.title}</option>)}
    </select>:<b>{node?.title}</b>}
    {frames&&<ThreeFramePicker preview={frames} disabled={disabled}/>}
    <p>{modelName?(frames?.needed?'首帧齐全后，由 ':'由 ')+modelName+' 生成场景并试渲三帧。源码错误最多自动修复一次，可能计费。':'请选择支持看图的 Pi 或 Codex 模型。'}</p>
    <button type="button" disabled={disabled||!node||!modelName||!!frames?.error||!!frames?.needed&&!frames.order}
      onClick={()=>node&&start(node)}>{frames?.skip?.checked?'授权直接生成 Three.js 场景':frames?.needed?'授权补图并生成 Three.js 场景':'授权生成 Three.js 场景'}</button>
  </section>;
}
