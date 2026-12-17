import type { VideoProject } from './model';
import { codeVideoSource, parseCodeVideoHtml } from './codeVideo';
import { sceneReviewCanonical } from './sceneReviewIdentity';

/** Source identity excludes derived export bookkeeping, which must not stale its own result. */
export function mediaReviewContext(project: VideoProject, nodeId: string) {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node || !['code.video', 'timeline.compose'].includes(node.capabilityId)) throw Error('视频证据需要代码视频或剪辑节点');
  const cardRefs = [...(project.brief.characterCards ?? []), ...(project.brief.sceneCards ?? [])].flatMap(card => card.referenceAssetIds ?? []);
  if (node.capabilityId === 'code.video') {
    const code = codeVideoSource(node, project.assetIndex);
    if (!code) throw Error('代码视频没有可验证的 HTML');
    const nodeIds = new Set([nodeId]);
    for (let i = 0; i < project.graph.nodes.length; i++) {
      const size = nodeIds.size;
      project.graph.edges.forEach(edge => { if (nodeIds.has(edge.targetNodeId)) nodeIds.add(edge.sourceNodeId); });
      if (size === nodeIds.size) break;
    }
    const edges = project.graph.edges.filter(edge => nodeIds.has(edge.targetNodeId));
    const upstream = project.graph.nodes.filter(item => item.id !== nodeId && nodeIds.has(item.id));
    const refs = [...new Set([...Object.values(node.inputs).flat().filter(binding => binding.kind === 'asset').map(binding => binding.assetId),
      ...upstream.flatMap(item => [...item.outputAssetIds, ...Object.values(item.inputs).flat().filter(binding => binding.kind === 'asset').map(binding => binding.assetId)]), ...cardRefs])];
    return { projectId: project.id, nodeId, baseRevision: project.headRevision,
      plan: { kind: 'code_video' as const, html: parseCodeVideoHtml(code), params: node.params },
      goals: { brief: project.brief, title: node.title, inputs: node.inputs,
        edges, upstream,
        references: Object.fromEntries(refs.map(id => [id, project.assetIndex[id] ?? null])) } };
  }
  const assets = [...new Set([...project.timeline.clips.map(clip => clip.assetId), ...cardRefs])];
  return { projectId: project.id, nodeId, baseRevision: project.headRevision,
    plan: { kind: 'final_video' as const, timeline: project.timeline, settings: project.renderSettings },
    goals: { brief: project.brief, title: node.title,
      assets: Object.fromEntries(assets.map(id => [id, project.assetIndex[id] ?? null])) } };
}
export function mediaReviewContextKey(project: VideoProject, nodeId: string): string {
  const { baseRevision: _revision, ...source } = mediaReviewContext(project, nodeId);
  return sceneReviewCanonical(source);
}
