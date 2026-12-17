import {
  PROVIDER_CONNECTION_SCHEMA_VERSION,
  createOpenAiCompatibleProviderManifest,
  discoverProviderModels,
  type ProviderConnection
} from "@jarvis/runtime/videoStudio/providerHub";
import {
  createPinnedProviderFetch,
  type PinnedProviderFetchDependencies
} from "../scripts/pinned-provider-fetch.mjs";

export const MODEL_DISCOVERY_ERROR_MESSAGE =
  "Unable to discover models. Check the provider URL and API key, then try again.";

export type DiscoverAgentHubModelsInput = {
  baseUrl: string;
  apiKey?: string;
};

export type AgentHubDiscoveredModel = {
  id: string;
  name: string;
};

export type DiscoverAgentHubModelsDependencies = {
  fetchImpl?: typeof fetch;
  now?: () => string;
  cindyCatalog?: boolean;
  pinnedFetchDependencies?: PinnedProviderFetchDependencies;
};

const CONNECTION_ID = "agenthub-model-discovery";
const TEMPORARY_SECRET_REF = "secret:agenthub-model-discovery";

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "::1") {
    return true;
  }
  const ipv4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const parts = ipv4.slice(1).map(Number);
    return parts[0] === 127 && parts.every(part => part <= 255);
  }
  const mappedIpv4 = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  return Boolean(mappedIpv4 && Number.parseInt(mappedIpv4[1], 16) >>> 8 === 127);
}

export async function discoverAgentHubModels(
  input: DiscoverAgentHubModelsInput,
  dependencies: DiscoverAgentHubModelsDependencies = {}
): Promise<AgentHubDiscoveredModel[]> {
  try {
    const baseUrl = input.baseUrl.trim().replace(/\/+$/, "");
    const providerUrl = new URL(baseUrl);
    const origin = providerUrl.origin;
    const apiKey = input.apiKey?.trim() || undefined;
    const manifest = createOpenAiCompatibleProviderManifest();
    const connection: ProviderConnection = {
      schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
      id: CONNECTION_ID,
      name: "AgentHub model discovery",
      baseUrl,
      ...(apiKey ? { secretRef: TEMPORARY_SECRET_REF } : {}),
      manifestId: manifest.id,
      approvedOrigins: [origin],
      allowPrivateNetwork: isLoopbackHostname(providerUrl.hostname),
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote"
    };

    const models = await discoverProviderModels(connection, manifest, {
      fetchImpl: dependencies.fetchImpl ?? createPinnedProviderFetch(dependencies.pinnedFetchDependencies),
      resolveSecret: async secretRef =>
        secretRef === TEMPORARY_SECRET_REF ? apiKey : undefined,
      now: dependencies.now
    },{cindyCatalog:dependencies.cindyCatalog});

    return models.filter(model => model.rawMetadata.chatSelectable !== false).map(model => ({ id: model.remoteId, name: model.displayName }));
  } catch {
    throw new Error(MODEL_DISCOVERY_ERROR_MESSAGE);
  }
}
