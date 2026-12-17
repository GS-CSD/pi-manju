import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewPlanKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createSceneReviewEvidenceStore } from '../canvas/scene/sceneReviewEvidence';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'scene-review-')); roots.push(dir);
  return { dir, store: createSceneReviewEvidenceStore(dir) };
}
function project(): VideoProject {
  const p = createEmptyVideoProject({ id: 'project', title: 'Review', prompt: 'A red ball', initialRevisionId: 'r1', createdAt: '2026-01-01T00:00:00Z' });
  p.graph.nodes.push({ id: 'scene', title: 'Ball', capabilityId: 'model.generate', capabilityVersion: '1',
    position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'Ball', shape: 'sphere' }] } },
    status: 'draft', approval: 'required', outputAssetIds: [] });
  return p;
}
// Signature-only fixture: the store must not claim to have decoded or visually validated it.
const png = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
const input = (p = project()) => ({ project: p, selectedNodeId: 'scene', requestId: 'request-1', request: 'Review this scene', imageDataUrls: [png], visualReview: true as const,
  reviewCapture: { camera: { position: [1, 2, 3] as [number, number, number], target: [0, 0, 0] as [number, number, number] }, endpoint: 'end', timeSeconds: 4 } });
const listing = (p = project()) => ({ project: p, nodeId: 'scene' });

