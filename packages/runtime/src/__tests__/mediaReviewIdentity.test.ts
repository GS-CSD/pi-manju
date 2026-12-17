import { expect, it } from 'vitest';
import { createEmptyVideoProject, mediaReviewContextKey } from '../videoStudio/browser';
function project() {
  const p = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  p.graph.nodes.push({ id: 'n', title: 'code', capabilityId: 'code.video', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: {}, status: 'succeeded', approval: 'required', outputAssetIds: ['html'] });
  p.assetIndex.html = { id: 'html', name: 'code', kind: 'text', uri: 'inline:text', text: '<canvas></canvas>', createdAt: p.createdAt, provenance: { source: 'generated', parentAssetIds: [] } };
  return p;
}
it('keeps the source stable after bookkeeping but invalidates edited HTML or goal', () => {
  const p = project(), key = mediaReviewContextKey(p, 'n');
  p.headRevision = 'r2'; expect(mediaReviewContextKey(p, 'n')).toBe(key);
  p.assetIndex.html.text = '<canvas width="640"></canvas>'; expect(mediaReviewContextKey(p, 'n')).not.toBe(key);
  p.assetIndex.html.text = '<canvas></canvas>'; p.brief.prompt = 'other'; expect(mediaReviewContextKey(p, 'n')).not.toBe(key);
});
it('invalidates transitive input asset changes, not unrelated assets', () => {
  const p = project();
  p.graph.nodes.push({ ...p.graph.nodes[0], id: 'middle', outputAssetIds: [] }, { ...p.graph.nodes[0], id: 'source', outputAssetIds: ['ref'] });
  p.graph.edges.push({ id: 'e1', sourceNodeId: 'source', sourcePortId: 'image', targetNodeId: 'middle', targetPortId: 'image' }, { id: 'e2', sourceNodeId: 'middle', sourcePortId: 'image', targetNodeId: 'n', targetPortId: 'image' });
  p.assetIndex.ref = { ...p.assetIndex.html, id: 'ref', text: 'reference' };
  const key = mediaReviewContextKey(p, 'n');
  p.assetIndex.unrelated = { ...p.assetIndex.html, id: 'unrelated' };
  expect(mediaReviewContextKey(p, 'n')).toBe(key);
  p.assetIndex.ref.text = 'changed';
  expect(mediaReviewContextKey(p, 'n')).not.toBe(key);
});
it('binds final video to timeline, render settings and actual source asset descriptors', () => {
  const p = project(); p.graph.nodes[0].capabilityId = 'timeline.compose';
  const key = mediaReviewContextKey(p, 'n');
  p.headRevision = 'r2'; expect(mediaReviewContextKey(p, 'n')).toBe(key);
  p.renderSettings.width = 720; expect(mediaReviewContextKey(p, 'n')).not.toBe(key);
  expect(() => mediaReviewContextKey(p, 'absent')).toThrow();
});
