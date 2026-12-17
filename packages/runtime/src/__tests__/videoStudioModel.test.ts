import { describe, expect, it } from "vitest";
import {
  VIDEO_PROJECT_SCHEMA_VERSION,
  cloneVideoProject,
  createEmptyVideoProject
} from "../videoStudio/model";

describe("video studio project model", () => {
  it("creates a deterministic empty project", () => {
    const project = createEmptyVideoProject({
      id: "project_launch",
      title: "Product launch",
      prompt: "Create a 30 second product launch video",
      createdAt: "2026-07-10T00:00:00.000Z",
      initialRevisionId: "revision_initial"
    });

    expect(project).toMatchObject({
      schemaVersion: VIDEO_PROJECT_SCHEMA_VERSION,
      id: "project_launch",
      title: "Product launch",
      headRevision: "revision_initial",
      brief: { prompt: "Create a 30 second product launch video" },
      graph: { nodes: [], edges: [], viewport: { x: 0, y: 0, zoom: 1 } },
      timeline: { fps: 30, tracks: [], clips: [] },
      assetIndex: {},
      providerBindings: {},
      renderSettings: { width: 1920, height: 1080, fps: 30, format: "mp4" }
    });
  });

  it("deep clones mutable project collections", () => {
    const project = createEmptyVideoProject({
      id: "project_clone",
      title: "Clone test",
      prompt: "Clone me",
      createdAt: "2026-07-10T00:00:00.000Z",
      initialRevisionId: "revision_initial"
    });
    const clone = cloneVideoProject(project);

    clone.graph.viewport.zoom = 2;
    clone.renderSettings.width = 1280;

    expect(project.graph.viewport.zoom).toBe(1);
    expect(project.renderSettings.width).toBe(1920);
  });
});
