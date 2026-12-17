import { describe, expect, it } from "vitest";
import {
  AGENT_HUB_DOMAINS,
  reconcileContextPanel,
  viewForMessages
} from "../agentHub/agentHubModel";

describe("AgentHub Glacier workspace model", () => {
  it("defines display-only domains without the removed memory agent", () => {
    expect(AGENT_HUB_DOMAINS.map(domain => domain.id)).toEqual([
      "video",
      "image",
      "meeting",
      "desktop",
      "vision",
      "security",
      "general"
    ]);

    for (const domain of AGENT_HUB_DOMAINS) {
      expect(domain).not.toHaveProperty("route");
      expect(domain).not.toHaveProperty("onClick");
    }
  });

  it("stays on home for assistant greetings and enters a task for a user goal", () => {
    expect(viewForMessages([{ id: "welcome", role: "assistant" }])).toBe("home");
    expect(viewForMessages([{ id: "goal", role: "user" }])).toBe("task");
  });

  it("auto-opens a real artifact once per task without replacing production inspection", () => {
    const closed = { kind: "closed" as const };
    const firstArtifact = reconcileContextPanel(closed, "task-1", 1);

    expect(firstArtifact).toEqual({ kind: "artifacts", autoOpenedForTaskId: "task-1" });
    expect(reconcileContextPanel(firstArtifact, "task-1", 2)).toBe(firstArtifact);

    expect(reconcileContextPanel({ kind: "production" }, "task-2", 1)).toEqual({
      kind: "production",
      autoOpenedForTaskId: "task-2"
    });
  });
});
