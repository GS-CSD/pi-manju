import { describe, expect, it } from "vitest";
import {
  VIDEO_PROJECT_SCHEMA_VERSION,
  applyProjectPatch,
  createEmptyVideoProject,
  createJsonVideoProjectStore,
  parseVideoProject,
  validateStudioGraph,
  validateStudioTimeline
} from "@jarvis/runtime/videoStudio";
import * as runtime from "../index";

describe("video studio public exports", () => {
  it("exports the complete foundation surface", () => {
    expect(VIDEO_PROJECT_SCHEMA_VERSION).toBe("jarvis.video-project.v1");
    expect(createEmptyVideoProject).toBeTypeOf("function");
    expect(parseVideoProject).toBeTypeOf("function");
    expect(validateStudioGraph).toBeTypeOf("function");
    expect(validateStudioTimeline).toBeTypeOf("function");
    expect(applyProjectPatch).toBeTypeOf("function");
    expect(createJsonVideoProjectStore).toBeTypeOf("function");
    expect(runtime.createEmptyVideoProject).toBe(createEmptyVideoProject);
  });
});
