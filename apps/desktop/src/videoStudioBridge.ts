import type { FullSceneJob, FullSceneStartInput, FullSceneTarget, FullSceneLookup, FullSceneReviewInput, FullSceneReviewResult } from './canvas/scene/fullSceneTypes';
import type { FullSceneAutomationStart, FullSceneAutomationLookup, FullSceneAutomationTask } from './canvas/scene/fullSceneAutomationTypes';
import type { NodeAutomationStart, NodeAutomationLookup, NodeAutomationTask } from './canvas/execution/nodeAutomationTypes';
import type { DiscoveredModel } from "@jarvis/runtime/videoStudio/providerHub";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { AutonomousNodeRun, StartAutonomousNode } from "./agent/autonomous/autonomousNodeTypes";
import type { ShotAnalysisRequest, ShotAnalysisResult } from "./shotQualityAnalysisService";
import type { ShotContinuationContextInput, ShotContinuationContext, ShotContinuationRequest, ShotContinuationReply } from "./shotContinuation";
import type { CanvasWorkflowConnection, CanvasWorkflowEvent, CanvasWorkflowRun, WorkflowQueueCommand, WorkflowPerformance, WorkflowPerformanceInput, StartCanvasWorkflowInput, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type {
  AddProviderCredentialInput,
  ProviderConnectionSummary,
  SaveProviderConnectionInput,
  SetModelCapabilityStatusInput
} from "./videoStudioService";

export type SubmitVideoStudioNodeInput = { project: VideoProject; nodeId: string; acknowledgedUnknownJobId?: string };
export type ResumeVideoStudioNodeInput = SubmitVideoStudioNodeInput & { jobId: string };
export type SetProviderCredentialEnabledInput = {
  connectionId: string;
  alias: string;
  enabled: boolean;
};
export type DeleteProviderCredentialInput = Omit<SetProviderCredentialEnabledInput, "enabled">;

export const VIDEO_STUDIO_CHANNELS = {
  listProviders: "jarvis:videoStudio:listProviders",
  saveProvider: "jarvis:videoStudio:saveProvider",
  addProviderCredential: "jarvis:videoStudio:addProviderCredential",
  setProviderCredentialEnabled: "jarvis:videoStudio:setProviderCredentialEnabled",
  deleteProviderCredential: "jarvis:videoStudio:deleteProviderCredential",
  setModelCapabilityStatus: "jarvis:videoStudio:setModelCapabilityStatus",
  deleteProvider: "jarvis:videoStudio:deleteProvider",
  checkOriginalVideo: "jarvis:videoStudio:checkOriginalVideo",
  probeProvider: "jarvis:videoStudio:probeProvider",
  discoverModels: "jarvis:videoStudio:discoverModels",
  listModels: "jarvis:videoStudio:listModels",
  submitNode: "jarvis:videoStudio:submitNode",
  pollJob: "jarvis:videoStudio:pollJob",
  resumeNode: "jarvis:videoStudio:resumeNode",
  cancelJob: "jarvis:videoStudio:cancelJob",
  getVideoTail: "jarvis:videoStudio:getVideoTail",
  inspectLibTVJob: "jarvis:videoStudio:inspectLibTVJob",
  recoverLibTVJob: "jarvis:videoStudio:recoverLibTVJob",
  getJob: "jarvis:videoStudio:getJob",
  startWorkflow: "jarvis:videoStudio:startWorkflow",
  getWorkflow: "jarvis:videoStudio:getWorkflow",
  getWorkflowPerformance: "jarvis:videoStudio:getWorkflowPerformance",
  controlWorkflow: "jarvis:videoStudio:controlWorkflow",
  stopWorkflow: "jarvis:videoStudio:stopWorkflow"
} as const;

function performanceId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(value)
    && !value.includes("..") && !Object.hasOwn(Object.prototype, value) && value !== "prototype";
}

export function safeSharedConnection(value: unknown): value is string {
  return performanceId(value) && !/^(sk-|bearer|token|api[_-]?key)/i.test(value);
}

