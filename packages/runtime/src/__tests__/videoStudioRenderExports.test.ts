import { describe, expect, it } from "vitest";
import {
  VIDEO_RENDER_MANIFEST_SCHEMA_VERSION,
  compileRenderManifest,
  parseVideoRenderManifest
} from "@jarvis/runtime/videoStudio/render";
import * as videoStudio from "@jarvis/runtime/videoStudio";

describe("video studio render exports", () => {
  it("exposes one render implementation through dedicated and aggregate entries", () => {
    expect(VIDEO_RENDER_MANIFEST_SCHEMA_VERSION).toBe("jarvis.video-render-manifest.v1");
    expect(compileRenderManifest).toBeTypeOf("function");
    expect(parseVideoRenderManifest).toBeTypeOf("function");
    expect(videoStudio.compileRenderManifest).toBe(compileRenderManifest);
    expect(videoStudio.parseVideoRenderManifest).toBe(parseVideoRenderManifest);
  });
});
