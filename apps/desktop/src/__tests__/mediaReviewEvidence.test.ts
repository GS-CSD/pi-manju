import { mkdtemp, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, mediaReviewContextKey, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { createSceneReviewEvidenceStore } from '../canvas/scene/sceneReviewEvidence';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const jpeg = 'data:image/jpeg;base64,/9j/';
function project(kind: 'code.video' | 'timeline.compose' = 'code.video'): VideoProject {
  const p = createEmptyVideoProject({ id: 'project', title: 'Review', prompt: 'A red ball', initialRevisionId: 'r1', createdAt: '2026-01-01T00:00:00Z' });
  p.graph.nodes.push({ id: 'video', title: 'Video', capabilityId: kind, capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: {}, status: 'draft', approval: 'required', outputAssetIds: ['html'] });
  p.assetIndex.html = { id: 'html', name: 'Code', kind: 'text', uri: 'inline:text', text: '<canvas></canvas>', createdAt: p.createdAt, provenance: { source: 'upload', parentAssetIds: [] } };
  return p;
}
function input(p = project()) {
  return { project: p, nodeId: 'video', requestId: 'capture', sourceKey: mediaReviewContextKey(p, 'video'),
    media: { kind: (p.graph.nodes[0].capabilityId === 'code.video' ? 'code_video' : 'final_video') as 'code_video' | 'final_video', sha256: 'a'.repeat(64), bytes: 123, durationSeconds: 4, width: 640, height: 480 },
    frames: [{ seconds: 0, mimeType: 'image/jpeg' as const, dataUrl: jpeg }, { seconds: 3, mimeType: 'image/jpeg' as const, dataUrl: jpeg }] };
}
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'media-review-')); roots.push(dir);
  return { dir, store: createSceneReviewEvidenceStore(dir) };
}
const review = (p: VideoProject, evidenceId: string) => ({ project: p, nodeId: 'video', evidenceId, requestId: 'review', connectionId: 'vision', modelId: 'model', confirmedImageInput: true as const });

