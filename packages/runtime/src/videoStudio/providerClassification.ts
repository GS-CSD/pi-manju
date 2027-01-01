import type {
  DiscoveredModel,
  ManualCapabilityOverrides,
  ModelCapability,
  ModelCapabilityId,
  ProviderManifest
} from "./providerModel";
import { getJsonPathValues } from "./providerJsonPath";

const NAME_HINTS: ReadonlyArray<{ includes: string[]; capabilities: ModelCapabilityId[] }> = [
  { includes: ["image", "dall-e", "flux", "ideogram"], capabilities: ["image.generate", "image.edit"] },
  { includes: ["video", "sora", "veo", "kling", "wan"], capabilities: ["video.generate"] },
  { includes: ["tts", "speech"], capabilities: ["audio.tts"] },
  { includes: ["music", "suno"], capabilities: ["audio.music"] },
  { includes: ["embedding", "embed"], capabilities: ["embedding"] }
];

type CapabilityStatus = NonNullable<ModelCapability["status"]>;

function capabilityStatus(capability: ModelCapability): CapabilityStatus {
  return capability.status ?? (capability.verified ? "confirmed" : "suggested");
}

function capabilityPriority(capability: ModelCapability): number {
  const status = capabilityStatus(capability);
  if (status === "confirmed") return 3;
  if (status === "suggested") return 2;
  return 1;
}

function normalizeCapability(capability: ModelCapability): ModelCapability {
  const status = capabilityStatus(capability);
  return { ...capability, status, verified: status === "confirmed" };
}

function addCapability(target: Map<ModelCapabilityId, ModelCapability>, capability: ModelCapability): void {
  const current = target.get(capability.id);
  const normalized = normalizeCapability(capability);
  if (!current || capabilityPriority(normalized) > capabilityPriority(current)) {
    target.set(normalized.id, normalized);
  }
}

export function isModelCapabilityConfirmed(capability: ModelCapability): boolean {
  return capabilityStatus(capability) === "confirmed";
}

export function classifyModelCapabilities(
  model: DiscoveredModel,
  manifest: ProviderManifest
): DiscoveredModel {
  const capabilities = new Map(model.capabilities.map(item => [item.id, normalizeCapability(item)]));
  if (manifest.status === "approved") {
    for (const mapping of manifest.metadataCapabilityMaps) {
      for (const rawValue of getJsonPathValues(model.rawMetadata, mapping.path)) {
        const key = String(rawValue);
        if (!Object.prototype.hasOwnProperty.call(mapping.values, key)) continue;
        const capabilityId = mapping.values[key];
        if (capabilityId) {
          addCapability(capabilities, {
            id: capabilityId,
            verified: false,
            status: "suggested",
            source: "metadata",
            ...(mapping.operationIds?.[capabilityId]
              ? { operationId: mapping.operationIds[capabilityId] }
              : {})
          });
        }
      }
    }
    const remoteId = model.remoteId.toLowerCase();
    for (const rule of manifest.capabilityRules) {
      if (rule.remoteIdIncludes.some(hint => remoteId.includes(hint.toLowerCase()))) {
        addCapability(capabilities, {
          id: rule.capability,
          verified: false,
          status: "suggested",
          source: "manifest",
          ...(rule.operationId ? { operationId: rule.operationId } : {})
        });
      }
    }
  }
  // A catalog may describe chat eligibility, but is never an approval to execute.
  // Offer a reviewable candidate only when this manifest has one unambiguous
  // chat submission operation; media/name hints alone must not create routes.
  if (manifest.status === 'approved' && model.rawMetadata.chatSelectable === true) {
    const chatOperations = Object.values(manifest.operations).filter(operation =>
      operation.method === 'POST' && ['chat.completions', 'responses'].includes(operation.capability));
    if (chatOperations.length === 1) {
      const operation = chatOperations[0];
      addCapability(capabilities, {id: operation.capability, verified: false, status: 'suggested', source: 'manifest', operationId: operation.id});
    }
  }
  const searchable = `${model.remoteId} ${model.displayName}`.toLowerCase();
  for (const hint of NAME_HINTS) {
    if (!hint.includes.some(value => searchable.includes(value))) continue;
    for (const capability of hint.capabilities) {
      addCapability(capabilities, { id: capability, verified: false, status: "suggested", source: "name-hint" });
    }
  }
  return { ...model, rawMetadata: structuredClone(model.rawMetadata), capabilities: [...capabilities.values()] };
}

export function applyManualCapabilityOverrides(
  model: DiscoveredModel,
  overrides: ManualCapabilityOverrides
): DiscoveredModel {
  const capabilities = new Map(model.capabilities.map(item => [item.id, normalizeCapability(item)]));
  for (const [id, enabled] of Object.entries(overrides) as Array<[ModelCapabilityId, boolean | undefined]>) {
    const current = capabilities.get(id);
    if (enabled === true) capabilities.set(id, { ...current, id, verified: true, status: "confirmed", source: "manual" });
    if (enabled === false) capabilities.set(id, { ...current, id, verified: false, status: "rejected", source: "manual" });
  }
  return { ...model, rawMetadata: structuredClone(model.rawMetadata), capabilities: [...capabilities.values()] };
}
