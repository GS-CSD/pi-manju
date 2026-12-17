import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { createMediaStorageService } from '../media/mediaStorageService';
import { createReferenceMediaGateway, publicMediaOrigin } from '../media/referenceMediaGateway';
import { createMemorySecretStore } from '../videoStudioSecrets';
import { createEmptyVideoProject, createSeedanceProviderManifest, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { createMemoryVideoStudioProviderStore, createVideoStudioService } from '../videoStudioService';
import { createMemoryVideoStudioJobStore, createVideoStudioExecutionService } from '../videoStudioExecutionService';
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64');
async function fixture(server = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'studio-reference-images-')); roots.push(root);
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(''));
  const outputs = path.join(root, 'outputs'), directory = path.join(root, 'storage'); let clock = Date.parse('2026-11-16T00:00:00Z');
  const options = { directory, outputDirectory: outputs, publicBaseUrl: server ? 'https://media.example.com' : undefined, secrets: createMemorySecretStore(), fetchImpl, now: () => clock };
  const service = createMediaStorageService(options);
  return { root, outputs, directory, fetchImpl, service, options, advance: () => { clock += 120_000; } };
}
const input = { projectId: 'project', assetId: 'first', name: 'first.png', sourceUri: 'upload:first', base64: png.toString('base64'), approved: true as const };
describe('first-frame image delivery', () => {
  it.each([false,true])('delivers a Seedance first frame without leaking request data into the project or job (gateway %s)', async server => {
    const f = await fixture(server), status = await f.service.getStatus(), image = await f.service.uploadImage({ ...input, configRevision: status.revision });
    const providerStore = createMemoryVideoStudioProviderStore(), providers = createVideoStudioService({ providerStore, secrets: f.options.secrets, fetchImpl: f.fetchImpl });
    await providers.saveProviderConnection({ id: 'ark', name: 'ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', manifest: createSeedanceProviderManifest(), apiKey: 'fake-model-key', discoveryMode: 'manual', manualModelIds: ['doubao-seedance-2-0'] });
    await providers.setModelCapabilityStatus('ark', 'doubao-seedance-2-0', 'video.generate', 'confirmed');
    const project = createEmptyVideoProject({ id: 'project', title: 'test', prompt: 'follow', createdAt: '2026-11-16T00:00:00Z', initialRevisionId: 'r' });
    const node: StudioNode = { id: 'video', title: 'video', capabilityId: 'video.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { prompt: 'follow', image_mode: 'first_frame' }, inputs: { image: [{ kind: 'asset', assetId: 'first' }] }, status: 'draft', approval: 'approved', outputAssetIds: [], providerBinding: { connectionId: 'ark', modelId: 'doubao-seedance-2-0', operationId: 'video.generate' } };
    project.graph.nodes.push(node); project.assetIndex.first = { id: 'first', kind: 'image', name: 'first.png', uri: image.localUri, checksum: image.checksum, createdAt: project.createdAt, provenance: { source: 'upload', parentAssetIds: [] } };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'video-task' }));
    const execution = createVideoStudioExecutionService({ providerStore, secrets: f.options.secrets, fetchImpl, jobs: createMemoryVideoStudioJobStore(), outputDirectory: f.outputs, prepareVideoReferences: async variables => f.service.prepareVideoInputs(await f.service.prepareImageInputs(variables,true)), nodeAgentExecutor: (_p, _n, execute) => execute() });
    const before = JSON.stringify(project), job = await execution.submitNode(project, node.id);
    expect(job.remoteTaskId).toBe('video-task');
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1]?.body)).content).toContainEqual(expect.objectContaining({ type: 'image_url', role: 'first_frame', image_url: { url: server ? expect.stringContaining('media.example.com/') : 'data:image/png;base64,'+input.base64 } }));
    expect(JSON.stringify(project)).toBe(before); expect(JSON.stringify(job)).not.toContain('signature='); expect(JSON.stringify(job)).not.toContain(input.base64); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('never uploads public model-generated images or video links and can inline project-owned model images locally', async () => {
    const f = await fixture();
    const variables = { projectId: 'project', inputs: { image: [{ id: 'model', kind: 'image', uri: 'https://model.example.com/first.png', providerGenerated: true }], video: [{ id: 'v', kind: 'video', uri: 'https://model.example.com/video.mp4' }] } };
    expect(await f.service.prepareImageInputs(variables,true)).toEqual(variables); expect(await f.service.prepareVideoInputs(variables)).toEqual(variables);
    await mkdir(path.join(f.outputs, 'project', 'job'), { recursive: true }); const file = path.join(f.outputs, 'project', 'job', 'output.png'); await writeFile(file, png);
    const local = { projectId: 'project', inputs: { image: [{ id: 'model', kind: 'image', uri: pathToFileURL(file).href, providerGenerated: true }] } };
    expect(JSON.stringify(await f.service.prepareImageInputs(local, true))).toContain('data:image/png;base64,');
    await expect(f.service.prepareImageInputs(local, false)).rejects.toThrow('公网首帧'); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('rejects invalid images, stale configuration and absent upload authorization before cloud requests', async () => {
    const f = await fixture(), status = await f.service.getStatus();
    await expect(f.service.uploadImage({ ...input, configRevision: status.revision, base64: Buffer.alloc(40).toString('base64') })).rejects.toThrow('有效');
    await expect(f.service.uploadImage({ ...input, configRevision: 'stale' })).rejects.toThrow('已变化');
    await expect(f.service.uploadImage({ ...input, configRevision: status.revision, approved: false } as never)).rejects.toThrow(); expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('stores images and modeling MP4 on the server and uses signed public URLs', async () => {
    const f = await fixture(true), status = await f.service.getStatus(); expect(status).toMatchObject({ configured: true, deliveryMode: 'server' });
    const image = await f.service.uploadImage({ ...input, configRevision: status.revision });
    expect(image.mode).toBe('local');
    expect(image).not.toHaveProperty('referenceUri');
    const variables={projectId:'project',inputs:{image:[{id:'first',kind:'image',uri:image.localUri,checksum:image.checksum}]}};
    const initial=await f.service.prepareImageInputs(variables);
    f.advance();
    const prepared = await f.service.prepareImageInputs({ projectId: 'project', inputs: { image: [{ id: 'first', kind: 'image', uri: image.localUri, checksum: image.checksum }] } }); expect(JSON.stringify(prepared)).toContain('signature='); expect(prepared).not.toEqual(initial);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 32]), Buffer.from('ftypisom'), Buffer.alloc(64)]);
    const video = await f.service.upload({ ...input, assetId: 'model', sourceUri: 'blob:model', base64: mp4.toString('base64'), configRevision: status.revision }); expect(video.mode).toBe('local'); expect(video).not.toHaveProperty('referenceUri');
    expect(JSON.stringify(await f.service.prepareVideoInputs({ projectId: 'project', params: {}, inputs: { video: [{ id: 'model', kind: 'video', uri: 'blob:model', checksum: video.checksum }] } }))).toContain('media.example.com');
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it('accepts reference images larger than 8 MB up to the shared image limit', async () => {
    const f = await fixture(true), status = await f.service.getStatus();
    const bytes = Buffer.alloc(9 * 1024 * 1024); png.copy(bytes);
    const uploaded = await f.service.uploadImage({ ...input, base64: bytes.toString('base64'), configRevision: status.revision });
    expect(uploaded.mode).toBe('local'); expect(uploaded.mimeType).toBe('image/png');
    expect((await readFile(path.join(f.outputs, ...uploaded.localUri.split('/').slice(-3)))).byteLength).toBe(bytes.byteLength);
  });
  it('serves only signed, unexpired reference media and keeps the signing key after restart', async () => {
    const f = await fixture(true), status = await f.service.getStatus(), uploaded = await f.service.uploadImage({ ...input, configRevision: status.revision });
    const gateway = createReferenceMediaGateway({ directory: f.directory, outputs: f.outputs, publicBaseUrl: 'https://media.example.com', now: f.options.now });
    const server = createServer((request, response) => { void gateway.serve(request, response); }); await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw Error('missing port');
    const firstUrl = await gateway.url(uploaded.localUri);
    const url = new URL(firstUrl), endpoint = `http://127.0.0.1:${address.port}${url.pathname}`;
    try {
      const response = await fetch(endpoint + url.search); expect(response.status).toBe(200); expect(Buffer.from(await response.arrayBuffer())).toEqual(png);
      expect((await fetch(endpoint)).status).toBe(404);
      url.searchParams.set('signature', '0'.repeat(64)); expect((await fetch(endpoint + url.search)).status).toBe(404);
      url.searchParams.set('expires', '1000000000'); expect((await fetch(endpoint + url.search)).status).toBe(404);
      const restarted=createReferenceMediaGateway({directory:f.directory,outputs:f.outputs,publicBaseUrl:'https://media.example.com',now:f.options.now});
      expect(await restarted.url(uploaded.localUri)).toBe(firstUrl);
    } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  });
  it('rejects private, HTTP and credential-bearing server origins', () => {
    for (const url of ['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://10.0.0.1', 'https://u:p@example.com', 'https://example.com/path']) expect(() => publicMediaOrigin(url)).toThrow();
  });
});

