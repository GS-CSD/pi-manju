import {previousShotImage,assertVisualLocks,assertTimedShotCurrent,shotBranches,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {templateDraft} from './mediaPresets';

// Snapshot the reviewed row without creating a second timed-shot owner.
// Keep explicit references and cast edges, but never wire an entire script to an independent draft.
export function shotVariants(p:VideoProject,board:StudioNode,indices:number[],inheritPrevious=false):ProjectOperation[]{
  if(!indices.length||indices.length>12||new Set(indices).size!==indices.length)throw Error('一次请选择 1 至 12 个不同镜头。');
  const branches=shotBranches(p,board);
  const ops:ProjectOperation[]=[];
  const placement={...p,graph:{...p.graph,nodes:p.graph.nodes.slice()}};
  const x=p.graph.nodes.reduce((max,n)=>Math.max(max,n.position.x+(n.canvasWidth??360)+60),0);
  for(const i of indices.slice().sort((a,b)=>a-b)){
    const image=branches?.get(i+1)?.image;
    if(!image||image.jobId&&['queued','running','retrying','paused'].includes(image.status))
      throw Error('请检查第 '+(i+1)+' 镜首帧或任务状态。');
    const text=assertTimedShotCurrent(p,image)?.prompt;
    if(!text||text.length>2000)throw Error('第 '+(i+1)+' 镜描述缺失或过长，未创建草稿。');
    const draft=templateDraft({...image,title:'镜 '+String(i+1).padStart(2,'0')+' · 新版首帧'},placement,{x,y:image.position.y});
    draft.params.prompt=text;
    draft.description='取自「'+board.title.slice(0,60)+'」第 '+(i+1)+' 镜，独立编辑，不回写原分镜。';
    for(const port of ['reference','characterCards','sceneCards']){
      if(image.inputs[port]?.length)draft.inputs[port]=structuredClone(image.inputs[port]);
    }
    if(image.visualLocks)draft.visualLocks=structuredClone(image.visualLocks);
    if(inheritPrevious&&i>0){
      const previous=previousShotImage(p,image);
      if(!previous)throw Error('第 '+i+' 镜没有可用首帧。');
      const refs=draft.inputs.reference??[];
      draft.inputs.reference=[{kind:'asset',assetId:previous.id},...refs.filter(b=>b.kind!=='asset'||b.assetId!==previous.id)];
      const linked=p.graph.edges.filter(e=>e.targetNodeId===image.id&&e.targetPortId==='reference');
      if(draft.inputs.reference.length+linked.length>6)throw Error('第 '+(i+1)+' 镜参考超过 6 张，未创建任何草稿。');
      for(const lock of draft.visualLocks??[]){
        lock.positions=lock.references.map(id=>draft.inputs.reference!.findIndex(b=>b.kind==='asset'&&b.assetId===id));
      }
      assertVisualLocks(p,draft);
      draft.description+=' 已固定第 '+i+' 镜的当前首帧。';
    }
    placement.graph.nodes.push(draft);
    ops.push({type:'addNode',node:draft});
    for(const edge of p.graph.edges)if(edge.targetNodeId===image.id&&['reference','characterCards','sceneCards'].includes(edge.targetPortId)){
      ops.push({type:'connectPorts',edge:{...edge,id:'edge_'+crypto.randomUUID(),targetNodeId:draft.id}});
    }
  }
  return ops;
}
