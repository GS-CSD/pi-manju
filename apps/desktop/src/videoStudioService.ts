import {probeError, validProbeId, type ProviderProbe} from './providerProbe';
import {createLiblibManifest,LIBLIB_BASE,LIBLIB_MODELS,LiblibInputError} from '@jarvis/runtime/videoStudio/providerHub';
import {serializeLiblibCredentials} from './liblibSigning';
import cindyModelRoutes from './agent/pi/cindyModelRoutes.json';
import { serializeJimengCredentials } from "./jimengSigning";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  routeModelRequest,
  type ModelRouteCatalogEntry,
  type ModelRouteDecision,
  type RouteModelRequestInput
} from "@jarvis/runtime/modelGateway";
import {
  PROVIDER_CONNECTION_SCHEMA_VERSION,
  PROVIDER_PROFILE_SCHEMA_VERSION,
  applyManualCapabilityOverrides,
  createOpenAiCompatibleProviderManifest,
  classifyModelCapabilities,
  discoverProviderModels,
  parseProviderConnectionProfile,
  isPrivateProviderHostname,
  parseProviderManifest,
  type DiscoveredModel,
  type ModelCapability,
  type ModelCapabilityId,
  type ProviderConnection,
  type ProviderConnectionProfile,
  type ProviderCredentialHealth,
  type ProviderManifest,
  matchMediaProviderTemplate, findMediaProviderTemplate, VIDU_BASE_URL, VIDU_MODELS, createViduManifest, KLING_BASE_URL, KLING_MODELS, createKlingManifest, JIMENG_MODELS, createJimengManifest,
  isJsonValue
} from "@jarvis/runtime/videoStudio/providerHub";
import type { SecretStore } from "./videoStudioSecrets";

export type ProviderCatalogRefresh = {
  state: "success" | "empty" | "error";
  attemptedAt: string;
  lastSuccessAt?: string;
};

export type VideoStudioProviderCatalog = {
  version: 1;
  connections: ProviderConnectionProfile[];
  manifests: ProviderManifest[];
  models: DiscoveredModel[];
  refresh?: Record<string, ProviderCatalogRefresh>;
};

export type LegacyVideoStudioProviderCatalog = Omit<VideoStudioProviderCatalog, "connections"> & {
  connections: ProviderConnection[];
};

export type VideoStudioProviderStore = {
  load(): Promise<VideoStudioProviderCatalog>;
  save(catalog: VideoStudioProviderCatalog): Promise<void>;
};

export type SaveProviderConnectionInput = {
  id: string;
  name: string;
  baseUrl: string;
  templateId?: string;
  agentProtocol?: "openai-responses" | "openai-completions" | "anthropic-messages";
  apiKey?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  manifest?: ProviderManifest;
  approvedOrigins?: string[];
  allowPrivateNetwork?: boolean;
  fixedHeaders?: Record<string, string>;
  fixedQuery?: Record<string, string>;
  discoveryMode?: "remote" | "manual";
  manualModelIds?: string[];
  /** Append missing preset entries without replacing existing models or decisions. */
  includePresetModels?: boolean;
};

export type ProviderCredentialMetadata = {
  alias: string;
  enabled: boolean;
  health: ProviderCredentialHealth;
};

export type ProviderConnectionSummary = Omit<ProviderConnectionProfile, "credentials"> & {
  credentials: ProviderCredentialMetadata[];
  credentialType?: "access-key";
  catalogRefresh?: ProviderCatalogRefresh;
};

export type AddProviderCredentialInput = {
  connectionId: string;
  alias: string;
  apiKey: string;
};

export type SetModelCapabilityStatusInput = {
  connectionId: string;
  modelId: string;
  capabilityId: ModelCapabilityId;
  status: "confirmed" | "rejected";
};

export type ResolveModelRouteInput = Omit<RouteModelRequestInput, "catalog">;

export type ResolvedModelRoute = {
  decision: ModelRouteDecision;
  config?: {
    baseUrl: string;
    model: string;
    apiKey?: string;
  };
};

export type VideoStudioServiceDependencies = {
  secrets: SecretStore;
  providerStore: VideoStudioProviderStore;
  fetchImpl: typeof fetch;
  now?: () => string;
};

export type StudioAgentModelMetadata = {input?: Array<'text'|'image'>; reasoning?: boolean; contextWindow?: number; maxTokens?: number};
export type StudioGptConnection = { catalogState?: "loading"|"unavailable"; modelMetadata?: Record<string, StudioAgentModelMetadata>; provider: string; name: string; baseUrl: string; api: "openai-responses" | "openai-completions" | "anthropic-messages"; models: string[]; apiKey?: string; headers?: Record<string,string>; modelNames?: Record<string,string>; routes?: {api:string; baseUrl:string; models:string[]}[] };

export type VideoStudioService = {
  listProviderConnections(): Promise<ProviderConnectionSummary[]>;
  saveProviderConnection(input: SaveProviderConnectionInput): Promise<ProviderConnectionSummary>;
  addProviderCredential(input: AddProviderCredentialInput): Promise<ProviderConnectionSummary>;
  setProviderCredentialEnabled(connectionId: string, alias: string, enabled: boolean): Promise<ProviderConnectionSummary>;
  deleteProviderCredential(connectionId: string, alias: string): Promise<ProviderConnectionSummary>;
  setModelCapabilityStatus(
    connectionId: string,
    modelId: string,
    capabilityId: ModelCapabilityId,
    status: "confirmed" | "rejected"
  ): Promise<DiscoveredModel>;
  resolveModelRoute(input: ResolveModelRouteInput): Promise<ResolvedModelRoute>;
  getGptAgentConnections(selectedProvider?: string): Promise<StudioGptConnection[]>;
  getDeepSeekApiKey(): Promise<string | undefined>;
  getDeepSeekConnection(): Promise<{apiKey: string; models: string[]} | undefined>;
  deleteProviderConnection(connectionId: string): Promise<void>;
  probeProvider(connectionId: string): Promise<ProviderProbe>;
  discoverModels(connectionId: string): Promise<DiscoveredModel[]>;
  listModels(connectionId: string): Promise<DiscoveredModel[]>;
};

