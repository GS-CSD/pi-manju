import {parseModelsListResponse, isModelSelectableForNewRoute} from "./cindyCatalog.mjs";
import type { JsonObject } from "./model";
import { classifyModelCapabilities } from "./providerClassification";
import { getFirstJsonPathValue, getJsonPathValues } from "./providerJsonPath";
import type {
  DiscoveredModel,
  ProviderConnection,
  ProviderManifest,
  ProviderModelDiscovery,
  ProviderRuntimeDependencies
} from "./providerModel";
import { isJsonValue } from "./providerModel";
import { parseProviderConnection, parseProviderManifest } from "./providerSchema";
import { assertProviderUrlAllowed, buildProviderUrl } from "./providerUrl";

export type ProviderDiscoveryOptions = { signal?: AbortSignal; cindyCatalog?: boolean };

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_MAX_MODELS = 10_000;
const SENSITIVE_METADATA_KEYS = new Set([
  "apikey", "authorization", "cookie", "setcookie", "password", "passphrase",
  "secret", "secretkey", "clientsecret", "token", "accesstoken", "refreshtoken",
  "idtoken", "bearertoken", "credential", "credentials", "privatekey"
]);

class ProviderHttpError extends Error {
  constructor(readonly status: number) {
    super(`Provider discovery failed with HTTP ${status}.`);
  }
}

function combinedSignal(timeoutMs: number, external?: AbortSignal): {
  signal: AbortSignal;
  cleanup(): void;
} {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("Provider discovery timed out.")), timeoutMs);
  const abort = () => controller.abort(external?.reason);
  if (external?.aborted) abort();
  else external?.addEventListener("abort", abort, { once: true });
  return {
    signal: controller.signal,
    cleanup() {
      clearTimeout(timeout);
      external?.removeEventListener("abort", abort);
    }
  };
}

async function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  let abort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    abort = () => reject(new Error("Provider discovery was aborted or timed out."));
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}

async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json") && !contentType.includes("+json")) {
    throw new Error("Provider discovery response must be JSON.");
  }
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw new Error(`Provider discovery response exceeds ${maxBytes} bytes.`);
  }
  if (!response.body) return JSON.parse(await response.text()) as unknown;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error(`Provider discovery response exceeds ${maxBytes} bytes.`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    throw new Error("Provider discovery returned malformed JSON.");
  }
}

function requestHeaders(connection: ProviderConnection, secret?: string): Headers {
  const headers = new Headers({ Accept: "application/json", ...connection.fixedHeaders });
  if (secret) headers.set("Authorization", `Bearer ${secret}`);
  return headers;
}

function withFixedQuery(url: URL, connection: ProviderConnection): URL {
  const next = new URL(url);
  for (const [name, value] of Object.entries(connection.fixedQuery)) next.searchParams.set(name, value);
  return next;
}

function objectMetadata(value: unknown): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value) || !isJsonValue(value)) {
    throw new Error("Provider discovery model entries must be JSON objects.");
  }
  const sanitize = (item: unknown): unknown => {
    if (typeof item === "string" && /^data:/i.test(item.trim())) return undefined;
    if (Array.isArray(item)) return item.map(sanitize).filter(value => value !== undefined);
    if (!item || typeof item !== "object") return item;
    const result: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(item as Record<string, unknown>)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (SENSITIVE_METADATA_KEYS.has(normalized)) continue;
      const safe = sanitize(child);
      if (safe !== undefined) result[key] = safe;
    }
    return result;
  };
  return sanitize(value) as JsonObject;
}

