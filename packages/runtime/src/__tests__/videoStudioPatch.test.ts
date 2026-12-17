import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { CapabilityDefinition } from "../videoStudio/model";
import { createEmptyVideoProject } from "../videoStudio/model";
import { applyProjectPatch, type ProjectPatchProposal } from "../videoStudio/patch";
import { capabilityKey } from "../videoStudio/graph";

const image: CapabilityDefinition = {
  id: "image.generate", version: "1", title: "Image", inputPorts: [],
  outputPorts: [{ id: "image", assetKinds: ["image"] }], permissions: [], risk: "low"
};
const video: CapabilityDefinition = {
  id: "video.generate", version: "1", title: "Video",
  inputPorts: [{ id: "image", assetKinds: ["image"], required: true }],
  outputPorts: [{ id: "video", assetKinds: ["video"] }], permissions: [], risk: "medium"
};
const capabilities = new Map([
  [capabilityKey(image.id, image.version), image],
  [capabilityKey(video.id, video.version), video]
]);

describe("video project patches", () => {
  it("persists the structured brief as the first revision operation", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Old brief", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const brief = {
      prompt: "Create a six-shot coffee story",
      objective: "Produce a coherent vertical coffee story",
      audience: "Coffee enthusiasts",
      durationSeconds: 18,
      aspectRatio: "9:16",
      style: "cinematic",
      constraints: ["Keep the lead character consistent"],
      acceptanceCriteria: ["Exactly six shots", "No character drift"],
      characterCards: [{
        id: "barista", label: "Barista", description: "Lead character",
        visualAnchors: ["short black hair", "green apron"]
      }],
      sceneCards: [{
        id: "cafe", label: "Cafe", description: "Primary location",
        visualAnchors: ["warm morning light", "walnut counter"]
      }]
    };

    const result = applyProjectPatch(project, {
      baseRevision: "r0",
      operations: [{ type: "setBrief", sourceRequest: "Make the story vertical", brief }]
    }, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" });

    expect(result.project.brief).toEqual(brief);
    expect(result.revision.operations).toEqual([{
      type: "setBrief", sourceRequest: "Make the story vertical", brief
    }]);
    expect(project.brief.prompt).toBe("Old brief");
  });

  it("rejects a stale base revision without mutating the project", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const before = structuredClone(project);
    expect(() => applyProjectPatch(project, { baseRevision: "old", operations: [] }, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" })).toThrow(
      "Patch base revision old does not match project head r0."
    );
    expect(project).toEqual(before);
  });

  it("rejects a revision id that would point to itself", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    expect(() => applyProjectPatch(
      project,
      { baseRevision: "r0", operations: [] },
      capabilities,
      { revisionId: "r0", now: "2026-07-10T00:01:00.000Z" }
    )).toThrow("Patch revision id r0 must differ from project head r0.");
    expect(project.headRevision).toBe("r0");
  });

  it("applies valid operations to a clone and creates a revision", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const proposal: ProjectPatchProposal = {
      baseRevision: "r0",
      operations: [
        { type: "addNode", node: { id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "approved", status: "draft", outputAssetIds: [] } },
        { type: "moveNode", nodeId: "image", position: { x: 120, y: 80 } },
        { type: "setNodeParams", nodeId: "image", params: { prompt: "red product" } }
      ]
    };
    const result = applyProjectPatch(project, proposal, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" });
    expect(project.graph.nodes).toEqual([]);
    expect(result.project.headRevision).toBe("r1");
    expect(result.project.graph.nodes[0]).toMatchObject({ position: { x: 120, y: 80 }, params: { prompt: "red product" } });
    expect(result.revision).toMatchObject({ id: "r1", projectId: "p", parentRevision: "r0" });
  });

  it("rolls back every operation when final validation fails", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const proposal: ProjectPatchProposal = {
      baseRevision: "r0",
      operations: [
        { type: "addNode", node: { id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "approved", status: "draft", outputAssetIds: [] } },
        { type: "connectPorts", edge: { id: "bad", sourceNodeId: "image", sourcePortId: "missing", targetNodeId: "missing", targetPortId: "input" } }
      ]
    };
    expect(() => applyProjectPatch(project, proposal, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" })).toThrow("Video project patch failed validation");
    expect(project.graph.nodes).toEqual([]);
  });

  it("rejects schema-invalid operation results atomically", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    expect(() => applyProjectPatch(project, {
      baseRevision: "r0",
      operations: [{ type: "setRenderSettings", settings: { width: -1 } }]
    }, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" })).toThrow();
    expect(project.renderSettings.width).toBe(1920);
    expect(project.headRevision).toBe("r0");
  });

  it("rejects malformed AI operation payloads at the schema boundary", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const proposal = {
      baseRevision: "r0",
      operations: [{
        type: "addNode",
        node: {
          id: "image",
          capabilityId: "image.generate",
          capabilityVersion: "1",
          title: "Image",
          position: { x: 0, y: 0 },
          inputs: null,
          params: {},
          approval: "approved",
          status: "draft",
          outputAssetIds: []
        }
      }]
    } as unknown as ProjectPatchProposal;

    expect(() => applyProjectPatch(
      project,
      proposal,
      capabilities,
      { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" }
    )).toThrowError(ZodError);
    expect(project.graph.nodes).toEqual([]);
  });

  it("rejects invalid revision metadata before returning a project", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const invalidOptions = [
      { revisionId: "../r1", now: "2026-07-10T00:01:00.000Z" },
      { revisionId: "r1", now: "not-a-timestamp" }
    ];

    for (const options of invalidOptions) {
      expect(() => applyProjectPatch(
        project,
        { baseRevision: "r0", operations: [] },
        capabilities,
        options
      )).toThrow();
    }
    expect(project.headRevision).toBe("r0");
    expect(project.updatedAt).toBe("2026-07-10T00:00:00.000Z");
  });

  it("rejects secret-shaped fields retained only in revision operations", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    expect(() => applyProjectPatch(project, {
      baseRevision: "r0",
      operations: [
        { type: "addNode", node: { id: "temporary", capabilityId: "image.generate", capabilityVersion: "1", title: "Temporary", position: { x: 0, y: 0 }, inputs: {}, params: { apiKey: "plaintext-secret" }, approval: "approved", status: "draft", outputAssetIds: [] } },
        { type: "removeNode", nodeId: "temporary" }
      ]
    }, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" })).toThrow(
      "Secret-shaped field apiKey is not allowed in video project JSON."
    );
    expect(project.graph.nodes).toEqual([]);
    expect(project.headRevision).toBe("r0");
  });

  it("applies asset, timeline, caption, transition, and render operations", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline patch", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const result = applyProjectPatch(project, {
      baseRevision: "r0",
      operations: [
        { type: "upsertAsset", asset: { id: "clip_video", kind: "video", name: "Clip", uri: "assets/clip.mp4", durationSeconds: 10, provenance: { source: "upload", parentAssetIds: [] }, createdAt: "2026-07-10T00:00:00.000Z" } },
        { type: "addTrack", track: { id: "video_track", kind: "video", title: "Video", exclusive: true } },
        { type: "addClip", clip: { id: "clip_1", trackId: "video_track", assetId: "clip_video", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 6 } },
        { type: "moveClip", clipId: "clip_1", trackId: "video_track", startSeconds: 2 },
        { type: "trimClip", clipId: "clip_1", sourceInSeconds: 1, sourceOutSeconds: 5 },
        { type: "setTransition", clipId: "clip_1", transition: { type: "fade", durationSeconds: 1 } },
        { type: "setCaption", clipId: "clip_1", captionText: "Launch now" },
        { type: "setRenderSettings", settings: { width: 1280, height: 720 } }
      ]
    }, capabilities, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" });

    expect(result.project.timeline.clips[0]).toMatchObject({
      startSeconds: 2,
      sourceInSeconds: 1,
      sourceOutSeconds: 5,
      transition: { type: "fade", durationSeconds: 1 },
      captionText: "Launch now"
    });
    expect(result.project.renderSettings).toMatchObject({ width: 1280, height: 720 });
  });

  it("rewrites selected candidate bindings and invalidates only their path", () => {
    const delivery: CapabilityDefinition = {
      id: "delivery.package", version: "1", title: "Delivery",
      inputPorts: [{ id: "video", assetKinds: ["video"], required: true }],
      outputPorts: [{ id: "video", assetKinds: ["video"] }], permissions: [], risk: "low"
    };
    const registry = new Map(capabilities);
    registry.set(capabilityKey(delivery.id, delivery.version), delivery);
    const project = createEmptyVideoProject({ id: "p", title: "Candidates", prompt: "Patch", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.a = { id: "a", kind: "image", name: "A", uri: "assets/a.png", candidateGroupId: "shot_1", selected: true, provenance: { source: "generated", parentAssetIds: [] }, createdAt: "2026-07-10T00:00:00.000Z" };
    project.assetIndex.b = { id: "b", kind: "image", name: "B", uri: "assets/b.png", candidateGroupId: "shot_1", selected: false, provenance: { source: "generated", parentAssetIds: [] }, createdAt: "2026-07-10T00:00:00.000Z" };
    project.graph.nodes = [
      { id: "video", capabilityId: "video.generate", capabilityVersion: "1", title: "Video", position: { x: 0, y: 0 }, inputs: { image: [{ kind: "asset", assetId: "a" }] }, params: {}, approval: "approved", status: "succeeded", outputAssetIds: [] },
      { id: "delivery", capabilityId: "delivery.package", capabilityVersion: "1", title: "Delivery", position: { x: 100, y: 0 }, inputs: {}, params: {}, approval: "approved", status: "succeeded", outputAssetIds: [] },
      { id: "unrelated", capabilityId: "image.generate", capabilityVersion: "1", title: "Other", position: { x: 0, y: 100 }, inputs: {}, params: {}, approval: "approved", status: "succeeded", outputAssetIds: [] }
    ];
    project.graph.edges = [{ id: "e1", sourceNodeId: "video", sourcePortId: "video", targetNodeId: "delivery", targetPortId: "video" }];

    const result = applyProjectPatch(project, {
      baseRevision: "r0",
      operations: [{ type: "selectAssetCandidate", candidateGroupId: "shot_1", assetId: "b" }]
    }, registry, { revisionId: "r1", now: "2026-07-10T00:01:00.000Z" });

    expect(result.project.graph.nodes[0].inputs.image).toEqual([{ kind: "asset", assetId: "b" }]);
    expect(result.project.graph.nodes.map(node => [node.id, node.status])).toEqual([
      ["video", "stale"], ["delivery", "stale"], ["unrelated", "succeeded"]
    ]);
  });
});
