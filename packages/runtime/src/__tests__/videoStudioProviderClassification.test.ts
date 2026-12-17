import { describe, expect, it } from "vitest";
import {
  applyManualCapabilityOverrides,
  classifyModelCapabilities,
  isModelCapabilityConfirmed
} from "../videoStudio/providerClassification";
import { getJsonPathValues } from "../videoStudio/providerJsonPath";
import type { DiscoveredModel, ProviderManifest } from "../videoStudio/providerModel";
import { createOpenAiCompatibleProviderManifest } from "../videoStudio/providerSchema";

function model(overrides: Partial<DiscoveredModel> = {}): DiscoveredModel {
  return {
    connectionId: "relay",
    remoteId: "gpt-image-2",
    displayName: "GPT Image 2",
    rawMetadata: {},
    capabilities: [],
    discoveredAt: "2026-07-10T00:00:00.000Z",
    ...overrides
  };
}

function manifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  return {
    ...createOpenAiCompatibleProviderManifest(),
    ...overrides
  };
}

describe("provider declarative mapping and classification", () => {
  it("reads only bounded declarative JSON paths", () => {
    expect(getJsonPathValues({ data: [{ id: "a" }, { id: "b" }] }, "data"))
      .toEqual([{ id: "a" }, { id: "b" }]);
    expect(getJsonPathValues(
      { pages: [{ models: [{ id: "a" }] }] },
      "pages.*.models.*.id"
    )).toEqual(["a"]);
    expect(() => getJsonPathValues({}, "data[?(@.id)]"))
      .toThrow("Unsupported provider JSON path segment");
    expect(() => getJsonPathValues({}, "__proto__.polluted"))
      .toThrow("Unsupported provider JSON path segment");
  });

  it("keeps discovered rules suggested until the user confirms them", () => {
    expect(classifyModelCapabilities(model(), manifest()).capabilities).toEqual([
      {
        id: "image.generate",
        verified: false,
        status: "suggested",
        source: "manifest",
        operationId: "image.generate"
      },
      { id: "image.edit", verified: false, status: "suggested", source: "name-hint" }
    ]);
  });

  it("lets approved metadata and manifest rules verify capabilities", () => {
    const classified = classifyModelCapabilities(model({
      remoteId: "video-pro",
      displayName: "Video Pro",
      rawMetadata: { type: "image", families: ["moving"] }
    }), manifest({
      metadataCapabilityMaps: [{
        path: "type",
        values: { image: "image.generate" },
        operationIds: { "image.generate": "images.generate" }
      }],
      capabilityRules: [{
        capability: "video.generate",
        remoteIdIncludes: ["video"],
        operationId: "videos.generate"
      }]
    }));

    expect(classified.capabilities).toEqual(expect.arrayContaining([
      { id: "image.generate", verified: false, status: "suggested", source: "metadata", operationId: "images.generate" },
      { id: "video.generate", verified: false, status: "suggested", source: "manifest", operationId: "videos.generate" }
    ]));
  });

  it("never verifies draft manifest metadata or rules", () => {
    const classified = classifyModelCapabilities(model({
      rawMetadata: { type: "image" }
    }), manifest({
      status: "draft",
      metadataCapabilityMaps: [{ path: "type", values: { image: "image.generate" } }],
      capabilityRules: [{ capability: "video.generate", remoteIdIncludes: ["image"] }]
    }));
    expect(classified.capabilities.every(capability => capability.verified === false)).toBe(true);
  });

  it("does not treat inherited metadata map properties as capabilities", () => {
    const classified = classifyModelCapabilities(model({
      remoteId: "neutral-model",
      displayName: "Neutral Model",
      rawMetadata: { type: "toString" }
    }), manifest({
      metadataCapabilityMaps: [{ path: "type", values: { image: "image.generate" } }]
    }));
    expect(classified.capabilities).toEqual([]);
  });

  it("applies immutable manual enable and disable corrections last", () => {
    const original = classifyModelCapabilities(model(), manifest());
    const corrected = applyManualCapabilityOverrides(original, {
      "image.generate": true,
      "image.edit": false
    });
    expect(corrected.capabilities).toContainEqual({
      id: "image.generate", verified: true, status: "confirmed", source: "manual", operationId: "image.generate"
    });
    expect(corrected.capabilities).toContainEqual({
      id: "image.edit", verified: false, status: "rejected", source: "manual"
    });
    expect(isModelCapabilityConfirmed(corrected.capabilities[0])).toBe(true);
    expect(isModelCapabilityConfirmed(corrected.capabilities[1])).toBe(false);
    expect(original.capabilities.some(capability => capability.id === "image.edit")).toBe(true);
  });
});