function normalizeModels(
  payload: unknown,
  discovery: ProviderModelDiscovery,
  connection: ProviderConnection,
  manifest: ProviderManifest,
  now: string
): DiscoveredModel[] {
  // Preserve the distinction between a real [] and a missing result path.
  let containers: unknown[] = [payload];
  for (const segment of discovery.resultPath.split('.')) {
    const next: unknown[] = [];
    for (const container of containers) {
      if (segment === '*' && Array.isArray(container)) {
        for (const value of container) next.push(value);
      } else if (container && typeof container === 'object' && !Array.isArray(container) && Object.hasOwn(container, segment)) {
        next.push((container as Record<string, unknown>)[segment]);
      } else throw Error('Provider discovery response is missing its model catalog.');
      if (next.length > DEFAULT_MAX_MODELS) throw Error('Provider discovery response has too many model entries.');
    }
    containers = next;
  }
  if (containers.some(value => value === null || typeof value !== 'object')) throw Error('Provider discovery response has a malformed model catalog.');
  return getJsonPathValues(payload, discovery.resultPath).map(entry => {
    const rawMetadata = objectMetadata(entry);
    const rawId = getFirstJsonPathValue(rawMetadata, discovery.idPath);
    if (typeof rawId !== "string" || !rawId.trim() || rawId.length > 500 || /[\u0000-\u001f\u007f]/.test(rawId)) {
      throw new Error("Provider discovery model entry is missing a string id.");
    }
    const rawName = discovery.namePath
      ? getFirstJsonPathValue(rawMetadata, discovery.namePath)
      : undefined;
    const model: DiscoveredModel = {
      connectionId: connection.id,
      remoteId: rawId.trim(),
      displayName: typeof rawName === "string" && rawName.trim() ? rawName.trim() : rawId.trim(),
      rawMetadata,
      capabilities: [],
      discoveredAt: now
    };
    return classifyModelCapabilities(model, manifest);
  });
}

function nextPageUrl(
  payload: unknown,
  currentUrl: URL,
  discovery: ProviderModelDiscovery
): URL | null {
  const pagination = discovery.pagination;
  if (!pagination) return null;
  if (pagination.type === "next-url") {
    const nextValue = getFirstJsonPathValue(payload, pagination.nextPath);
    if (nextValue === undefined || nextValue === null || nextValue === "") return null;
    if (typeof nextValue !== "string") throw new Error("Provider pagination next URL must be a string.");
    return new URL(nextValue, currentUrl);
  }
  const cursor = getFirstJsonPathValue(payload, pagination.cursorPath);
  if (cursor === undefined || cursor === null || cursor === "") return null;
  if (typeof cursor !== "string" && typeof cursor !== "number") {
    throw new Error("Provider pagination cursor must be a string or number.");
  }
  const next = new URL(currentUrl);
  next.searchParams.set(pagination.queryParam, String(cursor));
  return next;
}

async function fetchPage(
  url: URL,
  connection: ProviderConnection,
  discovery: ProviderModelDiscovery,
  dependencies: ProviderRuntimeDependencies,
  headers: Headers,
  signal: AbortSignal,
  maxBytes: number
): Promise<{ response: Response; payload?: unknown }> {
  assertProviderUrlAllowed(url, connection);
  const response = await dependencies.fetchImpl(url.toString(), {
    method: discovery.method,
    headers,
    signal,
    redirect: "error"
  });
  if (!response.ok) {
    await response.body?.cancel();
    return { response };
  }
  try {
    return { response, payload: await readBoundedJson(response, maxBytes) };
  } catch (error) {
    try {
      await response.body?.cancel();
    } catch {
      // Preserve the original parsing or stream error.
    }
    throw error;
  }
}