describe('private browser media evidence', () => {
  for (const kind of ['code.video', 'timeline.compose'] as const) {
    it(`restores ${kind} evidence and invalidates changed sources, not unrelated revisions`, async () => {
      const { store, dir } = await setup(), p = project(kind), capture = input(p);
      const { evidenceId } = await store.recordMedia(capture);
      const restored = createSceneReviewEvidenceStore(dir);
      const scope = { project: p, nodeId: 'video' };
      expect(await restored.list(scope)).toMatchObject([{ id: evidenceId, current: true, status: 'completed', acceptance: 'not_assessed', sampleTimes: [0, 3], media: capture.media }]);
      expect((await restored.get({ ...scope, id: evidenceId }))?.images).toEqual([jpeg, jpeg]);
      expect(JSON.stringify(await restored.list(scope))).not.toContain(jpeg);
      p.headRevision = 'unrelated';
      expect((await restored.list(scope))[0].current).toBe(true);
      if (kind === 'code.video') p.assetIndex.html.text = '<canvas>changed</canvas>';
      else p.timeline.fps = p.timeline.fps === 24 ? 30 : 24;
      expect((await restored.list(scope))[0].current).toBe(false);
      await expect(store.recordMedia({ ...capture, project: p, requestId: 'stale' })).rejects.toThrow('stale');
      const run = vi.fn();
      await expect(store.reviewMedia(review(p, evidenceId), run)).rejects.toThrow('stale');
      expect(run).not.toHaveBeenCalled();
    });
  }
  it('uses only persisted frames and a cloned source snapshot; creates a new review record', async () => {
    const { store } = await setup(), p = project(), capture = input(p);
    const { evidenceId } = await store.recordMedia(capture);
    capture.frames[0].dataUrl = 'forged';
    const run = vi.fn(async analysis => {
      expect(analysis.frames).toEqual(input(p).frames);
      expect(analysis.shotPrompt).toContain('A red ball');
      expect(analysis.shotPrompt).toContain('sampling only not full acceptance');
      analysis.frames[0].dataUrl = 'mutated';
      return { summary: 'Sampled frames look good', issues: [] };
    });
    const result = await store.reviewMedia(review(p, evidenceId), run);
    expect(result.evidenceId).not.toBe(evidenceId);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await store.list({ project: p, nodeId: 'video' })).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: evidenceId, status: 'completed', acceptance: 'not_assessed' }),
      expect.objectContaining({ id: result.evidenceId, parentEvidenceId: evidenceId, summary: result.summary, status: 'completed', acceptance: 'not_assessed' })
    ]));
    expect((await store.get({ project: p, nodeId: 'video', id: result.evidenceId }))?.images).toEqual([jpeg, jpeg]);
    await expect(store.reviewMedia(review(p, evidenceId), run)).rejects.toMatchObject({ code: 'SCENE_REVIEW_DUPLICATE' });
  });
  it('rejects cross-node access, forged review frames, invalid captures and corrupt private hashes', async () => {
    const { store, dir } = await setup(), p = project();
    const { evidenceId } = await store.recordMedia(input(p));
    p.graph.nodes.push({ ...p.graph.nodes[0], id: 'other' });
    const run = vi.fn();
    await expect(store.reviewMedia({ ...review(p, evidenceId), nodeId: 'other' }, run)).rejects.toThrow();
    await expect(store.reviewMedia({ ...review(p, evidenceId), frames: input(p).frames } as ReturnType<typeof review>, run)).rejects.toThrow();
    expect(await store.get({ project: p, nodeId: 'other', id: evidenceId })).toBeUndefined();
    for (const frames of [[], [{ seconds: 5, mimeType: 'image/jpeg' as const, dataUrl: jpeg }], [{ seconds: 0, mimeType: 'image/jpeg' as const, dataUrl: 'data:image/jpeg;base64,YWJj' }], [input(p).frames[1], input(p).frames[0]]]) {
      await expect(store.recordMedia({ ...input(p), requestId: 'invalid', frames })).rejects.toThrow();
    }
    const folder = join(dir, (await readdir(dir))[0]);
    const path = join(folder, `${evidenceId}.json`), raw = JSON.parse(await readFile(path, 'utf8'));
    raw.context.goals.title = 'forged';
    await writeFile(path, JSON.stringify(raw));
    await expect(store.reviewMedia(review(p, evidenceId), run)).rejects.toThrow();
    expect(await store.get({ project: p, nodeId: 'video', id: evidenceId })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });
  it('tracks the latest output hash while preserving old history and refuses child reviews', async () => {
    const { store } = await setup(), p = project();
    const first = await store.recordMedia(input(p));
    const child = await store.reviewMedia(review(p, first.evidenceId), async () => ({ summary: 'sampled', issues: [] }));
    await new Promise(resolve => setTimeout(resolve, 2));
    const second = await store.recordMedia({ ...input(p), requestId: 'second', media: { ...input(p).media, sha256: 'b'.repeat(64) } });
    const rows = await store.list({ project: p, nodeId: 'video' });
    expect(rows.find(row => row.id === first.evidenceId)?.current).toBe(false);
    expect(rows.find(row => row.id === child.evidenceId)?.current).toBe(false);
    expect(rows.find(row => row.id === second.evidenceId)?.current).toBe(true);
    const run = vi.fn();
    await expect(store.reviewMedia({ ...review(p, first.evidenceId), requestId: 'old' }, run)).rejects.toThrow('stale');
    await expect(store.reviewMedia({ ...review(p, child.evidenceId), requestId: 'child' }, run)).rejects.toThrow();
    expect((await store.get({ project: p, nodeId: 'video', id: first.evidenceId }))?.record.current).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it('does not publish a current review if a newer output arrives during model analysis', async () => {
    const { store } = await setup(), p = project();
    const parent = await store.recordMedia(input(p));
    await expect(store.reviewMedia(review(p, parent.evidenceId), async () => {
      await store.recordMedia({ ...input(p), requestId: 'new-output', media: { ...input(p).media, sha256: 'b'.repeat(64) } });
      return { summary: 'old frames', issues: [] };
    })).rejects.toThrow('changed');
    expect((await store.list({ project: p, nodeId: 'video' })).find(row => row.parentEvidenceId)?.status).toBe('failed');
  });
  it('persists the sampled issue list with the parent video identity', async () => {
    const { store, dir } = await setup(), p = project();
    const parent = await store.recordMedia(input(p));
    const analysis = { summary: 'Visible issue', issues: [{ seconds: 3, category: 'framing', severity: 'low' as const, detail: 'cut off', suggestion: 'reframe' }] };
    const result = await store.reviewMedia(review(p, parent.evidenceId), async () => analysis);
    const row = (await createSceneReviewEvidenceStore(dir).list({ project: p, nodeId: 'video' })).find(item => item.id === result.evidenceId);
    expect(row?.analysis).toEqual(analysis);
  });
  it('cancels before asynchronous lookup without calling the model', async () => {
    const { store } = await setup(), p = project();
    const { evidenceId } = await store.recordMedia(input(p));
    const run = vi.fn();
    const pending = store.reviewMedia(review(p, evidenceId), run);
    store.cancel('review');
    await expect(pending).rejects.toMatchObject({ code: 'PI_CANCELLED' });
    expect(run).not.toHaveBeenCalled();
  });
  it('never promotes cancelled reviews and preserves the original capture', async () => {
    const { store } = await setup(), p = project();
    const { evidenceId } = await store.recordMedia(input(p));
    const pending = store.reviewMedia(review(p, evidenceId), async () => {
      store.cancel('review');
      return { summary: 'late success', issues: [] };
    });
    await expect(pending).rejects.toMatchObject({ code: 'PI_CANCELLED' });
    expect(await store.list({ project: p, nodeId: 'video' })).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: evidenceId, status: 'completed' }),
      expect.objectContaining({ parentEvidenceId: evidenceId, status: 'cancelled', acceptance: 'not_assessed' })
    ]));
  });
});
