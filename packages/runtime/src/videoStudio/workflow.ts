import {portraitBatch} from './portraitPlan';
import { isUnsettledJob } from './remoteJob';
import {codexImagePrefix} from './codexImage';
import {libtvConnection} from './libtvCli';
import {continuousInput} from './motionWorkflow';
import {shotDependencies} from './graphDependencies';
import {outputsFor} from './nodeOutputs';
import {continuationPlan,previousSegmentVideo,shotStart} from './shotContinuationFrame';
import {isRowFrame} from './frameLinks';
import { issuesForProductionNode, productionGates } from "./productionGovernance";
import { assertBoundInputsCurrent,buildCanvasAgentGraph, hasExplicitFirstFrame } from "./nodeAgents";
import { previousShotImage } from './storyboardModeling';
import { selectedImageRows, assertTimedShotCurrent, readTimedShot, storyboardSource, storyboardTable, type StoryboardImages } from './timedShots';
import { timeShotTable } from './shotTable';
import { invalidateDraftPath } from './graph';
import { buildStudioProductionFlow } from "./productionFlow";
import { cloneVideoProject, type AssetKind, type VideoProject } from "./model";
import { readShotContinuity, validateShotContinuity } from "./continuity";
import type { VideoStudioJob } from "./jobs";

export type CanvasWorkflowPlan = { executeNodeIds: string[]; reusedNodeIds: string[]; blockers: string[] };
// The host queue and renderer must agree on virtual frame dependencies and
// image inputs replaced by an explicit start frame.
export function workflowWaits(project: VideoProject, ids: string[]) {
  const waits=new Map(ids.map(id=>[id,new Set<string>()]));
  const requested=project.graph.nodes.filter(n=>waits.has(n.id));
  const replaced=new Set<string>();
  for(const node of requested){
    if(hasExplicitFirstFrame(node))replaced.add(node.id);
    if(node.capabilityId!=='video.generate'||node.params.chainFromTail!==true)continue;
    const tag=node.params.timedShot;
    if(!tag||typeof tag!=='object'||Array.isArray(tag))continue;
    if(Number(tag.order)>1)replaced.add(node.id);
    else if(tag.part===1){
      const images=project.graph.nodes.find(n=>n.id===tag.boardId)?.params.shotModelImages;
      if(images && typeof images==='object' && !Array.isArray(images) && images[String(tag.sequence)])replaced.add(node.id);
    }
  }
  for(const edge of [...shotDependencies(requested),...project.graph.edges]){
    const {sourceNodeId:source,targetNodeId:target}=edge;
    if(!waits.has(source)||!waits.has(target))continue;
    if('targetPortId' in edge && edge.targetPortId==='image' && replaced.has(target))continue;
    waits.get(target)!.add(source);
  }
  return waits;
}

export type CanvasWorkflowEvent = { type: "studio.workflow.changed"; runId: string; projectId: string; sequence: number };
export type CanvasWorkflowConnection = "connecting" | "live" | "reconnecting" | "polling";
export type CanvasWorkflowScheduling = { maxActiveNodes: number; maxPerWorkflow: number; maxPerConnection: number };
export const DEFAULT_CANVAS_WORKFLOW_SCHEDULING: CanvasWorkflowScheduling = { maxActiveNodes: 4, maxPerWorkflow: 4, maxPerConnection: 2 };
export type WorkflowQueueCommand = {
  runId: string; projectId: string; baseRevision: string; sequence: number;
} & (
  | { type: "pause" | "resume" | "reconcile" }
  | { type: "priority"; nodeId: string; priority: number }
  | { type: "policy"; connectionId: string; perMinute: number; adaptive: boolean }
);

export type WorkflowQueueSnapshot = {
  paused: boolean; now: number;
  slots: {
    submitting: number; remote: number; polling: number;
    maxSubmitting: number; maxRemote: number; maxPolling: number;
  };
  nodes: Array<{
    nodeId: string;
    phase: "waiting" | "ready" | "submitting" | "remote" | "polling" | "cooldown" | "unresolved" | "done" | "failed";
    priority: number; critical: boolean; reason?: string; dueAt?: number;
  }>;
  connections: Array<{
    connectionId: string; perMinute: number; adaptive: boolean; limit: number; busy: number;
    cooldownUntil?: number; state: "closed" | "open" | "half-open";
  }>;
  etaMs?: number;
};

