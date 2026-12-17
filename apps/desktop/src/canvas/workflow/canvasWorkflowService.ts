import { randomUUID } from "node:crypto";
import { readTimedShot, applyCanvasJobResult, canvasWorkflowActiveNodeIds, DEFAULT_CANVAS_WORKFLOW_SCHEDULING, isCanvasWorkflowActive, parseVideoProject, planCanvasWorkflow, resolveCanvasAgentInputs,
  type CanvasWorkflowEvent, type CanvasWorkflowRun, type CanvasWorkflowScheduling, type StartCanvasWorkflowInput, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { CanvasWorkflowStore } from "./canvasWorkflowStore";

type Execution = {
  submitNode(project: VideoProject, nodeId: string): Promise<VideoStudioJob>;
  pollJob(id: string): Promise<VideoStudioJob>;
  resumeNode(id: string, project: VideoProject, nodeId: string): Promise<VideoStudioJob>;
};
export type CanvasWorkflowService = {
  startWorkflow(input: StartCanvasWorkflowInput): Promise<CanvasWorkflowRun>;
  getWorkflow(id: string): Promise<CanvasWorkflowRun | undefined>;
  stopWorkflow(id: string): Promise<CanvasWorkflowRun>;
  isProjectActive(projectId: string): boolean;
  hasUnresolvedProject(projectId: string): boolean;
  ready(): Promise<void>;
  deleteProjectHistory(projectId: string): Promise<void>;
  otherProjectReferences(projectId: string): Promise<string[]>;
  observeJob(job: VideoStudioJob): Promise<void>;
  subscribeWorkflow(listener: (event: CanvasWorkflowEvent) => void): () => void;
};

export function createCanvasWorkflowService(dependencies: {
  execution: Execution;
  validateNode(project: VideoProject, nodeId: string): Promise<void>;
  nowMs?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  maxDurationMs?: number;
  store?: CanvasWorkflowStore;
  loadJob?: (id: string) => Promise<VideoStudioJob | undefined>;
  scheduling?: Partial<CanvasWorkflowScheduling>;
  onSettled?(run: CanvasWorkflowRun): Promise<void>;
}): CanvasWorkflowService {
  const scheduling = { ...DEFAULT_CANVAS_WORKFLOW_SCHEDULING, ...dependencies.scheduling };
  if (Object.values(scheduling).some(value => !Number.isInteger(value) || value < 1 || value > 4)) throw new Error("调度并发上限必须是 1–4 的整数。");
  const runs = new Map<string, CanvasWorkflowRun>();
  const projects = new Set<string>();
  const stops = new Map<string, AbortController>();
  const listeners = new Set<(event: CanvasWorkflowEvent) => void>();
  let initialization: Promise<void> | undefined;
  let writes = Promise.resolve();
  let storageFailed = false;
  const taskFor = (run: CanvasWorkflowRun, nodeId: string) => Object.hasOwn(run.jobs, nodeId) ? run.jobs[nodeId] : undefined;
  const terminalJob = (job: VideoStudioJob) => ["succeeded", "failed", "cancelled"].includes(job.status);
  const unresolved = (run: CanvasWorkflowRun) => Object.values(run.jobs).some(job => !terminalJob(job))
    || canvasWorkflowActiveNodeIds(run).some(id => !run.completedNodeIds.includes(id) && !taskFor(run, id));
  function setActive(run: CanvasWorkflowRun, ids: string[]) {
    run.activeNodeIds = ids;
    if (ids.length) run.activeNodeId = ids[0]; else delete run.activeNodeId;
  }
  const changes = new Set<() => void>();
  const wake = () => { for (const finish of [...changes]) finish(); };
  const waitForChange = (signal: AbortSignal) => new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); changes.delete(finish); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, 250);
    changes.add(finish); signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish();
  });
  function available(run: CanvasWorkflowRun, nodeId: string) {
    const connection = run.project.graph.nodes.find(node => node.id === nodeId)!.providerBinding!.connectionId;
    let total = 0, local = 0, sameConnection = 0;
    for (const record of runs.values()) {
      const occupied = new Set([...canvasWorkflowActiveNodeIds(record), ...Object.keys(record.jobs)]);
      for (const id of occupied) {
        const job = taskFor(record, id);
        if (job && terminalJob(job)) continue;
        total++; if (record.id === run.id) local++;
        if (record.project.graph.nodes.find(node => node.id === id)?.providerBinding?.connectionId === connection) sameConnection++;
      }
    }
    return total < scheduling.maxActiveNodes && local < scheduling.maxPerWorkflow && sameConnection < scheduling.maxPerConnection;
  }
  function persist() {
    const pending = writes.then(async () => {
      const snapshot = structuredClone([...runs.values()]);
      if (storageFailed) throw new Error("流程存档写入失败，已停止后续调度；请检查存储后重启服务。");
      try { await dependencies.store?.save(snapshot); }
      catch { storageFailed = true; for (const stop of stops.values()) stop.abort(); throw new Error("流程存档写入失败，已停止后续调度；请检查存储后重启服务。"); }
    });
    writes = pending.catch(() => {});
    return pending;
  }
  async function publish(run: CanvasWorkflowRun) {
    run.sequence = (run.sequence ?? 0) + 1;
    const event: CanvasWorkflowEvent = { type: "studio.workflow.changed", runId: run.id, projectId: run.projectId, sequence: run.sequence };
    await persist();
    if (["succeeded", "failed", "paused", "stopped"].includes(run.status)) await dependencies.onSettled?.(structuredClone(run));
    // Observers cannot block execution or receive provider credentials / request bodies.
    for (const listener of listeners) { try { listener({ ...event }); } catch { /* isolated observer */ } }
  }
  async function reconcile(run: CanvasWorkflowRun) {
    let changed = false;
    for (const [nodeId, previous] of Object.entries(run.jobs)) {
      const latest = dependencies.loadJob ? await dependencies.loadJob(previous.id) : previous;
      if (!latest) continue; // Missing task records are not evidence that the provider never received it.
      if (run.jobs[nodeId] !== previous) continue; // An observer delivered a newer result while disk lookup was pending.
      if (latest.id !== previous.id || latest.nodeId !== nodeId || latest.projectId !== run.projectId) throw new Error("恢复任务归属校验失败，禁止重新提交。");
      if (terminalJob(previous) && !terminalJob(latest)) continue;
      if (JSON.stringify(previous) !== JSON.stringify(latest)) { run.jobs[nodeId] = structuredClone(latest); changed = true; }
      const before = JSON.stringify(run.project);
      run.project = applyCanvasJobResult(run.project, nodeId, latest);
      if (!terminalJob(latest) && !latest.remoteTaskId) run.project.graph.nodes.find(node => node.id === nodeId)!.status = "paused";
      changed ||= before !== JSON.stringify(run.project);
      if (latest.status === "succeeded" && !run.completedNodeIds.includes(nodeId)) { run.completedNodeIds.push(nodeId); changed = true; }
    }
    for (const id of canvasWorkflowActiveNodeIds(run)) {
      if (!taskFor(run, id)) {
        const node = run.project.graph.nodes.find(node => node.id === id)!;
        if (node.status !== "paused") { node.status = "paused"; changed = true; }
      }
    }
    const remaining = canvasWorkflowActiveNodeIds(run).filter(id => !taskFor(run, id) || !terminalJob(taskFor(run, id)!));
    if (remaining.length !== canvasWorkflowActiveNodeIds(run).length) { setActive(run, remaining); changed = true; }
    if (run.plan.executeNodeIds.every(id => run.completedNodeIds.includes(id)) && run.status !== "succeeded") {
      run.status = "succeeded"; setActive(run, []); delete run.error; changed = true;
    }
    return changed;
  }
  const ready = () => initialization ??= (async () => {
    const stored = await dependencies.store?.load() ?? [];
    for (const run of stored) {
      if (isCanvasWorkflowActive(run)) {
        run.status = "paused";
        run.error = "服务已重启，已恢复流程记录并暂停后续调度。已有任务只查询原任务；继续生成需重新审阅批准。";
      }
      await reconcile(run);
      run.sequence = (run.sequence ?? 0) + 1;
    }
    for (const run of stored) runs.set(run.id, run);
    if (stored.length) await persist();
  })();
  const now = dependencies.nowMs ?? Date.now;
  const wait = dependencies.wait ?? ((ms, signal) => new Promise<void>(resolve => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener("abort", finish); resolve(); };
    const timer = setTimeout(finish, ms);
    if (signal.aborted) finish(); else signal.addEventListener("abort", finish, { once: true });
  }));

  async function execute(run: CanvasWorkflowRun, stop: AbortController) {
    const deadline = now() + (dependencies.maxDurationMs ?? 30 * 60_000);
    const halt = new AbortController();
    let outcome: "stopped" | "failed" | "paused" | undefined;
    const haltWith = (status: NonNullable<typeof outcome>, error?: string) => {
      if (!outcome) { outcome = status; run.status = "stopping"; if (error) run.error = error; }
      halt.abort(); wake();
    };
    const onStop = () => haltWith("stopped");
    stop.signal.addEventListener("abort", onStop, { once: true });
    if (stop.signal.aborted) onStop();
    const interrupted = () => {
      if (now() >= deadline) haltWith("paused", "流程等待超时；已有远程任务不会自动取消或重新提交。");
      return halt.signal.aborted;
    };
    const rejectOutcome = (job: VideoStudioJob) => {
      if (!["succeeded", "queued", "running", "retrying", "submitting"].includes(job.status)) {
        haltWith(job.status === "failed" || job.status === "cancelled" ? "failed" : "paused", "Agent 未成功，已停止新任务派发。并行任务请查看各节点的原任务记录。");
      }
    };
    const workers = new Map<string, Promise<void>>();
    const started = new Set<string>();
    // Only serialize stills within the same board. Completion is recorded after
    // the prior output has been materialized, including asynchronous polling.
    const afterFrame=new Map<string,string>(), lastFrame=new Map<string,string>();
    const requested=new Set(run.plan.executeNodeIds);
    const stills=run.project.graph.nodes.flatMap(node=>{
      const tag=requested.has(node.id)&&readTimedShot(node);
      return tag && tag.role==='image'?[{id:node.id,tag}]:[];
    }).sort((a,b)=>a.tag.sequence-b.tag.sequence);
    for(const {id,tag} of stills){
      const previous=lastFrame.get(tag.boardId);
      if(previous)afterFrame.set(id,previous);
      lastFrame.set(tag.boardId,id);
    }
    async function executeNode(nodeId: string) {
      let entered = false;
      try {
        await publish(run); // Every reserved node intent reaches storage before submission.
        if (interrupted()) return;
        resolveCanvasAgentInputs(run.project, nodeId);
        entered = true;
        const update = async (incoming: VideoStudioJob) => {
          const known = taskFor(run, nodeId);
          if (known && known.id !== incoming.id) throw new Error("任务关联已变化，禁止覆盖原任务。");
          const job = known && terminalJob(known) ? known : incoming;
          run.project = applyCanvasJobResult(run.project, nodeId, job);
          run.jobs = { ...run.jobs, [nodeId]: structuredClone(job) };
          rejectOutcome(job);
          await publish(run);
          return job;
        };
        let job = await update(await dependencies.execution.submitNode(structuredClone(run.project), nodeId));
        while (["queued", "running", "retrying"].includes(job.status)) {
          if (interrupted()) return;
          const scheduled = job.nextPollAt ? Date.parse(job.nextPollAt) : now() + 1_000;
          await wait(Math.max(250, Math.min(30_000, (Number.isFinite(scheduled) ? scheduled : now() + 1_000) - now())), halt.signal);
          if (interrupted()) return;
          const known = taskFor(run, nodeId);
          if (known && terminalJob(known)) { job = await update(known); break; }
          job = await update(job.status === "retrying"
            ? await dependencies.execution.resumeNode(job.id, structuredClone(run.project), nodeId)
            : await dependencies.execution.pollJob(job.id));
        }
        if (job.status === "succeeded") {
          if (!run.completedNodeIds.includes(nodeId)) run.completedNodeIds.push(nodeId);
          await publish(run); // Materialized outputs and completion precede downstream admission.
        } else rejectOutcome(job);
      } catch {
        const node = run.project.graph.nodes.find(item => item.id === nodeId)!;
        if (!["succeeded", "failed", "cancelled"].includes(node.status)) node.status = "paused";
        haltWith("paused", storageFailed ? "流程存档写入失败，已停止后续调度。请检查存储后重启服务，原任务不要重复提交。" : "流程执行中断，已停止新任务派发。已提交任务请先查询原任务，勿直接重跑。");
      } finally {
        if (!entered || (taskFor(run, nodeId) && terminalJob(taskFor(run, nodeId)!))) {
          setActive(run, canvasWorkflowActiveNodeIds(run).filter(id => id !== nodeId));
        }
        try { await publish(run); } catch { haltWith("paused"); }
      }
    }
    try {
      run.status = "running";
      await publish(run);
      while (!interrupted()) {
        for (const job of Object.values(run.jobs)) rejectOutcome(job);
        if (interrupted()) break;
        if (run.plan.executeNodeIds.every(id => run.completedNodeIds.includes(id))) break;
        const readyNodes = run.plan.executeNodeIds.filter(id => !started.has(id) && (!afterFrame.has(id) || run.completedNodeIds.includes(afterFrame.get(id)!)) && run.project.graph.edges
          .filter(edge => edge.targetNodeId === id).every(edge => run.plan.reusedNodeIds.includes(edge.sourceNodeId) || run.completedNodeIds.includes(edge.sourceNodeId)));
        for (const nodeId of readyNodes) {
          if (interrupted() || workers.size >= scheduling.maxPerWorkflow) break;
          if (!available(run, nodeId)) continue;
          started.add(nodeId); setActive(run, [...canvasWorkflowActiveNodeIds(run), nodeId]);
          const work = executeNode(nodeId).finally(() => { workers.delete(nodeId); wake(); });
          workers.set(nodeId, work);
        }
        if (!workers.size && !readyNodes.length) { haltWith("paused", "没有可执行的就绪节点，请检查上游输出和依赖。"); break; }
        await waitForChange(halt.signal);
      }
    } catch {
      haltWith("paused", "流程执行中断，已停止新任务派发，请先检查原任务。");
    } finally {
      await Promise.all(workers.values());
      run.status = outcome ?? "succeeded";
      stop.signal.removeEventListener("abort", onStop);
      projects.delete(run.projectId); stops.delete(run.id);
      if (storageFailed) { run.status = "paused"; run.error = "流程存档写入失败，已停止后续调度。请检查存储后重启服务，原任务不要重复提交。"; }
      try { await publish(run); } catch { /* A failed journal must never trigger another submission or an unhandled background rejection. */ }
      wake();
    }
  }

  return {
    subscribeWorkflow(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    ready,
    async otherProjectReferences(projectId) {
      await ready();
      const references: string[] = [];
      JSON.stringify([...runs.values()].filter(run => run.projectId !== projectId), (_key, value) => { if (typeof value === "string") references.push(value); return value; });
      return references;
    },
    async deleteProjectHistory(projectId) {
      await ready();
      const pending = writes.then(async () => {
        if (storageFailed || projects.has(projectId) || [...runs.values()].some(run => run.projectId === projectId && unresolved(run))) throw new Error("项目仍有未结束或结果未知的流程。");
        const remaining = [...runs.values()].filter(run => run.projectId !== projectId);
        await dependencies.store?.save(structuredClone(remaining));
        for (const [id, run] of runs) if (run.projectId === projectId) { runs.delete(id); stops.delete(id); }
      });
      writes = pending.catch(() => {});
      await pending;
    },
    isProjectActive: id => projects.has(id),
    hasUnresolvedProject: id => storageFailed || [...runs.values()].some(run => run.projectId === id && unresolved(run)),
    async observeJob(job) {
      for (const run of runs.values()) {
        if (run.projectId === job.projectId && ((projects.has(run.projectId) && canvasWorkflowActiveNodeIds(run).includes(job.nodeId) && !taskFor(run, job.nodeId) && job.status === "submitting")
          || taskFor(run, job.nodeId)?.id === job.id)) {
          if (taskFor(run, job.nodeId) && terminalJob(taskFor(run, job.nodeId)!)) continue;
          run.jobs = { ...run.jobs, [job.nodeId]: structuredClone(job) };
          run.project = applyCanvasJobResult(run.project, job.nodeId, job);
          await publish(run);
          wake();
        }
      }
    },
    async startWorkflow(input) {
      await ready();
      const project = parseVideoProject(input.project);
      if (projects.has(project.id)) throw new Error("该项目已有执行中的 Agent 流程。");
      if (storageFailed || [...runs.values()].some(run => run.projectId === project.id && unresolved(run))) throw new Error("该项目存在未结束或结果未知的流程任务，请先查询原流程，不要重复提交。");
      if (projects.size >= 4) throw new Error("最多同时执行 4 个项目流程。");
      projects.add(project.id);
      try {
        const plan = planCanvasWorkflow(project, input.storyboardId, input.storyboardImages);
        if (plan.blockers.length) throw new Error(plan.blockers.join("\n"));
        if (!plan.executeNodeIds.length) throw new Error("没有需要执行的节点，现有输出可直接复用。");
        if (!Array.isArray(input.approvedNodeIds) || new Set(input.approvedNodeIds).size !== input.approvedNodeIds.length
          || input.approvedNodeIds.length !== plan.executeNodeIds.length || plan.executeNodeIds.some(id => !input.approvedNodeIds.includes(id))) {
          throw new Error("必须明确批准本次执行列表中的所有节点，不能隐式扩大执行范围。");
        }
        for (const id of plan.executeNodeIds) {
          project.graph.nodes.find(node => node.id === id)!.approval = "approved";
          await dependencies.validateNode(project, id);
        }
        // Validate the entire batch before the first billable request.
        for (const [id, previous] of runs) {
          if (runs.size < 16) break;
          if (!isCanvasWorkflowActive(previous) && !unresolved(previous)) runs.delete(id);
        }
        if (runs.size >= 16) throw new Error("流程记录容量已满。");
        const run: CanvasWorkflowRun = { id: `workflow_${randomUUID()}`, projectId: project.id,
          baseRevision: project.headRevision, status: "queued", plan, project, jobs: {}, completedNodeIds: [], activeNodeIds: [], scheduling: { ...scheduling } };
        const stop = new AbortController();
        runs.set(run.id, run); stops.set(run.id, stop);
        try { await publish(run); }
        catch (error) { run.status = "paused"; run.error = "流程存档写入失败，未启动调度。"; stops.delete(run.id); throw error; }
        // Return immediately; status retrieval never creates another execution.
        void Promise.resolve().then(() => execute(run, stop));
        return structuredClone(run);
      } catch (error) { projects.delete(project.id); throw error; }
    },
    async getWorkflow(id) {
      await ready(); const run = runs.get(id);
      if (run && !isCanvasWorkflowActive(run) && await reconcile(run)) await publish(run);
      await writes;
      return run ? structuredClone(run) : undefined;
    },
    async stopWorkflow(id) {
      await ready();
      const run = runs.get(id);
      if (!run) throw new Error("流程不存在或服务已重启；请检查原节点任务。");
      if (isCanvasWorkflowActive(run)) { run.status = "stopping"; stops.get(id)?.abort(); await publish(run); }
      // Do not claim to cancel a paid remote task that the provider may still be running.
      return structuredClone(run);
    }
  };
}
