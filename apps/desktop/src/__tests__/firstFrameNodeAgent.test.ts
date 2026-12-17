import { describe, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, createSeedanceProviderManifest, type JsonObject, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { createVideoStudioJobRunner, type ProviderExecutionContext } from '@jarvis/runtime/videoStudio/jobs';
import { executeWithCanvasNodeAgent } from '../canvas/execution/canvasNodeAgent';
describe('selected first frame through the Studio node executor', () => {
  it.each(['upstream', 'local'] as const)('submits exactly the %s frame and keeps the workflow image connection', async mode => {
    const now = '2026-11-16T00:00:00Z', project = createEmptyVideoProject({ id: 'p', title: 'test', prompt: 'test', createdAt: now, initialRevisionId: 'r' });
    const params: JsonObject = { prompt: 'follow', image_mode: 'first_frame', firstFrameAssetId: mode === 'upstream' ? 'second' : 'local', ...(mode === 'upstream' ? { firstFrameSourceNodeId: 'source' } : {}) };
    const video: StudioNode = { id: 'video', title: 'video', capabilityId: 'video.generate', capabilityVersion: '1', position: { x: 400, y: 0 }, inputs: {}, params, approval: 'approved', status: 'draft', outputAssetIds: [], providerBinding: { connectionId: 'ark', modelId: 'doubao-seedance-2-0', operationId: 'video.generate' } };
    project.graph.nodes.push({ ...video, id: 'source', capabilityId: 'image.generate', status: 'succeeded', params: { prompt: 'image' }, providerBinding: undefined, outputAssetIds: ['first', 'second'] }, video);
    project.graph.edges.push({ id: 'source-video', sourceNodeId: 'source', sourcePortId: 'image', targetNodeId: 'video', targetPortId: 'image' });
    for (const id of ['first', 'second', 'local']) project.assetIndex[id] = { id, name: id, kind: 'image', uri: `https://cdn.example/${id}.png`, createdAt: now, provenance: { source: id === 'local' ? 'upload' : 'generated', parentAssetIds: [] } };
    const manifest = createSeedanceProviderManifest(), provider: ProviderExecutionContext = { manifest, connection: { schemaVersion: 'jarvis.provider-connection.v1', id: 'ark', name: 'ark', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', manifestId: manifest.id, approvedOrigins: ['https://ark.cn-beijing.volces.com'], allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: 'manual', secretRef: 'secret:test' }, model: { connectionId: 'ark', remoteId: 'doubao-seedance-2-0', displayName: 'test', discoveredAt: now, rawMetadata: {}, capabilities: [{ id: 'video.generate', verified: true, source: 'manual', operationId: 'video.generate' }] } };
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 'task-original' })), runner = createVideoStudioJobRunner({ fetchImpl, resolveSecret: async () => 'fake-test-key', saveJob: async () => {} });
    const before = JSON.stringify(project), job = await executeWithCanvasNodeAgent(project, video.id, () => runner.submit(project, video, provider));
    expect(job.remoteTaskId).toBe('task-original'); expect(job.agentRun?.agentId).toBe('video');
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.content.filter((item: { type: string }) => item.type === 'image_url')).toEqual([{ type: 'image_url', role: 'first_frame', image_url: { url: `https://cdn.example/${mode === 'upstream' ? 'second' : 'local'}.png` } }]);
    expect(fetchImpl).toHaveBeenCalledOnce(); expect(JSON.stringify(project)).toBe(before);
  });
});
