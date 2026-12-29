import type { CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

type Outcome = "success" | "failed" | "cancelled";
type Sample = {
  at: number; nodeId: string; connectionId: string;
  kind: Outcome | "dispatch" | "retry" | "rateLimited";
  duration?: number;
};
type NodeState = {
  runId: string; connectionId: string; readyAt?: number; dispatchedAt?: number;
  finished?: boolean; lastLimit?: string;
};
type Project = {
  nodes: Map<string, NodeState>; events: Map<number, Sample>;
  droppedAt?: number;
};
const MAX_PROJECTS = 64, MAX_NODES = 4096, MAX_EVENTS = 16384;
const HOUR = 3600000;

function distribution(values: number[]): { n: number; p50?: number; p95?: number } {
  const n = values.length;
  if (!n) return { n };
  values.sort((a, b) => a - b);
  return { n, p50: values[Math.ceil(n * .5) - 1], p95: values[Math.ceil(n * .95) - 1] };
}

function jobFor(run: CanvasWorkflowRun, nodeId: string) {
  return Object.hasOwn(run.jobs, nodeId) ? run.jobs[nodeId] : undefined;
}

export class WorkflowMetrics {
  private readonly startedAt: number;
  private readonly projects = new Map<string, Project>();
  private readonly bindings = new WeakMap<CanvasWorkflowRun, Map<string,string>>();
  private sequence = 0;
  private evictedAt = -Infinity;

  constructor(startedAt: number) { this.startedAt = startedAt; }

  private state(run: CanvasWorkflowRun, nodeId: string, now: number) {
    const { projectId, id: runId } = run;
    let project = this.projects.get(projectId);
    if (!project) {
      if (this.projects.size >= MAX_PROJECTS) {
        this.projects.delete(this.projects.keys().next().value!);
        this.evictedAt = now;
      }
      project = { nodes: new Map(), events: new Map() };
    }
    this.projects.delete(projectId);
    this.projects.set(projectId, project);
    const key = JSON.stringify([runId, nodeId]);
    const { nodes } = project;
    let node = nodes.get(key);
    if (!node) {
      if (nodes.size >= MAX_NODES) {
        nodes.delete(nodes.keys().next().value!);
        project.droppedAt = now;
      }
      let bindings = this.bindings.get(run);
      if (!bindings) {
        bindings = new Map(run.project.graph.nodes.map(n => [n.id, n.providerBinding?.connectionId ?? '']));
        this.bindings.set(run, bindings);
      }
      const connectionId = jobFor(run,nodeId)?.connectionId ?? bindings.get(nodeId) ?? '';
      node = { runId, connectionId };
    }
    nodes.delete(key);
    nodes.set(key, node);
    return { project, node };
  }

  private record(project: Project, sample: Sample) {
    const { events } = project;
    while (events.size) {
      const [key, first] = events.entries().next().value!;
      if (events.size < MAX_EVENTS && first.at >= sample.at - HOUR) break;
      events.delete(key);
      project.droppedAt = Math.max(project.droppedAt ?? -Infinity, first.at);
    }
    events.set(++this.sequence, sample);
  }

  ready(run: CanvasWorkflowRun, nodeId: string, now: number): void {
    const { node } = this.state(run, nodeId, now);
    if (!node.finished && node.dispatchedAt === undefined) node.readyAt ??= now;
  }

  dispatch(run: CanvasWorkflowRun, nodeId: string, now: number): void {
    const { project, node } = this.state(run, nodeId, now);
    if (node.finished || node.dispatchedAt !== undefined) return;
    node.dispatchedAt = now;
    const sample: Sample = { nodeId, connectionId: node.connectionId, at: now, kind: "dispatch" };
    if (node.readyAt !== undefined && node.readyAt <= now) sample.duration = now - node.readyAt;
    this.record(project, sample);
  }

  retry(run: CanvasWorkflowRun, nodeId: string, now: number): void {
    const { project, node } = this.state(run, nodeId, now);
    if (!node.finished) this.record(project, { nodeId, connectionId: node.connectionId, at: now, kind: "retry" });
  }

  observe(run: CanvasWorkflowRun, job: VideoStudioJob, now: number): void {
    if (job.projectId !== run.projectId) return;
    const { nodeId, connectionId, diagnostics } = job;
    const { project, node } = this.state(run, nodeId, now);
    if (node.finished) return;
    node.connectionId = connectionId;
    if (job.status !== "retrying" && job.status !== "failed" && job.pauseReason !== "poll_unconfirmed") {
      delete node.lastLimit;
      return;
    }
    if (diagnostics?.httpStatus !== 429 &&
        !(diagnostics?.httpStatus == null && job.error?.message.includes("HTTP 429."))) return;
    // Poll snapshots can update timestamps and attempts without a new submission.
    const limit = JSON.stringify([job.id, job.retryCount]);
    if (node.lastLimit === limit) return;
    node.lastLimit = limit;
    this.record(project, { nodeId, connectionId, at: now, kind: "rateLimited" });
  }

  finish(run: CanvasWorkflowRun, nodeId: string, now: number): void {
    const job = jobFor(run, nodeId);
    if (!job) return;
    const status = job.status;
    if (status !== "succeeded" && status !== "failed" && status !== "cancelled") return;
    const { project, node } = this.state(run, nodeId, now);
    if (node.finished) return;
    node.finished = true;
    const sample: Sample = { nodeId, connectionId: job.connectionId, at: now,
      kind: status === "succeeded" ? "success" : status };
    if (node.dispatchedAt !== undefined && node.dispatchedAt <= now) sample.duration = now - node.dispatchedAt;
    this.record(project, sample);
  }

  release(runId: string): void {
    // Keep terminal deduplication markers and unresolved receipts for late reconciliation.
    for (const { nodes } of this.projects.values()) {
      for (const node of nodes.values()) {
        if (node.runId !== runId || !node.finished) continue;
        delete node.readyAt;
        delete node.dispatchedAt;
        delete node.lastLimit;
      }
    }
  }

  removeProject(projectId: string): void { this.projects.delete(projectId); }

  report(projectId: string, minutes: number, connectionId: string | undefined, now: number) {
    if (![1, 5, 15, 60].includes(minutes)) throw new RangeError("Invalid workflow metrics window");
    const from = now - minutes * 60000;
    const project = this.projects.get(projectId);
    const totals = { success: 0, failed: 0, cancelled: 0, attempts: 0, retries: 0, rateLimited: 0 };
    const connections = new Set<string>();
    const queue: number[] = [], execution: number[] = [];
    const issues: Array<{ nodeId: string; reason: string; at: number; connectionId: string }> = [];
    for (const event of project?.events.values() ?? []) {
      const { at, kind, duration, nodeId } = event;
      if (at < from || at > now) continue;
      if (event.connectionId) connections.add(event.connectionId);
      if (connectionId !== undefined && event.connectionId !== connectionId) continue;
      if (kind === "dispatch" || kind === "retry") {
        totals.attempts++;
        if (kind === "retry") totals.retries++;
        if (duration !== undefined) queue.push(duration);
      } else {
        totals[kind]++;
        if (duration !== undefined) execution.push(duration);
        if (kind !== "success") issues.push({ nodeId, reason: kind === "rateLimited" ? "HTTP 429" : kind,
          at, connectionId: event.connectionId });
      }
    }
    return { startedAt: this.startedAt, truncated: Math.max(project?.droppedAt ?? -Infinity, this.evictedAt) >= from,
      ...totals, perMinute: (totals.success + totals.failed + totals.cancelled) / minutes,
      queueMs: distribution(queue), executionMs: distribution(execution),
      connections: [...connections].sort(), issues: issues.slice(-50).reverse() };
  }
}
