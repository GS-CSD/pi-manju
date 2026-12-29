import { workflowWaits, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

type Entry = {
  id: string;
  connectionId: string;
  order: number;
  children: Entry[];
  waiting: number;
  priority: number;
  readyAt?: number;
  duration?: number;
  pathMs: number;
  depth: number;
  critical: boolean;
};

const AGE_STEP_MS = 10_000;
const MAX_WAIT_MS = 60_000;

export class WorkflowReadyQueue {
  private readonly pending = new Map<string, Entry>();
  private readonly buckets = new Map<string, Set<Entry>>();
  private readonly paths: Entry[];
  private unknown = 0;
  private count = 0;

  constructor(project: VideoProject, approvedIds: string[], now: number,
    estimate: (connection: string, model: string, operation: string) => number | undefined,
    private readonly onReady?: (id: string) => void) {
    const nodes = new Map(project.graph.nodes.map(node => [node.id, node]));
    const waits = workflowWaits(project, approvedIds.filter(id => nodes.has(id)));
    for (const [id, parents] of waits) {
      const node = nodes.get(id)!;
      const binding = node.providerBinding;
      const connectionId = binding?.connectionId ?? "";
      const ms = estimate(connectionId, binding?.modelId ?? "", binding?.operationId ?? node.capabilityId);
      const duration = ms !== undefined && Number.isFinite(ms) && ms > 0 ? ms : undefined;
      if (duration === undefined) this.unknown++;
      this.pending.set(id, { id, connectionId, order: this.pending.size, children: [], waiting: parents.size,
        priority: 0, duration, pathMs: duration ?? 0, depth: 1, critical: false });
    }

    // Use scratch indegrees: only complete() consumes live dependencies.
    const degree = new Map<Entry, number>();
    const topo: Entry[] = [];
    for (const entry of this.pending.values()) {
      for (const parent of waits.get(entry.id)!) this.pending.get(parent)!.children.push(entry);
      degree.set(entry, entry.waiting);
      if (!entry.waiting) {
        topo.push(entry);
        this.enqueue(entry, now);
      }
    }
    for (const entry of topo) {
      for (const child of entry.children) {
        const left = degree.get(child)! - 1;
        degree.set(child, left);
        if (!left) topo.push(child);
      }
    }
    // Cyclic components stay blocked; never report an ETA for an incomplete DAG.
    if (topo.length !== this.pending.size) this.unknown++;
    let longest = 0;
    for (let i = topo.length - 1; i >= 0; i--) {
      const entry = topo[i];
      for (const child of entry.children) {
        entry.depth = Math.max(entry.depth, 1 + child.depth);
        entry.pathMs = Math.max(entry.pathMs, (entry.duration ?? 0) + child.pathMs);
      }
      longest = Math.max(longest, this.rank(entry));
    }
    for (const entry of topo) {
      if (this.rank(entry) === longest) entry.critical = true;
      if (!entry.critical) continue;
      for (const child of entry.children) {
        if (this.rank(entry) === (this.unknown ? 1 : entry.duration!) + this.rank(child)) child.critical = true;
      }
    }
    this.paths = topo.sort((a, b) => a.pathMs - b.pathMs);
  }

  private rank(entry: Entry): number {
    return this.unknown ? entry.depth : entry.pathMs;
  }

  private enqueue(entry: Entry, now: number): void {
    entry.readyAt = now;
    this.onReady?.(entry.id);
    let bucket = this.buckets.get(entry.connectionId);
    if (!bucket) this.buckets.set(entry.connectionId, bucket = new Set());
    bucket.add(entry);
    this.count++;
  }

  complete(id: string, now: number): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.take(id);
    this.pending.delete(id);
    if (entry.duration === undefined) this.unknown--;
    for (const child of entry.children) {
      if (this.pending.has(child.id) && --child.waiting === 0) this.enqueue(child, now);
    }
  }

  setPriority(id: string, value: number): void {
    const entry = this.pending.get(id);
    if (entry && Number.isFinite(value)) entry.priority = Math.max(-5, Math.min(5, Math.round(value)));
  }

  get size(): number { return this.count; }

  heads(now: number): Array<{ nodeId: string; connectionId: string }> {
    const score = (entry: Entry) => entry.priority + Math.floor((now - entry.readyAt!) / AGE_STEP_MS);
    const compare = (a: Entry, b: Entry) => {
      const oldest = Math.min(a.readyAt!, b.readyAt!);
      if (now - oldest >= MAX_WAIT_MS) return a.readyAt! - b.readyAt! || a.order - b.order;
      return score(b) - score(a) || this.rank(b) - this.rank(a) || a.order - b.order;
    };
    const heads: Entry[] = [];
    for (const bucket of this.buckets.values()) {
      let best: Entry | undefined;
      for (const entry of bucket) if (!best || compare(entry, best) < 0) best = entry;
      if (best) heads.push(best);
    }
    return heads.sort(compare).map(({ id, connectionId }) => ({ nodeId: id, connectionId }));
  }

  take(id: string): void {
    const entry = this.pending.get(id);
    if (entry?.readyAt === undefined) return;
    const bucket = this.buckets.get(entry.connectionId)!;
    bucket.delete(entry);
    if (!bucket.size) this.buckets.delete(entry.connectionId);
    entry.readyAt = undefined;
    this.count--;
  }

  describe(id: string): { priority: number; critical: boolean; waiting: number; ready: boolean } {
    const entry = this.pending.get(id);
    return { priority: entry?.priority ?? 0, critical: entry?.critical ?? false,
      waiting: entry?.waiting ?? 0, ready: entry?.readyAt !== undefined };
  }

  etaMs(): number | undefined {
    if (this.unknown) return undefined;
    // Taken work remains on the path until completion. Discard each stale maximum once.
    while (this.paths.length && !this.pending.has(this.paths[this.paths.length - 1].id)) this.paths.pop();
    return this.paths[this.paths.length - 1]?.pathMs;
  }
}