export type WorkflowPerformanceInput = { projectId: string; minutes: number; connectionId?: string };
export type WorkflowPerformance = {
  projectId: string; now: number; startedAt: number; truncated: boolean;
  success: number; failed: number; cancelled: number; attempts: number; retries: number; rateLimited: number; perMinute: number;
  queueMs: { n: number; p50?: number; p95?: number };
  executionMs: { n: number; p50?: number; p95?: number };
  connections: string[];
  shared?: Array<{
    connectionId: string; perMinute: number; querying: number; queryLimit: number; waiting: number;
    nextAt?: number; retryAt?: number;
  }>;
  issues: Array<{ nodeId: string; reason: string; at: number; connectionId: string }>;
  live: WorkflowQueueSnapshot;
};

export type CanvasWorkflowRun = {
  queue?: WorkflowQueueSnapshot;
  id: string; projectId: string; baseRevision: string;
  sequence?: number;
  status: "queued" | "running" | "stopping" | "stopped" | "succeeded" | "failed" | "paused";
  plan: CanvasWorkflowPlan; project: VideoProject; jobs: Record<string, VideoStudioJob>;
  activeNodeId?: string; error?: string; completedNodeIds: string[];
  activeNodeIds?: string[]; scheduling?: CanvasWorkflowScheduling;
};
export function canvasWorkflowActiveNodeIds(run: CanvasWorkflowRun): string[] {
  return run.activeNodeIds ?? (run.activeNodeId ? [run.activeNodeId] : []);
}
export type StartCanvasWorkflowInput = { portraitGroup?:string; project: VideoProject; approvedNodeIds: string[]; targetNodeId?: string; storyboardId?: string; storyboardImages?: StoryboardImages };
export function isCanvasWorkflowActive(run: CanvasWorkflowRun): boolean {
  return ["queued", "running", "stopping"].includes(run.status);
}

export function workflowRateLimited(job: VideoStudioJob) {
  return job.status === 'retrying' && (job.diagnostics?.httpStatus === 429 ||
    (job.diagnostics?.httpStatus == null && job.error?.message.includes('HTTP 429.')));
}

