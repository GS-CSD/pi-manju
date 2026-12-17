import type {ProjectOperation,StudioNode,StudioEdge,VideoProject} from '@jarvis/runtime/videoStudio/browser';

export type CanvasClipboard = {projectId:string; nodes:StudioNode[]; edges:StudioEdge[]};
export function copyCanvasNodes(project:VideoProject, ids:string[]):CanvasClipboard {
  const selected=new Set(ids);
  return structuredClone({
    projectId:project.id,nodes:project.graph.nodes.filter(n=>selected.has(n.id)),
    edges:project.graph.edges.filter(e=>selected.has(e.sourceNodeId)&&selected.has(e.targetNodeId))
  });
}
export function pasteCanvasNodes(project:VideoProject, contents:CanvasClipboard) {
  if(project.id!==contents.projectId)throw Error('请先在当前项目复制节点。');
  const ids=new Map(contents.nodes.map(n=>[n.id,'node_'+crypto.randomUUID()]));
  const occupied=new Set(project.graph.nodes.map(n=>n.position.x+','+n.position.y));
  let offset=48;
  while(contents.nodes.some(n=>occupied.has((n.position.x+offset)+','+(n.position.y+offset))))offset+=48;
  const operations:ProjectOperation[]=contents.nodes.map(source=>{
    const node=structuredClone(source);
    node.id=ids.get(source.id)!;node.title=source.title+' · 副本';
    node.position={x:source.position.x+offset,y:source.position.y+offset};
    delete node.jobId;delete node.lastSuccessfulHash;delete node.params.modelingIteration;
    node.approval='required';node.status='draft';
    // An import node represents an existing asset; generation nodes must produce their own results.
    if(node.capabilityId!=='asset.import')node.outputAssetIds=[];
    return {type:'addNode',node};
  });
  for(const edge of contents.edges)operations.push({type:'connectPorts',edge:{...edge,id:'edge_'+crypto.randomUUID(),sourceNodeId:ids.get(edge.sourceNodeId)!,targetNodeId:ids.get(edge.targetNodeId)!}});
  return {operations,ids:[...ids.values()]};
}
