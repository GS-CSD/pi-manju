import { describe, expect, it } from "vitest";
import { createEmptyVideoProject, type StudioAsset } from "../videoStudio/model";
import { validateStudioTimeline } from "../videoStudio/timeline";

function asset(id: string, kind: StudioAsset["kind"], durationSeconds = 10): StudioAsset {
  return {
    id, kind, name: id, uri: `assets/${id}`,
    durationSeconds,
    provenance: { source: "upload", parentAssetIds: [] },
    createdAt: "2026-07-10T00:00:00.000Z"
  };
}

describe("video studio timeline", () => {
  it("accepts compatible bounded clips", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline", prompt: "Timeline", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.video = asset("video", "video");
    project.timeline.tracks = [{ id: "v1", kind: "video", title: "Video", exclusive: true }];
    project.timeline.clips = [{ id: "c1", trackId: "v1", assetId: "video", startSeconds: 0, sourceInSeconds: 1, sourceOutSeconds: 5 }];
    expect(validateStudioTimeline(project)).toEqual({ ok: true, errors: [] });
  });

  it("rejects missing assets, incompatible tracks, and source overflow", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline", prompt: "Timeline", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.audio = asset("audio", "audio", 3);
    project.timeline.tracks = [{ id: "v1", kind: "video", title: "Video", exclusive: true }];
    project.timeline.clips = [
      { id: "c1", trackId: "v1", assetId: "audio", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 4 },
      { id: "c2", trackId: "v1", assetId: "missing", startSeconds: 5, sourceInSeconds: 0, sourceOutSeconds: 1 }
    ];
    const errors = validateStudioTimeline(project).errors.join("\n");
    expect(errors).toContain("Clip c1 is incompatible with video track v1.");
    expect(errors).toContain("Clip c1 exceeds asset audio duration.");
    expect(errors).toContain("Clip c2 references missing asset missing.");
  });

  it("rejects overlaps on exclusive tracks", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline", prompt: "Timeline", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.video = asset("video", "video");
    project.timeline.tracks = [{ id: "v1", kind: "video", title: "Video", exclusive: true }];
    project.timeline.clips = [
      { id: "c1", trackId: "v1", assetId: "video", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 5 },
      { id: "c2", trackId: "v1", assetId: "video", startSeconds: 4, sourceInSeconds: 0, sourceOutSeconds: 2 }
    ];
    expect(validateStudioTimeline(project).errors).toContain("Exclusive track v1 contains overlapping clips c1 and c2.");
  });

  it("rejects negative timeline and source bounds directly", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline", prompt: "Timeline", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.video = asset("video", "video");
    project.timeline.tracks = [{ id: "v1", kind: "video", title: "Video", exclusive: true }];
    project.timeline.clips = [
      { id: "negative_start", trackId: "v1", assetId: "video", startSeconds: -1, sourceInSeconds: 0, sourceOutSeconds: 2 },
      { id: "negative_source", trackId: "v1", assetId: "video", startSeconds: 2, sourceInSeconds: -1, sourceOutSeconds: 2 }
    ];

    const errors = validateStudioTimeline(project).errors;
    expect(errors).toContain("Clip negative_start must not start before zero.");
    expect(errors).toContain("Clip negative_source sourceInSeconds must not be negative.");
  });

  it("rejects transitions and fades longer than their clip", () => {
    const project = createEmptyVideoProject({ id: "p", title: "Timeline", prompt: "Timeline", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    project.assetIndex.video = asset("video", "video");
    project.timeline.tracks = [{ id: "v1", kind: "video", title: "Video", exclusive: true }];
    project.timeline.clips = [{
      id: "c1",
      trackId: "v1",
      assetId: "video",
      startSeconds: 0,
      sourceInSeconds: 1,
      sourceOutSeconds: 3,
      transition: { type: "fade", durationSeconds: 3 },
      fadeInSeconds: 1.5,
      fadeOutSeconds: 1
    }];

    const errors = validateStudioTimeline(project).errors;
    expect(errors).toContain("Clip c1 transition exceeds clip duration.");
    expect(errors).toContain("Clip c1 fades exceed clip duration.");
  });
});
