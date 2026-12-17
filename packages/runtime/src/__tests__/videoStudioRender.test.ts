import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, type StudioAsset, type VideoProject } from "../videoStudio/model";
import { compileRenderManifest, parseVideoRenderManifest } from "../videoStudio/render";

const NOW = "2026-07-10T00:00:00.000Z";

it("compiles track audio controls without removing video or changing the input project", () => {
  const project = renderableProject();
  project.timeline.tracks[1].solo = true;
  project.timeline.tracks[1].muted = true;
  const before = structuredClone(project);
  const manifest = compileRenderManifest(project, project.headRevision);
  expect(manifest.tracks.map(track => track.id)).toEqual(project.timeline.tracks.map(track => track.id));
  expect(manifest.tracks[0].clips[0].assetId).toBe("video");
  expect(manifest.tracks[0].clips[0].volume).toBe(0);
  expect(manifest.tracks[1].clips[0].volume).toBe(0);
  expect(manifest.tracks[3].clips[0].volume).toBe(0);
  expect(manifest.tracks[2].clips[0].captionText).toBe("Meet the new product");
  expect(project).toEqual(before);
  project.timeline.tracks[1].muted = false;
  expect(compileRenderManifest(project, project.headRevision).tracks[1].clips[0].volume).toBe(.9);
});

function asset(overrides: Partial<StudioAsset> & Pick<StudioAsset, "id" | "kind" | "name" | "uri">): StudioAsset {
  return {
    checksum: `sha256:${overrides.id}`,
    provenance: { source: "upload", parentAssetIds: [] },
    createdAt: NOW,
    ...overrides
  };
}

function renderableProject(): VideoProject {
  const project = createEmptyVideoProject({
    id: "project_render",
    title: "Render project",
    prompt: "Render a launch film",
    createdAt: NOW,
    initialRevisionId: "revision_4"
  });
  project.updatedAt = "2026-07-10T01:00:00.000Z";
  project.renderSettings = { width: 1920, height: 1080, fps: 24, format: "mp4" };
  project.timeline.fps = 24;
  project.assetIndex = {
    video: asset({
      id: "video", kind: "video", name: "Generated shot", uri: "file:///studio/video.mp4",
      durationSeconds: 5, width: 1920, height: 1080,
      provenance: {
        source: "generated", nodeId: "node_video", revisionId: "revision_4",
        providerConnectionId: "relay", modelId: "video-model", providerTaskId: "remote-1",
        parentAssetIds: []
      }
    }),
    voice: asset({
      id: "voice", kind: "audio", name: "Voice", uri: "file:///studio/voice.wav",
      durationSeconds: 5
    }),
    captions: asset({
      id: "captions", kind: "caption", name: "Captions", uri: "file:///studio/captions.vtt"
    }),
    music: asset({
      id: "music", kind: "audio", name: "Music", uri: "file:///studio/music.wav",
      durationSeconds: 12
    })
  };
  project.graph.nodes = [{
    id: "node_video",
    capabilityId: "video.generate",
    capabilityVersion: "1.0.0",
    title: "Generate shot",
    position: { x: 0, y: 0 },
    inputs: {},
    params: {},
    providerBinding: { connectionId: "relay", modelId: "video-model", operationId: "video.generate" },
    approval: "approved",
    status: "succeeded",
    outputAssetIds: ["video"],
    lastSuccessfulHash: "hash-video",
    jobId: "job-video"
  }];
  project.timeline.tracks = [
    { id: "track_video", kind: "video", title: "Video", exclusive: true },
    { id: "track_voice", kind: "voice", title: "Voice", exclusive: false },
    { id: "track_caption", kind: "caption", title: "Captions", exclusive: false },
    { id: "track_music", kind: "music", title: "Music", exclusive: false }
  ];
  project.timeline.clips = [
    {
      id: "clip_video", trackId: "track_video", assetId: "video", startSeconds: 0,
      sourceInSeconds: 0, sourceOutSeconds: 5,
      transition: { type: "fade", durationSeconds: 0.25 }
    },
    {
      id: "clip_voice", trackId: "track_voice", assetId: "voice", startSeconds: 0.5,
      sourceInSeconds: 0, sourceOutSeconds: 4, volume: 0.9, fadeInSeconds: 0.1, fadeOutSeconds: 0.2
    },
    {
      id: "clip_caption", trackId: "track_caption", assetId: "captions", startSeconds: 1,
      sourceInSeconds: 0, sourceOutSeconds: 3, captionText: "Meet the new product"
    },
    {
      id: "clip_music", trackId: "track_music", assetId: "music", startSeconds: 0,
      sourceInSeconds: 1, sourceOutSeconds: 7, volume: 0.2, fadeOutSeconds: 1
    }
  ];
  return project;
}

