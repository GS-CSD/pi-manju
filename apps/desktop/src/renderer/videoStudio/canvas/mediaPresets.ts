import type {VideoProject,StudioNode} from '@jarvis/runtime/videoStudio/browser';

export type MediaTemplate=NonNullable<VideoProject['graph']['mediaTemplates']>[number];
export type Settings=Pick<MediaTemplate,'capabilityId'|'params'>;

export function independentMedia(node?:StudioNode){
  return node && ['image.generate','video.generate'].includes(node.capabilityId)
    && !node.params.timedShot && !node.params.continuousBoardId && !node.params.portraitOf;
}

// Transfer only generation controls. Prompts, references, task IDs and model bindings stay with the original.
export function mediaSettings(source:Settings):Settings{
  const {capabilityId}=source;
  const params:Settings['params']={};
  const keys=capabilityId==='image.generate'?['size','aspect_ratio','resolution']:['ratio','resolution','duration','fps'];
  for(const key of keys){
    const value=source.params[key];
    if(key==='duration'||key==='fps'){
      if(typeof value==='number'&&Number.isFinite(value)&&((value>0&&value<=600)||(key==='duration'&&value===-1)))params[key]=value;
    }else if(typeof value==='string'&&/^[a-z\d_:.×-]{1,32}$/i.test(value))params[key]=value;
  }
  return {capabilityId,params};
}

export function applySettings(node:StudioNode,source:Settings){
  if(!independentMedia(node)||source.capabilityId!==node.capabilityId||node.status!=='draft'||node.approval!=='required'||node.jobId)
    throw Error('请选择同类型的待审批草稿。');
  const params={...node.params,...mediaSettings(source).params};
  if(JSON.stringify(params)===JSON.stringify(node.params))throw Error('草稿参数已相同。');
  return {type:'setNodeParams' as const,nodeId:node.id,params};
}

export function templateDraft(source:MediaTemplate,project:VideoProject,position:StudioNode['position']):StudioNode{
  if(!['image.generate','video.generate'].includes(source.capabilityId))throw Error('模板类型不可用。');
  const {capabilityId,params}=mediaSettings(source);
  const occupied=new Set(project.graph.nodes.map(n=>n.position.x+','+n.position.y));
  let {x,y}=position;
  while(occupied.has(x+','+y))y+=360;
  return {id:'node_'+crypto.randomUUID(),title:source.title.slice(0,60),capabilityId,capabilityVersion:'1',position:{x,y},
    inputs:{},params:{...params,prompt:''},status:'draft',approval:'required',outputAssetIds:[]};
}
