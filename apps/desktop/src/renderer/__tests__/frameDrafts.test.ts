import { describe, expect, it } from 'vitest';
import {
  applyProjectPatch,
  createEmptyVideoProject,
  createVideoStudioCapabilityRegistry,
  resolveCanvasAgentInputs,
  type StudioAsset,
  type StudioNode,
  type VideoProject
} from '@jarvis/runtime/videoStudio/browser';
import { buildFrameDrafts } from '../videoStudio/canvas/frameDrafts';
import { finalEditingOperations } from '../videoStudio/editing/finalEditingNode';
import { firstFramePreview } from '../videoStudio/firstFrameSources';

const NOW = '2026-12-27T00:00:00.000Z';
const registry = createVideoStudioCapabilityRegistry().asValidationMap();

function project(): VideoProject {
  return createEmptyVideoProject({ id: 'frames', title: 'Frames', prompt: 'drafts', createdAt: NOW, initialRevisionId: 'r1' });
}
function image(id: string, name = `${id}.png`, uri = `/api/jarvis/studio-image/film/shots/${id}.jpg`): StudioAsset {
  return { id, name, kind: 'image', uri, createdAt: NOW, provenance: { source: 'upload', parentAssetIds: [] } };
}
function source(id: string, outputs: string[], status: StudioNode['status'] = 'succeeded', capabilityId = 'image.generate'): StudioNode {
  return { id, title: id, capabilityId, capabilityVersion: '1', position: { x: 100, y: 100 }, inputs: {}, params: { prompt: id }, approval: 'required', status, outputAssetIds: outputs };
}
function ids() { let n = 0; return (prefix: string) => `${prefix}_${++n}`; }
function apply(p: VideoProject, operations: ReturnType<typeof buildFrameDrafts>['operations']) {
  return applyProjectPatch(p, { baseRevision: p.headRevision, operations }, registry, { revisionId: 'r2', now: NOW }).project;
}

