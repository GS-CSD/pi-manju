export type WorkspaceId = "cold_start" | "general_agent" | "video_studio";

export type ActiveWorkspaceId = Exclude<WorkspaceId, "cold_start">;

export type WorkspaceState = {
  active: WorkspaceId;
};

export type WorkspaceEvent =
  | { type: "workspace.selected"; workspace: ActiveWorkspaceId }
  | { type: "workspace.returned_to_launcher" };

export function createInitialWorkspaceState(): WorkspaceState {
  return { active: "cold_start" };
}

export function reduceWorkspaceState(state: WorkspaceState, event: WorkspaceEvent): WorkspaceState {
  switch (event.type) {
    case "workspace.selected":
      return { active: event.workspace };
    case "workspace.returned_to_launcher":
      return createInitialWorkspaceState();
    default:
      return state;
  }
}
