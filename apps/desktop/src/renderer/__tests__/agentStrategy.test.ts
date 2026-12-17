import { describe, expect, it } from "vitest";
import { buildAgentPlan } from "../agentStrategy";

describe("buildAgentPlan", () => {
  it("shows ordinary chat as a Codex-style root ask_model path", () => {
    const plan = buildAgentPlan("Explain time complexity", "chat");

    expect(plan.agentId).toBe("root_agent");
    expect(plan.agentName).toBe("GPT Model");
    expect(plan.steps.map(step => step.id)).toEqual(["route", "answer"]);
    expect(plan.steps.map(step => step.agent)).toEqual(["root_agent", "ask_model"]);
  });
});