// The host supplies all runs. The status panel can explain local contention
// with the same rules without exposing other projects' jobs.
export function workflowCapacity(runs: Iterable<CanvasWorkflowRun>, limits: CanvasWorkflowScheduling, now = Date.now(),
  dispatchPaused: (id: string) => boolean = () => false,
  additional: Iterable<{projectId:string;connectionId:string}> = []) {
  let nextRelease = Infinity;
  let total = 0, codex = 0;
  const busy = new Map<string, number>();
  const throttled = new Map<string, number>();
  const cooldowns = new Map<string, number>();
  const canvases = new Set<string>();
  const canvasKey = (projectId: string, connection: string) => JSON.stringify([projectId, connection]);
  function occupy(projectId: string, connection?: string) {
    total++;
    if (!connection) return;
    busy.set(connection, (busy.get(connection) ?? 0) + 1);
    if (connection.startsWith(codexImagePrefix)) codex++;
    if (libtvConnection(connection)) canvases.add(canvasKey(projectId, connection));
  }
  for (const hold of additional) occupy(hold.projectId,hold.connectionId);
  for (const run of runs) {
    const live = isCanvasWorkflowActive(run);
    const active = new Set(canvasWorkflowActiveNodeIds(run));
    for (const [id, job] of Object.entries(run.jobs)) {
      if (isUnsettledJob(job)) active.add(id);
      else if (!live) active.delete(id);
    }
    if (!active.size) continue;
    const bindings = new Map(run.project.graph.nodes.map(n => [n.id, n.providerBinding?.connectionId]));
    for (const id of active) {
      const job = Object.hasOwn(run.jobs, id) ? run.jobs[id] : undefined;
      const connection = bindings.get(id) ?? job?.connectionId;
      occupy(run.projectId, connection);
      if (connection && job && (workflowRateLimited(job) ||
          (job.pauseReason === 'poll_unconfirmed' && job.diagnostics?.httpStatus === 429))) {
        // A live worker signals its own retry result. Otherwise the connection
        // stays throttled until its last cooldown expires, without freeing jobs.
        const until = Date.parse(job.nextPollAt ?? '');
        if (until > now) cooldowns.set(connection, Math.max(until, cooldowns.get(connection) ?? 0));
        const retryWorker = live && job.status === 'retrying' && (job.remoteTaskId || !dispatchPaused(run.id));
        const due = retryWorker ? Infinity : until;
        if (due > now) throttled.set(connection, Math.max(throttled.get(connection) ?? now, due));
      }
    }
  }
  for (const due of throttled.values()) nextRelease = Math.min(nextRelease, due);
  function blockedBy(projectId: string, connection?: string) {
    if (connection) {
      if (throttled.has(connection)) return '连接限流';
      if (libtvConnection(connection) && canvases.has(canvasKey(projectId, connection))) return '等待同一 LibTV 画布';
      if ((busy.get(connection) ?? 0) >= limits.maxPerConnection) return '连接并发已满';
      if (connection.startsWith(codexImagePrefix) && codex >= 2) return 'Codex 生图并发已满';
    }
    if (total >= limits.maxActiveNodes) return '服务并发已满';
  }
  return {
    blockedBy, nextRelease,
    busyOn: (id: string) => busy.get(id) ?? 0,
    cooldownOn: (id: string) => cooldowns.get(id) ?? 0,
    full: () => total >= limits.maxActiveNodes,
    reserve(projectId: string, connection?: string) {
      if (blockedBy(projectId, connection)) return false;
      occupy(projectId, connection);
      return true;
    }
  };
}

function storyboardTargets(project: VideoProject, boardId: string, images?: StoryboardImages) {
  const board = project.graph.nodes.find(n => n.id === boardId);
  if (!board || typeof boardId !== 'string' || !boardId) throw Error('提交的分镜表不存在。');
  const source = storyboardSource(project,board);
  const table = storyboardTable(source.text,source.generated);
  const rows = images===undefined ? timeShotTable(table) : selectedImageRows(table,images);
  const selected=new Set(rows.map(r=>r.sequence));
  // Direct output consumes existing stills as upstream inputs, never as paid targets.
  const directVideo = images===undefined && project.graph.nodes.some(node=>{
    const tag=node.params.timedShot;
    return node.capabilityId==='video.generate' && node.params.storyboardInput===boardId && tag && typeof tag==='object' && !Array.isArray(tag) && tag.boardId===boardId && tag.direct;
  });
  const targets = new Set<string>(), frames = new Set<number>();
  const videos = [];
  for (const node of project.graph.nodes) {
    const raw = node.params.timedShot;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.boardId !== boardId) continue;
    const shot = readTimedShot(node)!;
    if (directVideo && shot.role==='image') continue;
    if (images !== undefined && (shot.role !== 'image' || !selected.has(shot.sequence))) continue;
    targets.add(node.id);
    if (shot.role === 'video') videos.push(shot);
    else {
      if (frames.has(shot.sequence)) throw Error('分镜存在重复首帧。');
      frames.add(shot.sequence);
    }
  }
  if (images !== undefined) {
    const expected = rows.map(row => row.sequence);
    if (frames.size !== expected.length || expected.some(sequence => !frames.has(sequence))) throw Error('分镜首帧不完整，请重新核对文生图范围。');
    return targets;
  }
  videos.sort((a,b) => a.order-b.order);
  let end = 0;
  for (const [index,shot] of videos.entries()) {
    if (shot.order !== index+1 || shot.start !== end/1000 || shot.total !== videos.length || shot.direct !== videos[0].direct ||
        (!shot.direct && !frames.has(shot.sequence))) throw Error('分镜时间或首帧不完整，请先核对分镜。');
    end += Math.round(shot.duration * 1000);
  }
  if (!videos.length || end/1000 !== rows.at(-1)!.end || frames.size !== (videos[0].direct ? 0 : rows.length)) throw Error('分镜视频缺段，请先核对分镜。');
  return targets;
}

