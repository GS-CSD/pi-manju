import type { VideoProject } from './model';
import { modelingScenePlanSchema } from './fullBlenderScene';

/** Deterministic JSON for cross-host/browser equality, not a cryptographic signature. */
export function sceneReviewCanonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(sceneReviewCanonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${sceneReviewCanonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}
export function sceneReviewPlanKey(plan: unknown): string {
  return sceneReviewCanonical(modelingScenePlanSchema.parse(plan));
}

/** Include referenced project data: same revision alone is not proof of unchanged inputs. */
export function sceneReviewContext(project: VideoProject, nodeId: string) {
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node || node.capabilityId !== 'model.generate') throw Error('场景复核节点不可用');
  const { modelingPlan, ...params } = node.params;
  const nodeIds = new Set([nodeId]);
  // Trace only incoming dependencies. Unrelated scenes do not become part of a scene snapshot.
  for (;;) {
    const count = nodeIds.size;
    for (const edge of project.graph.edges) if (nodeIds.has(edge.targetNodeId)) nodeIds.add(edge.sourceNodeId);
    if (count === nodeIds.size) break;
  }
  const upstream = project.graph.nodes.filter(item => item.id !== nodeId && nodeIds.has(item.id));
  const assetIds = new Set<string>();
  for (const item of [node, ...upstream]) {
    item.outputAssetIds.forEach(id => assetIds.add(id));
    const refs=item.params.shotModelImages;
    if(item.capabilityId==='storyboard.plan'&&refs&&typeof refs==='object'&&!Array.isArray(refs)){
      for(const ref of Object.values(refs))if(ref&&typeof ref==='object'&&!Array.isArray(ref)&&typeof ref.assetId==='string')assetIds.add(ref.assetId);
    }
    Object.values(item.inputs).flat().forEach(binding => { if (binding.kind === 'asset') assetIds.add(binding.assetId); });
  }
  for (const card of [...(project.brief.characterCards ?? []), ...(project.brief.sceneCards ?? [])]) card.referenceAssetIds?.forEach(id => assetIds.add(id));
  return {
    projectId: project.id, nodeId, baseRevision: project.headRevision,
    plan: modelingScenePlanSchema.parse(modelingPlan),
    goals: { brief: project.brief, params, title: node.title, description: node.description, inputs: node.inputs,
      // Upstream outputs and reference metadata can change without changing the scene JSON.
      edges: project.graph.edges.filter(edge => nodeIds.has(edge.targetNodeId)),
      assets: Object.fromEntries([...assetIds].sort().map(id => [id, project.assetIndex[id] ?? null])), upstream }
  };
}
export function sceneReviewContextKey(project: VideoProject, nodeId: string): string {
  return sceneReviewCanonical(sceneReviewContext(project, nodeId));
}
