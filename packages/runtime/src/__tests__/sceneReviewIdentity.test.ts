import { expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey, sceneReviewPlanKey } from '../videoStudio/browser';
function project() {
  const p = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  p.graph.nodes.push({ id: 'n', title: 'scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: { image: [{ kind: 'asset', assetId: 'ref' }] }, params: { modelingPlan: { version: 1, objects: [] } }, status: 'draft', approval: 'required', outputAssetIds: [] });
  return p;
}
it('binds goals, reference assets, input edges and node metadata even without a revision bump', () => {
  const original = sceneReviewContextKey(project(), 'n');
  for (const change of [
    (p: ReturnType<typeof project>) => { p.graph.nodes[0].title = 'different'; },
    (p: ReturnType<typeof project>) => { p.graph.nodes[0].params.prompt = 'different'; },
    (p: ReturnType<typeof project>) => { p.brief.prompt = 'different'; },
    (p: ReturnType<typeof project>) => { p.headRevision = 'r2'; },
    (p: ReturnType<typeof project>) => { p.graph.edges.push({ id: 'e', sourceNodeId: 'ref', sourcePortId: 'image', targetNodeId: 'n', targetPortId: 'image' }); },
    (p: ReturnType<typeof project>) => { p.assetIndex.ref = { id: 'ref', kind: 'image', name: 'ref', uri: '/new.png', provenance: { source: 'upload', parentAssetIds: [] }, createdAt: p.createdAt }; }
  ]) { const p = project(); change(p); expect(sceneReviewContextKey(p, 'n')).not.toBe(original); }
});
it('canonicalizes plan keys and refuses missing modeling nodes', () => {
  expect(sceneReviewPlanKey({ objects: [], version: 1 })).toBe(sceneReviewPlanKey({ version: 1, objects: [] }));
  expect(() => sceneReviewContextKey(project(), 'missing')).toThrow();
});