it('stores a local first frame without cloud settings and inlines only on compatible routes',async()=>{
  const f=await fixture();
  await mkdir(f.directory,{recursive:true});
  await writeFile(path.join(f.directory,'settings.json'),'obsolete');
  const status=await f.service.getStatus();
  expect(status.deliveryMode).toBe('local');
  const image=await f.service.uploadImage(input);
  expect(image.mode).toBe('local');
  expect(image).not.toHaveProperty('referenceUri');
  const asset={id:'first',kind:'image',uri:image.localUri,checksum:image.checksum};
  const variables={projectId:'project',inputs:{image:[asset]}};
  expect(await f.service.prepareImageInputs(variables,true)).toMatchObject({inputs:{image:[{uri:'data:image/png;base64,'+input.base64}]}});
  await expect(f.service.prepareImageInputs(variables,false)).rejects.toThrow('公网首帧');
  await expect(f.service.prepareImageInputs({...variables,projectId:'other'},true)).rejects.toThrow('当前项目');
  asset.checksum='a'.repeat(64);
  await expect(f.service.prepareImageInputs(variables,true)).rejects.toThrow('已变化');
  expect(await readFile(path.join(f.directory,'settings.json'),'utf8')).toBe('obsolete');
  expect(f.fetchImpl).not.toHaveBeenCalled();
});

it('prepares signed HTTPS links for URL-only image references without publishing to third parties',async()=>{
  for(const server of [false,true]){
    const f=await fixture(server);
    const uploaded=await f.service.uploadImage(input);
    const variables={projectId:'project',inputs:{reference:[{id:'first',kind:'image',uri:uploaded.localUri,checksum:uploaded.checksum,providerGenerated:true}]}};
    if(!server)await expect(f.service.prepareImageInputs(variables,'url-only')).rejects.toThrow('即梦图片参考');
    else {
      const prepared=await f.service.prepareImageInputs(variables,'url-only');
      expect(JSON.stringify(prepared)).toContain('https://media.example.com/api/jarvis/reference-media/project/reference_images/');
      expect(JSON.stringify(prepared)).toContain('signature=');
    }
    expect(variables.inputs.reference[0].uri).toBe(uploaded.localUri);
    expect(f.fetchImpl).not.toHaveBeenCalled();
  }
});
