import { randomUUID } from "node:crypto";
import { mkdir, open, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { parseVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

export type CanvasWorkflowStore = { load(): Promise<CanvasWorkflowRun[]>; save(runs: CanvasWorkflowRun[], options?: { immutableSnapshots: true }): Promise<void> };
const LIMIT = 32 * 1024 * 1024;
const recordSchema = z.object({
  id: z.string().min(1), projectId: z.string().min(1), baseRevision: z.string().min(1),
  sequence: z.number().int().nonnegative().optional(),
  activeNodeIds: z.array(z.string()).max(64).optional(),
  scheduling: z.object({ maxActiveNodes: z.number().int().min(1).max(4), maxPerWorkflow: z.number().int().min(1).max(4), maxPerConnection: z.number().int().min(1).max(4) }).strict().optional(),
  status: z.enum(["queued", "running", "stopping", "stopped", "succeeded", "failed", "paused"]),
  plan: z.object({ executeNodeIds: z.array(z.string()), reusedNodeIds: z.array(z.string()), blockers: z.array(z.string()) }).strict(),
  project: z.unknown(), jobs: z.record(z.unknown()), activeNodeId: z.string().optional(), error: z.string().optional(), completedNodeIds: z.array(z.string())
}).strict();

export function parseStoredWorkflows(input: unknown): CanvasWorkflowRun[] {
  const envelope = z.object({ version: z.literal(1), runs: z.array(recordSchema).max(16) }).strict().parse(input);
  const ids = new Set<string>();
  return envelope.runs.map(value => {
    if (ids.has(value.id)) throw new Error("流程存档包含重复记录。"); ids.add(value.id);
    const project = parseVideoProject(value.project);
    const execution = new Set(value.plan.executeNodeIds);
    const nodes = new Set(project.graph.nodes.map(node=>node.id));
    if (value.activeNodeIds && (new Set(value.activeNodeIds).size !== value.activeNodeIds.length
      || value.activeNodeIds.some(id => !execution.has(id)) || value.activeNodeId !== value.activeNodeIds[0])) throw new Error("并行流程活动节点不匹配。");
    if (project.id !== value.projectId || execution.size !== value.plan.executeNodeIds.length
      || value.plan.executeNodeIds.some(id => !nodes.has(id)) || value.plan.reusedNodeIds.some(id=>!nodes.has(id))
      || new Set(value.completedNodeIds).size !== value.completedNodeIds.length
      || value.completedNodeIds.some(id => !execution.has(id)) || (value.activeNodeId && !execution.has(value.activeNodeId))) throw new Error("流程存档与项目节点不匹配。");
    const jobs = Object.fromEntries(Object.entries(value.jobs).map(([nodeId, raw]) => {
      const job = parseVideoStudioJob(raw);
      if (!execution.has(nodeId) || job.nodeId !== nodeId || job.projectId !== project.id) throw new Error("流程任务归属校验失败。");
      return [nodeId, job];
    }));
    if (value.completedNodeIds.some(id => jobs[id]?.status !== "succeeded")) throw new Error("已完成节点缺少成功任务记录。");
    return { ...value, project, jobs } as CanvasWorkflowRun;
  });
}

/** A single host-owned journal. Rename replaces the snapshot without a missing-file window. */
export function createJsonCanvasWorkflowStore(filePath: string): CanvasWorkflowStore {
  let writes = Promise.resolve();
  // Only opt-in, detached snapshots can be reused by identity. Direct callers
  // may edit a record in place between saves, even without changing sequence.
  const validated = new WeakMap<CanvasWorkflowRun, string>();
  function serialize(runs: CanvasWorkflowRun[], immutable: boolean) {
    if (!immutable) return JSON.stringify({ version: 1, runs: parseStoredWorkflows({ version: 1, runs }) });
    if (runs.length > 16) throw new Error("流程记录容量已满。");
    const ids = new Set<string>();
    const rows = runs.map(run => {
      if (ids.has(run.id)) throw new Error("流程存档包含重复记录。");
      ids.add(run.id);
      let row = validated.get(run);
      if (row === undefined) {
        row = JSON.stringify(parseStoredWorkflows({ version: 1, runs: [run] })[0]);
        validated.set(run, row);
      }
      return row;
    });
    return '{"version":1,"runs":[' + rows.join(",") + "]}";
  }
  return {
    async load() {
      await writes;
      let file;
      try { file = await open(filePath, "r"); }
      catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
      try {
        if ((await file.stat()).size > LIMIT) throw new Error("流程存档超过 32 MB，请先归档旧项目。");
        const raw = await file.readFile("utf8");
        if (Buffer.byteLength(raw) > LIMIT) throw new Error("流程存档超过大小限制。");
        return parseStoredWorkflows(JSON.parse(raw));
      } finally { await file.close(); }
    },
    save(runs, options) {
      const snapshot = serialize(runs, !!options?.immutableSnapshots);
      if (Buffer.byteLength(snapshot) > LIMIT) return Promise.reject(new Error("流程存档超过 32 MB，已停止后续调度。"));
      const write = writes.then(async () => {
        await mkdir(path.dirname(filePath), { recursive: true });
        const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
        try {
          const file = await open(temporary, "wx", 0o600);
          try { await file.writeFile(snapshot, "utf8"); await file.sync(); } finally { await file.close(); }
          await rename(temporary, filePath);
        } finally { await rm(temporary, { force: true }); }
      });
      writes = write.catch(() => {});
      return write;
    }
  };
}
