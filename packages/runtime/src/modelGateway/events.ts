import type { ModelCapabilityId } from "../videoStudio/providerModel";
import type { ActiveWorkspaceId } from "../workspaces";

export type ModelGatewayPurpose = "general.reply" | "studio.planning" | "studio.production";

export type ModelGatewayCostRisk = "standard" | "media-capability" | "unknown";

export type ModelGatewayEventBase = {
  id: string;
  requestId: string;
  timestamp: string;
  workspace: ActiveWorkspaceId;
  purpose: ModelGatewayPurpose;
};

export type ModelGatewayError = {
  code: string;
  message: string;
  retryable: boolean;
};

export type ModelGatewayEvent = ModelGatewayEventBase & (
  | { type: "gateway.requested"; inputSummary: string }
  | {
      type: "gateway.route_candidates";
      candidates: Array<{
        connectionId: string;
        modelId: string;
        capabilities: ModelCapabilityId[];
        costRisk: ModelGatewayCostRisk;
      }>;
    }
  | {
      type: "gateway.model_selected";
      connectionId: string;
      modelId: string;
      capabilities: ModelCapabilityId[];
      costRisk: ModelGatewayCostRisk;
    }
  | {
      type: "gateway.attempt_started";
      attempt: number;
      connectionId: string;
      modelId: string;
      credentialAlias: string;
      idempotencyKey?: string;
    }
  | {
      type: "gateway.attempt_failed";
      attempt: number;
      connectionId: string;
      modelId: string;
      credentialAlias: string;
      error: ModelGatewayError;
    }
  | {
      type: "gateway.attempt_succeeded";
      attempt: number;
      connectionId: string;
      modelId: string;
      credentialAlias: string;
      outputKinds: Array<"text" | "image" | "video" | "audio" | "file">;
    }
  | {
      type: "gateway.fallback";
      fromConnectionId: string;
      fromModelId: string;
      toConnectionId: string;
      toModelId: string;
      reason: string;
    }
  | { type: "gateway.retry_scheduled"; attempt: number; delayMs: number; reason: string }
  | { type: "gateway.job_state"; jobId: string; status: string; progress?: number }
  | { type: "gateway.artifact"; artifactId: string; kind: string; uri: string }
  | { type: "gateway.cancelled"; reason?: string }
);

const FORBIDDEN_SERIALIZED_KEYS = new Set([
  "apikey",
  "authorization",
  "secret",
  "secretref",
  "accesstoken",
  "refreshtoken"
]);

function redactEventText(value: string): string {
  return value
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
}

export function serializeModelGatewayEvent(event: ModelGatewayEvent): string {
  return JSON.stringify(event, (key, value: unknown) => {
    const normalizedKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (FORBIDDEN_SERIALIZED_KEYS.has(normalizedKey)) {
      return undefined;
    }
    return typeof value === "string" ? redactEventText(value) : value;
  });
}
