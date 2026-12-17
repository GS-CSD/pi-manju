import { describe, expect, it } from "vitest";
import {
  createSkillRegistry,
  createSkillRegistryFromSnapshot,
  hashSkillPackage,
  validateSkillPackage,
  type SkillPackage
} from "../skills";

const validSkill: SkillPackage = {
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

describe("skill packages", () => {
  it("accepts a complete skill package", () => {
    expect(validateSkillPackage(validSkill)).toEqual({
      ok: true,
      errors: []
    });
  });

  it("rejects packages that try to include private data", () => {
    const result = validateSkillPackage({
      ...validSkill,
      secrets: {
        apiKey: "sk-private"
      }
    });

    expect(result.ok).toBe(false);
    expect(result.errors).toContain("Skill packages must not include secrets.");
  });

  it("hashes semantically identical packages deterministically", async () => {
    const hashA = await hashSkillPackage(validSkill);
    const hashB = await hashSkillPackage({
      ...validSkill,
      metadata: {
        createdAt: "2026-05-19T00:00:00.000Z",
        authorNodeId: "node_local"
      }
    });

    expect(hashA).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(hashA).toBe(hashB);
  });
});

describe("skill registry", () => {
  it("registers valid skills in inactive low-trust mode by default", async () => {
    const registry = createSkillRegistry();
    const record = await registry.register(validSkill);

    expect(record.active).toBe(false);
    expect(record.trust).toBe("low");
    expect(record.hash).toMatch(/^sha256:/);
    expect(registry.get(validSkill.id)?.package.name).toBe("视频分镜生成");
  });

  it("activates a skill after it is explicitly enabled", async () => {
    const registry = createSkillRegistry();
    await registry.register(validSkill);

    registry.activate(validSkill.id);

    expect(registry.get(validSkill.id)?.active).toBe(true);
  });

  it("replaces a skill only when the version changes", async () => {
    const registry = createSkillRegistry();
    await registry.register(validSkill);

    await expect(registry.register(validSkill)).rejects.toThrow(
      "Skill media.storyboard.video@1.0.0 is already registered."
    );

    const nextRecord = await registry.register({
      ...validSkill,
      version: "1.1.0"
    });

    expect(nextRecord.package.version).toBe("1.1.0");
    expect(registry.listVersions(validSkill.id).map(record => record.package.version)).toEqual(["1.0.0", "1.1.0"]);
  });

  it("serializes and restores registry state", async () => {
    const registry = createSkillRegistry(() => "2026-05-19T01:00:00.000Z");
    await registry.register(validSkill);
    registry.setTrust(validSkill.id, "verified");
    registry.activate(validSkill.id);

    const restored = createSkillRegistryFromSnapshot(registry.snapshot());

    expect(restored.get(validSkill.id)).toMatchObject({
      active: true,
      trust: "verified",
      registeredAt: "2026-05-19T01:00:00.000Z"
    });
  });

  it("deactivates an active skill without removing its versions", async () => {
    const registry = createSkillRegistry();
    await registry.register(validSkill);
    registry.activate(validSkill.id);

    registry.deactivate(validSkill.id);

    expect(registry.get(validSkill.id)?.active).toBe(false);
    expect(registry.listVersions(validSkill.id)).toHaveLength(1);
  });

  it("blocks activation for blocked skills", async () => {
    const registry = createSkillRegistry();
    await registry.register(validSkill);
    registry.setTrust(validSkill.id, "blocked");

    expect(() => registry.activate(validSkill.id)).toThrow("Skill media.storyboard.video is blocked.");
  });
});
