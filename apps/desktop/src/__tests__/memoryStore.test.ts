import { describe, expect, it } from "vitest";
import {
  applyMemoryMutation,
  buildMemoryGraph,
  normalizeMemoryStore,
  type MemoryStore
} from "../memoryStore";

describe("desktop memory store", () => {
  it("migrates legacy flat memories into a versioned persistent graph store", () => {
    const store = normalizeMemoryStore({
      memories: [
        {
          id: "memory_1",
          title: "语言偏好",
          content: "用户希望默认使用中文回答。",
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-06-02T00:00:00.000Z"
        }
      ]
    });

    expect(store.schemaVersion).toBe(2);
    expect(store.persistedAt).toBeDefined();
    expect(store.memories[0]).toMatchObject({
      id: "memory_1",
      title: "语言偏好",
      version: 1,
      tags: []
    });
    expect(store.relations).toEqual([]);
  });

  it("updates existing memories by title and increments the memory version", () => {
    const initial: MemoryStore = normalizeMemoryStore({
      schemaVersion: 2,
      persistedAt: "2026-06-02T00:00:00.000Z",
      memories: [
        {
          id: "memory_1",
          title: "模型配置",
          content: "用户已经配置过中转站 key。",
          tags: ["模型", "配置"],
          version: 1,
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-06-02T00:00:00.000Z"
        }
      ],
      relations: []
    });

    const result = applyMemoryMutation(initial, {
      kind: "update",
      title: "模型配置",
      content: "用户已经配置过中转站 key，重启后应继续复用这一套配置。",
      timestamp: "2026-06-02T00:05:00.000Z"
    });

    expect(result.store.memories).toHaveLength(1);
    expect(result.changedMemory).toMatchObject({
      id: "memory_1",
      version: 2,
      updatedAt: "2026-06-02T00:05:00.000Z"
    });
    expect(result.store.persistedAt).toBe("2026-06-02T00:05:00.000Z");
  });

  it("derives graph relations for memories that share semantic keywords", () => {
    const store = normalizeMemoryStore({
      schemaVersion: 2,
      persistedAt: "2026-06-02T00:00:00.000Z",
      memories: [
        {
          id: "memory_agent",
          title: "Agent 调度",
          content: "用户希望参考 Codex 和 CC 的 agent 调度能力。",
          tags: ["agent", "调度"],
          version: 1,
          createdAt: "2026-06-02T00:00:00.000Z",
          updatedAt: "2026-06-02T00:00:00.000Z"
        }
      ],
      relations: []
    });

    const result = applyMemoryMutation(store, {
      kind: "remember",
      title: "多 Agent 可视化",
      content: "用户希望多 agent 能进行图形化展示，并记录 skill 调用次数。",
      timestamp: "2026-06-02T00:01:00.000Z"
    });
    const graph = buildMemoryGraph(result.store);

    expect(result.store.memories).toHaveLength(2);
    expect(result.store.relations).toEqual([
      expect.objectContaining({
        kind: "related",
        sourceId: "memory_agent",
        targetId: result.changedMemory.id,
        reason: expect.stringContaining("agent")
      })
    ]);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
  });
});
