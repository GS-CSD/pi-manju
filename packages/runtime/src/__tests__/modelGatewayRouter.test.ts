import { describe, expect, it } from "vitest";
import { routeModelRequest, type ModelRouteCatalogEntry } from "../modelGateway/router";

function entry(overrides: Partial<ModelRouteCatalogEntry>): ModelRouteCatalogEntry {
  return {
    connectionId: "relay",
    modelId: "model-default",
    displayName: "Default",
    capabilities: [],
    credentialAliases: ["primary"],
    health: "healthy",
    estimatedCost: 1,
    ...overrides
  };
}

describe("catalog-driven model routing", () => {
  const catalog: ModelRouteCatalogEntry[] = [
    entry({
      modelId: "chat-fast",
      displayName: "Chat Fast",
      capabilities: [{ id: "chat.completions", verified: true, status: "confirmed", source: "manual" }],
      estimatedCost: 0.2
    }),
    entry({
      modelId: "image-rich",
      displayName: "Image Rich",
      capabilities: [{ id: "image.generate", verified: true, status: "confirmed", source: "manual" }],
      estimatedCost: 2
    }),
    entry({
      modelId: "video-suggested",
      displayName: "Video Suggested",
      capabilities: [{ id: "video.generate", verified: false, status: "suggested", source: "manifest" }],
      estimatedCost: 4
    })
  ];

  it("never routes a normal greeting to image or video generation", () => {
    const decision = routeModelRequest({
      workspace: "general_agent",
      purpose: "general.reply",
      requiredCapabilities: ["chat.completions", "responses"],
      catalog
    });

    expect(decision.selected?.modelId).toBe("chat-fast");
    expect(decision.candidates.map(candidate => candidate.modelId)).toEqual(["chat-fast"]);
    expect(decision.rejected).toEqual(expect.arrayContaining([
      expect.objectContaining({ modelId: "image-rich", reason: "capability_mismatch" }),
      expect.objectContaining({ modelId: "video-suggested", reason: "unconfirmed_capability" })
    ]));
  });

  it("routes media only when the request explicitly requires that confirmed capability", () => {
    const decision = routeModelRequest({
      workspace: "general_agent",
      purpose: "general.reply",
      requiredCapabilities: ["image.generate"],
      catalog
    });

    expect(decision.selected?.modelId).toBe("image-rich");
    expect(decision.selected?.costRisk).toBe("media-capability");
    expect(decision.candidates).toHaveLength(1);
  });

  it("is deterministic and filters blocked credentials without hard-coded model ids", () => {
    const candidates = [
      entry({
        connectionId: "b",
        modelId: "same-score-b",
        capabilities: [{ id: "responses", verified: true, status: "confirmed", source: "manual" }]
      }),
      entry({
        connectionId: "a",
        modelId: "same-score-a",
        capabilities: [{ id: "responses", verified: true, status: "confirmed", source: "manual" }]
      }),
      entry({
        modelId: "blocked",
        capabilities: [{ id: "responses", verified: true, status: "confirmed", source: "manual" }],
        credentialAliases: [],
        health: "blocked"
      })
    ];
    const input = {
      workspace: "general_agent" as const,
      purpose: "general.reply" as const,
      requiredCapabilities: ["responses" as const],
      catalog: candidates
    };

    expect(routeModelRequest(input)).toEqual(routeModelRequest(input));
    expect(routeModelRequest(input).candidates.map(candidate => candidate.modelId))
      .toEqual(["same-score-a", "same-score-b"]);
    expect(routeModelRequest(input).rejected).toContainEqual(expect.objectContaining({
      modelId: "blocked",
      reason: "no_healthy_credential"
    }));
  });
});
