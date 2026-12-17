import { describe, expect, it } from "vitest";
import {
  applyProjectPatch,
  createEmptyVideoProject,
  createVideoStudioCapabilityRegistry,
  createVideoStudioPlannerPrompt
} from "../videoStudio/browser";

describe("video studio browser exports", () => {
  it("exposes planner and project patch APIs without server stores", () => {
    expect(createEmptyVideoProject).toBeTypeOf("function");
    expect(createVideoStudioCapabilityRegistry).toBeTypeOf("function");
    expect(createVideoStudioPlannerPrompt).toBeTypeOf("function");
    expect(applyProjectPatch).toBeTypeOf("function");
  });
});
