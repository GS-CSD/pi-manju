import {createPinnedProviderFetch} from '../../pinned-provider-fetch.mjs';

const protocols = new Set(['openai-responses', 'openai-completions', 'anthropic-messages']);
// Account discovery is the source of membership; the adapter only constrains
// which of those approved IDs this installed DSH version can actually run.
export function supportedDshCatalog(adapterModels, approvedIds) {
  const ids = new Set(Array.isArray(approvedIds) ? approvedIds.filter(id => typeof id === 'string') : []);
  return adapterModels.filter(model => ids.has(model.id));
}
export function apiRoute(connection, id, requireCredential = true) {
  const matches = (connection.routes ?? []).filter(route => route.models.includes(id));
  if (matches.length > 1 || !connection.models.includes(id)) throw Error('PI_MODEL_UNAVAILABLE');
  const route = {...connection, ...matches[0]};
  if (!protocols.has(route.api)) throw Error('AGENT_ENGINE_UNSUPPORTED');
  let url;
  try {
    url = new URL(route.baseUrl);
    if (url.origin !== new URL(connection.baseUrl).origin) throw Error();
  } catch { throw Error('PI_MODEL_UNAVAILABLE'); }
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw Error('PI_MODEL_UNAVAILABLE');
  if (requireCredential && !route.apiKey && !['localhost','127.0.0.1','[::1]'].includes(url.hostname)) throw Error('PI_MODEL_UNAVAILABLE');
  return route;
}
export function supportedEngines(model, {connections = [], subscriptionModels = [], dshModels = []}) {
  if (dshModels.some(m => m.provider === model.provider && m.id === model.id)) return ['dsh'];
  if (subscriptionModels.some(m => m.provider === model.provider && m.id === model.id)) return ['pi','codex'];
  const connection = connections.find(c => c.provider === model.provider);
  if (connection) { try { apiRoute(connection, model.id, false); return ['pi','codex']; } catch { return []; } }
  return ['pi'];
}
export function assertEngineSelection(input, model, engines) {
  if (input.engine === undefined) return;
  if (!['pi','codex','dsh'].includes(input.engine) || !input.model) throw Error('AGENT_ENGINE_UNSUPPORTED');
  if (!model) throw Error('PI_MODEL_UNAVAILABLE');
  if (!engines.includes(input.engine)) throw Error('AGENT_ENGINE_UNSUPPORTED');
}
export function validateGrant(grant) {
  try {
    const payload = JSON.parse(Buffer.from(grant.accessToken.split('.')[1], 'base64url').toString());
    if (!grant.chatgptAccountId || payload['https://api.openai.com/auth']?.chatgpt_account_id !== grant.chatgptAccountId ||
        !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= Date.now() + 300000) throw Error();
    return grant.accessToken;
  } catch { throw Error('PI_MODEL_UNAVAILABLE'); }
}
export async function registerNativeRoute(runtime, model, connection, account) {
  let route, key;
  if (account) {
    const {readAccountGrant} = await import('../codex/account-catalog.mjs');
    try { key = validateGrant(await (account.getGrant ? account.getGrant() : readAccountGrant(account.runtime, account.authModel))); }
    catch { throw Error('PI_MODEL_UNAVAILABLE'); }
    route = {api:'openai-codex-responses', baseUrl:'https://chatgpt.com/backend-api/codex'};
  } else { route = apiRoute(connection, model.id); key = route.apiKey || 'loopback-no-key'; }
  const headers = {...route.headers};
  runtime.registerProvider(model.provider, {api:route.api, baseUrl:route.baseUrl, headers,
    models:[{...model, api:route.api, baseUrl:route.baseUrl, headers, reasoning:model.reasoning ?? false,
      cost:{input:0,output:0,cacheRead:0,cacheWrite:0}, contextWindow:model.contextWindow ?? 128000, maxTokens:model.maxTokens ?? 8192}]});
  await runtime.setRuntimeApiKey(model.provider, key);
  return runtime.getModel(model.provider, model.id);
}
// The SDK forwards options.fetch to all four native HTTP transports. Pin DNS and
// origin on every turn; never follow redirects (including same-origin redirects).
export function pinNativeTransport(runtime, model, fetchImpl = createPinnedProviderFetch()) {
  const stream = runtime.streamSimple.bind(runtime);
  const origin = new URL(model.baseUrl).origin;
  runtime.streamSimple = (selected, context, options) => {
    if (selected.provider !== model.provider || selected.id !== model.id || selected.api !== model.api || selected.baseUrl !== model.baseUrl) throw Error('PI_MODEL_UNAVAILABLE');
    return stream(selected, context, {...options, transport:'sse', fetch:async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.origin !== origin) throw Error('PI_MODEL_UNAVAILABLE');
      // Anthropic's SDK adds this routing hint; beta capabilities are also sent
      // in anthropic-beta headers. Use the canonical endpoint with our transport,
      // whose shared security policy disallows arbitrary URL query parameters.
      if (model.api === 'anthropic-messages' && url.search === '?beta=true') {
        url.search = '';
        input = input instanceof Request ? new Request(url, input) : url;
      }
      if (model.provider === 'studio-copilot' && model.api === 'anthropic-messages') {
        const request = new Request(input, init);
        const apiKey = request.headers.get('x-api-key');
        if (apiKey) request.headers.set('Authorization', `Bearer ${apiKey}`);
        request.headers.delete('x-api-key');
        input = request; init = undefined;
      }
      const response = await fetchImpl(input, {...init, redirect:'error'});
      if (response.status >= 300 && response.status < 400) { await response.body?.cancel(); throw Error('PI_MODEL_RESPONSE'); }
      return response;
    }});
  };
}
export function promptImages(urls = []) {
  return urls.map(url => {
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!match) throw Error('PI_INPUT_LIMIT');
    return {type:'image', mimeType:match[1], data:match[2]};
  });
}
