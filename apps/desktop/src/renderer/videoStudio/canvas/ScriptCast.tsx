import {UserRound,ChevronDown} from 'lucide-react';
import {portraitInstruction,characterVisual,readCharacter,readTimedShot,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {previewImageUri} from '../previewImageUri';
import {placeNewStudioNode} from './StudioNodePresentation';
import './scriptCast.css';

export function draftCast(ops:ProjectOperation[]){
  return ops.flatMap(op=>op.type==='addNode' && readCharacter(op.node)?[op.node]:[]);
}
export function CastFaces({cards,sequence}:{cards:StudioNode[];sequence:number}){
  const names=cards.flatMap(n=>{
    const card=readCharacter(n);
    return card?.shots.includes(sequence)?[card.name]:[];
  });
  return names.length?<div className="cast-faces" aria-label={'第 '+sequence+' 镜出场角色'}>{names.map(name=><span key={name}>{name}</span>)}</div>:null;
}

export function portraitFor(project:VideoProject,card:StudioNode){
  const node=project.graph.nodes.find(n=>n.capabilityId==='image.generate'&&n.params.portraitOf===card.id&&
    project.graph.edges.some(e=>e.sourceNodeId===card.id&&e.targetNodeId===n.id&&e.targetPortId==='prompt'));
  const asset=node&&['succeeded','cached'].includes(node.status)?project.assetIndex[node.outputAssetIds[0]]:undefined;
  return {node,asset:asset?.kind==='image'?asset:undefined};
}

export function CastPanel({cards,project,open,apply,createId,disabled}:{
  cards:StudioNode[];project?:VideoProject;open?(id:string):void;disabled?:boolean;
  apply?(ops:ProjectOperation[],title:string):boolean|void;createId?(prefix:string):string;
}){
  if(!cards.length)return null;
  return <details className="cast-panel" open={!project}>
    <summary><UserRound size={15}/>角色卡 · {cards.length}<ChevronDown size={14}/></summary>
    <div className="cast-list">{cards.map(node=>{
      const card=readCharacter(node)!;
      const {node:portrait,asset}=project?portraitFor(project,node):{node:undefined,asset:undefined};
      const targets=project && asset && portrait ? project.graph.nodes.filter(n=>
        n.capabilityId==='image.generate' && readTimedShot(n)?.boardId===node.params.castBoardId &&
        project.graph.edges.some(e=>e.sourceNodeId===node.id&&e.targetNodeId===n.id&&e.targetPortId==='characterCards') &&
        !project.graph.edges.some(e=>e.sourceNodeId===portrait.id&&e.targetNodeId===n.id&&e.targetPortId==='reference')):[];
      function addPortrait(){
        if(!project||!apply||!createId||!open)return;
        const id=createId('node');
        const position=placeNewStudioNode({x:node.position.x,y:node.position.y+380},project.graph.nodes,'image.generate');
        if(apply([{type:'addNode',node:{id,capabilityId:'image.generate',capabilityVersion:'1',
          title:card.name+' · 定妆图',position,inputs:{},params:{portraitOf:node.id,prompt:portraitInstruction},
          approval:'required',status:'draft',outputAssetIds:[]}},
          {type:'connectPorts',edge:{id:createId('edge'),sourceNodeId:node.id,sourcePortId:'card',targetNodeId:id,targetPortId:'prompt'}}],
          '创建定妆图草稿')!==false)open(id);
      }
      return <article className="cast-entry" key={node.id}>
        <header>{asset?<img src={previewImageUri(asset.uri)} alt={card.name+' 定妆图'}/>:<span>{Array.from(card.name)[0]}</span>}
          <div><strong>{card.name}</strong><small>{card.shots.length?'出场 · '+card.shots.map(s=>String(s).padStart(2,'0')).join(' / '):node.params.castScriptId&&!project?'待定妆后编排':'未出镜'}</small></div>
        </header>
        <small className="cast-field-title">角色描述</small><p>{card.description}</p>
        <small className="cast-field-title">外观特征</small>
        {portrait && ['queued','running','retrying'].includes(portrait.status) && <div className="cast-progress" role="status">
          {portrait.status==='queued'?'定妆图排队中':portrait.status==='retrying'?'定妆图等待重试':'正在生成定妆图'}
          <progress aria-label={card.name+' 定妆图进度'}/>
        </div>}
        {portrait && ['paused','failed','cancelled','stale'].includes(portrait.status) &&
          <small>{portrait.status==='stale'?'定妆图待更新':portrait.status==='paused'?'定妆图结果待核对':portrait.status==='failed'?'定妆图生成失败':'定妆图已取消'}</small>}
        <div className="cast-look">{project?characterVisual(project,node):card.visual}</div>
        <details><summary>原文依据</summary><blockquote>{card.source}</blockquote></details>
        {project&&open&&<div className="cast-actions">
          <button type="button" onClick={()=>open(node.id)}>查看角色卡</button>
          {portrait?<button type="button" onClick={()=>open(portrait.id)}>查看定妆图</button>:
            <button type="button" disabled={disabled} onClick={addPortrait}>创建定妆图草稿</button>}
          {portrait&&targets.length>0&&apply&&createId&&<button type="button" disabled={disabled} onClick={()=>apply(targets.map(n=>({
            type:'connectPorts',edge:{id:createId('edge'),sourceNodeId:portrait.id,sourcePortId:'image',targetNodeId:n.id,targetPortId:'reference'}
          })),'为出场镜头接入定妆图')}>设为 {targets.length} 镜参考图</button>}
        </div>}
      </article>;
    })}</div>
  </details>;
}