/** Follow effective inputs upstream, stopping at materialized results. A Set
 * deduplicates fan-in, including branches which share a generated source. */
export function workflowBranch(project:VideoProject,targetNodeId:string) {
  const nodes=new Map(project.graph.nodes.map(n=>[n.id,n]));
  if(!nodes.has(targetNodeId))throw Error('执行目标不存在，请重新选中节点。');
  const incoming=new Map<string,typeof project.graph.edges>();
  for(const edge of project.graph.edges){
    const list=incoming.get(edge.targetNodeId)??[];
    list.push(edge);incoming.set(edge.targetNodeId,list);
  }
  const stills=new Map<string,string>();
  for(const n of nodes.values()){
    const tag=n.params.timedShot;
    if(n.capabilityId==='image.generate' && tag && typeof tag==='object' && !Array.isArray(tag))
      stills.set(JSON.stringify([tag.boardId,tag.sequence]),n.id);
  }
  const branch=new Set([targetNodeId]);
  for(const id of branch){
    const node=nodes.get(id);
    if(!node)throw Error('上游节点已不存在，请检查连线。');
    if((node.status==='succeeded'||node.status==='cached'||!node.providerBinding) &&
        Object.values(outputsFor(project,node)).some(values=>values.length))continue;
    if(node.params.continuousBoardId){
      for(const frame of continuousInput(project,node).frames)if(!frame.asset)branch.add(frame.id);
    }
    const start=shotStart(project,node);
    if(start?.kind==='tail')branch.add(start.previous.id);
    const shot=readTimedShot(node);
    if(shot?.role==='image' && shot.sequence>1){
      const previous=stills.get(JSON.stringify([shot.boardId,shot.sequence-1]));
      const refs=nodes.get(shot.boardId)?.params.shotModelImages;
      const uploaded=refs && typeof refs==='object'&&!Array.isArray(refs) && refs[String(shot.sequence-1)];
      if(previous && !uploaded)branch.add(previous);
    }
    for(const edge of incoming.get(id)??[]){
      if(edge.targetPortId==='image' && (start || hasExplicitFirstFrame(node)))continue;
      branch.add(edge.sourceNodeId);
    }
  }
  return branch;
}

