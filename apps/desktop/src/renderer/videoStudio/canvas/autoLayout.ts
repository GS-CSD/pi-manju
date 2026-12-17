import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";

type Graph = VideoProject["graph"];
export type LayoutPosition = { id: string; position: { x: number; y: number } };
export type NodeSize = { width?: number; height?: number };

/** Stable left-to-right layering. Collapse cycles before ranking; never change graph semantics. */
export function arrangeCanvasNodes(graph: Graph, measured: ReadonlyMap<string, NodeSize> = new Map()): LayoutPosition[] {
  const ids = graph.nodes.map(node => node.id), order = new Map(ids.map((id, index) => [id, index]));
  const forward = new Map(ids.map(id => [id, new Set<string>()])), backward = new Map(ids.map(id => [id, new Set<string>()]));
  for (const edge of graph.edges) if (forward.has(edge.sourceNodeId) && forward.has(edge.targetNodeId)) {
    forward.get(edge.sourceNodeId)!.add(edge.targetNodeId); backward.get(edge.targetNodeId)!.add(edge.sourceNodeId);
  }
  const visited = new Set<string>(), finished: string[] = [];
  for (const root of ids) {
    const stack: Array<[string, boolean]> = [[root, false]];
    while (stack.length) {
      const [id, exit] = stack.pop()!;
      if (exit) { finished.push(id); continue; }
      if (visited.has(id)) continue;
      visited.add(id); stack.push([id, true]);
      for (const next of forward.get(id)!) if (!visited.has(next)) stack.push([next, false]);
    }
  }
  const component = new Map<string, number>(); let count = 0;
  for (const root of finished.reverse()) {
    if (component.has(root)) continue;
    const stack = [root]; component.set(root, count);
    while (stack.length) for (const next of backward.get(stack.pop()!)!) if (!component.has(next)) { component.set(next, count); stack.push(next); }
    count++;
  }
  const successors = Array.from({ length: count }, () => new Set<number>()), indegree = Array(count).fill(0), rank = Array(count).fill(0);
  for (const id of ids) for (const next of forward.get(id)!) {
    const a = component.get(id)!, b = component.get(next)!;
    if (a !== b && !successors[a].has(b)) { successors[a].add(b); indegree[b]++; }
  }
  const queue = indegree.flatMap((value, index) => value === 0 ? [index] : []);
  for (let i = 0; i < queue.length; i++) for (const next of successors[queue[i]]) {
    rank[next] = Math.max(rank[next], rank[queue[i]] + 1);
    if (--indegree[next] === 0) queue.push(next);
  }
  const boards = new Set(graph.nodes.filter(node=>node.capabilityId==='storyboard.plan').map(node=>node.id));
  const size = (id: string) => {
    const value = measured.get(id);
    return { width: boards.has(id) ? 740 : value?.width && Number.isFinite(value.width) && value.width > 0 ? value.width : 400,
      height: value?.height && Number.isFinite(value.height) && value.height > 0 ? value.height : 520 };
  };
  const isolated = ids.filter(id => !forward.get(id)!.size && !backward.get(id)!.size);
  const layers = new Map<number, string[]>();
  for (const id of ids) if (forward.get(id)!.size || backward.get(id)!.size) {
    const level = rank[component.get(id)!]; layers.set(level, [...(layers.get(level) ?? []), id]);
  }
  const positions = new Map<string, { x: number; y: number }>(); let x = 80, bottom = 80;
  for (const [, layer] of [...layers.entries()].sort(([a], [b]) => a - b)) {
    layer.sort((a, b) => order.get(a)! - order.get(b)!); let y = 80, width = 0;
    for (const id of layer) { const box = size(id); positions.set(id, { x, y }); y += box.height + 64; width = Math.max(width, box.width); }
    bottom = Math.max(bottom, y); x += width + 120;
  }
  const columns = Math.min(4, Math.ceil(Math.sqrt(isolated.length)));
  const widths = Array(columns).fill(0);
  isolated.forEach((id, i) => { widths[i % columns] = Math.max(widths[i % columns], size(id).width); });
  let y = layers.size ? bottom + 80 : 80;
  for (let i = 0; i < isolated.length; i += columns) {
    let rowHeight = 0; x = 80;
    for (let j = 0; j < columns && i + j < isolated.length; j++) {
      const id = isolated[i + j]; positions.set(id, { x, y }); rowHeight = Math.max(rowHeight, size(id).height); x += widths[j] + 120;
    }
    y += rowHeight + 64;
  }
  return ids.map(id => ({ id, position: positions.get(id)! }));
}

export function positionsMatch(nodes: Graph["nodes"], positions: LayoutPosition[]): boolean {
  const byId = new Map(positions.map(item => [item.id, item.position]));
  return nodes.length === byId.size && nodes.every(node => {
    const position = byId.get(node.id); return position?.x === node.position.x && position.y === node.position.y;
  });
}
