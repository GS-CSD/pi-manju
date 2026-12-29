import {createVideoStudioCapabilityRegistry,localRecipeSchema,type LocalRecipe,type ProjectOperation,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {templateDraft} from './mediaPresets';

function registryFor(items:LocalRecipe[]){
  const registry=createVideoStudioCapabilityRegistry();
  for(const value of items){
    const item=localRecipeSchema.parse(value);
    registry.propose({id:item.id,version:'1',title:item.title,permissions:[],risk:'low',
      inputPorts:[{id:'prompt',assetKinds:['text'],required:true}],
      outputPorts:[{id:'draft',assetKinds:['document']}]
    },item.proposedAt);
    if(item.approvedAt)registry.approve(item.id,'1','project-owner',item.approvedAt);
  }
  return registry;
}

export function proposeRecipe(items:LocalRecipe[],input:Pick<LocalRecipe,'id'|'title'|'mode'|'instruction'>){
  const candidate=localRecipeSchema.safeParse({...input,proposedAt:new Date().toISOString()});
  if(!candidate.success||candidate.data.approvedAt)throw Error('标识需以小写字母开头，限 2–32 位英文小写、数字、下划线或短横线。请填写名称与描述。');
  if(items.length>=24||items.some(r=>r.id===input.id))throw Error('标识重复或已达 24 项上限。');
  const next=[...items,candidate.data];
  registryFor(next);
  return next;
}
export function approveRecipe(items:LocalRecipe[],id:string){
  const at=new Date().toISOString();
  registryFor(items).approve(id,'1','project-owner',at);
  return items.map(item=>item.id===id?{...item,approvedAt:at}:item);
}

// Expand locally into ordinary editable nodes. Approval never grants generation rights.
export function expandRecipe(project:VideoProject,id:string,subject:string,position:StudioNode['position']):ProjectOperation[]{
  const items=project.graph.recipes??[],item=items.find(r=>r.id===id);
  if(!item||!registryFor(items).isExecutable(id))throw Error('请先批准该节点定义。');
  if(!subject.trim()||subject.length>1000)throw Error('请填写 1 至 1000 字的本次输入。');
  const make=(kind:'video'|'image',point:StudioNode['position'])=>{
    const node=templateDraft({id,title:item.title+(kind==='image'?' · 画面':' · 动态'),capabilityId:kind+'.generate',params:{}},project,point);
    node.params.prompt=subject.trim()+'\n'+item.instruction;
    return node;
  };
  const first=make(item.mode==='video'?'video':'image',position);
  const ops:ProjectOperation[]=[{type:'addNode',node:first}];
  if(item.mode==='sequence'){
    const second=make('video',{x:first.position.x+420,y:first.position.y});
    ops.push({type:'addNode',node:second},{type:'connectPorts',edge:{id:'edge_'+crypto.randomUUID(),
      sourceNodeId:first.id,sourcePortId:'image',targetNodeId:second.id,targetPortId:'image'}});
  }
  return ops;
}
