import type { StudioAsset, StudioNode, VideoProject } from '@jarvis/runtime/videoStudio/browser';

export type FirstFrameSource = { key: string; source: StudioNode; asset: StudioAsset; ready: boolean };
export function firstFrameSources(project: VideoProject, node: StudioNode): FirstFrameSource[] {
  const excluded = new Set([node.id]), queue = [node.id];
  const downstream = new Map<string, string[]>(), connected = new Set<string>();
  for (const edge of project.graph.edges) {
    if (edge.targetNodeId === node.id) connected.add(edge.sourceNodeId);
    const targets = downstream.get(edge.sourceNodeId) ?? [];
    targets.push(edge.targetNodeId);
    downstream.set(edge.sourceNodeId, targets);
  }
  for (let i = 0; i < queue.length; i++) {
    for (const target of downstream.get(queue[i]) ?? []) {
      if (!excluded.has(target)) { excluded.add(target); queue.push(target); }
    }
  }
  return project.graph.nodes.filter(source => !excluded.has(source.id)).flatMap(source => source.outputAssetIds.flatMap(id => {
    const asset = project.assetIndex[id];
    return asset?.kind === 'image' && asset.uri ? [{ key: JSON.stringify([source.id, asset.id]), source, asset, ready: ['succeeded', 'cached'].includes(source.status) }] : [];
  })).sort((a, b) => Number(connected.has(b.source.id)) - Number(connected.has(a.source.id)) || a.source.position.y - b.source.position.y || a.source.position.x - b.source.position.x);
}
/** Build once per canvas update. Multiple image candidates intentionally have no implicit first frame. */
export function indexFirstFrames(project: VideoProject) {
  const nodes = new Map(project.graph.nodes.map(node => [node.id, node]));
  const images = new Map<string, StudioAsset | null>();
  for (const edge of project.graph.edges) {
    if (edge.targetPortId !== 'image') continue;
    for (const id of nodes.get(edge.sourceNodeId)?.outputAssetIds ?? []) {
      const asset = project.assetIndex[id];
      if (asset?.kind === 'image') images.set(edge.targetNodeId, images.has(edge.targetNodeId) ? null : asset);
    }
  }
  return images;
}
export function firstFramePreview(project: VideoProject, node: StudioNode, index?: ReturnType<typeof indexFirstFrames>): StudioAsset | undefined {
  const derived=node.params.shotUploadId??node.params.tailFrameId;
  if(node.params.chainFromTail && typeof derived==='string' && project.assetIndex[derived]?.kind==='image')return project.assetIndex[derived];
  if (typeof node.params.firstFrameAssetId === 'string' && node.params.image_mode !== 'reference_image') {
    const asset = project.assetIndex[node.params.firstFrameAssetId];
    return asset?.kind === 'image' ? asset : undefined;
  }
  const bound = node.inputs.image?.find(binding => binding.kind === 'asset');
  if (bound?.kind === 'asset' && project.assetIndex[bound.assetId]?.kind === 'image') return project.assetIndex[bound.assetId];
  return (index ?? indexFirstFrames(project)).get(node.id) ?? undefined;
}
