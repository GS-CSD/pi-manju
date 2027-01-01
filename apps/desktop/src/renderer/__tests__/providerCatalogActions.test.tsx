// @vitest-environment jsdom
import {act, renderHook} from '@testing-library/react';
import {useState} from 'react';
import {describe, expect, it, vi} from 'vitest';
import type {DiscoveredModel} from '@jarvis/runtime/videoStudio/providerHub';
import type {ProviderConnectionSummary} from '../../videoStudioService';
import {useProviderCatalogActions} from '../videoStudio/providers/useProviderCatalogActions';

const model = (id: string): DiscoveredModel => ({connectionId: 'a', remoteId: id, displayName: id, capabilities: [], rawMetadata: {}, discoveredAt: '2027-01-02T00:00:00Z'});
const provider = {id: 'a', name: 'A'} as ProviderConnectionSummary;
function deferred<T>() {let resolve!: (value: T) => void, reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => {resolve = yes; reject = no;}); return {promise, resolve, reject};}
function setup() {
  let stored = [model('initial')];
  const bridge = {listProviders: vi.fn(async () => [provider]), listModels: vi.fn(async () => stored),
    discoverModels: vi.fn(async (_id: string) => stored), saveProvider: vi.fn(async () => provider), deleteProvider: vi.fn(async () => {}),
    setModelCapabilityStatus: vi.fn(async () => model('approved')), addProviderCredential: vi.fn(async () => provider),
    setProviderCredentialEnabled: vi.fn(async () => provider), deleteProviderCredential: vi.fn(async () => provider)};
  const hook = renderHook(({open}) => {
    const [providers, setProviders] = useState<ProviderConnectionSummary[]>([]), [models, setModels] = useState<DiscoveredModel[]>([]);
    const [busy, setBusy] = useState(false), [error, setError] = useState('');
    const actions = useProviderCatalogActions({bridge, open, setProviders, setModels, setBusy, setError});
    return {actions, providers, models, busy, error};
  }, {initialProps: {open: true}});
  return {bridge, ...hook, store: (models: DiscoveredModel[]) => {stored = models;}};
}

