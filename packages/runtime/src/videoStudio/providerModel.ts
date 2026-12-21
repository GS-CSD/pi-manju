import type { JsonObject, JsonValue } from "./model";

export const PROVIDER_CONNECTION_SCHEMA_VERSION = "jarvis.provider-connection.v1" as const;
export const PROVIDER_PROFILE_SCHEMA_VERSION = "jarvis.provider-profile.v2" as const;
export const PROVIDER_MANIFEST_SCHEMA_VERSION = "jarvis.provider-manifest.v1" as const;

export type ProviderManifestStatus = "draft" | "approved";
export type ProviderDiscoveryMode = "remote" | "manual";
export type ProviderHttpMethod = "GET" | "POST";
export type ModelCapabilityId =
  | "chat.completions"
  | "responses"
  | "image.generate"
  | "image.edit"
  | "video.generate"
  | "audio.tts"
  | "audio.music"
  | "embedding"
  | "render.remote";

export type ProviderConnection = {
  schemaVersion: typeof PROVIDER_CONNECTION_SCHEMA_VERSION;
  id: string;
  name: string;
  baseUrl: string;
  templateId?: string;
  agentProtocol?: "openai-responses" | "openai-completions" | "anthropic-messages";
  secretRef?: string;
  manifestId: string;
  approvedOrigins: string[];
  allowPrivateNetwork: boolean;
  fixedHeaders: Record<string, string>;
  fixedQuery: Record<string, string>;
  discoveryMode: ProviderDiscoveryMode;
};

export type ProviderCredentialHealth = {
  status: "unknown" | "healthy" | "degraded" | "blocked";
  failureCount: number;
  lastCheckedAt?: string;
  retryAfter?: string;
};

export type ProviderCredential = {
  alias: string;
  secretRef: string;
  enabled: boolean;
  health: ProviderCredentialHealth;
};

export type ProviderConnectionProfile = Omit<ProviderConnection, "schemaVersion" | "secretRef"> & {
  schemaVersion: typeof PROVIDER_PROFILE_SCHEMA_VERSION;
  credentials: ProviderCredential[];
};

export type ProviderPagination =
  | { type: "next-url"; nextPath: string; maxPages: number }
  | { type: "cursor"; cursorPath: string; queryParam: string; maxPages: number };

export type ProviderModelDiscovery = {
  method: ProviderHttpMethod;
  pathCandidates: string[];
  resultPath: string;
  idPath: string;
  namePath?: string;
  pagination?: ProviderPagination;
};

export type ProviderCapabilityMetadataMap = {
  path: string;
  values: Record<string, ModelCapabilityId>;
  operationIds?: Partial<Record<ModelCapabilityId, string>>;
};

export type ProviderCapabilityRule = {
  capability: ModelCapabilityId;
  remoteIdIncludes: string[];
  operationId?: string;
};

export type ProviderRequestFieldSource =
  | { kind: "variable"; path: string; mode?: "first" | "all" }
  | { kind: "literal"; value: JsonValue };

export type ProviderRequestField = {
  targetPath: string;
  source: ProviderRequestFieldSource;
  required?: boolean;
};

export type ProviderRemoteJobStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";

export type ProviderJobMapping = {
  taskIdPath?: string;
  statusPath?: string;
  progressPath?: string;
  outputPaths: string[];
  inlineOutputPaths?: Array<{ path: string; mimeType: string }>;
  errorPath?: string;
  pollOperationId?: string;
  cancelOperationId?: string;
  statusMap?: Partial<Record<ProviderRemoteJobStatus, string[]>>;
};

export type ProviderOperation = {
  id: string;
  capability: ModelCapabilityId;
  method: "GET" | "POST";
  path: string;
  requestKind: "json" | "multipart";
  responseKind: "json" | "binary";
  requestAdapter?: "ai778-media" | "seedance-video" | "seedream-image" | "minimax-image" | "minimax-h3" | "minimax-hailuo" | "minimax-tts" | "wan27-t2v" | "wan27-i2v" | "jimeng-image" | "jimeng-video" | "liblib-image" | "liblib-video" | "libtv-video" | "libtv-image" | "liblib-poll" | "jimeng-poll" | "kling-video" | "kling-flash" | "kling-preview" | "kling-image" | "vidu-image" | "vidu-video";
  responseAdapter?: "minimax-hailuo" | "ai778-media" | "jimeng-media" | "liblib-media" | "kling-media" | "vidu-media";
  requestFields?: ProviderRequestField[];
  jobMapping?: ProviderJobMapping;
};

export type ProviderManifest = {
  schemaVersion: typeof PROVIDER_MANIFEST_SCHEMA_VERSION;
  id: string;
  version: number;
  title: string;
  status: ProviderManifestStatus;
  modelDiscovery?: ProviderModelDiscovery;
  operations: Record<string, ProviderOperation>;
  metadataCapabilityMaps: ProviderCapabilityMetadataMap[];
  capabilityRules: ProviderCapabilityRule[];
};

export type ModelCapability = {
  id: ModelCapabilityId;
  verified: boolean;
  status?: "suggested" | "confirmed" | "rejected";
  source: "metadata" | "manifest" | "name-hint" | "manual";
  operationId?: string;
};

export type DiscoveredModel = {
  connectionId: string;
  remoteId: string;
  displayName: string;
  rawMetadata: JsonObject;
  capabilities: ModelCapability[];
  discoveredAt: string;
};

export type ManualCapabilityOverrides = Partial<Record<ModelCapabilityId, boolean>>;

export type ProviderRuntimeDependencies = {
  fetchImpl: typeof fetch;
  resolveSecret(secretRef: string): Promise<string | undefined>;
  now?: () => string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  maxModels?: number;
};

export function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  return typeof value === "object" && Object.values(value as Record<string, unknown>).every(isJsonValue);
}
