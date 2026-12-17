import type { ModelGatewayCostRisk, ModelGatewayPurpose } from "./events";
import type { ModelCapability, ModelCapabilityId } from "../videoStudio/providerModel";
import type { ActiveWorkspaceId } from "../workspaces";

export type ModelRouteHealth = "unknown" | "healthy" | "degraded" | "blocked";

export type ModelRouteCatalogEntry = {
  connectionId: string;
  modelId: string;
  displayName: string;
  capabilities: ModelCapability[];
  credentialAliases: string[];
  health: ModelRouteHealth;
  estimatedCost?: number;
};

export type ModelRouteCandidate = {
  connectionId: string;
  modelId: string;
  displayName: string;
  capabilities: ModelCapabilityId[];
  credentialAliases: string[];
  score: number;
  costRisk: ModelGatewayCostRisk;
  reason: string;
};

export type ModelRouteRejectionReason =
  | "capability_mismatch"
  | "unconfirmed_capability"
  | "no_healthy_credential";

export type ModelRouteDecision = {
  policy: "free_dynamic";
  workspace: ActiveWorkspaceId;
  purpose: ModelGatewayPurpose;
  selected?: ModelRouteCandidate;
  candidates: ModelRouteCandidate[];
  rejected: Array<{
    connectionId: string;
    modelId: string;
    reason: ModelRouteRejectionReason;
  }>;
};

export type RouteModelRequestInput = {
  workspace: ActiveWorkspaceId;
  purpose: ModelGatewayPurpose;
  requiredCapabilities: ModelCapabilityId[];
  catalog: ModelRouteCatalogEntry[];
};

function capabilityStatus(capability: ModelCapability): "suggested" | "confirmed" | "rejected" {
  return capability.status ?? (capability.verified ? "confirmed" : "suggested");
}

function healthScore(health: ModelRouteHealth): number {
  if (health === "healthy") return 100;
  if (health === "unknown") return 80;
  if (health === "degraded") return 50;
  return 0;
}

function costRisk(capabilities: ModelCapabilityId[]): ModelGatewayCostRisk {
  return capabilities.some(capability =>
    capability === "image.generate" || capability === "image.edit" ||
    capability === "video.generate" || capability === "audio.music" ||
    capability === "render.remote"
  ) ? "media-capability" : "standard";
}

function candidateScore(entry: ModelRouteCatalogEntry): number {
  const boundedCost = Math.max(0, Math.min(1_000, entry.estimatedCost ?? 0));
  return healthScore(entry.health) + Math.max(0, 50 - boundedCost * 10);
}

export function routeModelRequest(input: RouteModelRequestInput): ModelRouteDecision {
  const required = new Set(input.requiredCapabilities);
  const candidates: ModelRouteCandidate[] = [];
  const rejected: ModelRouteDecision["rejected"] = [];

  for (const entry of input.catalog) {
    if (entry.health === "blocked" || entry.credentialAliases.length === 0) {
      rejected.push({ connectionId: entry.connectionId, modelId: entry.modelId, reason: "no_healthy_credential" });
      continue;
    }

    const confirmed = entry.capabilities.filter(capability => capabilityStatus(capability) === "confirmed");
    const matched = confirmed.filter(capability => required.has(capability.id));
    if (matched.length === 0) {
      rejected.push({
        connectionId: entry.connectionId,
        modelId: entry.modelId,
        reason: confirmed.length === 0 && entry.capabilities.length > 0
          ? "unconfirmed_capability"
          : "capability_mismatch"
      });
      continue;
    }

    const capabilities = matched.map(capability => capability.id);
    candidates.push({
      connectionId: entry.connectionId,
      modelId: entry.modelId,
      displayName: entry.displayName,
      capabilities,
      credentialAliases: [...entry.credentialAliases],
      score: candidateScore(entry),
      costRisk: costRisk(capabilities),
      reason: `confirmed:${capabilities.join(",")};health:${entry.health}`
    });
  }

  candidates.sort((left, right) =>
    right.score - left.score ||
    left.connectionId.localeCompare(right.connectionId) ||
    left.modelId.localeCompare(right.modelId)
  );

  return {
    policy: "free_dynamic",
    workspace: input.workspace,
    purpose: input.purpose,
    ...(candidates[0] ? { selected: candidates[0] } : {}),
    candidates,
    rejected
  };
}
