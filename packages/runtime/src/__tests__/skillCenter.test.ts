import { describe, expect, it } from "vitest";
import { createSkillCenter, createSkillCenterFromSnapshot } from "../skillCenter";
import { createSkillFederationBundle } from "../skillFederation";
import type { SkillPackage } from "../skills";

const skill: SkillPackage = {
  id: "media.workflow.video",
  name: "Media Workflow Video",
  version: "0.1.0",
  description: "Generate and evaluate media workflow outputs.",
  risk: "medium",
  permissions: ["model.image", "model.video", "model.vision"],
  inputs: [
    {
      name: "goal",
      type: "string",
      required: true,
      description: "Video generation goal."
    }
  ],
  outputs: [
    {
      name: "report",
      type: "json",
      description: "Generation report."
    }
  ],
  workflow: [
    {
      id: "plan_media",
      title: "Plan media",
      capability: "media.plan",
      description: "Create a bounded media generation plan."
    }
  ],
  verification: [
    {
      id: "has_report",
      description: "The workflow returns a generation report."
    }
  ],
  metadata: {
    authorNodeId: "node_a",
    createdAt: "2026-05-19T02:00:00.000Z"
  }
};

describe("skill center catalog", () => {
  it("publishes a federation bundle as searchable center metadata", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const center = createSkillCenter(() => "2026-05-19T04:00:00.000Z");

    const result = await center.publish(bundle);

    expect(result.status).toBe("published");
    expect(result.entry).toMatchObject({
      skillId: "media.workflow.video",
      version: "0.1.0",
      name: "Media Workflow Video",
      sourceNodeId: "node_a",
      packageHash: bundle.packageHash,
      risk: "medium",
      publishedAt: "2026-05-19T04:00:00.000Z",
      trustScore: 0
    });
    expect(center.list()).toEqual([result.entry]);
    expect(center.get(bundle.packageHash)).toEqual(bundle);
  });

  it("publishes the same bundle idempotently", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const center = createSkillCenter(() => "2026-05-19T04:00:00.000Z");

    await center.publish(bundle);
    const second = await center.publish(bundle);

    expect(second.status).toBe("already_present");
    expect(center.list()).toHaveLength(1);
  });

  it("rejects a bundle whose content no longer matches the published hash", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const center = createSkillCenter();
    const tamperedBundle = {
      ...bundle,
      package: {
        ...bundle.package,
        description: "Tampered after export."
      }
    };

    await expect(center.publish(tamperedBundle)).rejects.toThrow(
      "Skill federation bundle hash does not match package content."
    );
  });

  it("restores a center catalog from a snapshot", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const center = createSkillCenter(() => "2026-05-19T04:00:00.000Z");
    await center.publish(bundle);

    const restored = createSkillCenterFromSnapshot(center.snapshot());

    expect(restored.list()).toEqual(center.list());
    expect(restored.get(bundle.packageHash)).toEqual(bundle);
  });
});