describe('frame video drafts', () => {
  it('creates 1-8 independent first-frame drafts and resolves each exact library image without inventing a model', () => {
    const p = project();
    for (let i = 1; i <= 3; i++) p.assetIndex[`a${i}`] = image(`a${i}`, `图片 ${i}.png`);
    const built = buildFrameDrafts(p, [1, 2, 3].map(i => ({ assetId: `a${i}`, prompt: `动作 ${i}` })), ids());
    const next = apply(p, built.operations);
    expect(built.ids).toHaveLength(3);
    for (const [index, nodeId] of built.ids.entries()) {
      const node = next.graph.nodes.find(item => item.id === nodeId)!;
      expect(node).toMatchObject({ capabilityId: 'video.generate', approval: 'required', status: 'draft', outputAssetIds: [], inputs: {}, params: { prompt: `动作 ${index + 1}`, image_mode: 'first_frame', firstFrameAssetId: `a${index + 1}` } });
      expect(node.providerBinding).toBeUndefined();
      expect(node.params.firstFrameSourceNodeId).toBeUndefined();
      expect(node.title).toBe(`镜头 0${index + 1} · 图片 ${index + 1}.png`);
      expect(firstFramePreview(next, node)?.id).toBe(`a${index + 1}`);
      expect(resolveCanvasAgentInputs(next, node.id).image).toEqual([expect.objectContaining({ id: `a${index + 1}`, kind: 'image' })]);
      expect(next.graph.edges.filter(edge => edge.targetNodeId === node.id && edge.targetPortId === 'image')).toEqual([]);
    }
  });

  it('binds the initiating source only to its exact asset while later selected images keep their own real origins', () => {
    const p = project();
    p.assetIndex.a = image('a', '发起图.jpg', 'file:///C:/demo/.jarvis-video-studio-preview/outputs/film/shots/frame0.jpg');
    p.assetIndex.b = image('b', '后选图.jpg');
    p.graph.nodes.push(source('starter', ['a']), source('later', ['b'], 'cached'));
    const built = buildFrameDrafts(p, [{ assetId: 'a', prompt: '推近' }, { assetId: 'b', prompt: '横移' }], ids(), { nodeId: 'starter', assetId: 'a' });
    const next = apply(p, built.operations), [first, second] = built.ids.map(id => next.graph.nodes.find(node => node.id === id)!);
    expect(first.params).toMatchObject({ firstFrameAssetId: 'a', firstFrameSourceNodeId: 'starter', image_mode: 'first_frame' });
    expect(second.params).toMatchObject({ firstFrameAssetId: 'b', firstFrameSourceNodeId: 'later', image_mode: 'first_frame' });
    expect(next.graph.edges.filter(edge => edge.targetPortId === 'image' && built.ids.includes(edge.targetNodeId)).map(edge => [edge.sourceNodeId, edge.targetNodeId])).toEqual([
      ['starter', first.id], ['later', second.id]
    ]);
    expect(resolveCanvasAgentInputs(next, first.id).image).toEqual([expect.objectContaining({ id: 'a' })]);
    expect(resolveCanvasAgentInputs(next, second.id).image).toEqual([expect.objectContaining({ id: 'b' })]);
  });

  it('ignores an initiating source whose asset is not selected', () => {
    const p = project(); p.assetIndex.a = image('a'); p.assetIndex.other = image('other');
    p.graph.nodes.push(source('starter', ['other'], 'draft'));
    const next = apply(p, buildFrameDrafts(p, [{ assetId: 'a', prompt: '推近' }], ids(), { nodeId: 'starter', assetId: 'other' }).operations);
    const video = next.graph.nodes.find(node => node.capabilityId === 'video.generate')!;
    expect(video.params.firstFrameSourceNodeId).toBeUndefined();
  });

  it('auto-links a library asset only when it has one ready image.generate/image.edit producer', () => {
    const unique = project(); unique.assetIndex.a = image('a'); unique.graph.nodes.push(source('generated', ['a'], 'cached'));
    const linked = apply(unique, buildFrameDrafts(unique, [{ assetId: 'a', prompt: '旋转' }], ids()).operations);
    const linkedVideo = linked.graph.nodes.find(node => node.capabilityId === 'video.generate')!;
    expect(linkedVideo.params.firstFrameSourceNodeId).toBe('generated');
    expect(linked.graph.edges.some(edge => edge.sourceNodeId === 'generated' && edge.targetNodeId === linkedVideo.id && edge.targetPortId === 'image')).toBe(true);

    const ambiguous = project(); ambiguous.assetIndex.a = image('a'); ambiguous.graph.nodes.push(source('one', ['a']), source('two', ['a']));
    const fallback = apply(ambiguous, buildFrameDrafts(ambiguous, [{ assetId: 'a', prompt: '静止' }], ids()).operations);
    const fallbackVideo = fallback.graph.nodes.find(node => node.capabilityId === 'video.generate')!;
    expect(fallbackVideo.params.firstFrameSourceNodeId).toBeUndefined();
    expect(fallback.graph.edges.filter(edge => edge.targetNodeId === fallbackVideo.id && edge.targetPortId === 'image')).toEqual([]);
    expect(firstFramePreview(fallback, fallbackVideo)?.id).toBe('a');
  });

  it('rejects invalid counts, duplicate/untrusted images, blank prompts, and invalid explicit sources', () => {
    const p = project(); p.assetIndex.a = image('a');
    expect(() => buildFrameDrafts(p, [], ids())).toThrow(/1–8/);
    expect(() => buildFrameDrafts(p, Array.from({ length: 9 }, (_, i) => ({ assetId: `x${i}`, prompt: 'x' })), ids())).toThrow(/1–8/);
    expect(() => buildFrameDrafts(p, [{ assetId: 'a', prompt: 'x' }, { assetId: 'a', prompt: 'y' }], ids())).toThrow(/不能重复/);
    expect(() => buildFrameDrafts(p, [{ assetId: 'a', prompt: '   ' }], ids())).toThrow(/非空提示词/);
    expect(() => buildFrameDrafts(p, [{ assetId: 'missing', prompt: 'x' }], ids())).toThrow(/可信本地图片/);
    p.assetIndex.remote = image('remote', 'remote.jpg', 'https://evil.example/frame.jpg');
    expect(() => buildFrameDrafts(p, [{ assetId: 'remote', prompt: 'x' }], ids())).toThrow(/可信本地图片/);
    p.assetIndex.bad = { ...image('bad'), uri: '' };
    expect(() => buildFrameDrafts(p, [{ assetId: 'bad', prompt: 'x' }], ids())).toThrow(/可信本地图片/);
    p.graph.nodes.push(source('pending', ['a'], 'draft'));
    expect(() => buildFrameDrafts(p, [{ assetId: 'a', prompt: 'x' }], ids(), { nodeId: 'pending', assetId: 'a' })).toThrow(/尚未就绪/);
    p.graph.nodes.push({ ...source('video-source', ['a']), capabilityId: 'video.generate' });
    expect(() => buildFrameDrafts(p, [{ assetId: 'a', prompt: 'x' }], ids(), { nodeId: 'video-source', assetId: 'a' })).toThrow(/不是图片生成或图片编辑/);
  });

  it('folds final editing reconciliation into the same patch so the UI has no follow-up canvas revision', () => {
    const p = project(); p.assetIndex.a = image('a'); p.assetIndex.done = { id: 'done', name: 'done.mp4', kind: 'video', uri: 'https://media.example/done.mp4', durationSeconds: 2, createdAt: NOW, provenance: { source: 'generated', parentAssetIds: [] } };
    p.graph.nodes.push({ id: 'done-node', title: 'done', capabilityId: 'video.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: 'done' }, approval: 'required', status: 'succeeded', outputAssetIds: ['done'] });
    const built = buildFrameDrafts(p, [{ assetId: 'a', prompt: 'new' }], ids());
    const next = apply(p, built.operations), final = next.graph.nodes.find(node => node.capabilityId === 'timeline.compose')!;
    expect(final).toBeTruthy();
    expect(next.graph.edges.some(edge => edge.sourceNodeId === built.ids[0] && edge.targetNodeId === final.id && edge.targetPortId === 'media')).toBe(true);
    expect(finalEditingOperations(next)).toEqual([]);
    expect(next.headRevision).toBe('r2');
  });

  it('reuses an existing final editor in the same patch and leaves no extra canvas mutation for undo', () => {
    const p = project(); p.assetIndex.a = image('a');
    p.graph.nodes.push({ id: 'edit', title: '最终剪辑', capabilityId: 'timeline.compose', capabilityVersion: '1', position: { x: 800, y: 100 }, inputs: {}, params: {}, approval: 'required', status: 'draft', outputAssetIds: [] });
    const before = JSON.stringify(p), built = buildFrameDrafts(p, [{ assetId: 'a', prompt: 'new' }], ids()), result = applyProjectPatch(p, { baseRevision: p.headRevision, operations: built.operations }, registry, { revisionId: 'r2', now: NOW });
    expect(JSON.stringify(p)).toBe(before);
    expect(result.revision.operations).toEqual(built.operations);
    expect(result.project.graph.nodes.filter(node => node.capabilityId === 'timeline.compose').map(node => node.id)).toEqual(['edit']);
    expect(result.project.graph.edges.some(edge => edge.sourceNodeId === built.ids[0] && edge.targetNodeId === 'edit' && edge.targetPortId === 'media')).toBe(true);
    expect(finalEditingOperations(result.project)).toEqual([]);
  });
});
