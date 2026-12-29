import {continuationPlan,previousSegmentVideo,isUnsettledJob,needsRemoteCheck as recoverable,type StudioAsset} from '@jarvis/runtime/videoStudio/browser';
import {ShotTailError} from '../../media/shotTail';
import { randomUUID } from "node:crypto";
import { WorkflowScheduler } from './workflowScheduler';
import { isDeepStrictEqual } from 'node:util';
import { isWorkflowQueueCommand, workflowPerformanceInput } from '../../videoStudioBridge';
import { type WorkflowPerformance, type WorkflowPerformanceInput, type WorkflowQueueCommand, applyCanvasJobResult, canvasWorkflowActiveNodeIds, DEFAULT_CANVAS_WORKFLOW_SCHEDULING, isCanvasWorkflowActive, parseVideoProject, planCanvasWorkflow, resolveCanvasAgentInputs,
  type CanvasWorkflowEvent, type CanvasWorkflowRun, type CanvasWorkflowScheduling, type StartCanvasWorkflowInput, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { CanvasWorkflowStore } from "./canvasWorkflowStore";

type Execution = {
  submitNode(project: VideoProject, nodeId: string, signal?:AbortSignal): Promise<VideoStudioJob>;
  pollJob(id: string, signal?:AbortSignal): Promise<VideoStudioJob>;
  resumeNode(id: string, project: VideoProject, nodeId: string,signal?:AbortSignal): Promise<VideoStudioJob>;
};
export type CanvasWorkflowService = {
  startWorkflow(input: StartCanvasWorkflowInput): Promise<CanvasWorkflowRun>;
  getWorkflow(id: string): Promise<CanvasWorkflowRun | undefined>;
  controlWorkflow(input: WorkflowQueueCommand): Promise<CanvasWorkflowRun>;
  getWorkflowPerformance(input: WorkflowPerformanceInput): Promise<WorkflowPerformance>;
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
  onScheduler?(scheduler:WorkflowScheduler):void;
  extractTail?(projectId:string,source:StudioAsset,signal:AbortSignal):Promise<StudioAsset>;
  validateNode(project: VideoProject, nodeId: string): Promise<void>;
  nowMs?: () => number;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  maxDurationMs?: number;
  maxSubmitting?: number;
  maxPolling?: number;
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
  const terminalJob = (job: VideoStudioJob) => !isUnsettledJob(job);
  const unresolved = (run: CanvasWorkflowRun) => Object.values(run.jobs).some(job => !terminalJob(job))
    || canvasWorkflowActiveNodeIds(run).some(id => !run.completedNodeIds.includes(id) && !taskFor(run, id));
  function setActive(run: CanvasWorkflowRun, ids: string[]) {
    run.activeNodeIds = ids;
    if (ids.length) run.activeNodeId = ids[0]; else delete run.activeNodeId;
  }
  const pollWaiters = new Map<string, AbortController>();
  const now = dependencies.nowMs ?? Date.now;
  for (const limit of [dependencies.maxSubmitting,dependencies.maxPolling]) {
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 4)) throw Error('无效的请求并发上限。');
  }
  const scheduler = new WorkflowScheduler(runs,scheduling,now,dependencies.maxSubmitting,dependencies.maxPolling);
  dependencies.onScheduler?.(scheduler);
  const { metrics, feedback, delays } = scheduler;
  const wait = dependencies.wait ?? delays.wait.bind(delays);
  const wake = () => scheduler.wake();
  const receiving = new Map<string,Set<string>>();
  const view = (run:CanvasWorkflowRun):CanvasWorkflowRun => ({...structuredClone(run),queue:scheduler.snapshot(run)});
  function stale(previous:VideoStudioJob, next:VideoStudioJob) {
    if (terminalJob(previous) || previous.revisionId !== next.revisionId || previous.id !== next.id) return true;
    if (next.attempts < previous.attempts || Date.parse(next.updatedAt) < Date.parse(previous.updatedAt)) return true;
    if (previous.remoteTaskId && next.remoteTaskId && previous.remoteTaskId !== next.remoteTaskId) return true;
    if (recoverable(previous) && (next.remoteTaskId !== previous.remoteTaskId || next.attempts <= previous.attempts)) return true;
    if (!terminalJob(next) && previous.remoteTaskId && previous.remoteTaskId !== next.remoteTaskId) return true;
    if (!terminalJob(next) && next.attempts === previous.attempts) {
      if (previous.status === 'paused' && next.status !== 'paused') return true;
      if (next.status === 'submitting' && previous.status !== 'submitting') return true;
      if (next.status === 'queued' && previous.status === 'running') return true;
    }
    return isDeepStrictEqual(previous,next);
  }
  // Publishers waiting for the same not-yet-captured snapshot share its
  // durability barrier. A change during I/O always schedules a fresh write.
  // A settled run is unchanged until reconciliation or a late job event
  // publishes it again. Never reuse a live project's mutable graph.
  const archived = new WeakMap<CanvasWorkflowRun, CanvasWorkflowRun>();
  function capture(run: CanvasWorkflowRun) {
    if (isCanvasWorkflowActive(run)) return structuredClone(run);
    const snapshot = archived.get(run);
    if (snapshot) return snapshot;
    const copy = structuredClone(run);
    archived.set(run, copy);
    return copy;
  }
  let queuedSnapshot:Promise<void>|undefined;
  function persist() {
    if(queuedSnapshot)return queuedSnapshot;
    const pending = writes.then(async () => {
      queuedSnapshot=undefined;
      if(!dependencies.store)return;
      const snapshot = Array.from(runs.values(), capture);
      if (storageFailed) throw new Error("流程存档写入失败，已停止后续调度；请检查存储后重启服务。");
      try { await dependencies.store.save(snapshot, { immutableSnapshots: true }); }
      catch { storageFailed = true; for (const stop of stops.values()) stop.abort(); throw new Error("流程存档写入失败，已停止后续调度；请检查存储后重启服务。"); }
    });
    queuedSnapshot=pending;
    writes = pending.catch(() => {});
    return pending;
  }
  async function publish(run: CanvasWorkflowRun) {
    archived.delete(run);
    run.sequence = (run.sequence ?? 0) + 1;
    const event: CanvasWorkflowEvent = { type: "studio.workflow.changed", runId: run.id, projectId: run.projectId, sequence: run.sequence };
    await persist();
    if (run.sequence === event.sequence && !isCanvasWorkflowActive(run)) await dependencies.onSettled?.(structuredClone(run));
    if (run.sequence !== event.sequence) return;
    // Observers cannot block execution or receive provider credentials / request bodies.
    for (const listener of listeners) { try { listener({ ...event }); } catch { /* isolated observer */ } }
  }
  async function reconcile(run: CanvasWorkflowRun, restoring = false, finished?: string[]) {
    let changed = false;
    const committed = new Set(run.completedNodeIds);
    for (const [nodeId, previous] of Object.entries(run.jobs)) {
      // Restore every job at startup. Later reads only need to repair pending
      // or uncommitted results; completed outputs are already in the journal.
      if (!restoring && previous.status === "succeeded" && committed.has(nodeId)) continue;
      const latest = dependencies.loadJob ? await dependencies.loadJob(previous.id) : previous;
      if (!latest) continue; // Missing task records are not evidence that the provider never received it.
      if (run.jobs[nodeId] !== previous) continue; // An observer delivered a newer result while disk lookup was pending.
      if (latest.id !== previous.id || latest.nodeId !== nodeId || latest.projectId !== run.projectId) throw new Error("恢复任务归属校验失败，禁止重新提交。");
      if (latest.revisionId !== previous.revisionId || (stale(previous,latest) && !isDeepStrictEqual(previous,latest))) continue;
      if (!isDeepStrictEqual(previous, latest)) {
        if (!terminalJob(previous) && terminalJob(latest)) finished?.push(nodeId);
        run.jobs[nodeId] = structuredClone(latest);
        changed = true;
      }
      const before = JSON.stringify(run.project);
      run.project = applyCanvasJobResult(run.project, nodeId, latest);
      if (!terminalJob(latest) && !latest.remoteTaskId) run.project.graph.nodes.find(node => node.id === nodeId)!.status = "paused";
      changed ||= before !== JSON.stringify(run.project);
      if (latest.status === "succeeded" && !run.completedNodeIds.includes(nodeId)) {
        run.completedNodeIds.push(nodeId);
        changed = true;
      }
    }
    for (const id of canvasWorkflowActiveNodeIds(run)) {
      if (!taskFor(run, id)) {
        const node = run.project.graph.nodes.find(node => node.id === id)!;
        if (node.status !== "paused") { node.status = "paused"; changed = true; }
      }
    }
    const remaining = canvasWorkflowActiveNodeIds(run).filter(id => !taskFor(run, id) || !terminalJob(taskFor(run, id)!));
    if (remaining.length !== canvasWorkflowActiveNodeIds(run).length) { setActive(run, remaining); changed = true; }
    if (run.status !== "succeeded" && run.plan.executeNodeIds.every(id => run.completedNodeIds.includes(id))) {
      run.status = "succeeded"; setActive(run, []); delete run.error; changed = true;
    }
    if(run.status==="paused" && !remaining.length && run.completedNodeIds.length &&
        Object.values(run.jobs).every(job=>job.status==="succeeded") &&
        Object.values(run.jobs).some(job=>job.agentRun?.events.some(e=>e.phase==="recovered"))){
      run.status="stopped";
      run.error="原任务结果已找回。后续节点尚未执行，继续需重新核对用量。";
      changed=true;
    }
    return changed;
  }
  // Count only transitions confirmed during this process. Reopening a saved
  // run must not turn historical successes into fresh throughput.
  async function refreshSettled(run: CanvasWorkflowRun, received?: string) {
    const finished = received ? [received] : [];
    if (await reconcile(run, false, finished) || received) {
      await publish(run);
      for (const id of finished) metrics.finish(run, id, now());
      wake();
    }
  }
  const ready = () => initialization ??= (async () => {
    const stored = await dependencies.store?.load() ?? [];
    for (const run of stored) {
      if (isCanvasWorkflowActive(run)) {
        run.status = "paused";
        run.error = "服务已重启，已恢复流程记录并暂停后续调度。已有任务只查询原任务；继续生成需重新审阅批准。";
      }
      await reconcile(run, true);
      run.sequence = (run.sequence ?? 0) + 1;
    }
    for (const run of stored) runs.set(run.id, run);
    if (dependencies.store?.recovered) dependencies.store.recovered(stored);
    else if (stored.length) await persist();
  })();
  async function observeJob(job:VideoStudioJob) {
    // A receipt belongs to its existing owner, not the next run of the same node.
    const matches = [...runs.values()].filter(run => run.projectId === job.projectId);
    const owner = matches.find(run => taskFor(run,job.nodeId)?.id === job.id);
    const run = owner ?? (job.status === 'submitting' && matches.find(item =>
      receiving.get(item.id)?.has(job.nodeId) && !taskFor(item,job.nodeId) && item.baseRevision === job.revisionId));
    if (!run) return;
    const previous = taskFor(run,job.nodeId);
    if (previous && stale(previous,job)) return;
    const waiter = pollWaiters.get(job.id);
    const updated = applyCanvasJobResult(run.project,job.nodeId,job);
    run.jobs = { ...run.jobs, [job.nodeId]: structuredClone(job) };
    run.project = updated;
    metrics.observe(run,job,now());
    if (job.status==='retrying' && job.diagnostics?.httpStatus===429 && previous?.retryCount!==job.retryCount)
      feedback.limited(job.connectionId,now());
    const settled = !isCanvasWorkflowActive(run) && terminalJob(job);
    if (settled) {
      if (job.status === 'succeeded' && !run.completedNodeIds.includes(job.nodeId)) run.completedNodeIds.push(job.nodeId);
      setActive(run,canvasWorkflowActiveNodeIds(run).filter(id=>id!==job.nodeId));
      await refreshSettled(run, job.nodeId);
    } else await publish(run);
    waiter?.abort();
    wake();
  }

  async function execute(run: CanvasWorkflowRun, stop: AbortController, links:ReturnType<typeof continuationPlan>) {
    const duration = dependencies.maxDurationMs ?? 30 * 60_000;
    const deadline = now() + duration;
    const halt = new AbortController();
    let outcome: "stopped" | "failed" | "paused" | undefined;
    const haltWith = (status: NonNullable<typeof outcome>, error?: string) => {
      if (outcome) return;
      outcome = status; run.status = "stopping"; if (error) run.error = error;
      halt.abort(); wake();
    };
    const onStop = () => haltWith("stopped");
    stop.signal.addEventListener("abort", onStop, { once: true });
    if (stop.signal.aborted) onStop();
    const expire = () => haltWith("paused", "流程等待超时；已有远程任务不会自动取消或重新提交。");
    const timer = new AbortController();
    void delays.wait(duration,timer.signal).then(() => { if (!timer.signal.aborted) expire(); });
    const interrupted = () => {
      if (now() >= deadline) expire();
      return halt.signal.aborted;
    };
    const rejectOutcome = (job: VideoStudioJob) => {
      if (!["succeeded", "queued", "running", "retrying", "submitting"].includes(job.status)) {
        const message=job.manifestId==="studio-libtv-cli" && job.pauseReason==="submission_outcome_unknown"
          ? "LibTV 回执不完整，请核对原任务。后续节点已停止，未自动重试。"
          : "Agent 未成功，已停止新任务派发。并行任务请查看各节点的原任务记录。";
        if (recoverable(job)) haltWith("paused", "远端状态未确认，已停止派发。请核对原任务，勿重新提交。");
        else haltWith(job.status === "failed" || job.status === "cancelled" ? "failed" : "paused", message);
      }
    };
    const workers = new Map<string, Promise<void>>();
    const {starts}=links;
    const state = scheduler.states.get(run.id)!;
    const accepting = new Set<string>();
    receiving.set(run.id,accepting);
    async function executeNode(nodeId: string) {
      const connection = state.connections.get(nodeId) ?? '';
      const owner = JSON.stringify([run.id,nodeId]);
      let startedAt = now();
      let entered = false;
      let succeeded = false;
      try {
        await publish(run); // Every reserved node intent reaches storage before submission.
        if (interrupted()) return;
        const start=starts.get(nodeId);
        if(start){
          const target=run.project.graph.nodes.find(n=>n.id===nodeId)!;
          if(start.kind==='upload'){
            target.params.shotUploadId=start.asset.id;
            delete target.params.tailFrameId;
          }else{
            const previous=run.project.graph.nodes.find(n=>n.id===start.previous.id)!;
            const video=previousSegmentVideo(run.project,previous);
            const frame=await dependencies.extractTail!(run.projectId,video,halt.signal);
            if(interrupted())return;
            // Other completed tasks can replace run.project while FFmpeg runs.
            const current=run.project.graph.nodes.find(n=>n.id===nodeId)!;
            const prior=run.project.graph.nodes.find(n=>n.id===previous.id)!;
            if(previousSegmentVideo(run.project,prior).id!==video.id)throw new ShotTailError('上段视频已变化，请核对后再继续。');
            run.project.assetIndex[frame.id]=frame;
            current.params.tailFrameId=frame.id;
            delete current.params.shotUploadId;
          }
          await publish(run);
          if(interrupted())return;
        }
        resolveCanvasAgentInputs(run.project, nodeId);
        const update = async (incoming: VideoStudioJob) => {
          if (incoming.projectId !== run.projectId || incoming.nodeId !== nodeId) throw Error('任务归属已变化。');
          const known = taskFor(run, nodeId);
          if (known && known.id !== incoming.id) throw new Error("任务关联已变化，禁止覆盖原任务。");
          if (known && terminalJob(known)) {
            // The provider result often arrives before the Agent adds its trace.
            // Keep the authoritative outputs even if a stale response follows.
            if (incoming.agentRun && !known.agentRun && incoming.status === known.status &&
                incoming.projectId === run.projectId && incoming.nodeId === nodeId) {
              known.agentRun = structuredClone(incoming.agentRun);
            }
            rejectOutcome(known);
            return known;
          }
          if (known && stale(known,incoming)) {
            rejectOutcome(known);
            return known;
          }
          const job = incoming;
          run.project = applyCanvasJobResult(run.project, nodeId, job);
          run.jobs = { ...run.jobs, [nodeId]: structuredClone(job) };
          metrics.observe(run,job,now());
          if(job.status==='retrying' && job.diagnostics?.httpStatus===429 && known?.retryCount!==job.retryCount)
            feedback.limited(connection,now());
          rejectOutcome(job);
          if (terminalJob(job)) return job; // Committed together with slot release below.
          await publish(run);
          wake();
          return job;
        };
        let job:VideoStudioJob;
        try {
          const receipt = await scheduler.submit(run,nodeId,halt.signal,()=>{
            if (interrupted()) throw Error('派发已停止');
            entered = true; accepting.add(nodeId); startedAt = now();
            metrics.dispatch(run,nodeId,startedAt);
            return dependencies.execution.submitNode(structuredClone(run.project),nodeId,halt.signal);
          });
          job = await update(receipt);
        } finally {
          accepting.delete(nodeId); scheduler.releaseSubmit(run,nodeId);
        }
        while (["submitting", "queued", "running", "retrying"].includes(job.status)) {
          if (interrupted()) return;
          const current = taskFor(run, nodeId)!;
          if (terminalJob(current) || current.status === "paused") { job = current; break; }
          const due = current.nextPollAt ? Date.parse(current.nextPollAt) : NaN;
          const delay = Number.isFinite(due) ? Math.max(250, due - now()) : 1_000;
          const waiter = new AbortController();
          const cancel = () => waiter.abort();
          pollWaiters.set(job.id, waiter);
          halt.signal.addEventListener("abort", cancel, { once: true });
          try {
            // A submission receipt alone is not a remote task to poll or resume.
            if (current.status === "submitting") {
              await new Promise<void>(resolve => waiter.signal.addEventListener("abort", () => resolve(), { once: true }));
            } else {
              await wait(Math.min(Math.max(0, deadline - now()), delay), waiter.signal);
            }
          } finally {
            halt.signal.removeEventListener("abort", cancel);
            pollWaiters.delete(job.id);
          }
          if (interrupted()) return;
          job = taskFor(run, nodeId)!;
          if (terminalJob(job)) break;
          if (job !== current) continue; // A newer notification superseded the old poll.
          const beforeRequest = job;
          const retry = job.status === 'retrying' && !job.remoteTaskId;
          if (Number.isFinite(due) && now() < due) continue;
          if (retry) {
            // A re-submit is not a query. Honour the existing reservation, but
            // charge new rate credit and wait for explicit resumption if paused.
            const hold = new AbortController();
            pollWaiters.set(job.id,hold);
            const signal = AbortSignal.any([halt.signal,hold.signal]);
            try {
              await scheduler.waitToRetry(run,connection,signal);
            } finally { pollWaiters.delete(job.id); }
            if (interrupted()) return;
            if (hold.signal.aborted || taskFor(run,nodeId)!==job) continue;
          }
          const request = () => {
            const latest = taskFor(run,nodeId)!;
            if (latest !== beforeRequest || interrupted()) return Promise.resolve(latest);
            if (retry) {
              if (state.paused || !feedback.takeRetry(connection,now(),owner)) return Promise.resolve(latest);
              metrics.retry(run,nodeId,now());
              return dependencies.execution.resumeNode(latest.id,structuredClone(run.project),nodeId,halt.signal);
            }
            return dependencies.execution.pollJob(latest.id,halt.signal);
          };
          const receipt = retry ? await scheduler.submit(run,nodeId,halt.signal,request)
            : await scheduler.poll(run,nodeId,halt.signal,request);
          const latest = taskFor(run,nodeId)!;
          job = latest !== beforeRequest && !terminalJob(receipt) ? latest : await update(receipt);
        }
        if (job.status === "succeeded") {
          if (!run.completedNodeIds.includes(nodeId)) run.completedNodeIds.push(nodeId);
          succeeded = true;
        } else rejectOutcome(job);
      } catch (error) {
        // An observer can complete the original task while submit/poll unwinds.
        const delivered = taskFor(run,nodeId);
        if (delivered && terminalJob(delivered) && !storageFailed) {
          if (delivered.status === 'succeeded') {
            if (!run.completedNodeIds.includes(nodeId)) run.completedNodeIds.push(nodeId);
            succeeded = true;
          } else rejectOutcome(delivered);
          return;
        }
        const node = run.project.graph.nodes.find(item => item.id === nodeId)!;
        if(!entered && starts.has(nodeId)){
          if(interrupted())return;
          node.status='failed';
          haltWith('failed',error instanceof ShotTailError?error.message:'无法提取或校验上段尾帧，未提交当前视频。请检查本地视频和分镜后继续。');
          return;
        }
        if (!["succeeded", "failed", "cancelled"].includes(node.status)) node.status = "paused";
        haltWith("paused", storageFailed ? "流程存档写入失败，已停止后续调度。请检查存储后重启服务，原任务不要重复提交。" : "流程执行中断，已停止新任务派发。已提交任务请先查询原任务，勿直接重跑。");
      } finally {
        if (!entered || (taskFor(run, nodeId) && terminalJob(taskFor(run, nodeId)!))) {
          setActive(run, canvasWorkflowActiveNodeIds(run).filter(id => id !== nodeId));
        }
        // Persist output, completion and release in one atomic snapshot.
        // No downstream edge is unlocked if this write fails.
        scheduler.releaseSubmit(run,nodeId);
        const receipt = taskFor(run,nodeId);
        try {
          await publish(run);
          if (receipt && terminalJob(receipt)) metrics.finish(run,nodeId,now());
          if (succeeded && !interrupted()) state.ready.complete(nodeId,now());
        } catch { haltWith('paused'); }
        finally { feedback.finish(connection,now(),storageFailed ? undefined : receipt,now()-startedAt,owner); }
      }
    }
    try {
      if (interrupted()) return;
      run.status = "running";
      await publish(run);
      await new Promise<void>((finish, reject) => {
        scheduler.register({run,
          candidates() {
            try {
              for (const id of workers.keys()) {
                const job = taskFor(run,id); if(job)rejectOutcome(job);
              }
              if (!workers.size && !state.ready.size && run.completedNodeIds.length !== run.plan.executeNodeIds.length)
                haltWith('paused','没有可执行的就绪节点，请检查上游输出和依赖。');
              if (interrupted() || (!workers.size && !state.ready.size)) {
                scheduler.withdraw(run.id);finish();return [];
              }
              return state.paused || workers.size >= scheduling.maxPerWorkflow ? [] : state.ready.heads(now());
            } catch(error) {scheduler.withdraw(run.id);reject(error);return [];}
          },
          grant({nodeId}) {
            state.ready.take(nodeId);
            setActive(run,[...canvasWorkflowActiveNodeIds(run),nodeId]);
            const work=executeNode(nodeId).finally(()=>{workers.delete(nodeId);wake();});
            workers.set(nodeId,work);
          }
        });
      });
    } catch {
      haltWith("paused", "流程执行中断，已停止新任务派发，请先检查原任务。");
    } finally {
      timer.abort();
      await Promise.all(workers.values());
      receiving.delete(run.id);scheduler.release(run.id);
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
        metrics.removeProject(projectId);
        for (const [id, run] of runs) if (run.projectId === projectId) { runs.delete(id); stops.delete(id); }
      });
      writes = pending.catch(() => {});
      await pending;
    },
    isProjectActive: id => projects.has(id),
    hasUnresolvedProject: id => storageFailed || [...runs.values()].some(run => run.projectId === id && unresolved(run)),
    observeJob,
    async getWorkflowPerformance(input) {
      await ready();
      const {projectId,connectionId,minutes}=workflowPerformanceInput(input);
      const time=now();
      const run=[...runs.values()].reverse().find(row=>row.projectId===projectId && (isCanvasWorkflowActive(row)||unresolved(row)));
      const report=metrics.report(projectId,minutes,connectionId,time);
      const live=scheduler.snapshot(run,connectionId);
      const connections=new Set(report.connections);
      if (run) for (const id of scheduler.states.get(run.id)?.connections.values() ?? []) if(id) connections.add(id);
      return {...report,projectId,now:time,live,connections:[...connections].sort()};
    },
    async controlWorkflow(input) {
      await ready();
      if (!isWorkflowQueueCommand(input) || storageFailed) throw Error('队列控制不可用。');
      const run=runs.get(input.runId);
      if (!run || run.projectId!==input.projectId || run.baseRevision!==input.baseRevision || run.sequence!==input.sequence)
        throw Error('队列版本已变化，请刷新。');
      const state=scheduler.states.get(run.id);
      if(input.type==='reconcile') {
        if(isCanvasWorkflowActive(run))throw Error('活动流程正在核对任务。');
        await refreshSettled(run);
        for(const job of Object.values(run.jobs)) {
          if(terminalJob(job)) continue;
          if(!job.remoteTaskId || Date.parse(job.nextPollAt??'')>now())continue;
          const receipt=await scheduler.poll(run,job.nodeId,new AbortController().signal,()=>{
            const current = taskFor(run,job.nodeId)!;
            return current === job ? dependencies.execution.pollJob(job.id) : Promise.resolve(current);
          });
          if(receipt.id!==job.id || receipt.projectId!==run.projectId || receipt.nodeId!==job.nodeId)throw Error('原任务不匹配');
          await observeJob(receipt);
        }
      } else {
        if(!state || !['running','queued'].includes(run.status)) throw Error('流程已停止，继续执行需要重新审批。');
        if(input.type==='priority') {
          if(!state.connections.has(input.nodeId)||taskFor(run,input.nodeId)||canvasWorkflowActiveNodeIds(run).includes(input.nodeId))throw Error('节点已派发或不在审批范围。');
          state.ready.setPriority(input.nodeId,input.priority);
        } else if(input.type==='policy') {
          if(![...state.connections.values()].includes(input.connectionId))throw Error('该连接不属于当前流程。');
          feedback.configure(input.connectionId,input.perMinute,input.adaptive,now());
          // A connection policy is shared. Invalidate every affected editor's
          // optimistic version synchronously, then share one persistence barrier.
          const affected=[...runs.values()].filter(item=>item===run ||
            [...scheduler.states.get(item.id)?.connections.values()??[]].includes(input.connectionId));
          await Promise.all(affected.map(publish));
          scheduler.signalPolicy(); wake(); return view(run);
        } else state.paused=input.type==='pause';
        await publish(run);
        scheduler.signalPolicy();
      }
      wake();return view(run);
    },
    async startWorkflow(input) {
      await ready();
      const project = parseVideoProject(input.project);
      if (projects.has(project.id)) throw new Error("该项目已有执行中的 Agent 流程。");
      if (storageFailed || [...runs.values()].some(run => run.projectId === project.id && unresolved(run))) throw new Error("该项目存在未结束或结果未知的流程任务，请先查询原流程，不要重复提交。");
      if (projects.size >= 4) throw new Error("最多同时执行 4 个项目流程。");
      projects.add(project.id);
      try {
        const plan = planCanvasWorkflow(project, input.storyboardId, input.storyboardImages, input.targetNodeId, input.portraitGroup);
        if (plan.blockers.length) throw new Error(plan.blockers.join("\n"));
        if (!plan.executeNodeIds.length) throw new Error("没有需要执行的节点，现有输出可直接复用。");
        const approved=new Set(Array.isArray(input.approvedNodeIds)?input.approvedNodeIds:[]);
        if (!Array.isArray(input.approvedNodeIds) || approved.size !== input.approvedNodeIds.length
          || input.approvedNodeIds.length !== plan.executeNodeIds.length || plan.executeNodeIds.some(id => !approved.has(id))) {
          throw new Error("必须明确批准本次执行列表中的所有节点，不能隐式扩大执行范围。");
        }
        const links:ReturnType<typeof continuationPlan> = input.storyboardImages===undefined
          ? continuationPlan(project,input.storyboardId,input.targetNodeId===undefined&&!input.portraitGroup?undefined:new Set(plan.executeNodeIds)) : {starts:new Map(),skip:new Set()};
        if (!dependencies.extractTail && plan.executeNodeIds.some(id=>links.starts.get(id)?.kind==='tail'))
          throw Error('当前宿主不支持分镜尾帧提取，未发起生成。');
        const nodes=new Map(project.graph.nodes.map(n=>[n.id,n]));
        for (const id of plan.executeNodeIds) {
          nodes.get(id)!.approval = "approved";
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
        scheduler.prepare(run);
        void Promise.resolve().then(() => execute(run, stop, links));
        return view(run);
      } catch (error) { projects.delete(project.id); throw error; }
    },
    async getWorkflow(id) {
      await ready(); const run = runs.get(id);
      if (run && !storageFailed && run.status !== "succeeded" && !isCanvasWorkflowActive(run)) await refreshSettled(run);
      await writes;
      return run ? view(run) : undefined;
    },
    async stopWorkflow(id) {
      await ready();
      const run = runs.get(id);
      if (!run) throw new Error("流程不存在或服务已重启；请检查原节点任务。");
      if (isCanvasWorkflowActive(run)) { run.status = "stopping"; stops.get(id)?.abort(); await publish(run); }
      // Do not claim to cancel a paid remote task that the provider may still be running.
      return view(run);
    }
  };
}