export function workflowPerformanceInput(input: unknown): WorkflowPerformanceInput {
  const invalid = new Error("无效的工作流统计参数。");
  if (!input || typeof input !== "object" || Object.getPrototypeOf(input) !== Object.prototype
    || !Object.hasOwn(input, "projectId") || !Object.hasOwn(input, "minutes")
    || Reflect.ownKeys(input).some(key => key !== "projectId" && key !== "minutes" && key !== "connectionId")) throw invalid;
  const { projectId, minutes } = input as WorkflowPerformanceInput;
  const connectionId = Object.hasOwn(input, "connectionId") ? (input as WorkflowPerformanceInput).connectionId : undefined;
  if (!performanceId(projectId) || ![1, 5, 15, 60].includes(minutes)
    || (connectionId !== undefined && !performanceId(connectionId))) throw invalid;
  return connectionId === undefined ? { projectId, minutes } : { projectId, minutes, connectionId };
}

// Rebuild nested receipts: neither provider metadata nor raw task errors belong on the wire.
export function publicWorkflowPerformance(projectId: string, value: WorkflowPerformance): WorkflowPerformance {
  const invalid = new Error("工作流统计不可用。");
  function number(v: number) { if (!Number.isFinite(v)) throw invalid; return v; }
  function flag(v: boolean) { if (typeof v !== "boolean") throw invalid; return v; }
  function id(v: string) { if (!performanceId(v)) throw invalid; return v; }
  function reason(v: string) {
    return typeof v === "string" && /^(HTTP 429|failed|cancelled|原任务状态未知，需核对|需核对原任务|连接限流|等待安全重试|本次未派发|已暂停派发|流程并发已满|提交槽已满|等待连接冷却|等待自适应窗口|等待 \d+ 个上游结果|等待同一 LibTV 画布|连接并发已满|Codex 生图并发已满|服务并发已满)$/.test(v)
      ? v : "状态异常";
  }
  function duration({ n, p50, p95 }: WorkflowPerformance["queueMs"]) {
    return { n: number(n), ...(p50 === undefined ? {} : { p50: number(p50) }), ...(p95 === undefined ? {} : { p95: number(p95) }) };
  }
  function count(n: number, max = Number.MAX_SAFE_INTEGER) {
    if (!Number.isSafeInteger(n) || n < 0 || n > max) throw invalid;
    return n;
  }
  if (value.projectId !== projectId || (value.shared && value.shared.length > 128)) throw invalid;
  const { live } = value, { slots } = live;
  return {
    projectId, now: number(value.now), startedAt: number(value.startedAt), truncated: flag(value.truncated),
    success: number(value.success), failed: number(value.failed), cancelled: number(value.cancelled),
    attempts: number(value.attempts), retries: number(value.retries), rateLimited: number(value.rateLimited), perMinute: number(value.perMinute),
    queueMs: duration(value.queueMs), executionMs: duration(value.executionMs), connections: value.connections.map(id),
    ...(value.shared === undefined ? {} : { shared: value.shared.map(row => {
      if (!safeSharedConnection(row.connectionId) || !row.queryLimit) throw invalid;
      return { connectionId: row.connectionId, querying: count(row.querying, 4), queryLimit: count(row.queryLimit, 4),
        waiting: count(row.waiting), perMinute: count(row.perMinute, 600),
        ...(row.nextAt === undefined ? {} : { nextAt: count(row.nextAt) }),
        ...(row.retryAt === undefined ? {} : { retryAt: count(row.retryAt) }) };
    }) }),
    issues: value.issues.map(issue => ({ nodeId: id(issue.nodeId), connectionId: id(issue.connectionId), at: number(issue.at), reason: reason(issue.reason) })),
    live: {
      paused: flag(live.paused), now: number(live.now), ...(live.etaMs === undefined ? {} : { etaMs: number(live.etaMs) }),
      slots: { submitting: number(slots.submitting), remote: number(slots.remote), polling: number(slots.polling),
        maxSubmitting: number(slots.maxSubmitting), maxRemote: number(slots.maxRemote), maxPolling: number(slots.maxPolling) },
      nodes: live.nodes.map(({ nodeId, phase, priority, critical, reason: text, dueAt }) => {
        if (!["waiting", "ready", "submitting", "remote", "polling", "cooldown", "unresolved", "done", "failed"].includes(phase)) throw invalid;
        return { nodeId: id(nodeId), phase, priority: number(priority), critical: flag(critical),
          ...(text === undefined ? {} : { reason: reason(text) }), ...(dueAt === undefined ? {} : { dueAt: number(dueAt) }) };
      }),
      connections: live.connections.map(({ connectionId, perMinute, adaptive, limit, busy, cooldownUntil, state }) => {
        if (!["closed", "open", "half-open"].includes(state)) throw invalid;
        return { connectionId: id(connectionId), perMinute: number(perMinute), adaptive: flag(adaptive), limit: number(limit), busy: number(busy), state,
          ...(cooldownUntil === undefined ? {} : { cooldownUntil: number(cooldownUntil) }) };
      }),
    },
  };
}

