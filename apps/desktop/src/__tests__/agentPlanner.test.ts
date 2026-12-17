import { describe, expect, it } from "vitest";
import {
  createSkillStats,
  formatAgentPlan,
  generateAgentPlan,
  recordSkillInvocations
} from "../agent/core/agentPlanner";

describe("generateAgentPlan", () => {
  it("builds the fixed root to desktop to verifier plan for local file tasks", () => {
    const plan = generateAgentPlan("organize desktop project files", "en");

    expect(plan.intent).toBe("file_task");
    expect(plan.goal).toContain("organize desktop project files");
    expect(plan.requiresApproval).toBe(true);
    expect(plan.agents.map(agent => agent.id)).toEqual(["root_agent", "desktop_agent", "verifier_agent"]);
    expect(plan.edges).toEqual(
      expect.arrayContaining([
        { from: "root_agent", to: "desktop_agent" },
        { from: "desktop_agent", to: "verifier_agent" }
      ])
    );
    expect(plan.skillCalls.map(skill => skill.skillId)).toEqual(["list_path"]);
  });

  it("selects web_search then ask_model for current-information questions", () => {
    const plan = generateAgentPlan("latest AI news today", "en");

    expect(plan.intent).toBe("research_task");
    expect(plan.agents.map(agent => agent.id)).toEqual(["root_agent", "research_agent", "root_agent", "verifier_agent"]);
    expect(plan.schedulerDecisions.flatMap(decision => decision.assignments.map(assignment => assignment.agentId))).toEqual(
      expect.arrayContaining(["root_agent", "research_agent", "browser_agent", "verifier_agent"])
    );
    expect(plan.skillCalls.map(skill => skill.skillId)).toEqual(["web_search", "ask_model"]);
    expect(plan.requiresApproval).toBe(false);
  });

  it("routes media workflow requests through root ask_model structured generation", () => {
    const plan = generateAgentPlan("plan a 6 second video workflow about an apple ad", "en");

    expect(plan.intent).toBe("media_workflow_task");
    expect(plan.requiresApproval).toBe(false);
    expect(plan.agents.map(agent => agent.id)).toEqual(["root_agent"]);
    expect(plan.edges).toEqual([]);
    expect(plan.skillCalls.map(skill => skill.skillId)).toEqual(["ask_model"]);
    expect(plan.schedulerDecisions.flatMap(decision => decision.assignments.map(assignment => assignment.agentId))).toEqual(
      expect.arrayContaining(["root_agent"])
    );
    expect(plan.schedulerDecisions.flatMap(decision => decision.assignments.map(assignment => assignment.agentId))).not.toContain(
      "media_" + "workflow_agent"
    );
  });

  it("routes standalone image generation through a native image agent", () => {
    const plan = generateAgentPlan("generate an apple product poster image", "en");

    expect(plan.intent).toBe("image_generation_task");
    expect(plan.requiresApproval).toBe(false);
    expect(plan.agents.map(agent => agent.id)).toEqual(["root_agent", "image_agent", "verifier_agent"]);
    expect(plan.edges).toEqual(
      expect.arrayContaining([
        { from: "root_agent", to: "image_agent" },
        { from: "image_agent", to: "verifier_agent" }
      ])
    );
    expect(plan.skillCalls.map(skill => skill.skillId)).toEqual(["image_generation"]);
  });

  it("keeps ordinary chat on the root ask_model path", () => {
    const plan = generateAgentPlan("Explain time complexity", "en");

    expect(plan.intent).toBe("chat_task");
    expect(plan.requiresApproval).toBe(false);
    expect(plan.agents.map(agent => agent.id)).toEqual(["root_agent"]);
    expect(plan.edges).toEqual([]);
    expect(plan.skillCalls.map(skill => skill.skillId)).toEqual(["ask_model"]);
    expect(plan.schedulerDecisions.flatMap(decision => decision.assignments.map(assignment => assignment.agentId))).toEqual(
      expect.arrayContaining(["root_agent"])
    );
  });
});

describe("formatAgentPlan", () => {
  it("formats the plan as a readable solution", () => {
    const text = formatAgentPlan(generateAgentPlan("organize desktop project files", "en"), "en");

    expect(text).toContain("Solution");
    expect(text).toContain("Goal");
    expect(text).toContain("Agent orchestration");
    expect(text).toContain("Scheduler");
    expect(text).toContain("Skill calls");
    expect(text).toContain("Approval");
  });
});

describe("recordSkillInvocations", () => {
  it("tracks skill call counts and last status", () => {
    const stats = recordSkillInvocations(
      createSkillStats(),
      [
        { skillId: "web_search", status: "completed" },
        { skillId: "ask_model", status: "completed" },
        { skillId: "web_search", status: "completed" }
      ],
      "2026-05-15T10:00:00.000Z"
    );

    expect(stats.web_search).toMatchObject({
      id: "web_search",
      name: "Web search",
      callCount: 2,
      lastStatus: "completed",
      lastCalledAt: "2026-05-15T10:00:00.000Z"
    });
    expect(stats.ask_model.callCount).toBe(1);
  });
});