function emptyCatalog(): VideoStudioProviderCatalog {
  return { version: 1, connections: [], manifests: [], models: [] };
}

function cloneCatalog(catalog: VideoStudioProviderCatalog): VideoStudioProviderCatalog {
  return structuredClone(catalog);
}

const SAFE_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/;
const MODEL_CAPABILITY_IDS = new Set([
  "chat.completions", "responses", "image.generate", "image.edit", "video.generate",
  "audio.tts", "audio.music", "embedding", "render.remote"
]);
const MODEL_CAPABILITY_SOURCES = new Set(["metadata", "manifest", "name-hint", "manual"]);
const MODEL_CAPABILITY_STATUSES = new Set(["suggested", "confirmed", "rejected"]);
const SENSITIVE_METADATA_KEYS = new Set([
  "apikey", "authorization", "cookie", "setcookie", "password", "passphrase", "secret",
  "secretkey", "clientsecret", "token", "accesstoken", "refreshtoken", "idtoken",
  "bearertoken", "credential", "credentials", "privatekey", "__proto__", "prototype", "constructor"
]);

function safeModelText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new Error(`Provider model ${field} is malformed.`);
  }
  return value.trim();
}

function safeModelMetadata(value: unknown): DiscoveredModel["rawMetadata"] {
  if (!value || typeof value !== "object" || Array.isArray(value) || !isJsonValue(value)) {
    throw new Error("Provider model metadata is malformed.");
  }
  const visit = (item: unknown): unknown => {
    if (typeof item === "string" && /^data:/i.test(item.trim())) {
      throw new Error("Provider model metadata contains an unsafe data URI.");
    }
    if (Array.isArray(item)) return item.map(visit);
    if (!item || typeof item !== "object") return item;
    const safe: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(item as Record<string, unknown>)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
      if (SENSITIVE_METADATA_KEYS.has(normalized)) {
        throw new Error("Provider model metadata contains sensitive credential fields.");
      }
      safe[key] = visit(child);
    }
    return safe;
  };
  return visit(value) as DiscoveredModel["rawMetadata"];
}

function normalizeModelCapability(value: unknown): ModelCapability {
  if (!value || typeof value !== "object") throw new Error("Provider model capability is malformed.");
  const source = value as Partial<ModelCapability>;
  if (!MODEL_CAPABILITY_IDS.has(String(source.id)) || typeof source.verified !== "boolean" ||
      !MODEL_CAPABILITY_SOURCES.has(String(source.source))) {
    throw new Error("Provider model capability is malformed.");
  }
  const operationId = source.operationId === undefined
    ? undefined
    : safeModelText(source.operationId, "operation id", 160);
  if (operationId && !SAFE_MODEL_ID.test(operationId)) {
    throw new Error("Provider model operation id is malformed.");
  }
  const status = source.status ?? (source.verified ? "confirmed" : "suggested");
  if (!MODEL_CAPABILITY_STATUSES.has(status)) {
    throw new Error("Provider model capability status is malformed.");
  }
  return {
    id: source.id!,
    verified: status === "confirmed",
    status,
    source: source.source!,
    ...(operationId ? { operationId } : {})
  };
}

function normalizeDiscoveredModel(value: unknown): DiscoveredModel {
  if (!value || typeof value !== "object") throw new Error("Provider model cache is malformed.");
  const source = value as Partial<DiscoveredModel>;
  const connectionId = safeModelText(source.connectionId, "connection id", 160);
  if (!SAFE_MODEL_ID.test(connectionId)) throw new Error("Provider model connection id is malformed.");
  const remoteId = safeModelText(source.remoteId, "remote id", 500);
  const displayName = safeModelText(source.displayName, "display name", 500);
  if (!Array.isArray(source.capabilities)) throw new Error("Provider model capabilities are malformed.");
  const discoveredAt = safeModelText(source.discoveredAt, "discovery timestamp", 100);
  if (Number.isNaN(Date.parse(discoveredAt))) throw new Error("Provider model discovery timestamp is malformed.");
  return {
    connectionId,
    remoteId,
    displayName,
    rawMetadata: safeModelMetadata(source.rawMetadata),
    capabilities: source.capabilities.map(normalizeModelCapability),
    discoveredAt
  };
}

function normalizeRefresh(value: unknown): Record<string, ProviderCatalogRefresh> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Provider refresh cache is malformed.');
  return Object.fromEntries(Object.entries(value).map(([id, raw]) => {
    const entry = raw as ProviderCatalogRefresh;
    if (!SAFE_MODEL_ID.test(id) || !entry || !['success','empty','error'].includes(entry.state) ||
        typeof entry.attemptedAt !== 'string' || Number.isNaN(Date.parse(entry.attemptedAt)) ||
        (entry.lastSuccessAt !== undefined && (typeof entry.lastSuccessAt !== 'string' || Number.isNaN(Date.parse(entry.lastSuccessAt))))) {
      throw Error('Provider refresh cache is malformed.');
    }
    return [id, {state: entry.state, attemptedAt: entry.attemptedAt, ...(entry.lastSuccessAt ? {lastSuccessAt: entry.lastSuccessAt} : {})}];
  }));
}

function normalizeCatalog(value: unknown): VideoStudioProviderCatalog {
  if (!value || typeof value !== "object") throw new Error("Video Studio provider catalog is malformed.");
  const source = value as Partial<VideoStudioProviderCatalog>;
  if (source.version !== 1 || !Array.isArray(source.connections) || !Array.isArray(source.manifests) ||
      !Array.isArray(source.models)) {
    throw new Error("Video Studio provider catalog is malformed.");
  }
  return {
    version: 1,
    connections: source.connections.map(parseProviderConnectionProfile),
    manifests: source.manifests.map(parseProviderManifest),
    models: source.models.map(normalizeDiscoveredModel),
    ...(source.refresh ? {refresh: normalizeRefresh(source.refresh)} : {})
  };
}

