import { describe, expect, it } from "vitest";
import { arrangeCanvasNodes, positionsMatch } from "../videoStudio/canvas/autoLayout";
import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
function graph(ids: string[], links: Array<[string, string]> = []): VideoProject["graph"] {
  return { nodes: ids.map(id => ({ id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, params: {}, inputs: {}, approval: "required", status: "draft", outputAssetIds: [] })),
    edges: links.map(([sourceNodeId, targetNodeId], i) => ({ id: `e${i}`, sourceNodeId, targetNodeId, sourcePortId: "image", targetPortId: "reference" })), viewport: { x: 0, y: 0, zoom: 1 } };
}
describe("canvas auto layout", () => {
  it("layers branching and merging graphs without mutating content or edges", () => {
    const input = graph(["a", "b", "c", "d"], [["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]]); const original = structuredClone(input);
    const result = arrangeCanvasNodes(input), positions = Object.fromEntries(result.map(n => [n.id, n.position]));
    expect(positions.a.x).toBeLessThan(positions.b.x); expect(positions.b.x).toBe(positions.c.x); expect(positions.b.x).toBeLessThan(positions.d.x);
    expect(positions.b.y).not.toBe(positions.c.y); expect(input).toEqual(original);
    input.nodes.forEach(node => { node.position = positions[node.id]; }); expect(arrangeCanvasNodes(input)).toEqual(result);
  });
  it("respects measured large cards and grids isolated nodes below connected ones", () => {
    const input = graph(["a", "b", "c", "u", "v"], [["a", "b"], ["a", "c"]]);
    const sizes = new Map(input.nodes.map(node => [node.id, { width: node.id === "a" ? 900 : 320, height: node.id === "b" ? 1000 : 200 }]));
    const result = arrangeCanvasNodes(input, sizes);
    for (let i = 0; i < result.length; i++) for (let j = i + 1; j < result.length; j++) {
      const a = result[i], b = result[j], sa = sizes.get(a.id)!, sb = sizes.get(b.id)!;
      expect(a.position.x + sa.width <= b.position.x || b.position.x + sb.width <= a.position.x || a.position.y + sa.height <= b.position.y || b.position.y + sb.height <= a.position.y).toBe(true);
    }
    expect(result.find(n => n.id === "u")!.position.y).toBeGreaterThan(result.find(n => n.id === "c")!.position.y);
  });
  it("collapses cycles, tolerates dangling/duplicate edges and still ranks descendants", () => {
    const result = arrangeCanvasNodes(graph(["a", "b", "c"], [["a", "b"], ["b", "a"], ["b", "c"], ["a", "b"], ["missing", "c"]]));
    expect(result[0].position.x).toBe(result[1].position.x); expect(result[2].position.x).toBeGreaterThan(result[1].position.x);
    expect(result[0].position.y).not.toBe(result[1].position.y);
  });
  it("handles empty graphs, disconnected grids, invalid measurements and long chains", () => {
    expect(arrangeCanvasNodes(graph([]))).toEqual([]);
    const isolated = graph(["a", "b", "c", "d"]); const grid = arrangeCanvasNodes(isolated, new Map([["a", { width: NaN, height: -1 }]]));
    expect(new Set(grid.map(n => n.position.x)).size).toBe(2); expect(new Set(grid.map(n => n.position.y)).size).toBe(2);
    expect(positionsMatch(isolated.nodes, grid)).toBe(false);
    const ids = Array.from({ length: 3000 }, (_, i) => `n${i}`);
    expect(arrangeCanvasNodes(graph(ids, ids.slice(1).map((id, i) => [ids[i], id])))).toHaveLength(3000);
  });
});
