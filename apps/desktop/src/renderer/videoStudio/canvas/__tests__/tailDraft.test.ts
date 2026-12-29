// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { expect, test, vi } from 'vitest';
import { createEmptyVideoProject, type StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import { finalEditingOperations } from '../../editing/finalEditingNode';
import { prepareTailDraft } from '../tailDraft';

test('current saved output requires a verified host frame and publishes a settled graph without overwriting assets', async () => {
  const createdAt = new Date().toISOString(), checksum = 'a'.repeat(64), sourceChecksum = 'b'.repeat(64);
  const project = createEmptyVideoProject({ id: 'project', title: 'test', prompt: 'test', createdAt, initialRevisionId: 'r0' });
  project.graph.nodes.push({ id: 'src', title: 'src', capabilityId: 'video.generate', capabilityVersion: '1',
    inputs: {}, params: {}, position: { x: 0, y: 0 }, outputAssetIds: ['clip'], status: 'cached', approval: 'approved' });
  project.assetIndex.clip = { id: 'clip', name: 'clip', kind: 'video', createdAt, uri: 'https://example.invalid/clip.mp4',
    localVideoUri: `/api/jarvis/studio-media/project/playback/${sourceChecksum}.mp4`,
    provenance: { source: 'generated', nodeId: 'src', parentAssetIds: [] } };
  const frame: StudioAsset = { id: 'tail', name: 'tail', kind: 'image', createdAt, checksum, mimeType: 'image/jpeg',
    uri: `/api/jarvis/studio-image/project/shot_tails/${checksum}.jpg`,
    provenance: { source: 'derived', nodeId: 'src', parentAssetIds: ['clip'],
      params: { selection: 'decoded_last_frame', frameIndex: 9, decodedFrameCount: 10, sampledAtSeconds: 0.9, sourceChecksum } } };
  const signal = new AbortController().signal;
  const get = vi.fn(async () => frame);
  await expect(prepareTailDraft(project, 'src', 'clip', signal)).rejects.toThrow();
  await expect(prepareTailDraft(project, 'src', 'clip', signal, async () => ({ ...frame, uri: 'bad' }))).rejects.toThrow();
  const first = await prepareTailDraft(project, 'src', 'clip', signal, get);
  expect(get).toHaveBeenCalledWith({ projectId: 'project', nodeId: 'src', assetId: 'clip', refresh: false });
  expect(first).not.toHaveProperty('file');
  expect(first.frame).toEqual(frame);
  expect(finalEditingOperations(first.project)).toEqual([]);
  expect(first.project.graph.edges.some(e => e.targetNodeId === first.nodeId)).toBe(false);
  const second = await prepareTailDraft(first.project, 'src', 'clip', signal, async () => ({ ...frame, name: 'another' }));
  expect(second.project.assetIndex.tail).toEqual(frame);
  expect(second.project.graph.nodes.find(n => n.id === second.nodeId)?.position).not.toEqual(
    first.project.graph.nodes.find(n => n.id === first.nodeId)?.position);
  expect(finalEditingOperations(second.project)).toEqual([]);
});

// No preview server or existing profile. Only the final 10 ms of this silent clip are green.
test.runIf(process.env.JARVIS_TAIL_E2E === '1')('tailDraft pins the selected local EOF and restores its first frame after reload', async () => {
  const ffmpeg = createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg').path;
  const bytes = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48:r=100:d=0.2',
    '-vf', "drawbox=color=lime:t=fill:enable='eq(n,19)'", '-an', '-c:v', 'libvpx', '-f', 'webm', 'pipe:1']);
  const mp4 = execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=lime:s=64x48:r=25:d=0.4',
    '-an', '-c:v', 'libx264', '-movflags', 'frag_keyframe+empty_moov', '-f', 'mp4', 'pipe:1']);
  const bundle = await build({ bundle: true, write: false, format: 'iife', globalName: 'api', loader: { '.css': 'empty' },
    stdin: { resolveDir: fileURLToPath(new URL('..', import.meta.url)), contents: `
      export { prepareTailDraft } from './tailDraft';
      export { firstFramePreview } from '../firstFrameSources';
      export { loadLocalAssetFile, saveLocalAssetFiles } from '../localAssetStore';
      export { createEmptyVideoProject, parseVideoProject, resolveCanvasAgentInputs } from '@jarvis/runtime/videoStudio/browser';` } });
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const requests: string[] = [];
    await page.route('**/*', route => {
      requests.push(route.request().url());
      if (route.request().url().endsWith('.mp4')) return route.fulfill({ contentType: 'video/mp4', body: mp4 });
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    });
    await page.goto('https://tail.invalid/');
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const result = await page.evaluate(async data => {
      const { createEmptyVideoProject, prepareTailDraft, saveLocalAssetFiles, loadLocalAssetFile } = api;
      const createdAt = new Date().toISOString();
      const project = createEmptyVideoProject({ id: 'project', title: 'test', prompt: 'test', createdAt, initialRevisionId: 'r0' });
      for (const id of ['other', 'selected', 'missing']) project.assetIndex[id] = {
        id, kind: 'video', name: id, uri: 'blob:expired', createdAt, provenance: { source: 'upload', parentAssetIds: [] }
      };
      project.graph.nodes.push({ id: 'src', title: 'src', capabilityId: 'asset.import', capabilityVersion: '1',
        inputs: {}, params: {}, position: { x: 0, y: 0 }, outputAssetIds: ['other', 'selected', 'missing'], status: 'cached', approval: 'approved' });
      const original = JSON.stringify(project);
      await saveLocalAssetFiles([
        { projectId: project.id, assetId: 'selected', file: new Blob([new Uint8Array(data)], { type: 'video/webm' }) },
        { projectId: project.id, assetId: 'other', file: new Blob(['broken']) }
      ]);
      const signal = new AbortController().signal;
      const local = structuredClone(project);
      const clip = local.assetIndex.selected;
      clip.uri = `/api/jarvis/studio-media/project/reference_videos/${'b'.repeat(64)}.mp4`;
      const imported = await prepareTailDraft(local, 'src', 'selected', signal);
      local.graph.nodes[0].capabilityId = 'video.generate';
      local.graph.nodes[0].outputAssetIds = [];
      clip.provenance = { source: 'generated', nodeId: 'src', parentAssetIds: [] };
      clip.localVideoUri = clip.uri.replace('reference_videos', 'playback');
      clip.uri = 'https://example.invalid/clip.mp4';
      const historic = await prepareTailDraft(local, 'src', 'selected', signal);
      clip.localVideoUri = clip.localVideoUri.replace('/project/', '/another/');
      const failures = await Promise.allSettled([
        prepareTailDraft(local, 'src', 'selected', signal),
        prepareTailDraft({ ...local, assetIndex: { selected: { ...clip, localVideoUri: undefined } } }, 'src', 'selected', signal),
        prepareTailDraft(project, 'src', 'selected', AbortSignal.abort()),
        prepareTailDraft(project, 'unknown', 'selected', signal),
        prepareTailDraft(project, 'src', 'missing', signal),
        prepareTailDraft(project, 'src', 'other', signal),
        prepareTailDraft({ ...project, graph: { ...project.graph, nodes: project.graph.nodes.concat(project.graph.nodes) } }, 'src', 'selected', signal)
      ]);
      const { project: next, frame, file, nodeId } = await prepareTailDraft(project, 'src', 'selected', signal);
      const saved = await loadLocalAssetFile(project.id, frame.id);
      if (!file || !imported.file || !historic.file) throw Error('missing browser frame');
      await saveLocalAssetFiles([{ projectId: project.id, assetId: frame.id, file }]);
      localStorage.setItem('snapshot', JSON.stringify(next));
      return { nodeId, frame, node: next.graph.nodes.find(n => n.id === nodeId), unchanged: original === JSON.stringify(project),
        saved: !!saved, failed: failures.filter(f => f.status === 'rejected').length };
    }, Array.from(bytes));
    expect(result).toMatchObject({ unchanged: true, saved: false, failed: 7,
      node: { capabilityId: 'video.generate', approval: 'required', status: 'draft', outputAssetIds: [], params: { firstFrameAssetId: result.frame.id } },
      frame: { width: 64, height: 48, provenance: { source: 'derived', nodeId: 'src', parentAssetIds: ['selected'] } } });
    await page.reload();
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    const green = await page.evaluate(async id => {
      const project = api.parseVideoProject(JSON.parse(localStorage.getItem('snapshot')!));
      const node = project.graph.nodes.find(n => n.id === id)!;
      const frame = api.firstFramePreview(project, node)!;
      if (!frame.uri.startsWith('blob:')) throw Error('missing restore marker');
      const file = await api.loadLocalAssetFile(project.id, frame.id);
      frame.uri = URL.createObjectURL(file!);
      if (!JSON.stringify(api.resolveCanvasAgentInputs(project, id).image).includes(frame.uri)) throw Error('wrong input');
      const image = new Image();
      image.src = frame.uri;
      await image.decode();
      const ctx = document.createElement('canvas').getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(10, 10, 1, 1).data[1];
    }, result.nodeId);
    expect(green).toBeGreaterThan(220);
    expect(requests).toEqual(['https://tail.invalid/', ...['reference_videos', 'playback'].map(group =>
      `https://tail.invalid/api/jarvis/studio-media/project/${group}/${'b'.repeat(64)}.mp4`), 'https://tail.invalid/']);
  } finally { await browser.close(); }
}, 30_000);

declare const api: typeof import('../tailDraft') & typeof import('../../localAssetStore') &
  typeof import('../../firstFrameSources') & typeof import('@jarvis/runtime/videoStudio/browser');
