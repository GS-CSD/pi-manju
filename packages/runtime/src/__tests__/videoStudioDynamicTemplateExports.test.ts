import { describe, expect, it } from "vitest";
import {
  createVideoStudioCapabilityRegistry,
  createVideoStudioPlannerPrompt,
  parseVideoStudioPatchProposal,
  publishTemplateBlueprint
} from "@jarvis/runtime/videoStudio/dynamicTemplates";
import * as videoStudio from "@jarvis/runtime/videoStudio";

describe("video studio dynamic template exports", () => {
  it("exposes one implementation through dedicated and aggregate entries", () => {
    expect(createVideoStudioCapabilityRegistry).toBeTypeOf("function");
    expect(publishTemplateBlueprint).toBeTypeOf("function");
    expect(createVideoStudioPlannerPrompt).toBeTypeOf("function");
    expect(parseVideoStudioPatchProposal).toBeTypeOf("function");
    expect(videoStudio.createVideoStudioCapabilityRegistry).toBe(createVideoStudioCapabilityRegistry);
    expect(videoStudio.publishTemplateBlueprint).toBe(publishTemplateBlueprint);
    expect(videoStudio.createVideoStudioPlannerPrompt).toBe(createVideoStudioPlannerPrompt);
    expect(videoStudio.parseVideoStudioPatchProposal).toBe(parseVideoStudioPatchProposal);
  });
});
