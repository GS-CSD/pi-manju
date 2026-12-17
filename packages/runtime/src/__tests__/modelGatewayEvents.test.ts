import { describe, expect, it } from "vitest";
import {
  serializeModelGatewayEvent,
  type ModelGatewayEvent
} from "../modelGateway/events";

describe("model gateway events", () => {
  it("keeps workspace and purpose separate from the selected model capability", () => {
    const event: ModelGatewayEvent = {
      id: "event_1",
      requestId: "request_1",
      timestamp: "2026-08-16T00:00:00.000Z",
      workspace: "general_agent",
      purpose: "general.reply",
      type: "gateway.model_selected",
      connectionId: "relay",
      modelId: "video-model",
      capabilities: ["video.generate"],
      costRisk: "media-capability"
    };

    expect(event.workspace).toBe("general_agent");
    expect(event.capabilities).toEqual(["video.generate"]);
  });

  it("serializes credential aliases while redacting accidental secrets", () => {
    const event = {
      id: "event_2",
      requestId: "request_2",
      timestamp: "2026-08-16T00:00:01.000Z",
      workspace: "video_studio",
      purpose: "studio.production",
      type: "gateway.attempt_failed",
      attempt: 1,
      connectionId: "relay",
      modelId: "video-model",
      credentialAlias: "relay-key-2",
      error: {
        code: "provider_error",
        message: "Authorization Bearer super-sensitive-token and sk-sensitive-value",
        retryable: true
      },
      apiKey: "must-not-leak",
      secretRef: "secret:must-not-leak"
    } as unknown as ModelGatewayEvent;

    const serialized = serializeModelGatewayEvent(event);

    expect(serialized).toContain("relay-key-2");
    expect(serialized).not.toMatch(/super-sensitive-token|sk-sensitive-value|must-not-leak|apiKey|secretRef/);
    expect(serialized).toContain("[REDACTED]");
  });
});
