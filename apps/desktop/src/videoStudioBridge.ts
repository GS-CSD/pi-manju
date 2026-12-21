import type { FullSceneJob, FullSceneStartInput, FullSceneTarget, FullSceneLookup, FullSceneReviewInput, FullSceneReviewResult } from './canvas/scene/fullSceneTypes';
import type { FullSceneAutomationStart, FullSceneAutomationLookup, FullSceneAutomationTask } from './canvas/scene/fullSceneAutomationTypes';
import type { NodeAutomationStart, NodeAutomationLookup, NodeAutomationTask } from './canvas/execution/nodeAutomationTypes';
import type { DiscoveredModel } from "@jarvis/runtime/videoStudio/providerHub";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { AutonomousNodeRun, StartAutonomousNode } from "./agent/autonomous/autonomousNodeTypes";
import type { ShotAnalysisRequest, ShotAnalysisResult } from "./shotQualityAnalysisService";
import type { ShotContinuationContextInput, ShotContinuationContext, ShotContinuationRequest, ShotContinuationReply } from "./shotContinuation";
import type { CanvasWorkflowConnection, CanvasWorkflowEvent, CanvasWorkflowRun, StartCanvasWorkflowInput, VideoProject } from "@jarvis/runtime/videoStudio/browser";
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
  stopWorkflow: "jarvis:videoStudio:stopWorkflow"
} as const;

export type VideoStudioBridge = {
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
  stopWorkflow?(id: string): Promise<CanvasWorkflowRun>;
  getProviderLayout?():Promise<import('./providerLayoutStore').ProviderLayout>;
  updateProviderLayout?(input:import('./providerLayoutStore').ProviderLayoutChange):Promise<import('./providerLayoutStore').ProviderLayout>;
  getModelVisibility?():Promise<import('./modelVisibilityStore').ModelVisibilitySnapshot>;
  updateModelVisibility?(input:import('./modelVisibilityStore').ModelVisibilityChange):Promise<import('./modelVisibilityStore').ModelVisibilitySnapshot>;
  listProviders(): Promise<ProviderConnectionSummary[]>;
  saveProvider(input: SaveProviderConnectionInput): Promise<ProviderConnectionSummary>;
  addProviderCredential(input: AddProviderCredentialInput): Promise<ProviderConnectionSummary>;
  setProviderCredentialEnabled(input: SetProviderCredentialEnabledInput): Promise<ProviderConnectionSummary>;
  deleteProviderCredential(input: DeleteProviderCredentialInput): Promise<ProviderConnectionSummary>;
  setModelCapabilityStatus(input: SetModelCapabilityStatusInput): Promise<DiscoveredModel>;
  deleteProvider(connectionId: string): Promise<void>;
  discoverModels(connectionId: string): Promise<DiscoveredModel[]>;
  listModels(connectionId: string): Promise<DiscoveredModel[]>;
  submitNode(input: SubmitVideoStudioNodeInput): Promise<VideoStudioJob>;
  pollJob(jobId: string): Promise<VideoStudioJob>;
  resumeNode(input: ResumeVideoStudioNodeInput): Promise<VideoStudioJob>;
  cancelJob(jobId: string): Promise<VideoStudioJob>;
  getVideoTail?(input:import('./media/videoTailPreview').TailPreviewInput):Promise<import('@jarvis/runtime/videoStudio/browser').StudioAsset>;
  inspectLibTVJob?(input:{jobId:string;projectId:string;nodeId:string}):Promise<{status:"ready"|"failed"|"pending"}>;
  recoverLibTVJob?(input:{jobId:string;projectId:string;nodeId:string}):Promise<VideoStudioJob>;
  getJob(jobId: string): Promise<VideoStudioJob | undefined>;
};
