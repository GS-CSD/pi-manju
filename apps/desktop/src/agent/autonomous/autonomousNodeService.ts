import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { parseVideoProject, resolveCanvasAgentInputs, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { parseVideoStudioJob, type VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { runAutonomousNodeLoop } from "./autonomousNodeLoop";
import { CONTROLLER_TOKEN_RESERVATION } from "./autonomousNodeController";
import type { AutonomousControllerInput, AutonomousControllerReply, AutonomousNodeRun, AutonomousTool, StartAutonomousNode } from "./autonomousNodeTypes";

const id = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const positive = (max: number) => z.number().int().min(1).max(max);
export const autonomousPolicySchema = z.object({ maxRounds: positive(4), maxToolCalls: positive(4), maxTokens: positive(65536), maxDurationMs: positive(30 * 60000),
  maxCostMicros: positive(1_000_000_000), controllerCallCostMicros: positive(1_000_000_000), generationCostMicros: positive(1_000_000_000) }).strict();
export const autonomousRequestSchema = z.object({ project: z.unknown(), nodeId: id, goal: z.string().trim().min(1).max(2000),
  controller: z.object({ connectionId: id, modelId: z.string().min(1).max(160) }).strict(),
  modelIds: z.array(z.string().min(1).max(160)).min(1).max(8), policy: autonomousPolicySchema, approved: z.literal(true), evaluateImages: z.boolean().optional() }).strict();
const runSchema = z.object({ id, projectId: id, nodeId: id, revisionId: id, status: z.enum(["running", "succeeded", "review_required", "stopped", "paused", "failed"]),
  phase: z.enum(["planning", "executing", "evaluating", "finished"]), goal: z.string().max(2000), createdAt: z.number(), updatedAt: z.number(), sequence: z.number().int().nonnegative(),
  policy: autonomousPolicySchema, ledger: z.object({ rounds: z.number().int().nonnegative(), toolCalls: z.number().int().nonnegative(), reservedTokens: z.number().int().nonnegative(), reportedTokens: z.number().int().nonnegative(), reservedCostMicros: z.number().int().nonnegative() }).strict(),
  costBasis: z.literal("approved_reservation"), history: z.array(z.object({ phase: z.string().max(40), summary: z.string().max(1000), jobId: id.optional() }).strict()).max(32),
  jobs: z.array(z.unknown()).max(4), generationInputs: z.array(z.object({ jobId: id, prompt: z.string().max(4000), modelId: z.string().max(160) }).strict()).max(4),
  message: z.string().max(1000).optional(), pendingEffect: z.enum(["controller", "generation"]).optional(),
}).strict();
export function parseAutonomousRun(value: unknown): AutonomousNodeRun {
  // Older journals may contain retired learning metadata. Discard it while
  // validating the remaining task state strictly; never resume a model call.
  if (value && typeof value === "object" && !Array.isArray(value)) {
    value = Object.fromEntries(Object.entries(value).filter(([key]) =>
      !["genome", "comparisonContext", "learningRecordIds"].includes(key)));
  }
  const parsed = runSchema.parse(value);
  const jobs = parsed.jobs.map(parseVideoStudioJob);
  if (jobs.some(job => job.nodeId !== parsed.nodeId || job.projectId !== parsed.projectId)) throw new Error("Agent 日志任务身份不匹配。");
  return { ...parsed, jobs };
}
export type AutonomousRunStore = { load(): Promise<AutonomousNodeRun[]>; save(runs: AutonomousNodeRun[]): Promise<void> };
export function createAutonomousRunStore(file: string): AutonomousRunStore {
  return {
    async load() {
      try {
        if ((await stat(file)).size > 4 * 1024 * 1024) throw new Error("Agent 日志超过容量。");
        return z.array(z.unknown()).max(32).parse(JSON.parse(await readFile(file, "utf8"))).map(parseAutonomousRun);
      } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    },
    async save(runs) {
      const content = JSON.stringify(runs.map(parseAutonomousRun));
      if (Buffer.byteLength(content) > 4 * 1024 * 1024 || runs.length > 32) throw new Error("Agent 日志容量不足。");
      await mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      await writeFile(temporary, content, { flag: "wx" });
      await rename(temporary, file);
    }
  };
}
export type AutonomousNodeService = ReturnType<typeof createAutonomousNodeService>;
export function createAutonomousNodeService(deps: {
  store: AutonomousRunStore;
  prepare(input: StartAutonomousNode): Promise<{ tools: AutonomousTool[]; controller(input: AutonomousControllerInput, signal: AbortSignal): Promise<AutonomousControllerReply> }>;
  execute(input: StartAutonomousNode, tool: AutonomousTool, prompt: string, signal: AbortSignal): Promise<VideoStudioJob>;
  isProjectBusy(projectId: string): boolean;
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  const runs = new Map<string, AutonomousNodeRun>(); const workers = new Map<string, AbortController>();
  const starting = new Set<string>(); let initialization: Promise<void> | undefined;
  let writes = Promise.resolve(); let storageFailed = false;
  const persist = (run: AutonomousNodeRun) => {
    run.updatedAt = now(); run.sequence++;
    const operation = writes.then(async () => { if (storageFailed) throw new Error("Agent 日志不可用。"); await deps.store.save(structuredClone([...runs.values()])); });
    writes = operation.catch(() => { storageFailed = true; }); return operation;
  };
  const ready = () => initialization ??= (async () => {
    for (const item of await deps.store.load()) {
      const run = parseAutonomousRun(item);
      if (runs.has(run.id)) throw new Error("Agent 日志 ID 重复。");
      runs.set(run.id, run);
    }
    for (const run of runs.values()) {
      if (run.status === "running") {
        run.status = "paused"; run.phase = "finished";
        run.message = "服务重启，未自动恢复调用；保留原任务与预算预留，请人工核对。";
        await persist(run);
      }
    }
  })();
  const unresolved = (run: AutonomousNodeRun) => Boolean(run.pendingEffect) || run.jobs.some(job => !["succeeded", "failed", "cancelled"].includes(job.status));
  const busy = (projectId: string) => storageFailed || starting.has(projectId) || [...runs.values()].some(run => run.projectId === projectId && (workers.has(run.id) || unresolved(run)));
  return {
    ready, isProjectBusy: busy,
    async otherProjectReferences(projectId: string) {
      await ready();
      const references: string[] = [];
      JSON.stringify([...runs.values()].filter(run => run.projectId !== projectId), (_key, value) => { if (typeof value === "string") references.push(value); return value; });
      return references;
    },
    async deleteProjectHistory(projectId: string) {
      await ready(); id.parse(projectId);
      const operation = writes.then(async () => {
        if (busy(projectId)) throw new Error("项目仍有未结束或结果未知的 Agent 任务。");
        await deps.store.save(structuredClone([...runs.values()].filter(run => run.projectId !== projectId)));
        for (const [key, run] of runs) if (run.projectId === projectId) runs.delete(key);
      });
      writes = operation.catch(() => {});
      await operation;
    },
    async start(raw: StartAutonomousNode) {
      await ready();
      const parsed = autonomousRequestSchema.parse(raw); const project: VideoProject = parseVideoProject(parsed.project);
      const input = { ...parsed, project };
      const node = project.graph.nodes.find(item => item.id === input.nodeId);
      if (!node?.providerBinding || node.approval !== "approved") throw new Error("请先绑定并批准该节点。");
      if (input.policy.maxTokens < 2 * CONTROLLER_TOKEN_RESERVATION || input.policy.maxCostMicros < 2 * input.policy.controllerCallCostMicros + input.policy.generationCostMicros)
        throw new Error("预算至少要覆盖一次规划、一次生成和一次评估。");
      if (storageFailed || runs.size >= 32 || workers.size + starting.size >= 4) throw new Error("Agent 服务容量或日志不可用。");
      if (busy(project.id) || deps.isProjectBusy(project.id)) throw new Error("项目已有运行中或结果未知的任务。");
      resolveCanvasAgentInputs(project, node.id);
      starting.add(project.id);
      try {
        const prepared = await deps.prepare(input);
        if (!prepared.tools.length) throw new Error("没有可用的已批准工具。");
        if (storageFailed || runs.size >= 32) throw new Error("Agent 服务容量或日志不可用。");
        const run: AutonomousNodeRun = { id: `auto_${randomUUID()}`, projectId: project.id, nodeId: node.id, revisionId: project.headRevision,
          status: "running", phase: "planning", goal: input.goal, createdAt: now(), updatedAt: now(), sequence: 0,
          policy: input.policy, ledger: { rounds: 0, toolCalls: 0, reservedTokens: 0, reportedTokens: 0, reservedCostMicros: 0 },
          costBasis: "approved_reservation", history: [], jobs: [], generationInputs: [] };
        runs.set(run.id, run); const stop = new AbortController(); workers.set(run.id, stop);
        try {
          await persist(run);
        } catch (error) { run.status = "paused"; run.phase = "finished"; workers.delete(run.id); throw error; }
        const timer = setTimeout(() => stop.abort(), run.policy.maxDurationMs);
        const initial = structuredClone(run);
        void runAutonomousNodeLoop(run, { tools: prepared.tools, controller: prepared.controller, signal: stop.signal, now,
          controllerTokenReservation: CONTROLLER_TOKEN_RESERVATION, evaluationHasMediaEvidence: false,
          persist: () => persist(run), execute: (decision, signal) => deps.execute(input, prepared.tools.find(tool => tool.id === decision.toolId)!, decision.prompt, signal)
        }).catch(() => { run.status = "paused"; run.message = "Agent 日志写入失败；禁止重复提交。"; storageFailed = true; })
          .finally(() => { clearTimeout(timer); workers.delete(run.id); });
        return initial;
      } finally { starting.delete(project.id); }
    },
    async get(runId: string) { await ready(); const run = runs.get(id.parse(runId)); return run ? structuredClone(run) : undefined; },
    async list(projectId: string) { await ready(); return structuredClone([...runs.values()].filter(run => run.projectId === id.parse(projectId))); },
    async stop(runId: string) {
      await ready(); const run = runs.get(id.parse(runId)); if (!run) throw new Error("Agent 运行不存在。");
      workers.get(runId)?.abort();
      // Keep running until the in-flight call settles; do not claim remote cancellation.
      run.message = "已请求停止后续调用，等待当前调用确认。"; await persist(run); return structuredClone(run);
    },
    async observeJob(job: VideoStudioJob) {
      const run = [...runs.values()].find(item => workers.has(item.id) && item.projectId === job.projectId && item.nodeId === job.nodeId && item.phase === "executing");
      if (!run) return;
      const index = run.jobs.findIndex(item => item.id === job.id);
      if (index < 0) run.jobs.push(structuredClone(job)); else run.jobs[index] = structuredClone(job);
      await persist(run);
    }
  };
}
