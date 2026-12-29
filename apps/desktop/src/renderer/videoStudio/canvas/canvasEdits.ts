import type { VideoProject, StudioNode } from '@jarvis/runtime/videoStudio/browser';
import {copyCanvasNodes, pasteCanvasNodes} from './canvasClipboard';
import {previewMediaUri} from '../previewMediaUri';

type Entry = {before: VideoProject; after: VideoProject; label:string};
// Only explicit user edits enter this stack. Never restore across a host update,
// even if a job changed in place without bumping the project's revision.
function content(p:VideoProject) {
  return JSON.stringify({...p,headRevision:null,updatedAt:null,graph:{...p.graph,viewport:null}});
}
export class CanvasHistory {
  private past:Entry[]=[];
  private future:Entry[]=[];
  private head?:VideoProject;
  clear(){this.past=[];this.future=[];this.head=undefined;}
  matches(p:VideoProject){
    return this.head?.id===p.id && this.head.headRevision===p.headRevision && content(this.head)===content(p);
  }
  label(p:VideoProject,redo=false){
    if(this.head?.id!==p.id || this.head.headRevision!==p.headRevision)return;
    return (redo?this.future:this.past).at(-1)?.label;
  }
  record(before:VideoProject,after:VideoProject,label:string){
    if(!this.matches(before))this.clear();
    if(before.id!==after.id || before.headRevision===after.headRevision)return;
    this.future=[];
    const initial=this.head??structuredClone(before);
    this.head=structuredClone(after);
    this.past.push({before:initial,after:this.head,label});
    if(this.past.length>30)this.past.shift();
  }
  // Mirror local timeline edits in project history. A restoration performed by
  // the timeline itself must move the history cursor instead of adding an inverse edit.
  timeline(before:VideoProject,after:VideoProject,direction?:'undo'|'redo'){
    if(direction){
      const redo=direction==='redo';
      const entry=(redo?this.future:this.past).at(-1);
      if(entry?.label==='时间线剪辑'&&this.matches(before)&&
         content(redo?entry.after:entry.before)===content(after)){
        this.step(before,redo,after.headRevision,after.updatedAt);
      }else this.clear();
      return;
    }
    // Imports have file side effects. Never restore the asset index across them.
    if(JSON.stringify(before.assetIndex)!==JSON.stringify(after.assetIndex)){this.clear();return;}
    this.record(before,after,'时间线剪辑');
  }
  // Auto-wiring the final editing node is the last part of the same user edit.
  includeEditingHub(before:VideoProject,after:VideoProject){
    const entry=this.past.at(-1);
    if(!entry || this.future.length || before.id!==after.id || !this.matches(before))return;
    this.head=structuredClone(after);
    entry.after=this.head;
  }
  step(current:VideoProject,redo:boolean,headRevision:string,updatedAt:string){
    if(!this.matches(current)){this.clear();return;}
    const entry=(redo?this.future:this.past).pop();
    if(!entry)return;
    (redo?this.past:this.future).push(entry);
    const next=structuredClone(redo?entry.after:entry.before);
    next.graph.viewport={...current.graph.viewport};
    next.headRevision=headRevision;next.updatedAt=updatedAt;
    this.head=structuredClone(next);
    return next;
  }
}

export function assignGroup(p:VideoProject,ids:string[],groupId?:string){
  const selected=new Set(ids);
  const nodes=p.graph.nodes.map(node=>{
    if(!selected.has(node.id))return node;
    const next={...node};
    if(groupId)next.groupId=groupId;else delete next.groupId;
    return next;
  });
  return {...p,graph:{...p.graph,nodes}};
}

export function variation(p:VideoProject,node:StudioNode){
  if(!['image.generate','video.generate'].includes(node.capabilityId) || node.params.continuousBoardId || node.params.timedShot)
    throw Error('请选择独立的图片或视频节点。分镜请从原镜头操作。');
  const {operations,ids:[id]}=pasteCanvasNodes(p,copyCanvasNodes(p,[node.id]));
  const add=operations[0];
  if(!add || add.type!=='addNode')throw Error('原节点已变化。');
  delete add.node.groupId;
  add.node.title=node.title+' · 新版本';
  const occupied=new Set(p.graph.nodes.map(n=>n.position.x+','+n.position.y));
  const position={x:node.position.x+400,y:node.position.y};
  while(occupied.has(position.x+','+position.y))position.y+=360;
  add.node.position=position;
  for(const edge of p.graph.edges)if(edge.targetNodeId===node.id)
    operations.push({type:'connectPorts',edge:{...edge,id:'edge_'+crypto.randomUUID(),targetNodeId:id}});
  return {operations,id};
}

export function localVersions(project:VideoProject,ids:string[]){
  const selection=new Set(ids);
  const outputs=new Set(project.graph.nodes.filter(n=>selection.has(n.id)).flatMap(n=>n.outputAssetIds));
  return Object.values(project.assetIndex).filter(a=>{
    if(!outputs.has(a.id) && !selection.has(a.provenance.nodeId??''))return false;
    return localVisual(project.id,a);
  }).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
}

export function localVisual(projectId:string,a:VideoProject['assetIndex'][string]){
  if(a.kind!=='image' && a.kind!=='video')return false;
  const uri=previewMediaUri(a);
  const host=/^\/api\/jarvis\/studio-(?:image|media)\/([\w-]+)\/[\w-]+\/[\w-]+\.(?:mp4|png|jpe?g|webp)$/i.exec(uri);
  return host ? host[1]===projectId : /^(?:blob:|data:image\/(?:png|jpeg|webp);base64,)/i.test(uri)
    || /^(?:\.\/)?recovered-media\/[\w-]+\/[\w-]+\/[\w-]+\.(?:mp4|png|jpe?g|webp)$/i.test(uri);
}
