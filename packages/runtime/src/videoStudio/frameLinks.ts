import type {StudioEdge,StudioNode} from './model';

export function hasExplicitFirstFrame(node: StudioNode): boolean {
  return node.capabilityId === 'video.generate' && node.params.image_mode !== 'reference_image' && node.params.firstFrameAssetId !== undefined;
}
export function frameInput(imageId:string,boardId:string) {
  return {sourceNodeId:imageId,sourcePortId:'image',targetNodeId:boardId,targetPortId:'reference'};
}

export function isFrameInput(edge:StudioEdge,imageId:string,boardId:string){
  return edge.sourceNodeId===imageId && edge.sourcePortId==='image' &&
    edge.targetNodeId===boardId && edge.targetPortId==='reference';
}

export function legacyFrameLink(edge:StudioEdge,imageId:string,boardId:string){
  return edge.sourceNodeId===boardId && edge.sourcePortId==='storyboard' &&
    edge.targetNodeId===imageId && edge.targetPortId==='prompt';
}

// A generated still fills a row of a materialized table. It must never
// invalidate that table's text or cause it to be submitted again.
export function isRowFrame(edge:StudioEdge,source?:StudioNode){
  if(source?.capabilityId==='storyboard.shot'&&edge.sourcePortId==='shot'&&edge.targetPortId==='shots'&&source.params.boardId===edge.targetNodeId)return true;
  const tag=source?.params.timedShot;
  return source?.capabilityId==='image.generate' && !!tag && typeof tag==='object' &&
    !Array.isArray(tag) && tag.role==='image' && typeof tag.boardId==='string' &&
    isFrameInput(edge,source.id,tag.boardId);
}

/** Resolve an owned branch by port and stable IDs, never by node order or label. */
export function shotBranches(project:import('./model').VideoProject,board:StudioNode){
  const scriptId=board.params.shotScriptId;
  if(typeof scriptId!=='string')return;
  const nodes=new Map(project.graph.nodes.map(n=>[n.id,n]));
  const incoming=new Map<string,Map<string,StudioEdge>>();
  const links:StudioEdge[]=[];
  for(const e of project.graph.edges){
    if(e.targetNodeId===board.id&&e.targetPortId==='shots')links.push(e);
    const ports=incoming.get(e.targetNodeId)??new Map<string,StudioEdge>();
    ports.set(e.targetPortId,e);incoming.set(e.targetNodeId,ports);
  }
  const source=(n:StudioNode,port:string,output:string)=>{
    const edge=incoming.get(n.id)?.get(port);
    return edge?.sourcePortId===output?nodes.get(edge.sourceNodeId):undefined;
  };
  const script=nodes.get(scriptId);
  if(script?.capabilityId!=='script.write')throw Error('分镜缺少上游剧本节点。');
  const rows=new Map<number,{child:StudioNode;text:StudioNode;image:StudioNode}>();
  for(const link of links){
    const child=nodes.get(link.sourceNodeId);
    const sequence=child?.params.sequence;
    if(link.sourcePortId!=='shot'||child?.capabilityId!=='storyboard.shot'||child.params.boardId!==board.id||
      typeof sequence!=='number'||!Number.isInteger(sequence)||sequence<1||rows.has(sequence))throw Error('分镜子节点编号或连线无效。');
    const text=source(child,'text','text'),image=source(child,'image','image');
    const tag=image?.params.timedShot;
    if(text?.capabilityId!=='storyboard.text'||text.params.boardId!==board.id||text.params.sequence!==sequence||
       image?.capabilityId!=='image.generate'||!tag||typeof tag!=='object'||Array.isArray(tag)||tag.boardId!==board.id||
       tag.sequence!==sequence||tag.role!=='image'||source(text,'script','script')!==script||source(image,'prompt','script')!==script)
      throw Error('第 '+sequence+' 镜的剧本、文本或图片连线缺失或错接。');
    rows.set(sequence,{child,text,image});
  }
  return rows;
}
