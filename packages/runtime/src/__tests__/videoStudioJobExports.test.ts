import { describe, expect, it } from "vitest";
import {
  VIDEO_STUDIO_JOB_SCHEMA_VERSION,
  createVideoStudioJobRunner,
  parseVideoStudioJob
} from "@jarvis/runtime/videoStudio/jobs";
import * as videoStudio from "@jarvis/runtime/videoStudio";

describe("video studio job exports", () => {
  it("exposes one job implementation through dedicated and aggregate entries", () => {
    expect(VIDEO_STUDIO_JOB_SCHEMA_VERSION).toBe("jarvis.video-studio-job.v1");
    expect(createVideoStudioJobRunner).toBeTypeOf("function");
    expect(parseVideoStudioJob).toBeTypeOf("function");
    expect(videoStudio.createVideoStudioJobRunner).toBe(createVideoStudioJobRunner);
    expect(videoStudio.parseVideoStudioJob).toBe(parseVideoStudioJob);
  });
});