/** Read-only plan. Merely inspecting the canvas never grants execution approval. */
export function planCanvasWorkflow(project: VideoProject, storyboardId?: string, storyboardImages?: StoryboardImages, targetNodeId?:string,portraitGroup?:string): CanvasWorkflowPlan {
  const plan: CanvasWorkflowPlan = { executeNodeIds: [], reusedNodeIds: [], blockers: [] };
  if (!project.graph.nodes.length) { plan.blockers.push("画布为空，请先创建节点。"); return plan; }
  try {
    if(targetNodeId!==undefined && (storyboardId!==undefined || storyboardImages!==undefined))
      throw Error('不能同时指定目标节点和分镜范围。');
    let branch=targetNodeId===undefined?undefined:workflowBranch(project,targetNodeId);
    let portraits:Set<string>|undefined;
    if(portraitGroup!==undefined){
      if(typeof portraitGroup!=='string'||!portraitGroup||targetNodeId!==undefined||storyboardId!==undefined||storyboardImages!==undefined)
        throw Error('角色定妆图必须单独审批。');
      const batch=portraitBatch(project,portraitGroup);
      portraits=new Set(batch.entries.map(e=>e.picture.id));
      branch=new Set(batch.entries.flatMap(({card,picture})=>[card.id,picture.id]));
      branch.add(batch.script.id);
      for(const {card,picture} of batch.entries){
        if(card.providerBinding && !outputsFor(project,card).card?.length ||
          project.graph.edges.some(e=>e.targetNodeId===picture.id && e.sourceNodeId!==card.id))
          throw Error('请先核对角色卡及定妆图输入。');
      }
    }
    plan.blockers.push(...validateShotContinuity(project,branch));
    const graph = buildCanvasAgentGraph(project, targetNodeId??project.graph.nodes[0].id,branch);
    const manualNodes = new Set<string>();
    const nodes = new Map(project.graph.nodes.map(node => [node.id, node]));
    const agents = new Map(graph.nodes.map(node => [node.id, node]));
    const gates = productionGates(project);
    const {starts,skip}:ReturnType<typeof continuationPlan> = storyboardImages===undefined
      ? continuationPlan(project,storyboardId,branch) : {starts:new Map(),skip:new Set()};
    // The host derives the exact list from a board or a stills pass, never from arbitrary approved IDs.
    if (storyboardImages !== undefined && !storyboardId) throw Error('文生图必须指定分镜表。');
    const scope = storyboardId === undefined ? undefined : storyboardTargets(project, storyboardId, storyboardImages);
    if (scope) {
      if (project.graph.nodes.some(n => ['running','retrying','paused'].includes(n.status) || (n.jobId && n.status === 'queued'))) throw Error('存在未结束或结果未知的任务，请先处理原任务。');
      const upstream = new Set(graph.edges.filter(e => scope.has(e.targetNodeId) && !scope.has(e.sourceNodeId)).map(e => e.sourceNodeId));
      for (const id of upstream) plan.reusedNodeIds.push(id);
    }
    for (const item of buildStudioProductionFlow(project).nodes) {
      if ((branch && !branch.has(item.nodeId)) || skip.has(item.nodeId) || (scope && !scope.has(item.nodeId))) continue;
      const node = nodes.get(item.nodeId)!;
      const agent = agents.get(node.id)!;
      if (node.params.timedShot !== undefined) assertTimedShotCurrent(project, node);
      const hasOutputs = Object.values(agent.outputs).some(values => values.length);
      if (["timeline.compose", "preview.local"].includes(node.capabilityId)) {
        if (hasOutputs && ["succeeded", "cached"].includes(node.status)) plan.reusedNodeIds.push(node.id);
        else manualNodes.add(node.id);
        continue;
      }
      if (node.capabilityId === "model.generate") {
        if (hasOutputs && ["succeeded", "cached"].includes(node.status)) plan.reusedNodeIds.push(node.id);
        else plan.blockers.push(`「${node.title}」需要先在网页建模节点中保存场景并显式导出 MP4；场景计划不等于已生成素材。`);
        continue;
      }
      if (["blender.render", "blender.video"].includes(node.capabilityId)) {
        if (hasOutputs && ["succeeded", "cached"].includes(node.status)) plan.reusedNodeIds.push(node.id);
        else plan.blockers.push(`「${node.title}」需要先在网页建模节点中保存场景并导出最新 MP4。`);
        continue;
      }
      if (hasOutputs && (["cached", "succeeded"].includes(node.status) || !node.providerBinding)) {
        plan.reusedNodeIds.push(node.id);
        continue;
      }
      if (node.capabilityId==="video.generate" && node.params.storyboardInput && !node.params.timedShot) {
        plan.blockers.push("「"+node.title+"」是未分段的分镜视频，不能按一次生成审批。请在右侧核对分段用量，或在分镜表配置分段。");
        continue;
      }
      if (["running", "retrying", "paused"].includes(node.status) || (node.jobId && node.status === "queued")) {
        plan.blockers.push(`「${node.title}」存在未结束或结果未知的任务，请先处理原任务。`);
      } else if (!node.providerBinding) {
        plan.blockers.push(`「${node.title}」缺少可用输出或模型绑定；本地文本请先填写内容。`);
      } else if (node.approval === "rejected") {
        plan.blockers.push(`「${node.title}」已拒绝执行。`);
      } else {
        plan.blockers.push(...issuesForProductionNode(node, gates));
        plan.executeNodeIds.push(node.id);
      }
    }
    if(targetNodeId!==undefined && manualNodes.has(targetNodeId))
      plan.blockers.push('所选节点需要在剪辑页面完成，请选择需要生成的素材节点。');
    if (scope) {
      // Review this board in chronological order;
      // the scheduler still checks every incoming edge before dispatching a job.
      const shots = plan.executeNodeIds.map(id => ({id, shot:readTimedShot(nodes.get(id)!)!}));
      shots.sort((a,b) => a.shot.start - b.shot.start || Number(a.shot.role === 'video') - Number(b.shot.role === 'video'));
      plan.executeNodeIds = shots.map(item => item.id);
    }
    // A partial pass must not silently bill for a missing predecessor.
    const pendingFrames = new Set<string>();
    for(const id of plan.executeNodeIds){
      const shot=readTimedShot(nodes.get(id)!);
      if(shot?.role==='image')pendingFrames.add(JSON.stringify([shot.boardId,shot.sequence]));
    }
    for(const id of plan.executeNodeIds){
      const node=nodes.get(id)!,shot=readTimedShot(node);
      if(shot?.role==='image' && shot.sequence>1 && !pendingFrames.has(JSON.stringify([shot.boardId,shot.sequence-1])))
        previousShotImage(project,node);
    }
    if(portraits && plan.executeNodeIds.some(id=>!portraits.has(id)))
      throw Error('角色批次包含其他任务，已阻止提交。');
    const execute = new Set(plan.executeNodeIds), reused = new Set(plan.reusedNodeIds);
    for(const id of execute){
      const node=nodes.get(id)!;
      assertBoundInputsCurrent(project,node,nodes);
      if(node.params.continuousBoardId && continuousInput(project,node).frames.some(f=>!f.asset&&!execute.has(f.id)))
        throw Error('连续运镜缺少分镜画面，请先补齐参考图。');
    }
    for(const [id,start] of starts) {
      if(!execute.has(id) || start.kind!=='tail')continue;
      if(!execute.has(start.previous.id))previousSegmentVideo(project,start.previous);
    }
    for (const edge of graph.edges) {
      if ((branch && !execute.has(edge.targetNodeId)) || (scope && !scope.has(edge.targetNodeId))) continue;
      if (edge.targetPortId==='image' && starts.has(edge.targetNodeId))continue;
      if (manualNodes.has(edge.sourceNodeId) && execute.has(edge.targetNodeId)) {
        plan.blockers.push(`「${nodes.get(edge.sourceNodeId)!.title}」需先在剪辑页面导出，再执行下游节点。`);
      }
      if (reused.has(edge.sourceNodeId) && !agents.get(edge.sourceNodeId)!.outputs[edge.sourcePortId]?.length) {
        plan.blockers.push(`上游 ${edge.sourceNodeId} 的 ${edge.sourcePortId} 没有可复用输出。`);
      }
    }
  } catch (error) { plan.blockers.push(error instanceof Error ? error.message : String(error)); }
  return plan;
}

