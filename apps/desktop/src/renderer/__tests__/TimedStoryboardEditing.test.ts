import { describe, expect, it, vi } from 'vitest';
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, planTimedShots, formatShotTable, type ShotDraft, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { appendEditingInputs, connectMediaToEditing, editingInputs, editTimelineNode, pendingEditingAssets } from '../videoStudio/editing/editingNode';

function fixture() {
  const p = createEmptyVideoProject({ id: 'p', title: 'Edit', prompt: 'Film', initialRevisionId: 'r1', createdAt: '2026-11-12T00:00:00Z' });
  const table = { shared: '', rows: [{ duration: 2.876, description: 'Frame', motion: 'Pan', source: '' }] };
  const [frame, first, second] = planTimedShots('board', table, [2]);
  function add(id: string, kind: 'image' | 'video', timing?: ShotDraft) {
    p.graph.nodes.push({ id, title: id, capabilityId: `${kind}.generate`, capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: timing?.prompt ?? 'Generate media', ...(timing && { timedShot: timing.shot, duration: timing.shot.request }) }, status: 'succeeded', approval: 'required', outputAssetIds: [id] });
    p.assetIndex[id] = { id, name: id, kind, uri: `https://media.example/${id}`, durationSeconds: 5, createdAt: p.createdAt, provenance: { source: 'generated', nodeId: id, parentAssetIds: [] } };
  }
  add('frame', 'image', frame);
  add('second', 'video', second);
  add('plain', 'image');
  add('first', 'video', first);
  add('last', 'video');
  p.graph.nodes.push({ ...p.graph.nodes[2], id: 'edit', capabilityId: 'timeline.compose', outputAssetIds: [], status: 'draft' });
  p.graph.nodes.push({ ...p.graph.nodes[2], id: 'board', capabilityId: 'storyboard.plan', params: { prompt: formatShotTable(table) }, outputAssetIds: [], status: 'draft' });
  p.graph.edges.push({ id: 'source', sourceNodeId: 'board', sourcePortId: 'storyboard', targetNodeId: 'frame', targetPortId: 'prompt' });
  for (const id of ['first', 'second']) p.graph.edges.push({ id: `frame_${id}`, sourceNodeId: 'frame', sourcePortId: 'image', targetNodeId: id, targetPortId: 'image' });
  return applyProjectPatch(p, { baseRevision: p.headRevision, operations: connectMediaToEditing(p, 'edit') }, createVideoStudioCapabilityRegistry().asValidationMap(), { revisionId: 'connected', now: p.updatedAt }).project;
}
const pending = (p: VideoProject) => pendingEditingAssets(p, 'edit').map(asset => asset.id);
const append = (p: VideoProject, ids = pending(p), read = vi.fn(async () => 5)) => appendEditingInputs(p, 'edit', ids, new AbortController().signal, read);

describe('timed storyboard editing', () => {
  it('skips new and legacy first-frame inputs, groups reversed parts and trims to milliseconds after existing visuals', async () => {
    const p = fixture();
    expect(p.graph.edges.some(e => e.sourceNodeId === 'frame' && e.targetNodeId === 'edit')).toBe(false);
    p.graph.edges.push({ id: 'legacy', sourceNodeId: 'frame', sourcePortId: 'image', targetNodeId: 'edit', targetPortId: 'media' });
    expect(editingInputs(p, 'edit').find(input => input.node.id === 'frame')?.assets).toHaveLength(1);
    expect(pending(p)).toEqual(['first', 'second', 'plain', 'last']);
    const existing = editTimelineNode(p, 'edit', await append(p, ['plain']), p.headRevision, 'existing');
    existing.timeline.tracks[0].locked = true;
    const read = vi.fn(async () => 4);
    const ops = await append(existing, ['second', 'last', 'first'], read);
    expect(read).toHaveBeenCalledTimes(2);
    const next = editTimelineNode(existing, 'edit', ops, existing.headRevision, 'done');
    expect(next.timeline.clips.map(c => [c.assetId, c.startSeconds, c.sourceOutSeconds])).toEqual([
      ['plain', 0, 3], ['first', 3, 2], ['second', 5, 0.876], ['last', 5.876, 5],
    ]);
    expect(pending(next)).toEqual([]);
  });

  it('blocks short real media despite nominal duration, without returning a partial patch', async () => {
    const p = fixture(), before = JSON.stringify(p);
    await expect(append(p, pending(p), vi.fn(async () => 1.124))).rejects.toThrow(/时长不足/);
    expect(JSON.stringify(p)).toBe(before);
  });

  it('rejects incomplete requests, duplicate requests, and already inserted parts', async () => {
    const p = fixture();
    await expect(append(p, ['first'])).rejects.toThrow(/完整/);
    await expect(append(p, ['first', 'second', 'first'])).rejects.toThrow(/重复/);
    const prior = editTimelineNode(p, 'edit', await append(p, ['last']), p.headRevision, 'prior');
    prior.timeline.clips[0].assetId = 'first';
    await expect(append(prior)).rejects.toThrow(/已加入/);
  });

  it.each([
    ['invalid', /关联无效/], ['stale', /不一致/], ['gap', /不连续/], ['duplicate', /重复/], ['replaced-frame', /首帧已变化/],
    ['missing', /缺段/], ['disconnected', /未连接/], ['pending', /缺少/], ['multiple', /多个候选/],
  ] as const)('blocks %s before reading media', async (reason, message) => {
    const p = fixture(), second = p.graph.nodes.find(node => node.id === 'second')!;
    switch (reason) {
      case 'invalid': second.params.timedShot = {}; break;
      case 'replaced-frame': p.assetIndex.second.provenance.parentAssetIds = ['other-frame']; break;
      case 'stale': p.graph.nodes.find(node => node.id === 'board')!.params.prompt = 'Changed'; break;
      case 'gap': Object.assign(second.params.timedShot!, { start: 2.001 }); break;
      case 'duplicate': Object.assign(second.params.timedShot!, { order: 1 }); break;
      case 'missing': p.graph.nodes = p.graph.nodes.filter(node => node !== second); break;
      case 'disconnected': p.graph.edges = p.graph.edges.filter(edge => edge.sourceNodeId !== second.id); break;
      case 'pending': second.status = 'draft'; break;
      case 'multiple': second.outputAssetIds.push('last'); break;
    }
    const read = vi.fn(async () => 5);
    expect(() => connectMediaToEditing(p, 'edit')).not.toThrow();
    await expect(append(p, pending(p), read)).rejects.toThrow(message);
    expect(read).not.toHaveBeenCalled();
    expect(p.timeline.clips).toEqual([]);
  });
});