function serialQueue() {
  let pending = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation, operation);
    pending = result.then(() => undefined, () => undefined);
    return result;
  };
}

export function createMemoryVideoStudioProviderStore(
  initial: VideoStudioProviderCatalog | LegacyVideoStudioProviderCatalog = emptyCatalog()
): VideoStudioProviderStore {
  let catalog = normalizeCatalog(initial);
  return {
    async load() { return cloneCatalog(catalog); },
    async save(next) { catalog = normalizeCatalog(next); }
  };
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

async function exists(filePath: string): Promise<boolean> {
  try { await stat(filePath); return true; }
  catch (error) { if (isMissing(error)) return false; throw error; }
}

export function createJsonVideoStudioProviderStore(filePath: string): VideoStudioProviderStore {
  const enqueue = serialQueue();
  return {
    async load() {
      await enqueue(async () => undefined);
      try { return normalizeCatalog(JSON.parse(await readFile(filePath, "utf8")) as unknown); }
      catch (error) { if (isMissing(error)) return emptyCatalog(); throw error; }
    },
    save(catalog) {
      return enqueue(async () => {
        const normalized = normalizeCatalog(catalog);
        await mkdir(path.dirname(filePath), { recursive: true });
        const temporaryPath = `${filePath}.${process.pid}-${Date.now()}-${randomUUID()}.tmp`;
        const backupPath = `${filePath}.bak`;
        await writeFile(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
        try {
          await rm(backupPath, { force: true });
          if (await exists(filePath)) await rename(filePath, backupPath);
          await rename(temporaryPath, filePath);
          await rm(backupPath, { force: true });
        } catch (error) {
          if (!(await exists(filePath)) && (await exists(backupPath))) await rename(backupPath, filePath);
          throw error;
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
    }
  };
}

function replaceById<T extends { id: string }>(items: T[], value: T): T[] {
  return [...items.filter(item => item.id !== value.id), value];
}

function providerOrigin(baseUrl: string): string {
  return new URL(baseUrl).origin;
}

function isJimengManifest(manifest?: ProviderManifest): boolean { return Boolean(manifest && Object.values(manifest.operations).some(operation => operation.requestAdapter?.startsWith("jimeng-"))); }

function summarizeProvider(profile: ProviderConnectionProfile, manifest?: ProviderManifest): ProviderConnectionSummary {
  const { credentials, ...connection } = profile;
  const templateId = profile.templateId ?? matchMediaProviderTemplate(profile, manifest)?.id;
  return {
    ...structuredClone(connection),
    ...(templateId ? { templateId } : {}),
    ...(isJimengManifest(manifest) || manifest?.id==='liblibai' ? { credentialType: "access-key" as const } : {}),
    credentials: credentials.map(({ alias, enabled, health }) => ({
      alias,
      enabled,
      health: structuredClone(health)
    }))
  };
}

export function providerConnectionForExecution(profile: ProviderConnectionProfile): ProviderConnection {
  const { credentials, schemaVersion: _profileVersion, ...connection } = profile;
  const credential = credentials.find(item => item.enabled && item.health.status !== "blocked");
  return {
    ...structuredClone(connection),
    schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    ...(credential ? { secretRef: credential.secretRef } : {})
  };
}

function requireProvider(catalog: VideoStudioProviderCatalog, connectionId: string): ProviderConnectionProfile {
  const provider = catalog.connections.find(item => item.id === connectionId);
  if (!provider) throw new Error(`Video Studio provider connection ${connectionId} was not found.`);
  return provider;
}

function routeHealth(profile: ProviderConnectionProfile): ModelRouteCatalogEntry["health"] {
  const statuses = profile.credentials.filter(item => item.enabled).map(item => item.health.status);
  if (statuses.includes("healthy")) return "healthy";
  if (statuses.includes("unknown")) return "unknown";
  if (statuses.includes("degraded")) return "degraded";
  return "blocked";
}

function invalidateRemoteCatalog(catalog: VideoStudioProviderCatalog, profile: ProviderConnectionProfile): void {
  if (profile.discoveryMode !== 'remote') return;
  catalog.models = catalog.models.filter(model => model.connectionId !== profile.id);
  if (catalog.refresh) delete catalog.refresh[profile.id];
}

function routeCatalog(catalog: VideoStudioProviderCatalog): ModelRouteCatalogEntry[] {
  return catalog.models.flatMap(model => {
    const profile = catalog.connections.find(item => item.id === model.connectionId);
    const manifest = catalog.manifests.find(item => item.id === profile?.manifestId);
    if (!profile || manifest?.status !== 'approved') return [];
    return [{
      connectionId: model.connectionId,
      modelId: model.remoteId,
      displayName: model.displayName,
      capabilities: structuredClone(model.capabilities.filter(capability => capability.operationId &&
        manifest.operations[capability.operationId]?.method === 'POST' && manifest.operations[capability.operationId]?.capability === capability.id)),
      credentialAliases: profile.credentials
        .filter(item => item.enabled && item.health.status !== "blocked")
        .slice(0, profile.discoveryMode === 'remote' ? 1 : undefined)
        .map(item => item.alias),
      health: routeHealth(profile)
    }];
  });
}

export function createVideoStudioService(
  dependencies: VideoStudioServiceDependencies
): VideoStudioService {
  const now = dependencies.now ?? (() => new Date().toISOString());
  const enqueue = serialQueue();
  function readModels(profile: ProviderConnectionProfile, connection: ProviderConnection, manifest: ProviderManifest, timeoutMs?: number) {
    return discoverProviderModels(connection, manifest, {
      fetchImpl: profile.agentProtocol === 'anthropic-messages' ? (url, init) => {
        const headers = new Headers(init?.headers);
        const bearer = headers.get('Authorization');
        headers.delete('Authorization');
        if (bearer) headers.set('x-api-key',bearer.replace(/^Bearer /,''));
        headers.set('anthropic-version','2023-06-01');
        return dependencies.fetchImpl(url,{...init,headers});
      } : dependencies.fetchImpl,
      timeoutMs,
      resolveSecret: reference => dependencies.secrets.get(reference),
      now
    },{cindyCatalog:profile.templateId?.startsWith('cindy-') || ['openai-gpt','openai-text'].includes(profile.templateId ?? '')});
  }

  // Never queue diagnostics behind catalog writes or let two probes use the same credential concurrently.
  const probes = new Map<string, Promise<ProviderProbe>>();
  async function probe(id: string): Promise<ProviderProbe> {
    const started = performance.now();
    const receipt = (state: ProviderProbe['state'], count?: number): ProviderProbe =>
      ({state, elapsedMs: Math.round(performance.now() - started), ...(count ? {count} : {})});
    try {
      const catalog = await dependencies.providerStore.load();
      const profile = requireProvider(catalog, id);
      const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
      if (profile.discoveryMode !== 'remote' || manifest?.status !== 'approved' ||
          !manifest.modelDiscovery || profile.manifestId === 'liblibai') return receipt('unsupported');
      const connection = providerConnectionForExecution(profile);
      if (profile.credentials.length && !connection.secretRef) return receipt('credentials');
      const models = await readModels(profile, connection, manifest, 8000);
      return receipt(models.length ? 'ok' : 'empty', models.length);
    } catch (error) {
      return receipt(probeError(error));
    }
  }

  return {
    async probeProvider(id) {
      if (!validProbeId(id)) throw Error('无效的连接标识。');
      const active = probes.get(id);
      if (active) return active;
      const pending = probe(id).finally(() => probes.delete(id));
      probes.set(id, pending);
      return pending;
    },
    async listProviderConnections() {
      const catalog = await dependencies.providerStore.load();
      const summaries = await Promise.all(catalog.connections.map(async profile => {
        const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
        const summary = {...summarizeProvider(profile, manifest), ...(catalog.refresh?.[profile.id] ? {catalogRefresh: catalog.refresh[profile.id]} : {})};
        const credentials = await Promise.all(summary.credentials.map(async credential => {
          const stored = profile.credentials.find(item => item.alias === credential.alias);
          if (!stored) return credential;
          try {
            const value = await dependencies.secrets.get(stored.secretRef);
            if (value?.trim()) return credential;
          } catch {
            // The summary must remain safe even when an old encrypted store cannot be opened.
          }
          return {
            ...credential,
            health: { ...credential.health, status: "blocked" as const, failureCount: Math.max(1, credential.health.failureCount) }
          };
        }));
        return { ...summary, credentials };
      }));
      return summaries.sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    },

    saveProviderConnection(input) {
      if(input.id.startsWith('libtv-cli-')||input.manifest?.id==='studio-libtv-cli'||Object.values(input.manifest?.operations??{}).some(op=>op.requestAdapter?.startsWith('libtv-')))
        return Promise.reject(Error('LibTV CLI 仅通过本机登录接入。'));
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const existing = catalog.connections.find(item => item.id === input.id);
        const previousManifest = catalog.manifests.find(item => item.id === existing?.manifestId);
        const upgradeKling = previousManifest?.id==='kling' && input.includePresetModels && !input.manifest &&
          isDeepStrictEqual(previousManifest,parseProviderManifest(createKlingManifest(false)));
        const manifest = parseProviderManifest(upgradeKling ? createKlingManifest() :
          input.manifest ?? previousManifest ?? createOpenAiCompatibleProviderManifest());
        const templateId = input.templateId ?? existing?.templateId;
        if (templateId === "openai-gpt" && input.baseUrl.replace(/\/+$/, "") !== "https://api.openai.com/v1") throw Error("OpenAI 官方连接须使用官方 API 地址。");
        if (existing?.credentials.length && new URL(existing.baseUrl).origin !== new URL(input.baseUrl).origin) throw Error("请为新服务地址创建独立连接，避免共用原账户凭据。");
        if (templateId==='vidu' || manifest.id==='vidu') {
          if (input.baseUrl.replace(/\/+$/, '')!==VIDU_BASE_URL || !isDeepStrictEqual(manifest,parseProviderManifest(createViduManifest())))
            throw Error('Vidu 连接须使用中国区官方地址和接口。');
          if (input.manualModelIds?.some(id=>!Object.hasOwn(VIDU_MODELS,id))) throw Error('请选择 Vidu 内置模型。');
          if (/^(Token|Bearer)\s/i.test(input.apiKey?.trim()??'')) throw Error('请填写原始 Vidu API Key，不需要 Token 或 Bearer 前缀。');
        }
        if (templateId === 'kling' || manifest.id === 'kling') {
          if (input.baseUrl.replace(/\/+$/, '') !== KLING_BASE_URL || manifest.id !== 'kling') throw Error('可灵连接须使用中国区官方地址和接口。');
          if (input.manualModelIds?.some(id=>!Object.hasOwn(KLING_MODELS,id))) throw Error('请选择可灵内置模型。');
          if (/^Bearer\s/i.test(input.apiKey?.trim()??'')) throw Error('只需填写可灵 API Key，请移除 Bearer 前缀。');
        }
        const liblib=manifest.id==='liblibai';
        if(liblib || templateId==='liblibai' || existing?.manifestId==='liblibai' ||
           Object.values(manifest.operations).some(op=>op.requestAdapter?.startsWith('liblib-')||op.responseAdapter==='liblib-media')){
          if(!liblib || templateId!=='liblibai' || input.baseUrl.replace(/\/+$/,'')!==LIBLIB_BASE ||
            !isDeepStrictEqual(manifest,parseProviderManifest(createLiblibManifest())) ||
            (input.discoveryMode??existing?.discoveryMode)!=='manual' || input.apiKey?.trim() ||
            Object.keys(input.fixedHeaders??{}).length || Object.keys(input.fixedQuery??{}).length ||
            input.manualModelIds?.some(id=>!Object.hasOwn(LIBLIB_MODELS,id)))
            throw new LiblibInputError('请使用 LiblibAI 官方地址、内置模型和 AccessKey、SecretKey。');
          if(existing && existing.manifestId!=='liblibai')throw new LiblibInputError('请单独创建 LiblibAI 连接。');
        }
        const unifiedJimeng = manifest.id === 'volcengine-jimeng';
        if (templateId === 'jimeng' || unifiedJimeng) {
          if (!isDeepStrictEqual(manifest, parseProviderManifest(createJimengManifest())) ||
              input.manualModelIds?.some(id => !Object.hasOwn(JIMENG_MODELS, id))) throw Error('请选择即梦官方接口及内置模型。');
        }
        const jimeng = isJimengManifest(manifest);
        if (jimeng && (new URL(input.baseUrl).origin !== 'https://visual.volcengineapi.com' || !['','/'].includes(new URL(input.baseUrl).pathname))) throw Error('即梦官方连接必须使用 https://visual.volcengineapi.com。');
        if (jimeng && input.apiKey?.trim()) throw Error('即梦使用 AK/SK，请分别填写 Access Key 和 Secret Key。');
        if (!liblib && !jimeng && (input.accessKeyId || input.secretAccessKey)) throw Error('当前接口使用 API Key，不使用即梦 AK/SK。');
        const newSecretValue = (liblib || jimeng) && (input.accessKeyId || input.secretAccessKey)
          ? (liblib?serializeLiblibCredentials:serializeJimengCredentials)(input.accessKeyId,input.secretAccessKey)
          : input.apiKey?.trim();
        if (existing && isJimengManifest(catalog.manifests.find(item=>item.id===existing.manifestId)) !== jimeng && existing.credentials.length && !newSecretValue) throw Error('接口鉴权类型已改变，请填写对应的新凭证。');
        const hasNewApiKey = Boolean(newSecretValue);
        let profile = parseProviderConnectionProfile({
          schemaVersion: PROVIDER_PROFILE_SCHEMA_VERSION,
          id: input.id,
          name: input.name,
          baseUrl: input.baseUrl,
          ...(input.templateId ?? existing?.templateId ? { templateId: input.templateId ?? existing?.templateId } : {}),
          ...(input.agentProtocol ?? existing?.agentProtocol ? {agentProtocol:input.agentProtocol ?? existing?.agentProtocol}:{}),
          manifestId: manifest.id,
          approvedOrigins: input.approvedOrigins ?? (existing && providerOrigin(existing.baseUrl) === providerOrigin(input.baseUrl) ? existing.approvedOrigins : [providerOrigin(input.baseUrl)]),
          allowPrivateNetwork: input.allowPrivateNetwork ?? existing?.allowPrivateNetwork ?? false,
          fixedHeaders: input.fixedHeaders ?? existing?.fixedHeaders ?? {},
          fixedQuery: input.fixedQuery ?? existing?.fixedQuery ?? {},
          discoveryMode: liblib ? "manual" : input.discoveryMode ?? existing?.discoveryMode ?? "remote",
          credentials: existing?.credentials ?? []
        });
        if (profile.discoveryMode === 'remote' && input.manualModelIds?.length) throw Error('手动补充型号前请切换为手动目录，远端目录不会混入预设或手填结果。');
        const previousModels = catalog.models.filter(model => model.connectionId === profile.id);
        // Only seed an empty catalog on its own built-in adapter. A key change never
        // replaces saved private endpoints, custom adapters or capability decisions.
        const preset = findMediaProviderTemplate(profile.templateId);
        const seed = profile.discoveryMode === 'manual' && (!previousModels.length || input.includePresetModels === true)
          && preset?.defaultModelIds && preset.createManifest().id === manifest.id ? preset.defaultModelIds : undefined;
        const modelIds = input.manualModelIds ?? (profile.discoveryMode === 'manual'
          ? [...previousModels.map(model => model.remoteId), ...seed ?? []] : []);
        if (!Array.isArray(modelIds) || modelIds.length > 200 || modelIds.some(id => typeof id !== "string" || !id.trim() || id.length > 240 || !SAFE_MODEL_ID.test(id.trim()) || /^sk-/i.test(id.trim()))) {
          throw new Error("Manual model IDs must be valid model identifiers, not API keys (maximum 200).");
        }
        const submissionOperations = Object.values(manifest.operations).filter(operation => operation.method === "POST");
        const sameApi = existing && existing.baseUrl === profile.baseUrl
          && existing.agentProtocol === profile.agentProtocol
          && JSON.stringify(existing.approvedOrigins) === JSON.stringify(profile.approvedOrigins)
          && existing.allowPrivateNetwork === profile.allowPrivateNetwork
          && JSON.stringify(existing.fixedHeaders) === JSON.stringify(profile.fixedHeaders)
          && JSON.stringify(existing.fixedQuery) === JSON.stringify(profile.fixedQuery)
          && (upgradeKling || JSON.stringify(previousManifest) === JSON.stringify(manifest));
        const manualModels = [...new Set(modelIds.map(id => id.trim()))].map(remoteId => {
          const previous = sameApi ? previousModels.find(model => model.remoteId === remoteId) : undefined;
          if (previous) return previous;
          const model = classifyModelCapabilities({ connectionId: profile.id, remoteId, displayName: remoteId, rawMetadata: {catalogSource: seed?.includes(remoteId) ? 'preset' : 'manual'}, capabilities: [], discoveredAt: now() }, manifest);
          const names = liblib ? LIBLIB_MODELS : jimeng ? JIMENG_MODELS : manifest.id==='kling' ? KLING_MODELS : manifest.id==='vidu' ? VIDU_MODELS : undefined;
          if (names && Object.hasOwn(names,remoteId)) {
            model.displayName=names[remoteId];
            model.capabilities=model.capabilities.filter(cap=>cap.source==='manifest');
          }
          if (!model.capabilities.some(capability => capability.operationId) && submissionOperations.length === 1) {
            const operation = submissionOperations[0];
            model.capabilities = [{ id: operation.capability, verified: false, status: "suggested", source: "manual", operationId: operation.id }];
          }
          return model;
        });
        const sharedManifest = catalog.manifests.find(item => item.id === manifest.id);
        if (sharedManifest && !isDeepStrictEqual(sharedManifest, manifest) && catalog.connections.some(item => item.id !== profile.id && item.manifestId === manifest.id)) {
          throw Error('该协议仍被其他连接使用，请为新协议使用独立 ID，避免改变其他账号的能力。');
        }
        const primary = profile.credentials.find(item => item.alias === "primary");
        const previousSecret = hasNewApiKey && primary
          ? await dependencies.secrets.get(primary.secretRef)
          : undefined;
        let writtenReference: string | undefined;
        if (hasNewApiKey) {
          const reusableId = primary?.secretRef.startsWith("secret:")
            ? primary.secretRef.slice("secret:".length)
            : undefined;
          writtenReference = await dependencies.secrets.set(newSecretValue!, reusableId);
          profile = parseProviderConnectionProfile({
            ...profile,
            credentials: [
              {
                alias: "primary",
                secretRef: writtenReference,
                enabled: true,
                health: { status: "unknown", failureCount: 0 }
              },
              ...profile.credentials.filter(item => item.alias !== "primary")
            ]
          });
        }
        catalog.connections = replaceById(catalog.connections, profile);
        catalog.manifests = replaceById(catalog.manifests, manifest);
        const remoteIdentityChanged = profile.discoveryMode === 'remote' && (!sameApi || hasNewApiKey && previousSecret !== newSecretValue);
        const retainedModels = !remoteIdentityChanged && sameApi && !seed && input.manualModelIds === undefined && existing.discoveryMode === profile.discoveryMode
          ? previousModels : profile.discoveryMode === 'remote' ? [] : manualModels;
        if ((remoteIdentityChanged || existing?.discoveryMode !== profile.discoveryMode) && catalog.refresh) delete catalog.refresh[profile.id];
        catalog.models = [...catalog.models.filter(model => model.connectionId !== profile.id), ...retainedModels];
        try {
          await dependencies.providerStore.save(catalog);
        } catch (error) {
          if (writtenReference) {
            if (primary?.secretRef === writtenReference && previousSecret !== undefined && writtenReference.startsWith("secret:")) {
              await dependencies.secrets.set(previousSecret, writtenReference.slice("secret:".length));
            } else {
              await dependencies.secrets.delete(writtenReference);
            }
          }
          throw error;
        }
        return summarizeProvider(profile, catalog.manifests.find(item => item.id === profile.manifestId));
      });
    },

    addProviderCredential(input) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const existing = requireProvider(catalog, input.connectionId);
        if(existing.manifestId==='liblibai')throw new LiblibInputError('请在连接中更新 LiblibAI 的 AccessKey 和 SecretKey。');
        if (isJimengManifest(catalog.manifests.find(item=>item.id===existing.manifestId))) throw Error('即梦 AK/SK 请在连接配置中更新，不支持 API Key 凭证池。');
        if (existing.credentials.some(item => item.alias === input.alias.trim())) {
          throw new Error(`Provider credential alias ${input.alias.trim()} already exists.`);
        }
        parseProviderConnectionProfile({
          ...existing,
          credentials: [...existing.credentials, {
            alias: input.alias,
            secretRef: "secret:pending",
            enabled: true,
            health: { status: "unknown", failureCount: 0 }
          }]
        });
        if (existing.manifestId==='vidu' && (!input.apiKey.trim() || /^(Token|Bearer)\s/i.test(input.apiKey.trim())))
          throw Error('请填写原始 Vidu API Key，不需要 Token 或 Bearer 前缀。');
        const secretRef = await dependencies.secrets.set(existing.manifestId==='vidu'?input.apiKey.trim():input.apiKey);
        const profile = parseProviderConnectionProfile({
          ...existing,
          credentials: [...existing.credentials, {
            alias: input.alias,
            secretRef,
            enabled: true,
            health: { status: "unknown", failureCount: 0 }
          }]
        });
        catalog.connections = replaceById(catalog.connections, profile);
        invalidateRemoteCatalog(catalog, profile);
        try {
          await dependencies.providerStore.save(catalog);
        } catch (error) {
          await dependencies.secrets.delete(secretRef);
          throw error;
        }
        return summarizeProvider(profile, catalog.manifests.find(item => item.id === profile.manifestId));
      });
    },

    setProviderCredentialEnabled(connectionId, alias, enabled) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const existing = requireProvider(catalog, connectionId);
        if (!existing.credentials.some(item => item.alias === alias)) {
          throw new Error(`Provider credential alias ${alias} was not found.`);
        }
        const profile = parseProviderConnectionProfile({
          ...existing,
          credentials: existing.credentials.map(item => item.alias === alias ? { ...item, enabled } : item)
        });
        catalog.connections = replaceById(catalog.connections, profile);
        if (existing.credentials.find(item => item.alias === alias)?.enabled !== enabled) invalidateRemoteCatalog(catalog, profile);
        await dependencies.providerStore.save(catalog);
        return summarizeProvider(profile, catalog.manifests.find(item => item.id === profile.manifestId));
      });
    },

    deleteProviderCredential(connectionId, alias) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const existing = requireProvider(catalog, connectionId);
        const credential = existing.credentials.find(item => item.alias === alias);
        if (!credential) throw new Error(`Provider credential alias ${alias} was not found.`);
        const previousSecret = await dependencies.secrets.get(credential.secretRef);
        await dependencies.secrets.delete(credential.secretRef);
        const profile = parseProviderConnectionProfile({
          ...existing,
          credentials: existing.credentials.filter(item => item.alias !== alias)
        });
        catalog.connections = replaceById(catalog.connections, profile);
        invalidateRemoteCatalog(catalog, profile);
        try {
          await dependencies.providerStore.save(catalog);
        } catch (error) {
          if (credential.secretRef.startsWith("secret:") && previousSecret !== undefined) {
            await dependencies.secrets.set(previousSecret, credential.secretRef.slice("secret:".length));
          }
          throw error;
        }
        return summarizeProvider(profile, catalog.manifests.find(item => item.id === profile.manifestId));
      });
    },

    setModelCapabilityStatus(connectionId, modelId, capabilityId, status) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const profile = requireProvider(catalog, connectionId);
        const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
        if (manifest?.status !== 'approved') throw Error('Model capability changes require an approved provider manifest.');
        const index = catalog.models.findIndex(item =>
          item.connectionId === connectionId && item.remoteId === modelId
        );
        if (index < 0) throw new Error(`Provider model ${modelId} was not found.`);
        const model = applyManualCapabilityOverrides(catalog.models[index], {
          [capabilityId]: status === "confirmed"
        });
        const capability = model.capabilities.find(item => item.id === capabilityId)!;
        const operation = Object.values(manifest.operations).filter(op => op.method === 'POST' && op.capability === capabilityId);
        if (!capability.operationId && operation.length === 1) capability.operationId = operation[0].id;
        const selectedOperation = capability.operationId ? manifest.operations[capability.operationId] : undefined;
        if (status === 'confirmed' && (!selectedOperation || selectedOperation.method !== 'POST' || selectedOperation.capability !== capabilityId)) {
          throw Error('当前协议没有唯一合法的能力操作，不能确认执行；请先配置并批准对应协议。');
        }
        catalog.models[index] = normalizeDiscoveredModel(model);
        await dependencies.providerStore.save(catalog);
        return structuredClone(catalog.models[index]);
      });
    },

    async getGptAgentConnections(selectedProvider) {
      const catalog = await dependencies.providerStore.load();
      const result: StudioGptConnection[] = [];
      for (const profile of catalog.connections) {
        const templateId = profile.templateId ?? (
          profile.manifestId === "openai-compatible-text" ? "openai-text" :
          profile.manifestId === "openai-compatible-custom" ? "openai-compatible-custom" :
          profile.baseUrl === "https://api.openai.com/v1" ? "openai-gpt" : undefined
        );
        if (!templateId?.startsWith("cindy-") && !["openai-gpt","openai-text","openai-compatible-custom"].includes(templateId ?? "")) continue;
        const url = new URL(profile.baseUrl);
        const local = profile.allowPrivateNetwork && ["localhost","127.0.0.1","[::1]"].includes(url.hostname);
        if (!profile.approvedOrigins.includes(url.origin) || (!local && (url.protocol !== "https:" || isPrivateProviderHostname(url.hostname)))) continue;
        if (templateId === "openai-gpt" && profile.baseUrl.replace(/\/+$/, "") !== "https://api.openai.com/v1") continue;
        // The agent transport supplies its own authentication headers.
        if (Object.keys(profile.fixedHeaders).length || Object.keys(profile.fixedQuery).length) continue;
        const credential = profile.credentials.find(c => c.enabled && c.health.status !== "blocked");
        if (!credential && (!local || profile.credentials.length)) continue;
        const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
        if (manifest?.status !== 'approved') continue;
        const models = catalog.models.filter(m => m.connectionId === profile.id && m.rawMetadata.chatSelectable !== false && m.capabilities.some(c =>
          (c.id === "chat.completions" || c.id === "responses") && (c.status === "confirmed" || c.status === undefined && c.verified) &&
          c.operationId && manifest.operations[c.operationId]?.method === 'POST' && manifest.operations[c.operationId]?.capability === c.id
        )).map(m => m.remoteId);
        if (!models.length) continue;
        const provider = "studio-api-" + profile.id;
        const apiKey = selectedProvider === provider && credential ? await dependencies.secrets.get(credential.secretRef) : undefined;
        const template=findMediaProviderTemplate(templateId);
        const groups=cindyModelRoutes[templateId as keyof typeof cindyModelRoutes];
        const routes=groups && profile.baseUrl===template?.baseUrl && profile.agentProtocol===template.agentProtocol
          ? groups.filter(group=>new URL(group.baseUrl).origin===url.origin) : undefined;
        const modelNames=Object.fromEntries(catalog.models.filter(m=>m.connectionId===profile.id && m.displayName!==m.remoteId).map(m=>[m.remoteId,m.displayName]));
        const modelMetadata = Object.fromEntries(catalog.models.filter(m=>m.connectionId===profile.id && models.includes(m.remoteId)).map(m=>{
          const raw=m.rawMetadata, metadata:StudioAgentModelMetadata={input:raw.supportsImageInput===true?['text','image']:['text']};
          if(typeof raw.supportsReasoning==='boolean')metadata.reasoning=raw.supportsReasoning;
          else if(Array.isArray(raw.efforts))metadata.reasoning=raw.efforts.some(e=>['minimal','low','medium','high','xhigh','max'].includes(String(e)));
          if(typeof raw.contextWindow==='number' && Number.isSafeInteger(raw.contextWindow) && raw.contextWindow>0)metadata.contextWindow=raw.contextWindow;
          if(typeof raw.maxOutputTokens==='number' && Number.isSafeInteger(raw.maxOutputTokens) && raw.maxOutputTokens>0)metadata.maxTokens=raw.maxOutputTokens;
          return [m.remoteId,metadata];
        }));
        result.push({ provider, name: profile.name, baseUrl: profile.baseUrl, models, modelNames, modelMetadata, routes,
          api: profile.agentProtocol ?? (templateId === "openai-gpt" ? "openai-responses" : "openai-completions"), ...(apiKey ? {apiKey} : {}) });
      }
      return result;
    },

    async getDeepSeekConnection() {
      const catalog = await dependencies.providerStore.load();
      for (const profile of catalog.connections) {
        if (profile.templateId !== 'deepseek-text' || profile.baseUrl !== 'https://api.deepseek.com' ||
            !profile.approvedOrigins.includes('https://api.deepseek.com') ||
            Object.keys(profile.fixedHeaders).length || Object.keys(profile.fixedQuery).length) continue;
        const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
        if (manifest?.status !== 'approved') continue;
        const models = catalog.models.filter(model => model.connectionId === profile.id && model.capabilities.some(capability =>
          capability.id === 'chat.completions' && (capability.status === 'confirmed' || capability.status === undefined && capability.verified) &&
          capability.operationId && manifest.operations[capability.operationId]?.method === 'POST' && manifest.operations[capability.operationId]?.capability === capability.id)).map(model => model.remoteId);
        if (!models.length) continue;
        const credential = profile.credentials.find(item => item.enabled && item.health.status !== 'blocked');
        const apiKey = credential ? await dependencies.secrets.get(credential.secretRef) : undefined;
        if (apiKey?.trim()) return {apiKey: apiKey.trim(), models};
      }
      return undefined;
    },

    async getDeepSeekApiKey() {
      const catalog = await dependencies.providerStore.load();
      const profiles = catalog.connections.filter(profile =>
        profile.templateId === "deepseek-text" && profile.baseUrl === "https://api.deepseek.com"
      );
      for (const profile of profiles) {
        for (const credential of profile.credentials) {
          if (!credential.enabled) continue;
          const apiKey = await dependencies.secrets.get(credential.secretRef);
          if (apiKey?.trim()) return apiKey.trim();
        }
      }
      return undefined;
    },

    async resolveModelRoute(input) {
      const catalog = await dependencies.providerStore.load();
      const decision = routeModelRequest({ ...input, catalog: routeCatalog(catalog) });
      if (!decision.selected) return { decision };
      const profile = requireProvider(catalog, decision.selected.connectionId);
      if(profile.manifestId==='liblibai')return {decision};
      for (const alias of decision.selected.credentialAliases) {
        const credential = profile.credentials.find(item => item.alias === alias);
        if (!credential) continue;
        const apiKey = await dependencies.secrets.get(credential.secretRef);
        if (apiKey !== undefined) {
          return {
            decision,
            config: {
              baseUrl: profile.baseUrl,
              model: decision.selected.modelId,
              apiKey
            }
          };
        }
      }
      return {
        decision,
        config: {
          baseUrl: profile.baseUrl,
          model: decision.selected.modelId
        }
      };
    },

    deleteProviderConnection(connectionId) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const connection = catalog.connections.find(item => item.id === connectionId);
        const previousSecrets = connection
          ? await Promise.all(connection.credentials.map(async credential => ({
              credential,
              value: await dependencies.secrets.get(credential.secretRef)
            })))
          : [];
        for (const { credential } of previousSecrets) {
          await dependencies.secrets.delete(credential.secretRef);
        }
        catalog.connections = catalog.connections.filter(item => item.id !== connectionId);
        catalog.models = catalog.models.filter(item => item.connectionId !== connectionId);
        if (catalog.refresh) delete catalog.refresh[connectionId];
        try {
          await dependencies.providerStore.save(catalog);
        } catch (error) {
          for (const { credential, value } of previousSecrets) {
            if (credential.secretRef.startsWith("secret:") && value !== undefined) {
              await dependencies.secrets.set(value, credential.secretRef.slice("secret:".length));
            }
          }
          throw error;
        }
      });
    },

    discoverModels(connectionId) {
      return enqueue(async () => {
        const catalog = await dependencies.providerStore.load();
        const profile = requireProvider(catalog, connectionId);
        const connection = providerConnectionForExecution(profile);
        const manifest = catalog.manifests.find(item => item.id === profile.manifestId);
        if (!manifest) throw new Error(`Video Studio provider manifest ${profile.manifestId} was not found.`);
        if (profile.discoveryMode !== 'remote') throw Error('此渠道使用手动/预设目录，不支持远端刷新。');
        let models: DiscoveredModel[];
        const attemptedAt = now();
        try {
          if (profile.credentials.length && !connection.secretRef) throw Error('Provider discovery has no enabled credential.');
          models = await readModels(profile, connection, manifest);
        } catch (error) {
          catalog.refresh = {...catalog.refresh, [connectionId]: {state: 'error', attemptedAt,
            ...(catalog.refresh?.[connectionId]?.lastSuccessAt ? {lastSuccessAt: catalog.refresh[connectionId].lastSuccessAt} : {})}};
          await dependencies.providerStore.save(catalog);
          throw error;
        }
        if (!models.length) {
          catalog.refresh = {...catalog.refresh, [connectionId]: {state: 'empty', attemptedAt,
            ...(catalog.refresh?.[connectionId]?.lastSuccessAt ? {lastSuccessAt: catalog.refresh[connectionId].lastSuccessAt} : {})}};
          await dependencies.providerStore.save(catalog);
          throw Error('平台未返回模型，已保留原目录。请检查账号权限后重新读取。');
        }
        catalog.refresh = {...catalog.refresh, [connectionId]: {state: 'success', attemptedAt, lastSuccessAt: attemptedAt}};
        const previous = new Map(catalog.models.filter(m => m.connectionId === connectionId).map(m => [m.remoteId, m]));
        for (const model of models) {
          const stored = previous.get(model.remoteId);
          model.rawMetadata.catalogSource = 'remote';
          if (!stored) continue;
          // Discovery is not an approval. Carry user decisions only across identical operations.
          const manual = stored.capabilities.filter(old => old.source === 'manual' &&
            (old.status === 'confirmed' || old.status === 'rejected') && old.operationId &&
            manifest.operations[old.operationId]?.capability === old.id);
          model.capabilities = [...model.capabilities.filter(cap => !manual.some(old => old.id === cap.id)), ...manual];
        }
        catalog.models = [
          ...catalog.models.filter(model => model.connectionId !== profile.id),
          ...models
        ];
        await dependencies.providerStore.save(catalog);
        return structuredClone(models);
      });
    },

    async listModels(connectionId) {
      const catalog = await dependencies.providerStore.load();
      return structuredClone(catalog.models.filter(model => model.connectionId === connectionId));
    }
  };
}