export function applyCanvasJobResult(project: VideoProject, nodeId: string, job: VideoStudioJob): VideoProject {
  if (job.projectId !== project.id || job.nodeId !== nodeId) throw new Error("任务结果与画布 Agent 不匹配。");
  const next = cloneVideoProject(project);
  const node = next.graph.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`Agent ${nodeId} 不存在。`);
  // An edit can invalidate a completed job before its last observer fires.
  if((node.status==='stale'||node.status==='blocked')&&node.jobId===job.id)return next;
  node.jobId = job.id;
  node.status = job.status === "submitting" ? "queued" : job.status;
  if (job.status === "succeeded") {
    const kind: AssetKind = node.capabilityId.startsWith("image.") ? "image" : node.capabilityId.startsWith("video.") ? "video"
      : node.capabilityId.startsWith("audio.") ? "audio" : node.capabilityId.startsWith("subtitle.") ? "caption" : "document";
    const parents = [...new Set(next.graph.edges.filter(edge => edge.targetNodeId === nodeId)
      .flatMap(edge => next.graph.nodes.find(source => source.id === edge.sourceNodeId)?.outputAssetIds ?? []))];
    const priorOutputs = node.outputAssetIds;
    if(node.capabilityId==='video.generate' && node.params.continuousBoardId){
      const frames=continuousInput(next,node).pictures;
      parents.splice(0,parents.length,...frames.flatMap(f=>f.asset?[f.asset.id]:[]));
    }
    if(node.capabilityId==='video.generate' && node.params.timedShot && job.previousFrameId){
      parents.splice(0,parents.length,job.previousFrameId);
      if(job.identityFrameId && job.identityFrameId!==job.previousFrameId)parents.push(job.identityFrameId);
    }
    if(node.capabilityId==='image.generate' && node.params.timedShot){
      // Legacy jobs may have been generated out of order without a reference.
      if(job.previousFrameId && !parents.includes(job.previousFrameId))parents.push(job.previousFrameId);
    }
    // Generated video providers return the requested duration in the node
    // contract even when their media response omits container metadata. Keep
    // that verified contract on the asset so the Agent and timeline editor can
    // compose clips without asking the user to restate it or guessing.
    const rawDuration = node.params.duration ?? node.params.durationSeconds;
    const requestedDuration = node.capabilityId === "video.generate" &&
      typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration : undefined;
    node.outputAssetIds = job.outputs.map((output, index) => {
      const id = `${job.id}_output_${index + 1}`;
      next.assetIndex[id] = { id, kind: output.text ? "text" : kind, name: `${node.title} 结果 ${index + 1}`, uri: output.uri,
        ...(output.localVideoUri ? {localVideoUri:output.localVideoUri} : {}),
        ...(output.text ? { text: output.text } : {}),
        ...(output.checksum ? { checksum: output.checksum } : {}), ...(output.mimeType ? { mimeType: output.mimeType } : {}),
        ...(requestedDuration !== undefined ? { durationSeconds: requestedDuration } : {}),
        provenance: { source: "generated", nodeId, revisionId: job.revisionId, providerConnectionId: job.connectionId,
          ...(job.modelId ? { modelId: job.modelId } : {}), ...(job.remoteTaskId ? { providerTaskId: job.remoteTaskId } : {}),
          ...(typeof node.params.prompt === "string" ? { prompt: node.params.prompt } : {}), params: structuredClone(node.params), parentAssetIds: parents },
        createdAt: job.updatedAt };
      return id;
    });
    if (!node.params.timedShot && priorOutputs.length &&
        JSON.stringify(priorOutputs)!==JSON.stringify(node.outputAssetIds)) {
      invalidateDraftPath(next,[nodeId],true);
    }
    if (node.capabilityId === 'image.generate' && node.params.timedShot && priorOutputs.length &&
        JSON.stringify(priorOutputs) !== JSON.stringify(node.outputAssetIds)) {
      const children = new Set(next.graph.edges.filter(e => e.sourceNodeId === node.id && !isRowFrame(e,node)).map(e => e.targetNodeId));
      const boardId=readTimedShot(node)?.boardId;
      if(boardId)for(const n of next.graph.nodes)if(n.params.continuousBoardId===boardId)children.add(n.id);
      invalidateDraftPath(next, next.graph.nodes.filter(n => children.has(n.id) && ['succeeded','cached'].includes(n.status)).map(n => n.id));
    }
    if (node.capabilityId === "video.generate") {
      const shot = readShotContinuity(node);
      const firstVideoAssetId = node.outputAssetIds.find(id => next.assetIndex[id]?.kind === "video");
      if (shot && firstVideoAssetId) {
        for (const downstream of next.graph.nodes) {
          const downstreamShot = readShotContinuity(downstream);
          if (downstreamShot?.prevShotId !== shot.shotId) continue;
          downstream.params = {
            ...downstream.params,
            continuity: { ...downstreamShot, previousShotAssetId: firstVideoAssetId, referenceVideoAssetId: firstVideoAssetId }
          };
        }
      }
    }
  }
  next.updatedAt = job.updatedAt;
  return next;
}
