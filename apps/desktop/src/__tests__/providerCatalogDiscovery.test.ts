import {describe, expect, it, vi} from 'vitest';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {findMediaProviderTemplate} from '@jarvis/runtime/videoStudio/providerHub';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createJsonVideoStudioProviderStore, createMemoryVideoStudioProviderStore, createVideoStudioService} from '../videoStudioService';

const NOW = '2027-01-02T00:00:00.000Z';
const json = (value: unknown) => new Response(JSON.stringify(value), {headers: {'content-type': 'application/json'}});
function fixture() {
  const providerStore = createMemoryVideoStudioProviderStore();
  const secrets = createMemorySecretStore();
  const fetchImpl = vi.fn<typeof fetch>();
  const deps = {providerStore, secrets, fetchImpl, now: () => NOW};
  return {...deps, service: createVideoStudioService(deps)};
}
function config(id = 'relay') {
  const preset = findMediaProviderTemplate('openai-text')!;
  return {id, name: id, templateId: preset.id, baseUrl: 'https://relay.example/v1',
    manifest: preset.createManifest(), discoveryMode: 'remote' as const, apiKey: 'fixture-a'};
}

describe('provider catalog discovery lifecycle (offline HTTP substitutes)', () => {
  it('keeps new remote IDs without presets or allowlists, deduplicates, and requires approval for Agent and routing', async () => {
    const f = fixture();
    await f.service.saveProviderConnection(config());
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'novel-2028'}, {id: 'novel-2028'}, {id: 'text-embedding-new'}]}));
    const models = await f.service.discoverModels('relay');
    expect(models.map(m => m.remoteId)).toEqual(['novel-2028', 'text-embedding-new']);
    expect(models.every(m => m.rawMetadata.catalogSource === 'remote')).toBe(true);
    expect(models[0].capabilities).toContainEqual(expect.objectContaining({id: 'chat.completions', operationId: 'chat.completions', status: 'suggested', verified: false}));
    expect(await f.service.getGptAgentConnections()).toEqual([]);
    const request = {workspace: 'general_agent' as const, purpose: 'general.reply' as const, requiredCapabilities: ['chat.completions' as const]};
    expect((await f.service.resolveModelRoute(request)).decision.selected).toBeUndefined();
    await f.service.setModelCapabilityStatus('relay', 'novel-2028', 'chat.completions', 'confirmed');
    expect(await f.service.getGptAgentConnections()).toMatchObject([{models: ['novel-2028']}]);
    expect((await f.service.resolveModelRoute(request)).decision.selected).toMatchObject({modelId: 'novel-2028'});
    f.fetchImpl.mockResolvedValueOnce(json({models: [{key: 'novel-2028', name: 'New name'}, {key: 'brand-new'}]}));
    await f.service.discoverModels('relay');
    expect(await f.service.getGptAgentConnections()).toMatchObject([{models: ['novel-2028']}]);
    expect((await f.service.listModels('relay')).map(m => m.remoteId)).toEqual(['novel-2028', 'brand-new']);
  });

  it('persists distinct empty/error receipts, retains same-account last success, and recovers after restart', async () => {
    const f = fixture();
    await f.service.saveProviderConnection(config());
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'novel'}]}));
    const success = await f.service.discoverModels('relay');
    for (const [response, state] of [[json({data: []}), 'empty'], [new Response('secret should not leak', {status: 403}), 'error'], [json({oops: []}), 'error']] as const) {
      f.fetchImpl.mockResolvedValueOnce(response);
      await expect(f.service.discoverModels('relay')).rejects.toThrow();
      expect(await f.service.listModels('relay')).toEqual(success);
      expect((await f.service.listProviderConnections())[0].catalogRefresh).toEqual({state, attemptedAt: NOW, lastSuccessAt: NOW});
    }
    const restored = createVideoStudioService(f);
    expect(await restored.listModels('relay')).toEqual(success);
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'recovered'}]}));
    expect(await restored.discoverModels('relay')).toMatchObject([{remoteId: 'recovered'}]);
    expect((await restored.listProviderConnections())[0].catalogRefresh?.state).toBe('success');
    expect(JSON.stringify(await f.providerStore.load())).not.toContain('secret should not leak');
  });

  it('isolates duplicate IDs and approvals by connection, changed key, endpoint and credential pool', async () => {
    const f = fixture();
    for (const id of ['one', 'two']) {
      await f.service.saveProviderConnection(config(id));
      f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'shared'}]}));
      await f.service.discoverModels(id);
    }
    await f.service.setModelCapabilityStatus('one', 'shared', 'chat.completions', 'confirmed');
    expect((await f.service.getGptAgentConnections()).map(c => c.provider)).toEqual(['studio-api-one']);
    await f.service.saveProviderConnection(config('one'));
    expect(await f.service.listModels('one')).toHaveLength(1);
    await f.service.saveProviderConnection({...config('one'), apiKey: 'fixture-b'});
    expect(await f.service.listModels('one')).toEqual([]);
    expect(await f.service.listModels('two')).toHaveLength(1);
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'shared'}]}));
    await f.service.discoverModels('one');
    expect(await f.service.getGptAgentConnections()).toEqual([]);
    expect(new Headers(f.fetchImpl.mock.calls.at(-1)?.[1]?.headers).get('authorization')).toBe('Bearer fixture-b');
    await f.service.addProviderCredential({connectionId: 'one', alias: 'backup', apiKey: 'fixture-c'});
    expect(await f.service.listModels('one')).toEqual([]);
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'shared'}]}));
    await f.service.discoverModels('one');
    await f.service.setProviderCredentialEnabled('one', 'primary', false);
    expect(await f.service.listModels('one')).toEqual([]);
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'shared'}]}));
    await f.service.discoverModels('one');
    expect(new Headers(f.fetchImpl.mock.calls.at(-1)?.[1]?.headers).get('authorization')).toBe('Bearer fixture-c');
    await expect(f.service.saveProviderConnection({...config('two'), baseUrl: 'https://other.example/v1', approvedOrigins: ['https://other.example']})).rejects.toThrow(/独立连接/);
    await f.service.saveProviderConnection({...config('two'), baseUrl: 'https://relay.example/changed/v1'});
    expect(await f.service.listModels('two')).toEqual([]);
  });

  it.each([
    {agentProtocol: 'openai-responses' as const},
    {fixedHeaders: {'X-Account': 'other'}},
    {fixedQuery: {project: 'other'}},
    {approvedOrigins: ['https://relay.example', 'https://other.example']},
    {allowPrivateNetwork: true}
  ])('invalidates directory, approvals and last success on connection boundary changes: %j', async change => {
    const f = fixture();
    await f.service.saveProviderConnection(config());
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'novel'}]}));
    await f.service.discoverModels('relay');
    await f.service.setModelCapabilityStatus('relay', 'novel', 'chat.completions', 'confirmed');
    await f.service.saveProviderConnection({...config(), ...change});
    expect(await f.service.listModels('relay')).toEqual([]);
    expect((await f.service.listProviderConnections())[0].catalogRefresh).toBeUndefined();
    expect(await f.service.getGptAgentConnections()).toEqual([]);
  });

  it('restores last success and a failed refresh receipt through the real JSON store', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'provider-catalog-test-'));
    try {
      const file = path.join(directory, 'providers.json');
      const secrets = createMemorySecretStore();
      const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(json({data: [{id: 'new-id'}]}))
        .mockResolvedValueOnce(new Response('', {status: 500}));
      const service = createVideoStudioService({providerStore: createJsonVideoStudioProviderStore(file), secrets, fetchImpl, now: () => NOW});
      await service.saveProviderConnection(config());
      await service.discoverModels('relay');
      await expect(service.discoverModels('relay')).rejects.toThrow();
      const restored = createVideoStudioService({providerStore: createJsonVideoStudioProviderStore(file), secrets, fetchImpl, now: () => NOW});
      expect(await restored.listModels('relay')).toMatchObject([{remoteId: 'new-id'}]);
      expect((await restored.listProviderConnections())[0].catalogRefresh).toEqual({state: 'error', attemptedAt: NOW, lastSuccessAt: NOW});
    } finally {await rm(directory, {recursive: true, force: true});}
  });

  it('serializes an in-flight discovery before a key save so late data cannot restore old approvals', async () => {
    const f = fixture();
    await f.service.saveProviderConnection(config());
    let resolve!: (response: Response) => void;
    const started = new Promise<void>(ready => {
      f.fetchImpl.mockImplementationOnce(() => {ready(); return new Promise<Response>(done => {resolve = done;});});
    });
    const refresh = f.service.discoverModels('relay');
    await started;
    const save = f.service.saveProviderConnection({...config(), apiKey: 'replacement'});
    resolve(json({data: [{id: 'old-account-id'}]}));
    await Promise.all([refresh, save]);
    expect(await f.service.listModels('relay')).toEqual([]);
    expect((await f.service.listProviderConnections())[0].catalogRefresh).toBeUndefined();
  });

  it('DeepSeek Agent uses the same confirmed connection directory, not the adapter model list', async () => {
    const f = fixture(), preset = findMediaProviderTemplate('deepseek-text')!;
    await f.service.saveProviderConnection({...config('deepseek'), templateId: preset.id, baseUrl: preset.baseUrl, manifest: preset.createManifest()});
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'deepseek-flash'}, {id: 'deepseek-future'}]}));
    await f.service.discoverModels('deepseek');
    expect(await f.service.getDeepSeekConnection()).toBeUndefined();
    await f.service.setModelCapabilityStatus('deepseek', 'deepseek-flash', 'chat.completions', 'confirmed');
    expect(await f.service.getDeepSeekConnection()).toEqual({apiKey: 'fixture-a', models: ['deepseek-flash']});
    await f.service.saveProviderConnection({...config('deepseek'), templateId: preset.id, baseUrl: preset.baseUrl, apiKey: 'fixture-new', manifest: preset.createManifest()});
    expect(await f.service.getDeepSeekConnection()).toBeUndefined();
    expect((await f.service.listProviderConnections())[0].catalogRefresh).toBeUndefined();
  });

  it('rejects capability approval without a supported operation and shared manifest replacement', async () => {
    const f = fixture();
    for (const id of ['a', 'b']) await f.service.saveProviderConnection(config(id));
    f.fetchImpl.mockResolvedValueOnce(json({data: [{id: 'novel-video'}]}));
    await f.service.discoverModels('a');
    await expect(f.service.setModelCapabilityStatus('a', 'novel-video', 'video.generate', 'confirmed')).rejects.toThrow(/唯一合法/);
    const manifest = config().manifest;
    await expect(f.service.saveProviderConnection({...config('a'), manifest: {...manifest, operations: {'chat.completions': {...manifest.operations['chat.completions'], path: 'changed/chat'}}}})).rejects.toThrow(/其他连接/);
    expect((await f.providerStore.load()).manifests[0].operations['chat.completions'].path).toBe('chat/completions');
  });

  it('never refreshes manual presets as though they were account entitlements', async () => {
    const f = fixture(), preset = findMediaProviderTemplate('minimax-image')!;
    await f.service.saveProviderConnection({id: 'manual', name: 'Manual', templateId: preset.id,
      baseUrl: preset.baseUrl, manifest: preset.createManifest(), discoveryMode: 'manual'});
    const models = await f.service.listModels('manual');
    expect(models.every(m => m.rawMetadata.catalogSource === 'preset' && m.capabilities.every(c => !c.verified))).toBe(true);
    await expect(f.service.discoverModels('manual')).rejects.toThrow(/手动/);
    expect(f.fetchImpl).not.toHaveBeenCalled();
    await f.service.saveProviderConnection({id: 'manual', name: 'Manual', baseUrl: preset.baseUrl,
      manualModelIds: [...models.map(m => m.remoteId), 'image-new-manual']});
    expect((await f.service.listModels('manual')).at(-1)).toMatchObject({remoteId: 'image-new-manual', rawMetadata: {catalogSource: 'manual'}});
  });
});
