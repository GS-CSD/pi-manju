import {useCallback, useEffect, useLayoutEffect, useRef} from 'react';
import type {Dispatch, SetStateAction} from 'react';
import type {DiscoveredModel} from '@jarvis/runtime/videoStudio/providerHub';
import type {VideoStudioBridge} from '../../../videoStudioBridge';
import type {ProviderConnectionSummary} from '../../../videoStudioService';

type Set<T> = Dispatch<SetStateAction<T>>;
type Bridge = Pick<VideoStudioBridge, 'listProviders'|'listModels'|'saveProvider'|'deleteProvider'|'discoverModels'|'setModelCapabilityStatus'|'addProviderCredential'|'setProviderCredentialEnabled'|'deleteProviderCredential'>;
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Parent-owned concurrency boundary. No secrets or provider drafts are retained here. */
export function useProviderCatalogActions({bridge, open, setProviders, setModels, setBusy, setError}: {
  bridge?: Bridge; open: boolean; setProviders: Set<ProviderConnectionSummary[]>; setModels: Set<DiscoveredModel[]>;
  setBusy: Set<boolean>; setError: Set<string>;
}) {
  const mounted = useRef(false);
  const latestBridge = useRef(bridge);
  useLayoutEffect(() => {latestBridge.current = bridge;}, [bridge]);
  const epoch = useRef(0), request = useRef(0), catalog = useRef(0);
  const revisions = useRef(new Map<string, number>());
  const active = useRef(new Map<string, number>());
  const contextChanged = useCallback(() => {
    ++epoch.current; ++request.current;
    setBusy(false); setError('');
  }, [setBusy, setError]);
  useLayoutEffect(() => {contextChanged();}, [open, bridge, contextChanged]);
  useEffect(() => {mounted.current = true; return () => {mounted.current = false; ++epoch.current; ++catalog.current;};}, []);

  // Global data is always reread after a completed host mutation, even if its
  // initiating form has gone away. Never merge an old mutation/discovery reply.
  const refresh = useCallback(async (report = true): Promise<void> => {
    if (!bridge || latestBridge.current !== bridge) return;
    const version = ++catalog.current, currentEpoch = epoch.current, currentRequest = request.current;
    const valid = () => mounted.current && latestBridge.current === bridge && version === catalog.current && (!report || currentEpoch === epoch.current);
    const visible = () => valid() && currentEpoch === epoch.current && currentRequest === request.current;
    try {
      const providers = await bridge.listProviders();
      if (!valid()) return;
      const groups = await Promise.allSettled(providers.map(provider => bridge.listModels(provider.id)));
      if (!valid()) return;
      // A mutation started after this snapshot was requested: its completion
      // owns the next trusted refresh. Do not resurrect pre-save approvals.
      if (active.current.size) return;
      setProviders(providers);
      setModels(groups.flatMap((result, index) => {
        const provider = providers[index];
        if (provider.catalogRefresh?.state !== 'success' && provider.catalogRefresh && !provider.catalogRefresh.lastSuccessAt) return [];
        return result.status === 'fulfilled' ? result.value.filter(model => model.connectionId === provider.id) : [];
      }));
      const failures = groups.flatMap((result, index) => result.status === 'rejected' ? [providers[index].name] : []);
      if (report && visible()) setError(failures.length ? `部分模型目录加载失败：${failures.join('、')}。其他服务商仍可使用。` : '');
    } catch (error) {if (report && visible()) setError(message(error));}
  }, [bridge, setProviders, setModels, setError]);
  // Opening a dialog can supersede an in-flight initial read; always arrange a
  // replacement rather than leaving the provider rail permanently empty.
  useEffect(() => {void refresh();}, [open, refresh]);

  const begin = useCallback((id: string, invalidate: boolean) => {
    const revision = (revisions.current.get(id) ?? 0) + 1;
    revisions.current.set(id, revision);
    const seq = ++request.current, lifecycle = epoch.current;
    active.current.set(id, revision);
    ++catalog.current;
    if (invalidate) setModels(models => models.filter(model => model.connectionId !== id));
    setBusy(true); setError('');
    const current = () => mounted.current && lifecycle === epoch.current && seq === request.current && revisions.current.get(id) === revision;
    return {current, release() {
      if (active.current.get(id) === revision) active.current.delete(id);
    }, finish() {if (current()) setBusy(false);}};
  }, [setModels, setBusy, setError]);

  const run = useCallback(async <T,>(id: string, action: () => Promise<T>, invalidate = false): Promise<T> => {
    const ticket = begin(id, invalidate);
    let failure: unknown;
    try {return await action();}
    catch (error) {failure = error; throw error;}
    finally {
      ticket.release();
      // Refresh only persisted state, never the potentially obsolete action result.
      await refresh(false);
      if (failure && ticket.current()) setError(message(failure));
      ticket.finish();
    }
  }, [begin, refresh, setError]);

  const save = useCallback((input: Parameters<Bridge['saveProvider']>[0]) => {
    if (!bridge) return Promise.reject(Error('桌面安全存储不可用。'));
    return run(input.id, () => bridge.saveProvider(input), true);
  }, [bridge, run]);
  const remove = useCallback(async (id: string) => {
    if (!bridge) return false;
    try {await run(id, () => bridge.deleteProvider(id), true); return true;} catch {return false;}
  }, [bridge, run]);
  const discover = useCallback(async (id: string) => {
    if (!bridge) return;
    try {await run(id, () => bridge.discoverModels(id));}
    catch (error) {throw Object.assign(new Error(message(error)), {code: 'PROVIDER_CATALOG_REFRESH_FAILED'});}
  }, [bridge, run]);
  const confirm = useCallback(async (input: Parameters<Bridge['setModelCapabilityStatus']>[0]) => {
    if (!bridge) return;
    try {await run(input.connectionId, () => bridge.setModelCapabilityStatus(input));} catch { /* Scoped error. */ }
  }, [bridge, run]);
  const credential = useCallback(async (operation: 'add'|'toggle'|'delete', input:
    Parameters<Bridge['addProviderCredential']>[0]|Parameters<Bridge['setProviderCredentialEnabled']>[0]|Parameters<Bridge['deleteProviderCredential']>[0]) => {
    if (!bridge) return;
    try {await run(input.connectionId, () => operation === 'add'
      ? bridge.addProviderCredential(input as Parameters<Bridge['addProviderCredential']>[0])
      : operation === 'toggle' ? bridge.setProviderCredentialEnabled(input as Parameters<Bridge['setProviderCredentialEnabled']>[0])
      : bridge.deleteProviderCredential(input as Parameters<Bridge['deleteProviderCredential']>[0]), true);
    } catch { /* Scoped error. */ }
  }, [bridge, run]);
  return {refresh, save, remove, discover, confirm, credential, contextChanged};
}
