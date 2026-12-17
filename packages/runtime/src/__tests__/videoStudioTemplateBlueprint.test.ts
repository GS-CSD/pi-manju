import { describe, expect, it } from "vitest";
import { createVideoStudioCapabilityRegistry } from "../videoStudio/capabilityRegistry";
import { createEmptyVideoProject, type StudioAsset, type VideoProject } from "../videoStudio/model";
import {
  createTemplateAdaptationContext,
  parseVideoTemplateBlueprint,
  publishTemplateBlueprint
} from "../videoStudio/templateBlueprint";

function project(): VideoProject {
  const value = createEmptyVideoProject({
    id: "project_launch",
    title: "Launch",
    prompt: "A fixed launch narrative",
    createdAt: "2026-07-10T00:00:00.000Z",
    initialRevisionId: "r2"
  });
  value.brief = {
    prompt: "A fixed launch narrative",
    durationSeconds: 15,
    aspectRatio: "16:9",
    style: "studio"
  };
  value.graph.nodes = [
    {
      id: "brief",
      capabilityId: "brief.input",
      capabilityVersion: "1",
      title: "Brief",
      position: { x: 0, y: 0 },
      inputs: {},
      params: { prompt: "launch" },
      approval: "approved",
      status: "succeeded",
      outputAssetIds: ["brief_asset"],
      lastSuccessfulHash: "hash-brief"
    },
    {
      id: "image",
      capabilityId: "image.generate",
      capabilityVersion: "1",
      title: "Hero image",
      position: { x: 280, y: 0 },
      inputs: {
        prompt: [{ kind: "literal", value: "red product" }],
        reference: [{ kind: "asset", assetId: "brand_asset" }]
      },
      params: {
        quality: "high",
        referenceUrl: "https://cdn.example/reference.png",
        taskId: "provider-task",
        modelId: "gpt-image-2"
      },
      providerBinding: {
        connectionId: "relay",
        modelId: "gpt-image-2",
        operationId: "image.generate"
      },
      approval: "approved",
      status: "succeeded",
      outputAssetIds: ["image_asset"],
      lastSuccessfulHash: "hash-image",
      jobId: "job-image"
    },
    {
      id: "video",
      capabilityId: "video.generate",
      capabilityVersion: "1",
      title: "Hero video",
      position: { x: 560, y: 0 },
      inputs: {},
      params: {},
      providerBinding: { connectionId: "relay", modelId: "video-x" },
      approval: "approved",
      status: "running",
      outputAssetIds: [],
      jobId: "job-video"
    }
  ];
  value.graph.edges = [
    {
      id: "brief_image",
      sourceNodeId: "brief",
      sourcePortId: "brief",
      targetNodeId: "image",
      targetPortId: "prompt"
    },
    {
      id: "image_video",
      sourceNodeId: "image",
      sourcePortId: "image",
      targetNodeId: "video",
      targetPortId: "image"
    }
  ];
  value.timeline.fps = 30;
  value.timeline.tracks = [
    { id: "video_track", kind: "video", title: "Video", exclusive: true },
    { id: "music_track", kind: "music", title: "Music", exclusive: false }
  ];
  value.assetIndex.brand_asset = {
    id: "brand_asset",
    kind: "brand",
    name: "Brand",
    uri: "assets/brand.json",
    provenance: { source: "upload", parentAssetIds: [] },
    createdAt: "2026-07-10T00:00:00.000Z"
  };
  return value;
}

describe("video studio template blueprints", () => {
  it("publishes a provider-neutral blueprint without mutating the project", () => {
    const source = project();
    const before = structuredClone(source);
    const blueprint = publishTemplateBlueprint(source, {
      id: "launch",
      name: "Launch",
      intentTags: ["product", "vertical"]
    });

    expect(blueprint.sourceRevision).toBe("r2");
    expect(blueprint.roles.map(role => role.capabilityId)).toEqual([
      "brief.input", "image.generate", "video.generate"
    ]);
    expect(blueprint.capabilityRequirements).toContainEqual({
      capabilityId: "image.generate", capabilityVersion: "1"
    });
    expect(blueprint.creativeConstraints).toEqual({
      durationSeconds: 15, aspectRatio: "16:9", style: "studio"
    });
    expect(JSON.stringify(blueprint)).not.toContain("A fixed launch narrative");
    expect(JSON.stringify(blueprint)).not.toMatch(/connection|modelId|jobId|taskId|https?:\/\//i);
    expect(blueprint.seedGraph.nodes.every(node =>
      node.status === "draft" && node.approval === "required" &&
      node.outputAssetIds.length === 0 && !node.providerBinding
    )).toBe(true);
    expect(blueprint.seedGraph.nodes[1].inputs).toEqual({
      prompt: [{ kind: "literal", value: "red product" }]
    });
    expect(blueprint.seedGraph.nodes[1].params).toEqual({ quality: "high" });
    expect(parseVideoTemplateBlueprint(blueprint)).toEqual(blueprint);
    expect(source).toEqual(before);
  });

  it("creates a dynamic adaptation context without asset locations", () => {
    const source = project();
    const blueprint = publishTemplateBlueprint(source, {
      id: "launch", name: "Launch", intentTags: ["product"]
    });
    const registry = createVideoStudioCapabilityRegistry();
    const asset: StudioAsset = {
      id: "reference",
      kind: "image",
      name: "Reference",
      uri: "https://cdn.example/reference.png",
      width: 1080,
      height: 1920,
      provenance: { source: "url", sourceUrl: "https://cdn.example/reference.png", parentAssetIds: [] },
      createdAt: "2026-07-10T00:00:00.000Z"
    };
    const context = createTemplateAdaptationContext(
      blueprint,
      {
        prompt: "Turn this into a six-shot travel story",
        durationSeconds: 30,
        aspectRatio: "9:16"
      },
      registry.list().map(item => item.definition),
      [asset],
      { limitCents: 2000 }
    );

    expect(context.instructions).toContain("add, remove, and rewire nodes");
    expect(context.brief.prompt).toContain("six-shot");
    expect(context.assets).toEqual([{
      id: "reference", kind: "image", name: "Reference", width: 1080, height: 1920
    }]);
    expect(JSON.stringify(context)).not.toContain(asset.uri);
    expect(JSON.stringify(context)).not.toContain("sourceUrl");
  });

  it("rejects malformed template metadata", () => {
    expect(() => publishTemplateBlueprint(project(), {
      id: "../launch", name: "Launch", intentTags: []
    })).toThrow();
  });

  it("rejects roles and edges that disagree with the seed graph", () => {
    const blueprint = publishTemplateBlueprint(project(), {
      id: "launch", name: "Launch", intentTags: ["product"]
    });
    expect(() => parseVideoTemplateBlueprint({
      ...blueprint,
      roles: blueprint.roles.map((role, index) =>
        index === 0 ? { ...role, capabilityId: "video.generate" } : role
      )
    })).toThrow("does not match seed node");
    expect(() => parseVideoTemplateBlueprint({
      ...blueprint,
      seedGraph: {
        ...blueprint.seedGraph,
        edges: [{
          id: "dangling",
          sourceNodeId: "missing",
          sourcePortId: "image",
          targetNodeId: "video",
          targetPortId: "image"
        }]
      }
    })).toThrow("references a missing node");
  });
});
