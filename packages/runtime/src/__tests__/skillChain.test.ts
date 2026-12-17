import { describe, expect, it } from "vitest";
import { createSkillChainLedger } from "../skillChain";

describe("skill chain ledger", () => {
  it("appends records with hash lineage", async () => {
    const ledger = createSkillChainLedger(() => "2026-05-19T00:00:00.000Z");

    const first = await ledger.append({
      skillId: "media.storyboard.video",
      version: "1.0.0",
      packageHash: "sha256:first",
      creatorNodeId: "node_a",
      reviewerNodeId: "node_review",
      status: "verified",
      risk: "medium",
      trustScore: 80,
      dependencyHashes: []
    });
    const second = await ledger.append({
      skillId: "media.storyboard.video",
      version: "1.1.0",
      packageHash: "sha256:second",
      creatorNodeId: "node_a",
      reviewerNodeId: "node_review",
      status: "verified",
      risk: "medium",
      trustScore: 84,
      dependencyHashes: ["sha256:first"]
    });

    expect(first.previousRecordHash).toBeNull();
    expect(second.previousRecordHash).toBe(first.recordHash);
    expect(second.recordHash).toMatch(/^sha256:[a-f0-9]{64}$/);
  });

  it("rejects duplicate skill versions", async () => {
    const ledger = createSkillChainLedger(() => "2026-05-19T00:00:00.000Z");
    const entry = {
      skillId: "media.storyboard.video",
      version: "1.0.0",
      packageHash: "sha256:first",
      creatorNodeId: "node_a",
      status: "candidate" as const,
      risk: "medium" as const,
      trustScore: 20,
      dependencyHashes: []
    };

    await ledger.append(entry);

    await expect(ledger.append(entry)).rejects.toThrow("Skill chain already contains media.storyboard.video@1.0.0.");
  });

  it("returns the latest record and can mark it circuit-broken", async () => {
    const ledger = createSkillChainLedger(() => "2026-05-19T00:00:00.000Z");
    await ledger.append({
      skillId: "media.storyboard.video",
      version: "1.0.0",
      packageHash: "sha256:first",
      creatorNodeId: "node_a",
      status: "verified",
      risk: "medium",
      trustScore: 80,
      dependencyHashes: []
    });

    const blocked = await ledger.markStatus("media.storyboard.video", "1.0.0", "circuit_broken");

    expect(blocked.status).toBe("circuit_broken");
    expect(ledger.latest("media.storyboard.video")?.status).toBe("circuit_broken");
  });
});
