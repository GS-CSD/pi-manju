import { describe, expect, it } from "vitest";
import { createFederatedMemoryLedger, createFederatedMemoryLedgerFromSnapshot } from "../federatedMemory";

describe("federated block memory ledger", () => {
  it("appends memory blocks with deterministic hash lineage", async () => {
    const ledger = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");

    const first = await ledger.append({
      agentId: "memory_agent",
      memoryId: "user.pref.language",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "Language preference",
      content: "The user prefers Chinese responses.",
      tags: ["preference"]
    });
    const second = await ledger.append({
      agentId: "memory_agent",
      memoryId: "user.pref.language",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "Language preference",
      content: "The user prefers concise Chinese responses.",
      tags: ["preference", "style"]
    });

    expect(first.previousBlockHash).toBeNull();
    expect(second.previousBlockHash).toBe(first.blockHash);
    expect(second.blockHash).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(ledger.getActiveMemory("user.pref.language")).toMatchObject({
      content: "The user prefers concise Chinese responses.",
      sourceBlockHash: second.blockHash
    });
  });

  it("reconciles missing remote blocks and updates local memory", async () => {
    const local = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    await local.append({
      agentId: "memory_agent",
      memoryId: "project.goal",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "Project goal",
      content: "Build a local Jarvis prototype.",
      tags: ["project"]
    });

    const remote = createFederatedMemoryLedger(() => "2026-06-02T00:01:00.000Z");
    await remote.append({
      agentId: "research_agent",
      memoryId: "project.goal",
      operation: "upsert",
      sourceNodeId: "node_b",
      title: "Project goal",
      content: "Build a universal Jarvis agent with federated skill learning.",
      tags: ["project", "federation"]
    });

    const result = await local.reconcile(remote.createBundle({ sourceNodeId: "node_b" }));

    expect(result.importedBlocks).toBe(1);
    expect(result.updatedMemoryIds).toEqual(["project.goal"]);
    expect(local.getActiveMemory("project.goal")).toMatchObject({
      agentId: "research_agent",
      content: "Build a universal Jarvis agent with federated skill learning.",
      sourceNodeId: "node_b"
    });
  });

  it("deduplicates already known remote blocks", async () => {
    const local = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    const remote = createFederatedMemoryLedger(() => "2026-06-02T00:01:00.000Z");
    await remote.append({
      agentId: "memory_agent",
      memoryId: "user.pref.voice",
      operation: "upsert",
      sourceNodeId: "node_b",
      title: "Voice preference",
      content: "The user wants ChatTTS voice output.",
      tags: ["voice"]
    });

    const bundle = remote.createBundle({ sourceNodeId: "node_b" });
    const first = await local.reconcile(bundle);
    const second = await local.reconcile(bundle);

    expect(first.importedBlocks).toBe(1);
    expect(second.importedBlocks).toBe(0);
    expect(second.skippedDuplicateBlocks).toBe(1);
    expect(local.listBlocks()).toHaveLength(1);
  });

  it("records same-timestamp conflicts and chooses a stable winner", async () => {
    const local = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    const remote = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    await local.append({
      agentId: "memory_agent",
      memoryId: "user.pref.ui",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "UI preference",
      content: "The user wants a Codex-like chat UI.",
      tags: ["ui"]
    });
    await remote.append({
      agentId: "design_agent",
      memoryId: "user.pref.ui",
      operation: "upsert",
      sourceNodeId: "node_b",
      title: "UI preference",
      content: "The user wants a ComfyUI-like workflow canvas.",
      tags: ["ui", "workflow"]
    });

    const result = await local.reconcile(remote.createBundle({ sourceNodeId: "node_b" }));
    const conflict = result.conflicts[0];
    const active = local.getActiveMemory("user.pref.ui");

    expect(conflict).toMatchObject({
      memoryId: "user.pref.ui",
      reason: "same_timestamp"
    });
    expect(conflict.candidateBlockHashes).toHaveLength(2);
    expect(active?.sourceBlockHash).toBe(conflict.winnerBlockHash);
  });

  it("keeps delete tombstones when the delete block is newer", async () => {
    const ledger = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    await ledger.append({
      agentId: "memory_agent",
      memoryId: "temporary.note",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "Temporary note",
      content: "This should be forgotten later.",
      tags: ["temporary"]
    });

    const remote = createFederatedMemoryLedger(() => "2026-06-02T00:05:00.000Z");
    await remote.append({
      agentId: "memory_agent",
      memoryId: "temporary.note",
      operation: "delete",
      sourceNodeId: "node_b",
      reason: "The user asked Jarvis to forget this note."
    });

    const result = await ledger.reconcile(remote.createBundle({ sourceNodeId: "node_b" }));

    expect(result.updatedMemoryIds).toEqual(["temporary.note"]);
    expect(ledger.getActiveMemory("temporary.note")).toBeUndefined();
    expect(ledger.snapshot().tombstones).toEqual([
      expect.objectContaining({
        memoryId: "temporary.note",
        deletedAt: "2026-06-02T00:05:00.000Z"
      })
    ]);
  });

  it("restores from snapshots without duplicating blocks", async () => {
    const ledger = createFederatedMemoryLedger(() => "2026-06-02T00:00:00.000Z");
    await ledger.append({
      agentId: "memory_agent",
      memoryId: "system.boundary",
      operation: "upsert",
      sourceNodeId: "node_a",
      title: "Boundary",
      content: "Ask before publishing learned skills to the center.",
      tags: ["safety"]
    });

    const restored = createFederatedMemoryLedgerFromSnapshot(ledger.snapshot());

    expect(restored.listBlocks()).toHaveLength(1);
    expect(restored.getActiveMemory("system.boundary")).toMatchObject({
      content: "Ask before publishing learned skills to the center."
    });
  });
});
