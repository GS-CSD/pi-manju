import { cloneVideoProject, type ProjectOperation, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { connectMediaToEditing, isEditingOutput } from './editingNode';
export function finalEditingNode(project: VideoProject): StudioNode | undefined {
  return project.graph.nodes.filter(node=>node.capabilityId==='timeline.compose').at(-1);
}
/** Only topology/output changes request a sync; editing text or moving nodes does not. */
export function editingOutputSignature(project: VideoProject): string {
  return JSON.stringify([project.id,project.graph.nodes.map(node=>[node.id,node.capabilityId,node.capabilityVersion,node.outputAssetIds]),Object.values(project.assetIndex).map(asset=>[asset.id,asset.kind,asset.provenance.nodeId,asset.provenance.params?.renderEngine])]);
}
export function finalEditingOperations(project: VideoProject): ProjectOperation[] {
  const next=cloneVideoProject(project),operations:ProjectOperation[]=[];
  let final=finalEditingNode(next);
  if(!final) {
    if(next.graph.autoEditingHubDismissed)return [];
    // Create a hub once there is a real media output, not for an empty generation form.
    const hasMedia=next.graph.nodes.some(node=>!node.params.portraitOf&&!['timeline.compose','preview.local','render.remote'].includes(node.capabilityId)&&node.outputAssetIds.some(id=>{
      const asset=next.assetIndex[id];return asset&&['image','video','audio'].includes(asset.kind)&&!isEditingOutput(next,asset);
    }));
    if(!hasMedia)return [];
    final={id:`editing_${crypto.randomUUID()}`,title:'最终剪辑',description:'汇总全部媒体产物并打开剪辑工作台',capabilityId:'timeline.compose',capabilityVersion:'1',position:{x:Math.max(0,...next.graph.nodes.map(node=>node.position.x))+430,y:100},params:{},inputs:{},status:'draft',approval:'required',outputAssetIds:[]};
    next.graph.nodes.push(final);operations.push({type:'addNode',node:final});
  }
  // Portraits are references. Auto-wiring them here would change the project
  // revision while the director is reading the finished cast.
  const sourcesForEdit=new Set(next.graph.nodes.filter(n=>!n.params.portraitOf).map(n=>n.id));
  const connected=connectMediaToEditing(next,final.id,sourcesForEdit);operations.push(...connected);next.graph.edges.push(...connected.flatMap(op=>op.type==='connectPorts'?[op.edge]:[]));
  // Quality reports are text sidecars. They must never become the visible
  // terminal node after the editing hub; move the check to a media branch.
  for (const edge of next.graph.edges.filter(item => item.sourceNodeId === final!.id)) {
    const target = next.graph.nodes.find(node => node.id === edge.targetNodeId);
    if (target?.capabilityId !== 'quality.evaluate') continue;
    operations.push({ type: 'disconnectPorts', edgeId: edge.id });
    const mediaSource = next.graph.edges
      .filter(item => item.targetNodeId === final!.id && item.targetPortId === 'media')
      .map(item => next.graph.nodes.find(node => node.id === item.sourceNodeId))
      .find(node => node && ['image.generate','image.edit','video.generate','audio.tts','audio.music','asset.import'].includes(node.capabilityId));
    const mediaPort = mediaSource?.capabilityId === 'asset.import' ? 'asset' : mediaSource?.capabilityId.startsWith('audio.') ? 'audio' : mediaSource?.capabilityId.startsWith('image.') ? 'image' : 'video';
    if (mediaSource && !next.graph.edges.some(item => item.sourceNodeId === mediaSource.id && item.sourcePortId === mediaPort && item.targetNodeId === target.id && item.targetPortId === 'asset')) {
      operations.push({ type: 'connectPorts', edge: { id: `quality_${mediaSource.id}_${target.id}`, sourceNodeId: mediaSource.id, sourcePortId: mediaPort, targetNodeId: target.id, targetPortId: 'asset' } });
    }
    operations.push({ type: 'moveNode', nodeId: target.id, position: { x: Math.max(0, final.position.x - 430), y: final.position.y + 260 } });
  }
  const sources=new Set(next.graph.edges.filter(edge=>edge.targetNodeId===final!.id&&edge.targetPortId==='media').map(edge=>edge.sourceNodeId));
  const right=Math.max(0,...next.graph.nodes.filter(node=>sources.has(node.id)).map(node=>node.position.x+430));
  if(sources.size&&final.position.x<right)operations.push({type:'moveNode',nodeId:final.id,position:{x:right,y:final.position.y}});
  return operations;
}
