// @vitest-environment node
import { expect, it } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { buildStudioCanvasDraft } from "../canvas/drafts/studioCanvasDraft";
import { createWebSceneReview } from "../canvas/drafts/webSceneReview";

it("lets Pi correct a failed draft before submitting its first successful review proposal", () => {
  const project = createEmptyVideoProject({ id: "p", title: "Test", prompt: "Test", initialRevisionId: "r", createdAt: "2026-11-14T00:00:00Z" });
  const request = "设置竖屏";
  const review = createWebSceneReview(project, request);
  review.capture("studio_canvas_draft", { status: "failed" });
  expect(() => review.text()).toThrow();
  const result = buildStudioCanvasDraft(project, request, JSON.stringify({ baseRevision: "r", summary: request, affectedNodeIds: [], missingInputs: [], operations: [
    { type: "setBrief", sourceRequest: request, brief: { ...project.brief, objective: request, constraints: [], acceptanceCriteria: [], characterCards: [], sceneCards: [] } },
    { type: "setRenderSettings", settings: { width: 1080, height: 1920 } }
  ] }), []);
  review.capture("studio_canvas_draft", { status: "completed", result });
  expect(JSON.parse(review.text()!).operations[1].type).toBe("setRenderSettings");
});

it("keeps the only valid draft when a later correction attempt fails", () => {
  const project = createEmptyVideoProject({ id: "p", title: "Test", prompt: "Test", initialRevisionId: "r", createdAt: "2026-11-14T00:00:00Z" });
  const request = "设置竖屏";
  const review = createWebSceneReview(project, request);
  const result = buildStudioCanvasDraft(project, request, JSON.stringify({ baseRevision: "r", summary: request, affectedNodeIds: [], missingInputs: [], operations: [
    { type: "setBrief", sourceRequest: request, brief: { ...project.brief, objective: request, constraints: [], acceptanceCriteria: [], characterCards: [], sceneCards: [] } },
    { type: "setRenderSettings", settings: { width: 1080, height: 1920 } }
  ] }), []);
  review.capture("studio_canvas_draft", { status: "completed", result });
  review.capture("studio_canvas_draft", { status: "failed" });
  expect(JSON.parse(review.text()!).summary).toBe(request);
});