describe('private browser scene review evidence', () => {
  it('persists before running and records actual reply without inferring acceptance; survives restart', async () => {
    const { store, dir } = await setup();
    const result = await store.review(input(), async () => {
      expect(await store.list(listing())).toMatchObject([{ status: 'running', current: true, imageCount: 1 }]);
      return { text: 'Visual passed! (agent claim)', engine: 'pi' as const, model: 'test', provider: 'test-provider', extra: 42 };
    });
    expect(result.extra).toBe(42);
    const rows = await createSceneReviewEvidenceStore(dir).list(listing());
    expect(rows).toMatchObject([{ id: result.sceneReviewEvidenceId, status: 'completed', summary: result.text, acceptance: 'not_assessed', source: 'browser_webgl', model: 'test', engine: 'pi', current: true }]);
    expect(JSON.stringify(rows)).not.toContain(png);
    expect(JSON.stringify(rows)).not.toContain(dir);
    expect(JSON.stringify(rows)).not.toMatch(/dataUrl|sha256|provider|goalHash|provenance/);
    const subdirs = await readdir(dir); expect(subdirs[0]).toMatch(/^[a-f0-9]{64}$/);
    const files = (await readdir(join(dir, subdirs[0]))).filter(name => name.endsWith('.json'));
    const record = JSON.parse(await readFile(join(dir, subdirs[0], files[0]), 'utf8'));
    expect(record).toMatchObject({ reply: { text: result.text }, provenance: 'browser_supplied', images: [{ dataUrl: png, sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }] });
  });
  it('rejects an old captured plan before invoking the model and keeps the reviewed scene snapshot after restart', async () => {
    const { store, dir } = await setup();
    const p = project(), oldKey = sceneReviewPlanKey(p.graph.nodes[0].params.modelingPlan);
    p.graph.nodes[0].params.modelingPlan = { version: 1, background: '#ffffff', objects: [] };
    let calls = 0;
    await expect(store.review({ ...input(p), reviewCapture: { ...input().reviewCapture, planKey: oldKey } }, async () => { calls++; return { text: 'old passed' }; })).rejects.toThrow('截图');
    expect(calls).toBe(0);
    await store.review({ ...input(p), requestId: 'fresh', reviewCapture: { ...input().reviewCapture, planKey: sceneReviewPlanKey(p.graph.nodes[0].params.modelingPlan) } }, async () => ({ text: 'review' }));
    const folder = join(dir, (await readdir(dir))[0]);
    const filename = (await readdir(folder)).find(name => name.endsWith('.json'))!;
    const record = JSON.parse(await readFile(join(folder, filename), 'utf8'));
    expect(record.context.plan.background).toBe('#ffffff');
    expect(record.context.goals.brief.prompt).toBe(p.brief.prompt);
    const changed = structuredClone(p); changed.graph.nodes[0].params.prompt = 'new target';
    expect((await createSceneReviewEvidenceStore(dir).list(listing(changed)))[0].current).toBe(false);
    expect((await createSceneReviewEvidenceStore(dir).list(listing(p)))[0].current).toBe(true);
  });
  it('keeps legacy evidence readable but never current without a persisted context snapshot', async () => {
    const { store, dir } = await setup();
    const result = await store.review(input(), async () => ({ text: 'review' }));
    const folder = join(dir, (await readdir(dir))[0]), file = join(folder, `${result.sceneReviewEvidenceId}.json`);
    const stored = JSON.parse(await readFile(file, 'utf8'));
    delete stored.context;
    await writeFile(file, JSON.stringify(stored));
    expect((await store.list(listing()))[0]).toMatchObject({ status: 'completed', current: false });
    expect((await store.get({ ...listing(), id: result.sceneReviewEvidenceId }))?.images).toEqual([png]);
  });
  it('invalidates changed reference asset metadata even at the same scene/revision', async () => {
    const { store } = await setup(), p = project();
    p.graph.nodes[0].inputs.image = [{ kind: 'asset', assetId: 'ref' }];
    await store.review(input(p), async () => ({ text: 'review' }));
    p.assetIndex.ref = { id: 'ref', name: 'ref', kind: 'image', uri: '/different.png', provenance: { source: 'upload', parentAssetIds: [] }, createdAt: p.createdAt };
    expect((await store.list(listing(p)))[0].current).toBe(false);
  });
  it('rejects oversized bound context before a claim and excludes unrelated assets', async () => {
    const { store, dir } = await setup();
    const p = project();
    for (let i = 0; i < 12; i++) p.assetIndex[`text${i}`] = { id: `text${i}`, name: 'large', kind: 'text', uri: 'inline:text', text: '字'.repeat(190_000), createdAt: p.createdAt, provenance: { source: 'upload', parentAssetIds: [] } };
    const reply = await store.review(input(p), async () => ({ text: 'review' }));
    expect(reply.sceneReviewEvidenceId).toBeTruthy();
    const folder = join(dir, (await readdir(dir))[0]);
    const before = await readdir(folder);
    p.graph.nodes[0].inputs.text = Object.keys(p.assetIndex).map(assetId => ({ kind: 'asset' as const, assetId }));
    let calls = 0;
    await expect(store.review({ ...input(p), requestId: 'too-large' }, async () => { calls++; return { text: 'wrong' }; })).rejects.toMatchObject({ code: 'SCENE_REVIEW_CAPACITY' });
    expect(calls).toBe(0);
    expect(await readdir(folder)).toEqual(before);
  });
  it('gets only scoped, validated screenshots and summary without exposing private record fields', async () => {
    const { store, dir } = await setup();
    const reply = await store.review(input(), async () => ({ text: 'review reply' }));
    const getInput = { ...listing(), id: reply.sceneReviewEvidenceId };
    const evidence = await createSceneReviewEvidenceStore(dir).get(getInput);
    expect(evidence).toEqual({ record: (await store.list(listing()))[0], images: [png] });
    expect(JSON.stringify(evidence)).not.toMatch(/dataUrl|sha256|goalHash|provenance/);
    expect(JSON.stringify(evidence)).not.toContain(dir);
    expect(evidence).not.toHaveProperty('request');
    expect(await store.get({ ...getInput, id: '../escape' })).toBeUndefined();
    expect(await store.get({ ...getInput, project: { ...project(), id: 'other' } })).toBeUndefined();
    expect(await store.get({ ...getInput, nodeId: 'missing-node' })).toBeUndefined();
    const otherNode = project(); otherNode.graph.nodes.push({ ...otherNode.graph.nodes[0], id: 'other-scene' });
    expect(await store.get({ ...getInput, project: otherNode, nodeId: 'other-scene' })).toBeUndefined();
    const folder = join(dir, (await readdir(dir))[0]);
    const path = join(folder, `${reply.sceneReviewEvidenceId}.json`);
    const record = JSON.parse(await readFile(path, 'utf8'));
    record.images[0].sha256 = '0'.repeat(64);
    await writeFile(path, JSON.stringify(record));
    expect(await store.get(getInput)).toBeUndefined();
    await writeFile(path, 'x'.repeat(2_000_001));
    expect(await store.get(getInput)).toBeUndefined();
  });
  it('invalidates revision, scene, brief and node goals independently and snapshots before run', async () => {
    const { store } = await setup(); const p = project();
    await store.review(input(p), async () => { p.headRevision = 'r2'; return { text: 'review' }; });
    expect((await store.list(listing(p)))[0].current).toBe(false);
    for (const change of [
      (p: VideoProject) => { p.headRevision = 'r3'; },
      (p: VideoProject) => { (p.graph.nodes[0].params.modelingPlan as Record<string, unknown>).background = '#000000'; },
      (p: VideoProject) => { p.brief.prompt = 'A blue cube'; },
      (p: VideoProject) => { p.graph.nodes[0].params.goal = 'different'; }
    ]) {
      const changed = project(); change(changed);
      expect((await store.list(listing(changed)))[0].current).toBe(false);
    }
    expect(await store.list(listing({ ...project(), id: 'other' }))).toEqual([]);
  });
  it('atomically reserves project/request identity across stores and restart, without rerunning', async () => {
    const { store, dir } = await setup();
    let calls = 0;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const started = store.review(input(), async () => { calls++; await pending; return { text: 'original' }; });
    // Wait until the first invocation owns the persistent claim and is running.
    while (!calls) await new Promise(resolve => setTimeout(resolve, 1));
    const other = createSceneReviewEvidenceStore(dir);
    await expect(other.review(input(), async () => { calls++; return { text: 'duplicate' }; }))
      .rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    release(); await started;
    await expect(createSceneReviewEvidenceStore(dir).review(input(), async () => { calls++; return { text: 'retry' }; }))
      .rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    expect(calls).toBe(1);
    // Request identity is scoped to project, not global.
    await other.review(input({ ...project(), id: 'other-project' }), async () => { calls++; return { text: 'other' }; });
    expect(calls).toBe(2);
  });
  it('cancels during pre-run persistence without invoking the model and rejects same-store duplicates', async () => {
    const { store } = await setup(); let calls = 0;
    const run = async () => { calls++; return { text: 'must not run' }; };
    const pending = store.review(input(), run);
    const duplicate = store.review(input(), run);
    store.cancel('request-1');
    await expect(duplicate).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    await expect(pending).rejects.toMatchObject({ code: 'PI_CANCELLED' });
    expect(calls).toBe(0);
    expect(await store.list(listing())).toMatchObject([{ status: 'cancelled' }]);
    // Active registration was cleaned up; persistent identity still prevents reruns.
    await expect(store.review(input(), run)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
    expect(calls).toBe(0);
  });
  it('does not accept a late successful reply after cancellation', async () => {
    const { store } = await setup();
    let release!: () => void;
    const wait = new Promise<void>(resolve => { release = resolve; });
    let started = false;
    const pending = store.review(input(), async () => { started = true; await wait; return { text: 'late reply' }; });
    while (!started) await new Promise(resolve => setTimeout(resolve, 1));
    store.cancel('request-1'); release();
    await expect(pending).rejects.toMatchObject({ code: 'PI_CANCELLED' });
    expect(await store.list(listing())).toMatchObject([{ status: 'cancelled', summary: 'late reply', acceptance: 'not_assessed' }]);
    store.cancel('unknown');
  });
  it('allows legacy capture omission and time zero, retaining browser-supplied provenance', async () => {
    const { store } = await setup();
    await store.review({ ...input(), reviewCapture: undefined }, async () => ({ text: 'legacy' }));
    await store.review({ ...input(), requestId: 'zero-time', reviewCapture: { ...input().reviewCapture, timeSeconds: 0 } }, async () => ({ text: 'zero' }));
    expect(await store.list(listing())).toEqual(expect.arrayContaining([
      expect.objectContaining({ requestId: 'zero-time', capture: expect.objectContaining({ timeSeconds: 0 }), acceptance: 'not_assessed' }),
      expect.objectContaining({ requestId: 'request-1', source: 'browser_webgl' })
    ]));
  });
  it('records failure/cancellation and rethrows the same error', async () => {
    const { store } = await setup();
    for (const [code, status] of [['OTHER', 'failed'], ['PI_CANCELLED', 'cancelled']]) {
      const error = Object.assign(new Error('original failure'), { code });
      await expect(store.review({ ...input(), requestId: code }, async () => { throw error; })).rejects.toBe(error);
      expect(await store.list(listing())).toEqual(expect.arrayContaining([expect.objectContaining({ requestId: code, status })]));
    }
  });
  it('preserves original run failure even if final persistence fails; restart never promotes running', async () => {
    const { store, dir } = await setup(); const failure = new Error('run failed');
    let saved: Buffer | undefined, folder = '', name = '';
    await expect(store.review(input(), async () => {
      folder = (await readdir(dir))[0]; name = (await readdir(join(dir, folder))).find(name => name.endsWith('.json'))!;
      saved = await readFile(join(dir, folder, name));
      await rm(join(dir, folder), { recursive: true }); await writeFile(join(dir, folder), 'not a directory');
      throw failure;
    })).rejects.toBe(failure);
    await rm(join(dir, folder));
    // Recover the durable pre-run snapshot as after a host crash.
    const { mkdir } = await import('node:fs/promises'); await mkdir(join(dir, folder));
    await writeFile(join(dir, folder, name), saved!);
    expect(await createSceneReviewEvidenceStore(dir).list(listing())).toMatchObject([{ status: 'running' }]);
  });
  it('rejects invalid runtime inputs before invoking the agent', async () => {
    const { store } = await setup(); let calls = 0;
    const invalid = [
      { ...input(), requestId: '../escape' }, { ...input(), selectedNodeId: undefined },
      { ...input(), visualReview: undefined }, { ...input(), visualReview: false },
      { ...input(), imageDataUrls: undefined }, { ...input(), imageDataUrls: [] },
      { ...input(), project: { ...project(), schemaVersion: 99 } },
      { ...input(), imageDataUrls: [png, png, png, png] },
      { ...input(), imageDataUrls: ['data:image/png;base64,' + Buffer.from('not png').toString('base64')] },
      { ...input(), imageDataUrls: ['x'.repeat(420001)] },
      { ...input(), reviewCapture: { ...input().reviewCapture, timeSeconds: -1 } }
    ];
    for (const value of invalid) await expect(store.review(value as ReturnType<typeof input>, async () => { calls++; return { text: 'wrong' }; })).rejects.toThrow();
    expect(calls).toBe(0);
  });
  it('rejects entry capacity before running while existing evidence remains readable', async () => {
    const { store, dir } = await setup();
    await store.review(input(), async () => ({ text: 'existing' }));
    const folder = join(dir, (await readdir(dir))[0]);
    for (let index = 0; index < 198; index++) await writeFile(join(folder, `quota-${index}.tmp`), '');
    expect(await readdir(folder)).toHaveLength(200);
    let calls = 0;
    await expect(store.review({ ...input(), requestId: 'over-capacity' }, async () => { calls++; return { text: 'not run' }; }))
      .rejects.toMatchObject({ code: 'SCENE_REVIEW_CAPACITY', message: expect.stringContaining('entry capacity reached') });
    expect(calls).toBe(0);
    expect(await store.list(listing())).toMatchObject([{ summary: 'existing' }]);
    expect(await readdir(folder)).toHaveLength(200);
  });
  it('rejects byte capacity and root project capacity before model invocation', async () => {
    const { store, dir } = await setup();
    await store.review(input(), async () => ({ text: 'existing' }));
    const folder = join(dir, (await readdir(dir))[0]);
    const { open, mkdir } = await import('node:fs/promises');
    const large = await open(join(folder, 'quota.tmp'), 'w');
    try { await large.truncate(32 * 1024 * 1024); } finally { await large.close(); }
    let calls = 0;
    const run = async () => { calls++; return { text: 'not run' }; };
    await expect(store.review({ ...input(), requestId: 'byte-quota' }, run)).rejects.toMatchObject({ code: 'SCENE_REVIEW_CAPACITY', message: expect.stringContaining('byte capacity reached') });
    for (let index = 0; index < 15; index++) await mkdir(join(dir, index.toString(16).padStart(64, '0')));
    await expect(store.review(input({ ...project(), id: 'new-project' }), run)).rejects.toMatchObject({ code: 'SCENE_REVIEW_CAPACITY', message: expect.stringContaining('project capacity reached') });
    expect(calls).toBe(0);
    expect(await store.list(listing())).toMatchObject([{ summary: 'existing' }]);
  });
  it('retains valid 500-character model identifiers on completion', async () => {
    const { store } = await setup();
    const model = 'm'.repeat(500);
    const reply = await store.review(input(), async () => ({ text: 'review', model }));
    expect(reply.model).toBe(model);
    expect(await store.list(listing())).toMatchObject([{ status: 'completed', model }]);
  });
  it('rejects history above the summary cap instead of silently hiding older evidence', async () => {
    const { store, dir } = await setup();
    const reply = await store.review(input(), async () => ({ text: 'review' }));
    const folder = join(dir, (await readdir(dir))[0]);
    const record = JSON.parse(await readFile(join(folder, `${reply.sceneReviewEvidenceId}.json`), 'utf8'));
    for (let index = 0; index < 100; index++) {
      const id = `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
      await writeFile(join(folder, `${id}.json`), JSON.stringify({ ...record, id }));
    }
    await expect(store.list(listing())).rejects.toMatchObject({ code: 'SCENE_REVIEW_HISTORY_LIMIT' });
  });
  it('rejects listings above the directory scan cap instead of returning incomplete summaries', async () => {
    const { store, dir } = await setup();
    await store.review(input(), async () => ({ text: 'review' }));
    const folder = join(dir, (await readdir(dir))[0]);
    // Two existing entries (record and claim) plus 999 claims exceed the 1,000-entry cap.
    for (let index = 0; index < 999; index++) {
      await writeFile(join(folder, `extra-${index}.claim`), 'reserved');
    }
    expect(await readdir(folder)).toHaveLength(1001);
    await expect(store.list(listing())).rejects.toMatchObject({ code: 'SCENE_REVIEW_HISTORY_LIMIT' });
    // Explicit access remains scoped to one file and does not scan the directory.
    const evidenceId = (await readdir(folder)).find(name => name.endsWith('.json'))!.slice(0, -5);
    expect(await store.get({ ...listing(), id: evidenceId })).toMatchObject({ images: [png] });
  });
  it('accepts supported image signatures only, skips corrupt/oversized/symlink files and blocks project symlinks', async () => {
    const { store, dir } = await setup();
    for (const [type, bytes] of [['jpeg', Buffer.from([255, 216, 255])], ['gif', Buffer.from('GIF89a')], ['webp', Buffer.from('RIFF0000WEBP')]] as const) {
      await store.review({ ...input(), requestId: type, imageDataUrls: [`data:image/${type};base64,${bytes.toString('base64')}`] }, async () => ({ text: 'review' }));
    }
    const folder = join(dir, (await readdir(dir))[0]);
    await writeFile(join(folder, '00000000-0000-0000-0000-000000000001.json'), 'x'.repeat(2_000_001));
    await writeFile(join(folder, '00000000-0000-0000-0000-000000000002.json'), '{}');
    await symlink(join(folder, (await readdir(folder))[0]), join(folder, '00000000-0000-0000-0000-000000000003.json'));
    expect(await store.list(listing())).toHaveLength(3);
    const outside = await mkdtemp(join(tmpdir(), 'scene-review-outside-')); roots.push(outside);
    await rm(folder, { recursive: true }); await symlink(outside, folder);
    await expect(store.list(listing())).rejects.toThrow('Unsafe');
    await expect(store.review(input(), async () => ({ text: 'not run' }))).rejects.toThrow('Unsafe');
    expect(await readdir(outside)).toEqual([]);
  });
});
