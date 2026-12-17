import { describe, expect, it } from "vitest";
import {
  createInitialWorkspaceState,
  reduceWorkspaceState,
  type WorkspaceEvent
} from "../workspaces";

describe("workspace state", () => {
  it("starts at the cold launcher and only leaves after an explicit selection", () => {
    const initial = createInitialWorkspaceState();

    expect(initial).toEqual({ active: "cold_start" });
    expect(reduceWorkspaceState(initial, { type: "workspace.selected", workspace: "general_agent" }))
      .toEqual({ active: "general_agent" });
  });

  it("returns to the launcher before selecting the other workspace", () => {
    const studio = reduceWorkspaceState(createInitialWorkspaceState(), {
      type: "workspace.selected",
      workspace: "video_studio"
    });

    expect(reduceWorkspaceState(studio, { type: "workspace.returned_to_launcher" }))
      .toEqual({ active: "cold_start" });
  });

  it("does not let a model or artifact event change the active workspace", () => {
    const general = reduceWorkspaceState(createInitialWorkspaceState(), {
      type: "workspace.selected",
      workspace: "general_agent"
    });
    const mediaArtifactEvent = {
      type: "gateway.artifact",
      artifact: { kind: "video", uri: "file:///generated.mp4" }
    } as unknown as WorkspaceEvent;

    expect(reduceWorkspaceState(general, mediaArtifactEvent)).toEqual(general);
  });
});
