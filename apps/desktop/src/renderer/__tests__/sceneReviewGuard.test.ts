import { expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { assertSceneReviewCurrent } from '../videoStudio/modeling/sceneReviewGuard';
function project() {
  const p = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  p.graph.nodes.push({ id: 'n', title: 'scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [] } }, status: 'draft', approval: 'required', outputAssetIds: [] });
  return p;
}
it('rejects old conclusions and pending fixes when scene, goals, identity or revision change', () => {
  const source = { nodeId: 'n', contextKey: sceneReviewContextKey(project(), 'n') };
  expect(() => assertSceneReviewCurrent(project(), source)).not.toThrow();
  for (const change of [
    (p: ReturnType<typeof project>) => { p.id = 'other'; },
    (p: ReturnType<typeof project>) => { p.headRevision = 'new'; },
    (p: ReturnType<typeof project>) => { p.graph.nodes[0].params.modelingPlan = { version: 1, background: '#ffffff', objects: [] }; },
    (p: ReturnType<typeof project>) => { p.brief.prompt = 'new goal'; },
    (p: ReturnType<typeof project>) => { p.graph.nodes = []; }
  ]) { const p = project(); change(p); expect(() => assertSceneReviewCurrent(p, source)).toThrow('旧截图'); }
});
