import { removeTestDatabase } from "./removeTestDatabase";
import { expect, it } from 'vitest';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmptyVideoProject, fullBlenderSceneSchema } from '@jarvis/runtime/videoStudio/browser';
import { parseStudioScenePlan, parseStudioSceneJson, assertRenderableScenePlan } from '../canvas/scene/studioSceneValidation';
import { scenePlanFingerprint } from '../canvas/scene/renderEvidence';
import { buildWebSceneDraft } from '../canvas/drafts/webSceneDraft';
import { publicPiToolFailure } from '../agent/tools/errors';
import { createProjectDatabase } from '../projectDatabase';

const source = { version: 2, kind: 'blender-program', title: 'Scene', script: 'import bpy\nbpy.ops.mesh.primitive_cube_add()' };
const project = () => createEmptyVideoProject({ id: 'p', title: 'p', prompt: 'goal', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
it('accepts v2 source without pretending to inspect objects and keeps empty v1 rejection', () => {
  expect(assertRenderableScenePlan(parseStudioSceneJson(JSON.stringify(source)))).toEqual(fullBlenderSceneSchema.parse(source));
  expect(() => assertRenderableScenePlan(parseStudioScenePlan({ version: 1, objects: [] }))).toThrow();
  expect(() => parseStudioSceneJson('{')).toThrow();
});
it('maps invalid source to host-owned issues without leaking source or unknown keys', () => {
  const secret = 'RAW_PRIVATE_MODEL_CODE';
  for (const value of [
    { ...source, script: secret + '\0' }, { ...source, script: secret.repeat(20_000) },
    { ...source, kind: secret }, { ...source, [secret]: secret },
    { ...source, output: { aspectRatio: secret, resolution: secret } }, { ...source, script: { [secret]: secret } },
    { ...source, version: secret }
  ]) {
    let failure;
    try { parseStudioScenePlan(value); } catch (error) { failure = publicPiToolFailure(error); }
    expect(failure?.code).toBe('scene_plan_invalid');
    expect(JSON.stringify(failure)).not.toContain(secret);
    expect(failure?.issues?.length).toBeGreaterThan(0);
  }
});
it('validates union fingerprints and binds the full source, including whitespace', () => {
  const plan = fullBlenderSceneSchema.parse(source);
  expect(scenePlanFingerprint(plan)).toBe(scenePlanFingerprint({ ...plan, output: { resolution: '720p', aspectRatio: '16:9' } }));
  expect(scenePlanFingerprint({ ...plan, script: plan.script + '\n' })).not.toBe(scenePlanFingerprint(plan));
  expect(scenePlanFingerprint(parseStudioScenePlan({ version: 1, objects: [] }))).toMatch(/^[a-f0-9]{64}$/);
  expect(() => scenePlanFingerprint({ ...plan, script: '\0' })).toThrow();
});
it('uses the original addNode proposal while distinguishing full-source capability and approval', () => {
  const p = project(), before = JSON.stringify(p);
  const result = buildWebSceneDraft(p, 'Build full scene', source);
  const operation = result.proposal.operations.find(op => op.type === 'addNode');
  expect(operation?.type === 'addNode' && operation.node).toMatchObject({ capabilityId: 'model.generate', status: 'draft', approval: 'required', params: { modelingPlan: fullBlenderSceneSchema.parse(source) }, outputAssetIds: [] });
  expect(result).toMatchObject({ reviewOnly: true, applied: false, executed: false });
  expect(result.proposal.summary).toContain('尚未执行');
  expect(result.proposal.missingInputs?.join(' ')).toContain('OS 隔离');
  expect(result.proposal.missingInputs?.join(' ')).not.toContain('基础几何');
  expect(JSON.stringify(p)).toBe(before);
});
it('lists v2 history with unknown zero counts rather than inferring script objects', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'jarvis-v2-contract-'));
  const db = createProjectDatabase(path.join(directory, 'projects.sqlite'));
  try {
    const p = project();
    p.graph.nodes.push({ id: 'n', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'Ball', shape: 'sphere' }] } }, status: 'draft', approval: 'required', outputAssetIds: [] });
    await db.save({ project: p, expectedVersion: null });
    p.graph.nodes[0].params.modelingPlan = fullBlenderSceneSchema.parse(source);
    p.headRevision = 'r2';
    await db.save({ project: p, expectedVersion: 1 });
    const versions = await db.listModelingVersions({ projectId: p.id, nodeId: 'n' });
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ objects: 0, cameras: 0 });
    expect(versions[1].objects).toBe(1);
  } finally { await db.close(); await removeTestDatabase(directory); }
});
