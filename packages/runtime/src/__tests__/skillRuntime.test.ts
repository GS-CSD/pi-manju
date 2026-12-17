import { describe, expect, it } from "vitest";
import { createSkillRegistry, type SkillPackage } from "../skills";
import { createSkillRuntime } from "../skillRuntime";

const skill: SkillPackage = {
  id: "media.storyboard.video",
  name: "视频分镜生成",
  version: "1.0.0",
  description: "将用户的视频目标拆成镜头、关键帧和生成约束。",
  risk: "medium",
  permissions: ["model.image", "model.video"],
  inputs: [
    {
      name: "goal",
      type: "string",
      required: true,
      description: "用户希望生成的视频目标"
    }
  ],
  outputs: [
    {
      name: "storyboard",
      type: "json",
      description: "结构化分镜"
    }
  ],
  workflow: [
    {
      id: "plan_storyboard",
      title: "生成分镜",
      capability: "media.plan",
      description: "根据用户目标生成镜头列表"
    }
  ],
  verification: [
    {
      id: "has_shots",
      description: "分镜必须包含至少一个镜头"
    }
  ],
  metadata: {
    authorNodeId: "node_local",
    createdAt: "2026-05-19T00:00:00.000Z"
  }
};

async function activeRegistry() {
  const registry = createSkillRegistry();
  await registry.register(skill);
  registry.activate(skill.id);
  return registry;
}

describe("skill runtime", () => {
  it("blocks inactive skills", async () => {
    const registry = createSkillRegistry();
    await registry.register(skill);
    const runtime = createSkillRuntime({
      registry,
      handlers: {}
    });

    const result = await runtime.run(skill.id, {
      goal: "生成 10 秒产品视频"
    });

    expect(result.status).toBe("blocked");
    expect(result.error).toBe("Skill media.storyboard.video is not active.");
  });

  it("requires declared inputs before executing", async () => {
    const runtime = createSkillRuntime({
      registry: await activeRegistry(),
      handlers: {}
    });

    const result = await runtime.run(skill.id, {});

    expect(result.status).toBe("failed");
    expect(result.error).toBe("Missing required input: goal.");
  });

  it("runs workflow steps through capability handlers", async () => {
    const runtime = createSkillRuntime({
      registry: await activeRegistry(),
      handlers: {
        "media.plan": async ({ inputs, step }) => ({
          stepId: step.id,
          storyboard: [`镜头: ${inputs.goal}`]
        })
      }
    });

    const result = await runtime.run(skill.id, {
      goal: "生成 10 秒产品视频"
    });

    expect(result.status).toBe("completed");
    expect(result.steps).toEqual([
      {
        stepId: "plan_storyboard",
        capability: "media.plan",
        status: "completed",
        output: {
          stepId: "plan_storyboard",
          storyboard: ["镜头: 生成 10 秒产品视频"]
        }
      }
    ]);
  });

  it("returns failed result when a handler throws", async () => {
    const runtime = createSkillRuntime({
      registry: await activeRegistry(),
      handlers: {
        "media.plan": () => {
          throw new Error("provider offline");
        }
      }
    });

    const result = await runtime.run(skill.id, {
      goal: "生成 10 秒产品视频"
    });

    expect(result.status).toBe("failed");
    expect(result.steps[0]).toMatchObject({
      stepId: "plan_storyboard",
      capability: "media.plan",
      status: "failed",
      error: "provider offline"
    });
  });
});