describe("video studio render manifests", () => {
  it("freezes a complete project revision without provider execution state", () => {
    const manifest = compileRenderManifest(renderableProject(), "revision_4");

    expect(manifest).toMatchObject({
      projectId: "project_render",
      projectRevision: "revision_4",
      durationSeconds: 6,
      timelineFps: 24,
      renderSettings: { width: 1920, height: 1080, fps: 24, format: "mp4" }
    });
    expect(manifest.assets).toHaveLength(4);
    expect(manifest.assets.every(item => Boolean(item.checksum))).toBe(true);
    expect(manifest.tracks.find(track => track.id === "track_video")?.clips[0]).toMatchObject({
      assetId: "video",
      sourceInSeconds: 0,
      sourceOutSeconds: 5,
      transition: { type: "fade", durationSeconds: 0.25 }
    });
    expect(manifest.tracks.find(track => track.id === "track_voice")?.clips[0]).toMatchObject({
      volume: 0.9,
      fadeInSeconds: 0.1,
      fadeOutSeconds: 0.2
    });
    expect(manifest.tracks.find(track => track.id === "track_caption")?.clips[0])
      .toMatchObject({ captionText: "Meet the new product" });
    expect(JSON.stringify(manifest)).not.toMatch(/provider|modelId|taskId|jobId|apiKey/i);
  });

  it("rejects revision drift before compiling", () => {
    expect(() => compileRenderManifest(renderableProject(), "revision_3"))
      .toThrow("does not match project head revision_4");
  });

  it("rejects referenced assets without checksums", () => {
    const project = renderableProject();
    delete project.assetIndex.video.checksum;

    expect(() => compileRenderManifest(project, project.headRevision))
      .toThrow("Render asset video is missing a checksum");
  });

  it("rejects stale generated outputs", () => {
    const project = renderableProject();
    project.graph.nodes[0].status = "stale";

    expect(() => compileRenderManifest(project, project.headRevision))
      .toThrow("Render asset video is stale");
  });

  it("rejects invalid timeline references and exclusive overlaps", () => {
    const missing = renderableProject();
    missing.timeline.clips[0].assetId = "missing";
    expect(() => compileRenderManifest(missing, missing.headRevision))
      .toThrow("references missing asset missing");

    const overlap = renderableProject();
    overlap.timeline.clips.push({
      id: "clip_overlap",
      trackId: "track_video",
      assetId: "video",
      startSeconds: 4,
      sourceInSeconds: 0,
      sourceOutSeconds: 1
    });
    expect(() => compileRenderManifest(overlap, overlap.headRevision))
      .toThrow("contains overlapping clips");
  });

  it("rejects credential-shaped asset URLs", () => {
    const project = renderableProject();
    project.assetIndex.video.uri = "https://cdn.example/video.mp4?X-Amz-Signature=secret";

    expect(() => compileRenderManifest(project, project.headRevision))
      .toThrow("URI contains credential-shaped query data");
  });

  it("returns a deterministic clone and validates manifest consistency", () => {
    const project = renderableProject();
    const first = compileRenderManifest(project, project.headRevision);
    const second = compileRenderManifest(project, project.headRevision);
    expect(first).toEqual(second);

    first.assets[0].name = "Changed";
    expect(second.assets[0].name).not.toBe("Changed");
    expect(() => parseVideoRenderManifest({ ...second, durationSeconds: 99 }))
      .toThrow("duration does not match its clips");
  });

  it("rejects a persisted manifest with incompatible assets or source ranges", () => {
    const manifest = compileRenderManifest(renderableProject(), "revision_4");
    const incompatible = structuredClone(manifest);
    incompatible.tracks.find(track => track.kind === "video")!.clips[0].assetId = "voice";
    expect(() => parseVideoRenderManifest(incompatible))
      .toThrow("is incompatible with video track");

    const outOfRange = structuredClone(manifest);
    outOfRange.assets.find(item => item.id === "video")!.durationSeconds = 4;
    expect(() => parseVideoRenderManifest(outOfRange))
      .toThrow("exceeds asset video duration");
  });

  it("rejects credential-shaped URLs when parsing a persisted manifest", () => {
    const manifest = compileRenderManifest(renderableProject(), "revision_4");
    manifest.assets.find(item => item.id === "video")!.uri =
      "https://cdn.example/video.mp4?signature=secret";

    expect(() => parseVideoRenderManifest(manifest))
      .toThrow("URI contains credential-shaped query data");
  });

  it("requires generated assets to identify their successful source node", () => {
    const project = renderableProject();
    delete project.assetIndex.video.provenance.nodeId;

    expect(() => compileRenderManifest(project, project.headRevision))
      .toThrow("generated asset video requires a source node");
  });

  it("rejects unreferenced assets injected into a persisted manifest", () => {
    const manifest = compileRenderManifest(renderableProject(), "revision_4");
    manifest.assets.push({
      id: "extra",
      kind: "image",
      name: "Extra",
      uri: "file:///studio/extra.png",
      checksum: "sha256:extra"
    });

    expect(() => parseVideoRenderManifest(manifest))
      .toThrow("Render asset extra is not referenced by a clip");
  });
});
