import { expect, it } from 'vitest';
import { createEmptyVideoProject, fullBlenderSceneSchema, modelingScenePlanSchema, sceneReviewContextKey, sceneReviewPlanKey, webModelingPlanSchema, type JsonObject } from '../videoStudio/browser';
import { fullBlenderSceneSchema as hostSchema } from '../videoStudio';

const source = { version: 2, kind: 'blender-program', title: 'Scene', script: 'import bpy\nbpy.ops.mesh.primitive_cube_add()\n' };
it('exports the strict v2 contract with output defaults from browser and host', () => {
  expect(hostSchema).toBe(fullBlenderSceneSchema);
  expect(modelingScenePlanSchema.parse(source)).toEqual({ ...source, durationSeconds: 8, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } });
  expect(fullBlenderSceneSchema.parse({ ...source, output: {} }).output).toEqual({ aspectRatio: '16:9', resolution: '720p' });
  for (const extra of [{ objects: [] }, { path: '/tmp/scene.blend' }, { output: { path: 'x' } }, { fps: 25 }, { durationSeconds: 121 }, { durationSeconds: 1.5 }, { kind: 'python' }, { title: ' ' }]) {
    expect(modelingScenePlanSchema.safeParse({ ...source, ...extra }).success).toBe(false);
  }
});
it('bounds source in characters and UTF-8 bytes without changing or keyword-filtering it', () => {
  for (const script of ['', ' \n\t', 'x\0y', 'a'.repeat(96_001), '中'.repeat(64_001)]) {
    expect(fullBlenderSceneSchema.safeParse({ ...source, script }).success).toBe(false);
  }
  for (const script of ['a'.repeat(96_000), '中'.repeat(64_000), '😀'.repeat(48_000), 'import os\nimport socket\n']) {
    expect(fullBlenderSceneSchema.parse({ ...source, script }).script).toBe(script);
  }
});
it('preserves the v1 schema, defaults, and 32 object ceiling', () => {
  const v1 = { version: 1, objects: Array.from({ length: 32 }, () => ({ name: 'ball', shape: 'sphere' })) };
  expect(modelingScenePlanSchema.parse(v1)).toEqual(webModelingPlanSchema.parse(v1));
  expect(modelingScenePlanSchema.safeParse({ ...v1, objects: [...v1.objects, v1.objects[0]] }).success).toBe(false);
  expect(modelingScenePlanSchema.safeParse({ version: 1, objects: [], script: 'pass' }).success).toBe(false);
});
it('binds exact source, output and execution parameters to review identity', () => {
  const project = createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  project.graph.nodes.push({ id: 'n', title: 'scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: source }, status: 'draft', approval: 'required', outputAssetIds: [] });
  const key = sceneReviewContextKey(project, 'n');
  expect(sceneReviewPlanKey(source)).toBe(sceneReviewPlanKey(fullBlenderSceneSchema.parse(source)));
  const changes: JsonObject[] = [{ script: source.script + '\n' }, { fps: 30 }, { durationSeconds: 9 }, { output: { aspectRatio: '1:1', resolution: '1080p' } }];
  for (const change of changes) {
    project.graph.nodes[0].params.modelingPlan = { ...source, ...change };
    expect(sceneReviewContextKey(project, 'n')).not.toBe(key);
  }
});