export function isWorkflowQueueCommand(input: unknown): input is WorkflowQueueCommand {
  if (!input || typeof input !== "object" || Array.isArray(input)) return false;
  const value = input as Record<string, unknown>;
  const id = (field: unknown) => typeof field === "string" && field.length > 0 && field.trim() === field;
  const integer = (field: unknown, min: number, max: number) =>
    typeof field === "number" && Number.isSafeInteger(field) && field >= min && field <= max;
  const exact = (...extra: string[]) => {
    const keys = ["type", "runId", "projectId", "baseRevision", "sequence", ...extra];
    return keys.length === Object.keys(value).length && keys.every(key => Object.hasOwn(value, key));
  };
  if (!id(value.runId) || !id(value.projectId) || !id(value.baseRevision) || !integer(value.sequence, 0, Number.MAX_SAFE_INTEGER)) return false;
  switch (value.type) {
    case "pause": case "resume": case "reconcile": return exact();
    case "priority": return exact("nodeId", "priority") && id(value.nodeId) && integer(value.priority, -5, 5);
    case "policy": return exact("connectionId", "perMinute", "adaptive") && id(value.connectionId)
      && integer(value.perMinute, 0, 600) && typeof value.adaptive === "boolean";
    default: return false;
  }
}

export type VideoStudioBridge = {
  reviewCreativeTask?(input:import('./canvas/execution/creativeTaskAdapter').CreativeReview):Promise<{review:{source:'human';accepted:boolean;note:string;objectNames:string[];frames:number[];taskId:string;sampleId:string;at:string};baseRevision:string}>;
  startCreativeTask?(input:import('./canvas/execution/creativeTaskAdapter').CreativeStart):Promise<import('./canvas/execution/creativeTaskAdapter').CreativeTask>;
  getCreativeTask?(input:{projectId:string;nodeId:string;taskId?:string}):Promise<import('./canvas/execution/creativeTaskAdapter').CreativeTask|undefined>;
  cancelCreativeTask?(input:{projectId:string;nodeId:string;taskId:string}):Promise<import('./canvas/execution/creativeTaskAdapter').CreativeTask|undefined>;
  startBlenderProduction?(input: import('@jarvis/runtime/videoStudio/browser').BlenderProductionCommand): Promise<import('./canvas/scene/blenderProductionBridge').PublicBlenderProductionTask>;
  getBlenderProduction?(input: {projectId:string;id:string}): Promise<import('./canvas/scene/blenderProductionBridge').PublicBlenderProductionTask>;
  cancelBlenderProduction?(input: {projectId:string;id:string}): Promise<import('./canvas/scene/blenderProductionBridge').PublicBlenderProductionTask>;
  startCodeMotionRender?(input:import('./canvas/motion/types').MotionRenderStart):Promise<import('./canvas/motion/types').MotionRenderTask>;
  getCodeMotionRender?(input:import('./canvas/motion/types').MotionTaskRef):Promise<import('./canvas/motion/types').MotionRenderTask|undefined>;
  cancelCodeMotionRender?(input:import('./canvas/motion/types').MotionTaskRef):Promise<import('./canvas/motion/types').MotionRenderTask|undefined>;
  startNodeAgentTask?(input: NodeAutomationStart): Promise<NodeAutomationTask>;
  getNodeAgentTask?(input: NodeAutomationLookup): Promise<NodeAutomationTask | undefined>;
  cancelNodeAgentTask?(input: NodeAutomationLookup & { nodeId: string; taskId: string }): Promise<NodeAutomationTask | undefined>;
  getSceneStartState?(): Promise<'ready' | 'agent' | 'render' | 'task'>;
  startFullSceneAutomation?(input: FullSceneAutomationStart): Promise<FullSceneAutomationTask>;
  getFullSceneAutomation?(input: FullSceneAutomationLookup): Promise<FullSceneAutomationTask | undefined>;
  cancelFullSceneAutomation?(input: FullSceneAutomationLookup & {nodeId:string;taskId:string}): Promise<FullSceneAutomationTask>;
  startFullScene?(input: FullSceneStartInput): Promise<FullSceneJob>;
  getFullScene?(input: FullSceneLookup): Promise<FullSceneJob | undefined>;
  cancelFullScene?(input: FullSceneTarget): Promise<FullSceneJob>;
  reviewFullScene?(input: FullSceneReviewInput): Promise<FullSceneReviewResult>;
  getMediaStorageStatus?(): Promise<import('./media/mediaStorageTypes').MediaStorageStatus>;
  uploadReferenceVideo?(input: import('./media/mediaStorageTypes').UploadReferenceVideoInput): Promise<import('./media/mediaStorageTypes').UploadedReferenceVideo>;
  uploadReferenceImage?(input: import('./media/mediaStorageTypes').UploadReferenceImageInput): Promise<import('./media/mediaStorageTypes').UploadedReferenceImage>;
  startLocalModel?(input:{project:import("@jarvis/runtime/videoStudio/browser").VideoProject;nodeId:string;approved:true}):Promise<import("@jarvis/runtime/videoStudio/browser").BlenderModelingJob>;
  getLocalModel?(id:string):Promise<import("@jarvis/runtime/videoStudio/browser").BlenderModelingJob|undefined>;
  cancelLocalModel?(id:string):Promise<void>;
} & Partial<ReturnType<typeof import("./imageBlasterBridge").createImageBlasterHost>["api"]> & {
  getScriptPlanningProgress?(input:{projectId:string;nodeId:string}):Promise<Awaited<ReturnType<typeof import('./scriptPlanningProgress').getScriptPlanningProgress>>>;
  getPiSystemTools?(): Promise<import("./agent/tools/systemTools").PiToolDescriptor[]>;
  getPiWorkspaceStatus?(): Promise<import("./agent/tools/workspaceTools").PiWorkspaceStatus>;
  loadToolHistory?(input:{projectId:string;requestId:string}):Promise<import("./agent/tools/systemTools").PiToolAudit[]>;
  getCodexReconnect?(requestId:string):Promise<{attempt:number;limit:number;stage?:string;delayMs?:number}|undefined>;
  getPiToolAudit?(requestId?: string): Promise<import("./agent/tools/systemTools").PiToolAudit[]>;
  getPiToolApprovals?(projectId: string): Promise<import("./agent/tools/approvals").PiToolApproval[]>;
  resolvePiToolApproval?(input: import("./agent/tools/approvals").PiToolApprovalDecision): Promise<void>;
  prepareLocalCodexLink?():Promise<{confirmationId:string;accountHint:string}>;
  linkLocalCodexAccount?(ticket:string):Promise<import("./agent/pi/subscriptionAccounts").SubscriptionAccount>;
  getLocalCodexLogin?():Promise<import("./agent/pi/localCodexLogin").LocalCodexLogin>;
  libtvInstall?(action:'status'|'start'):Promise<import('./libtvInstallTypes').LibTVInstallation>;
  libtvAccount?(action:'status'|'login'|'refresh'):Promise<import('@jarvis/runtime/videoStudio/browser').LibTVStatus>;
  libtvModel?(input:{connectionId:string;modelId:string}):Promise<import('@jarvis/runtime/videoStudio/browser').LibTVSpec>;
  copilotAccount?(action:"status"|"start"|"cancel"|"disconnect"):Promise<import("./agent/pi/chatGptAccount").ChatGptAccountState & {catalogNotice?:string}>;
  listChatGptAccounts?(): Promise<import("./agent/pi/subscriptionAccounts").SubscriptionAccount[]>;
  addChatGptAccount?(name:string): Promise<import("./agent/pi/subscriptionAccounts").SubscriptionAccount>;
  updateChatGptAccount?(input:import("./agent/pi/subscriptionAccounts").SubscriptionAccount): Promise<import("./agent/pi/subscriptionAccounts").SubscriptionAccount>;
  removeChatGptAccount?(id:string): Promise<void>;
  getChatGptAccount?(id?:string): Promise<import("./agent/pi/chatGptAccount").ChatGptAccountState>;
  startChatGptLogin?(id?:string): Promise<import("./agent/pi/chatGptAccount").ChatGptAccountState>;
  cancelChatGptLogin?(id?:string): Promise<import("./agent/pi/chatGptAccount").ChatGptAccountState>;
  disconnectChatGptAccount?(id?:string): Promise<import("./agent/pi/chatGptAccount").ChatGptAccountState>;
  getPiStudioAgentStatus?(): Promise<import("./agent/pi/agentService").PiStudioStatus>;
  askPiStudioAgent?(input: import("./agent/pi/agentService").PiStudioAgentInput): Promise<import("./agent/pi/agentService").PiStudioAgentReply>;
  cancelPiStudioAgent?(requestId: string): Promise<void>;
  getProjectPiInstance?(projectId: string): Promise<import("./canvas/history/studioNodeHistory").ProjectPiInstance>;
  listModelingVersions?(input:{projectId:string;nodeId:string;before?:number}):Promise<import("./projectDatabase").ModelingVersion[]>;
  loadNodeHistory?(input: import("./canvas/history/studioNodeHistory").LoadNodeHistoryInput): Promise<import("./canvas/history/studioNodeHistory").NodeHistoryPage>;
  getNodeHistoryDetail?(input: { projectId: string; sequence: number }): Promise<import("./canvas/history/studioNodeHistory").NodeHistoryDetail | undefined>;
  loadStudioChat?(input: import("./projectDatabase").LoadStudioChatInput): Promise<import("./projectDatabase").StudioChatPage>;
  appendStudioChat?(input: import("./projectDatabase").AppendStudioChatInput): Promise<void>;
  loadProjectCatalog?(input?: import("./studioProjectInfo").ProjectCatalogInput): Promise<import("./studioProjectInfo").ProjectCatalog>;
  loadProjectLibrary?(input?: import("./projectDatabase").LoadProjectLibraryInput): Promise<import("./projectDatabase").ProjectLibrary>;
  saveStoredProject?(input: import("./projectDatabase").SaveStoredProjectInput): Promise<import("./projectDatabase").StoredStudioProject>;
  getStoredProject?(id: string): Promise<import("./projectDatabase").StoredStudioProject | undefined>;
  removeStoredProject?(input: import("./projectDatabase").RemoveStoredProjectInput): Promise<void>;
  deleteStoredProject?(input: import("./projects/projectDeletion").DeleteStoredProjectInput): Promise<import("./projects/projectDeletion").ProjectDeletionResult>;
  finishStoredProjectDeletion?(input: import("./projects/projectDeletion").DeleteStoredProjectInput): Promise<import("./projects/projectDeletion").ProjectDeletionResult>;
  getBlenderRenderCapabilities?(): Promise<{ formats: string[]; available: boolean; message: string }>;
  getBlenderGatewayStatus?(): Promise<import('./canvas/scene/blenderGatewayTypes').BlenderGatewayStatus>;
  captureBlenderEvidence?(input: import('./canvas/scene/blenderGatewayTypes').CaptureBlenderEvidenceInput): Promise<{ evidenceId: string }>;
  reviewBlenderEvidence?(input: import('./canvas/scene/blenderGatewayTypes').ReviewBlenderEvidenceInput): Promise<ShotAnalysisResult & { evidenceId: string }>;
  getSceneReviewEvidence?(input: import('./canvas/scene/sceneReviewTypes').GetSceneReviewEvidenceInput): Promise<import('./canvas/scene/sceneReviewTypes').SceneReviewEvidenceDetail | undefined>;
  recordMediaEvidence?(input: import('./canvas/scene/sceneReviewTypes').MediaEvidenceInput): Promise<{ evidenceId: string }>;
  reviewMediaEvidence?(input: import('./canvas/scene/sceneReviewTypes').ReviewMediaEvidenceInput): Promise<ShotAnalysisResult & { evidenceId: string }>;
  listSceneReviewEvidence?(input: import('./canvas/scene/sceneReviewTypes').ListSceneReviewEvidenceInput): Promise<import('./canvas/scene/sceneReviewTypes').SceneReviewEvidenceSummary[]>;
  searchFreeAssets?(input:{projectId:string;keywords:string[];online:boolean;provider?:'polyhaven'|'ambientcg';refresh?:boolean}):Promise<import('@jarvis/runtime/videoStudio/browser').AssetSearchResult>;
  downloadFreeAsset?(input:{projectId:string;assetId:string;resolution:'2k'|'4k';online:boolean}):Promise<import('@jarvis/runtime/videoStudio/browser').AssetDownload>;
  getFreeAsset?(input:{projectId:string;id:string}):Promise<import('@jarvis/runtime/videoStudio/browser').AssetDownload>;
  cancelFreeAsset?(input:{projectId:string;id:string}):Promise<import('@jarvis/runtime/videoStudio/browser').AssetDownload>;
  getModelingEngineCapabilities?(input?:{refresh:true}): Promise<import('./blenderSceneRenderService').BlenderCapability & { threeFrameExport?: boolean }>;
  renderModelingScene?(input: import('./blenderSceneRenderService').BlenderSceneRenderInput): Promise<import('./blenderSceneRenderService').BlenderSceneRenderResult>;
  startBlenderRender?(input: import("@jarvis/runtime/videoStudio/browser").StartBlenderRenderInput): Promise<import("@jarvis/runtime/videoStudio/browser").BlenderRenderJob>;
  getBlenderRender?(id: string): Promise<import("@jarvis/runtime/videoStudio/browser").BlenderRenderJob | undefined>;
  cancelBlenderRender?(id: string): Promise<void>;
  listJobs?(projectId?: string): Promise<VideoStudioJob[]>;
  startAutonomousNode?(input: StartAutonomousNode): Promise<AutonomousNodeRun>;
  analyzeShot?(input: ShotAnalysisRequest): Promise<ShotAnalysisResult>;
  getShotContinuationContext?(input: ShotContinuationContextInput): Promise<ShotContinuationContext>;
  draftShotContinuation?(input: ShotContinuationRequest): Promise<ShotContinuationReply>;
  getAutonomousNode?(id: string): Promise<AutonomousNodeRun | undefined>;
  listAutonomousNodes?(projectId: string): Promise<AutonomousNodeRun[]>;
  stopAutonomousNode?(id: string): Promise<AutonomousNodeRun>;
  onWorkflowChanged?(runId: string, listener: (event: CanvasWorkflowEvent) => void, onConnection?: (state: CanvasWorkflowConnection) => void): () => void;
  startWorkflow?(input: StartCanvasWorkflowInput): Promise<CanvasWorkflowRun>;
  getWorkflow?(id: string): Promise<CanvasWorkflowRun | undefined>;
  getWorkflowPerformance?(input: WorkflowPerformanceInput): Promise<WorkflowPerformance>;
  controlWorkflow?(input: WorkflowQueueCommand): Promise<CanvasWorkflowRun>;
  stopWorkflow?(id: string): Promise<CanvasWorkflowRun>;
  getProviderLayout?():Promise<import('./providerLayoutStore').ProviderLayout>;
  updateProviderLayout?(input:import('./providerLayoutStore').ProviderLayoutChange):Promise<import('./providerLayoutStore').ProviderLayout>;
  getModelVisibility?():Promise<import('./modelVisibilityStore').ModelVisibilitySnapshot>;
  updateModelVisibility?(input:import('./modelVisibilityStore').ModelVisibilityChange):Promise<import('./modelVisibilityStore').ModelVisibilitySnapshot>;
  verifyProjectImages?(input:{projectId:string;assetIds:string[]}):Promise<import('./media/verifyProjectImages').VerifiedProjectImage[]>;
  listProviders(): Promise<ProviderConnectionSummary[]>;
  saveProvider(input: SaveProviderConnectionInput): Promise<ProviderConnectionSummary>;
  addProviderCredential(input: AddProviderCredentialInput): Promise<ProviderConnectionSummary>;
  setProviderCredentialEnabled(input: SetProviderCredentialEnabledInput): Promise<ProviderConnectionSummary>;
  deleteProviderCredential(input: DeleteProviderCredentialInput): Promise<ProviderConnectionSummary>;
  setModelCapabilityStatus(input: SetModelCapabilityStatusInput): Promise<DiscoveredModel>;
  deleteProvider(connectionId: string): Promise<void>;
  probeProvider?(connectionId: string): Promise<import("./providerProbe").ProviderProbe>;
  discoverModels(connectionId: string): Promise<DiscoveredModel[]>;
  listModels(connectionId: string): Promise<DiscoveredModel[]>;
  submitNode(input: SubmitVideoStudioNodeInput): Promise<VideoStudioJob>;
  checkOriginalVideo?(input:import('./originalVideoCheck').OriginalVideoQuery):Promise<import('./originalVideoCheck').OriginalVideoState>;
  pollJob(jobId: string): Promise<VideoStudioJob>;
  resumeNode(input: ResumeVideoStudioNodeInput): Promise<VideoStudioJob>;
  cancelJob(jobId: string): Promise<VideoStudioJob>;
  getVideoTail?(input:import('./media/videoTailPreview').TailPreviewInput):Promise<import('@jarvis/runtime/videoStudio/browser').StudioAsset>;
  inspectLibTVJob?(input:{jobId:string;projectId:string;nodeId:string}):Promise<{status:"ready"|"failed"|"pending"}>;
  recoverLibTVJob?(input:{jobId:string;projectId:string;nodeId:string}):Promise<VideoStudioJob>;
  getJob(jobId: string): Promise<VideoStudioJob | undefined>;
};