describe('VideoStudio parent provider actions', () => {
  it('refreshes trusted persisted state, never a discovery payload', async () => {
    const f = setup();
    f.bridge.discoverModels.mockResolvedValueOnce([model('untrusted-stale-reply')]);
    f.store([model('persisted')]);
    await act(async () => {await f.result.current.actions.discover('a');});
    expect(f.result.current.models.map(m => m.remoteId)).toEqual(['persisted']);
    expect(f.result.current.busy).toBe(false);
    expect(f.bridge.discoverModels).toHaveBeenCalledTimes(1);
  });

  it('does not let A→B→A old failures/finally clear new loading or hints', async () => {
    const f = setup(), old = deferred<DiscoveredModel[]>(), fresh = deferred<DiscoveredModel[]>();
    f.bridge.discoverModels.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    let a!: Promise<void>, b!: Promise<void>;
    act(() => {a = f.result.current.actions.discover('a');});
    act(() => {f.result.current.actions.contextChanged();}); // B
    act(() => {f.result.current.actions.contextChanged();}); // A again
    act(() => {b = f.result.current.actions.discover('a');});
    await act(async () => {old.reject(Error('old-account-error')); await expect(a).rejects.toMatchObject({code: 'PROVIDER_CATALOG_REFRESH_FAILED'});});
    expect(f.result.current.busy).toBe(true);
    expect(f.result.current.error).toBe('');
    f.store([model('fresh')]);
    await act(async () => {fresh.resolve([model('unused')]); await b;});
    expect(f.result.current.models.map(m => m.remoteId)).toEqual(['fresh']);
    expect(f.result.current.busy).toBe(false);
  });

  it('same-ID credential save invalidates approvals and still syncs durable success after close/reopen', async () => {
    const f = setup(), discovery = deferred<DiscoveredModel[]>(), save = deferred<ProviderConnectionSummary>();
    await act(async () => {await f.result.current.actions.refresh();});
    f.bridge.discoverModels.mockReturnValueOnce(discovery.promise);
    f.bridge.saveProvider.mockReturnValueOnce(save.promise);
    let old!: Promise<void>, pending!: Promise<ProviderConnectionSummary>;
    act(() => {old = f.result.current.actions.discover('a');});
    act(() => {pending = f.result.current.actions.save({id: 'a', name: 'A', baseUrl: 'https://example.com', apiKey: 'fixture-new'});});
    expect(f.result.current.models).toEqual([]);
    f.rerender({open: false}); f.rerender({open: true});
    f.store([]);
    await act(async () => {save.resolve({...provider, name: 'Saved'}); await pending;});
    expect(f.result.current.providers).toEqual([provider]); // trusted reread, not old save response
    await act(async () => {discovery.resolve([model('old-confirmed')]); await old;});
    expect(f.result.current.models).toEqual([]);
    expect(f.result.current.error).toBe('');
    expect(f.bridge.saveProvider).toHaveBeenCalledTimes(1);
  });

  it('an old catalog snapshot resolving after a newer one cannot replace it', async () => {
    const f = setup(), old = deferred<DiscoveredModel[]>();
    f.bridge.listModels.mockReturnValueOnce(old.promise).mockResolvedValueOnce([model('new')]);
    let first!: Promise<void>;
    await act(async () => {first = f.result.current.actions.refresh(); await Promise.resolve();});
    await act(async () => {await f.result.current.actions.refresh();});
    await act(async () => {old.resolve([model('old')]); await first;});
    expect(f.result.current.models.map(m => m.remoteId)).toEqual(['new']);
  });

  it('late old discovery success cannot replace a newer persisted directory or clear its error', async () => {
    const f = setup(), old = deferred<DiscoveredModel[]>();
    f.bridge.discoverModels.mockReturnValueOnce(old.promise).mockRejectedValueOnce(Error('new failure'));
    let first!: Promise<void>;
    act(() => {first = f.result.current.actions.discover('a');});
    f.store([model('latest-persisted')]);
    await act(async () => {await expect(f.result.current.actions.discover('a')).rejects.toMatchObject({code: 'PROVIDER_CATALOG_REFRESH_FAILED'});});
    await act(async () => {old.resolve([model('old-success')]); await first;});
    expect(f.result.current.models.map(m => m.remoteId)).toEqual(['latest-persisted']);
    expect(f.result.current.error).toBe('new failure');
    expect(f.result.current.busy).toBe(false);
  });

  it('reports a discovery failure distinctly after a successful save without resaving', async () => {
    const f = setup();
    await act(async () => {await expect(f.result.current.actions.save({id: 'a', name: 'A', baseUrl: 'https://example.com'})).resolves.toEqual(provider);});
    f.bridge.discoverModels.mockRejectedValueOnce(Error('empty catalog'));
    await act(async () => {await expect(f.result.current.actions.discover('a')).rejects.toMatchObject({code: 'PROVIDER_CATALOG_REFRESH_FAILED', message: 'empty catalog'});});
    expect(f.bridge.saveProvider).toHaveBeenCalledTimes(1);
    expect(f.result.current.error).toBe('empty catalog');
    expect(f.result.current.busy).toBe(false);
  });

  it('old capability confirmation cannot restore models after a credential mutation', async () => {
    const f = setup(), confirm = deferred<DiscoveredModel>();
    f.bridge.setModelCapabilityStatus.mockReturnValueOnce(confirm.promise);
    let pending!: Promise<void>;
    act(() => {pending = f.result.current.actions.confirm({connectionId: 'a', modelId: 'initial', capabilityId: 'chat.completions', status: 'confirmed'});});
    f.store([]);
    await act(async () => {await f.result.current.actions.credential('toggle', {connectionId: 'a', alias: 'primary', enabled: false});});
    await act(async () => {confirm.resolve(model('approved-old-account')); await pending;});
    expect(f.result.current.models).toEqual([]);
  });
});