export async function discoverProviderModels(
  connectionInput: ProviderConnection,
  manifestInput: ProviderManifest,
  dependencies: ProviderRuntimeDependencies,
  options: ProviderDiscoveryOptions = {}
): Promise<DiscoveredModel[]> {
  const connection = parseProviderConnection(connectionInput);
  const manifest = parseProviderManifest(manifestInput);
  if (connection.discoveryMode !== "remote") throw new Error("Provider connection uses manual model discovery.");
  if (manifest.status !== "approved") throw new Error("Draft provider manifests cannot perform discovery.");
  const discovery = manifest.modelDiscovery;
  if (!discovery) throw new Error("Provider manifest does not define model discovery.");
  if (connection.manifestId !== manifest.id) {
    throw new Error(`Provider connection manifest ${connection.manifestId} does not match ${manifest.id}.`);
  }
  if (discovery.pagination?.type === "cursor" &&
      Object.prototype.hasOwnProperty.call(connection.fixedQuery, discovery.pagination.queryParam)) {
    throw new Error(`Provider cursor query ${discovery.pagination.queryParam} conflicts with fixedQuery.`);
  }

  const timeout = combinedSignal(dependencies.timeoutMs ?? DEFAULT_TIMEOUT_MS, options.signal);
  try {
    if (timeout.signal.aborted) throw new Error("Provider discovery was aborted or timed out.");
    let secret: string | undefined;
    try {
      secret = connection.secretRef
        ? await awaitWithSignal(dependencies.resolveSecret(connection.secretRef), timeout.signal)
        : undefined;
    } catch {
      if (timeout.signal.aborted) throw new Error("Provider discovery was aborted or timed out.");
      throw new Error("Provider secret resolution failed.");
    }
    if (connection.secretRef && !secret) {
      throw new Error(`Provider secret reference ${connection.secretRef} could not be resolved.`);
    }
    const maxBytes = dependencies.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const maxModels = dependencies.maxModels ?? DEFAULT_MAX_MODELS;
    const headers = requestHeaders(connection, secret);
    const now = (dependencies.now ?? (() => new Date().toISOString()))();
    const models = new Map<string, DiscoveredModel>();

    let firstPage: { url: URL; payload: unknown } | undefined;
    for (const path of discovery.pathCandidates) {
      const url = withFixedQuery(new URL(buildProviderUrl(connection.baseUrl, path)), connection);
      const result = await awaitWithSignal(
        fetchPage(url, connection, discovery, dependencies, headers, timeout.signal, maxBytes), timeout.signal
      );
      if (result.response.ok) {
        firstPage = { url, payload: result.payload };
        break;
      }
      if (![404, 405].includes(result.response.status)) throw new ProviderHttpError(result.response.status);
    }
    if (!firstPage) throw new Error("Provider model discovery endpoint was not found.");

    const maxPages = discovery.pagination?.maxPages ?? 1;
    let page: { url: URL; payload: unknown } | null = firstPage;
    for (let pageNumber = 1; page && pageNumber <= maxPages; pageNumber += 1) {
      let payload = page.payload;
      if (options.cindyCatalog) {
        const rows = parseModelsListResponse(payload,page.url.href);
        if (!rows) throw Error("Provider discovery response must contain a model catalog.");
        payload = {data: rows.map(row => ({
          ...row.discoveredMetadata, id: row.id, name: row.name,
          chatSelectable:isModelSelectableForNewRoute({id:row.id,...row.discoveredMetadata},{userProvider:true})
        }))};
      }
      const mapping = options.cindyCatalog ? {...discovery,resultPath:'data',idPath:'id',namePath:'name'} : discovery;
      for (const model of normalizeModels(payload, mapping, connection, manifest, now)) {
        if (!models.has(model.remoteId)) models.set(model.remoteId, model);
        if (models.size > maxModels) throw new Error(`Provider discovery returned more than ${maxModels} models.`);
      }
      const nextUrl = nextPageUrl(page.payload, page.url, discovery);
      if (!nextUrl) {
        page = null;
        continue;
      }
      if (pageNumber === maxPages) throw new Error(`Provider discovery exceeded ${maxPages} pages.`);
      const safeNext = withFixedQuery(nextUrl, connection);
      const result = await awaitWithSignal(
        fetchPage(safeNext, connection, discovery, dependencies, headers, timeout.signal, maxBytes), timeout.signal
      );
      if (!result.response.ok) throw new ProviderHttpError(result.response.status);
      page = { url: safeNext, payload: result.payload };
    }
    return [...models.values()];
  } catch (error) {
    if (timeout.signal.aborted) throw new Error("Provider discovery was aborted or timed out.");
    if (error instanceof ProviderHttpError) throw error;
    const safeMessages = [
      "Provider discovery response", "Provider discovery model", "Provider discovery returned",
      "Provider discovery exceeded", "Provider pagination",
      "Provider URL", "Provider model discovery endpoint", "Draft provider manifests",
      "Provider connection uses manual", "Provider manifest does not define",
      "Provider secret reference", "Provider secret resolution"
    ];
    if (error instanceof Error && safeMessages.some(prefix => error.message.startsWith(prefix))) throw error;
    throw new Error("Provider discovery request failed.");
  } finally {
    timeout.cleanup();
  }
}
