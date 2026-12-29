import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { describe, expect, it, vi } from "vitest";
import { WorkflowReadyQueue } from "../canvas/workflow/workflowReadyQueue";

function project(ids: string[], links: [string, string][], connections: Record<string, string> = {}) {
  return { graph: {
    nodes: ids.map(id => ({ id, capabilityId: "image.generate", params: {}, inputs: {},
      providerBinding: { connectionId: connections[id] ?? "relay", modelId: id, operationId: "image.generate" } })),
    edges: links.map(([sourceNodeId, targetNodeId]) => ({ sourceNodeId, targetNodeId, targetPortId: "reference" })),
  } } as VideoProject;
}

describe("WorkflowReadyQueue", () => {
  it("advances a 2000-parent fan-in exactly once across repeated completion events", () => {
    const parents = Array.from({ length: 2000 }, (_, i) => 'item_' + i);
    const ids = [...parents, 'join'];
    const ready = vi.fn();
    const q = new WorkflowReadyQueue(project(ids, parents.map(id => [id, 'join'])), ids, 0, () => 1, ready);
    expect(q.size).toBe(parents.length);
    for (const id of parents) {
      q.take(id);
      q.complete(id, 1);
      q.complete(id, 2);
    }
    expect(ready).toHaveBeenCalledTimes(ids.length);
    expect(q.heads(2)).toEqual([{ nodeId: 'join', connectionId: 'relay' }]);
  });

  it("consumes approved dependencies once and never reissues a claim", () => {
    const p = project(["outside", "a", "b", "join"], [["outside", "a"], ["a", "join"], ["a", "join"], ["b", "join"]]);
    const q = new WorkflowReadyQueue(p, ["join", "b", "a", "a", "missing"], 0, () => undefined);
    expect(q.size).toBe(2);
    expect(q.heads(0)).toEqual([{ nodeId: "b", connectionId: "relay" }]);
    q.take("join");
    q.take("b");
    q.take("b");
    expect(q.size).toBe(1);
    expect(q.heads(1)[0].nodeId).toBe("a");
    expect(q.describe("join").waiting).toBe(2);
    q.complete("b", 2);
    q.complete("b", 3);
    expect(q.describe("join")).toMatchObject({ waiting: 1, ready: false });
    q.complete("a", 4);
    q.complete("a", 5);
    expect(q.size).toBe(1);
    expect(q.heads(5)[0].nodeId).toBe("join");
    q.take("join");
    expect(q.heads(100_000)).toEqual([]);
  });

  it("orders connection heads by longest remaining path, including in-flight work", () => {
    const ids = ["a", "b", "c", "d"];
    const times: Record<string, number> = { a: 50, b: 10, c: 60, d: 55 };
    const estimate = vi.fn((_connection: string, model: string, _operation: string) => times[model]);
    const q = new WorkflowReadyQueue(project(ids, [["b", "c"], ["b", "d"]], { a: "other" }), ids, 0, estimate);
    expect(estimate).toHaveBeenCalledWith("other", "a", "image.generate");
    expect(q.heads(0)).toEqual([{ nodeId: "b", connectionId: "relay" }, { nodeId: "a", connectionId: "other" }]);
    expect(q.describe("c").critical).toBe(true);
    expect(q.describe("d").critical).toBe(false);
    q.take("b");
    expect(q.etaMs()).toBe(70);
    q.complete("b", 10);
    expect(q.etaMs()).toBe(60);
    expect(q.heads(10)[0].nodeId).toBe("c");
    q.complete("c", 70);
    expect(q.etaMs()).toBe(55);
    expect(estimate).toHaveBeenCalledTimes(4);
  });

  it("uses depth without inventing milliseconds and ages only ready work", () => {
    const ids = ["old", "root", "next", "tail"];
    const q = new WorkflowReadyQueue(project(ids, [["root", "next"], ["next", "tail"]]), ids, 0, () => undefined);
    expect(q.etaMs()).toBeUndefined();
    expect(q.heads(0)[0].nodeId).toBe("root");
    q.complete("root", 15_000);
    expect(q.heads(15_000)[0].nodeId).toBe("old");
    q.setPriority("old", -100);
    q.setPriority("next", 100);
    expect(q.describe("old").priority).toBe(-5);
    expect(q.describe("next").priority).toBe(5);
    expect(q.heads(59_999)[0].nodeId).toBe("next");
    expect(q.heads(60_000)[0].nodeId).toBe("old");
  });

  it("leaves cycles blocked without hiding independent work", () => {
    const ids = ["a", "b", "free"];
    const q = new WorkflowReadyQueue(project(ids, [["a", "b"], ["b", "a"]]), ids, 0, () => 10);
    expect(q.etaMs()).toBeUndefined();
    expect(q.heads(0)[0].nodeId).toBe("free");
    q.complete("free", 10);
    expect(q.size).toBe(0);
  });
});
