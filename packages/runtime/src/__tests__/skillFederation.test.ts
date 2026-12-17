import { describe, expect, it } from "vitest";
import { createSkillChainLedger } from "../skillChain";
import { createSkillFederationBundle, importSkillFederationBundle } from "../skillFederation";
import { createSkillRegistry, type SkillPackage } from "../skills";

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

describe("skill federation bundles", () => {
  it("exports a skill with deterministic chain facts", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });

    expect(bundle).toMatchObject({
      schemaVersion: "jarvis.skill.bundle.v1",
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z",
      package: skill,
      chain: {
        skillId: skill.id,
        version: skill.version,
        creatorNodeId: "node_a",
        status: "candidate",
        risk: "medium",
        trustScore: 0,
        dependencyHashes: []
      }
    });
    expect(bundle.packageHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(bundle.chain.packageHash).toBe(bundle.packageHash);
  });

  it("imports a shared skill as inactive low-trust local state", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const registry = createSkillRegistry(() => "2026-05-19T03:00:00.000Z");
    const ledger = createSkillChainLedger(() => "2026-05-19T03:00:00.000Z");

    const result = await importSkillFederationBundle(bundle, { registry, ledger });

    expect(result.status).toBe("imported");
    expect(result.record).toMatchObject({
      hash: bundle.packageHash,
      active: false,
      trust: "low",
      registeredAt: "2026-05-19T03:00:00.000Z"
    });
    expect(ledger.latest(skill.id)).toMatchObject({
      skillId: skill.id,
      version: skill.version,
      packageHash: bundle.packageHash,
      status: "candidate"
    });
  });

  it("rejects bundles whose package content no longer matches the hash", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const registry = createSkillRegistry();
    const tamperedBundle = {
      ...bundle,
      package: {
        ...bundle.package,
        description: "Tampered description."
      }
    };

    await expect(importSkillFederationBundle(tamperedBundle, { registry })).rejects.toThrow(
      "Skill federation bundle hash does not match package content."
    );
  });

  it("imports the same bundle idempotently", async () => {
    const bundle = await createSkillFederationBundle({
      skill,
      sourceNodeId: "node_a",
      exportedAt: "2026-05-19T02:00:00.000Z"
    });
    const registry = createSkillRegistry(() => "2026-05-19T03:00:00.000Z");

    await importSkillFederationBundle(bundle, { registry });
    const second = await importSkillFederationBundle(bundle, { registry });

    expect(second.status).toBe("already_present");
    expect(registry.listVersions(skill.id)).toHaveLength(1);
  });
});
