import type {WebModelingPlan} from '@jarvis/runtime/videoStudio/browser';
import {CanvasHistory,assignGroup,variation,localVersions} from './canvas/canvasEdits';
import {alignSelection,type Alignment} from './canvas/canvasViews';
import {ViewBookmarks} from './canvas/ViewBookmarks';
import {ModelAdviceDialog} from './canvas/ModelAdviceDialog';
import {AssetShelf} from './canvas/AssetShelf';
import {removeLocalRecord} from './canvas/assetShelfStore';
import {BatchShots,linkedBoards} from './canvas/BatchShots';
import {VisualLibrary} from './canvas/VisualLibrary';
import {lockCard} from './canvas/visualLibraryData';
import {MediaCheckDialog} from './canvas/MediaCheckDialog';
import {bindShotVisual} from './canvas/ShotVisuals';
import {DraftRecovery} from './projects/DraftRecovery';
import {AgentMonitor} from './agents/AgentMonitor';
import {FramePairDialog} from './canvas/FramePairDialog';
import {RecipeDialog} from './canvas/RecipeDialog';
import {AgentSelectionDialog} from './canvas/AgentSelectionDialog';
import {FullPreview,MediaTools} from './canvas/MediaTools';
import type {Settings as MediaSettings} from './canvas/mediaPresets';
import {VersionCompare} from './canvas/VersionCompare';
import './canvas/canvasEdits.css';
import {Layers3} from 'lucide-react';
import {ReferenceOrder} from './canvas/ReferenceOrder';
import {shotBasis,castSystemPrompt,parseCastAnalysis,portraitDraft,portraitBatch,readyPortraits,storyboardSystemPrompt,type ProviderBinding} from '@jarvis/runtime/videoStudio/browser';
import {pendingPortraitGroups,PortraitStage} from './canvas/PortraitStage';
import {imageSheets} from './modeling/storyboardImages';
import {AnchorImage,CanvasImageAnchors} from './canvas/CanvasImageAnchors';
import {CanvasCastPreview} from './canvas/CanvasCastPreview';
import {CastFaces,CastPanel,draftCast,portraitFor} from './canvas/ScriptCast';
import {readCharacter,characterVisual} from '@jarvis/runtime/videoStudio/browser';
import {previewImageUri} from './previewImageUri';
import { FrameDraftDialog } from './canvas/FrameDraftDialog';
import { buildFrameDrafts } from './canvas/frameDrafts';
import { prepareTailDraft } from './canvas/tailDraft';
import { VideoResultDialog, insertVideoCandidate, videoCandidates } from './editing/VideoResultDialog';
import {VideoProgressScope} from './canvas/VideoGenerationProgress';
import {VideoTailPanel,getVerifiedTail} from './canvas/VideoTailPanel';
import {shotStart,previousSegmentVideo} from '@jarvis/runtime/videoStudio/browser';
import {frameReport,describeQuality} from "./editing/exportTimelineMp4";
import {SegmentReview,pendingSegmentVideo} from "./agents/SegmentReview";
import {ScriptRecovery} from "./agents/ScriptRecovery";
import {ChatScriptDropZone} from "./agents/ChatScriptDropZone";
import {parseStudioChatCommand, studioChatHelp} from '../../studioConversation';
import {ChatCommandMenu} from './agents/ChatCommandMenu';
import {sceneMovie} from './modeling/sceneMovie';
import {libtvBoardBindings,mentionsLibTV,explicitSingle,providerOnly,previousMotionBrief,isLocalShot,promptStoryboard, parseStoryboardAnalysis, storyboardInput, scriptReference, needsScriptBody, isStoryboardRequest, parseTimedPrompt, modelFrameParams, sceneBoardInput, type ShotTableRow} from '@jarvis/runtime/videoStudio/browser';
import {useSceneFrames,SceneFramePicker,ThreeFramePicker,verifyFrameRun,type FrameOrder} from './modeling/SceneFrames';
import {ThreeStoryboardDelivery,threeSceneRequest} from './modeling/ThreeStoryboardDelivery';
import {storyboardImages} from './modeling/storyboardImages';
import {agentLayoutId,useProviderLayout,orderedForDisplay} from './providers/cindy/useProviderLayout';
import {preferenceKey,usePreferences,savePreference} from './providers/cindy/modelPreferences';
import {useHiddenModels,useVisibilityHost} from './providers/cindy/modelVisibility';
import {acceptsEndFrame,shotVideoAdapter,storyboardScenes,storyboardVideo} from '@jarvis/runtime/videoStudio/browser';
import {codexImageCatalog} from './providers/codexImageCatalog';
import {MotionRenderProgress} from './MotionRenderProgress';
import {useCodeMotionTask} from './useCodeMotionTask';
import { MotionBatchDialog } from './MotionBatchDialog';
import { codeVideoSource, motionProgramSchema } from '@jarvis/runtime/videoStudio/browser';
import {ThreeScenePanel} from './modeling/ThreeScenePanel';
import {threeSceneSchema,type ThreeScenePlan} from '@jarvis/runtime/videoStudio/browser';
import {copyCanvasNodes,pasteCanvasNodes,type CanvasClipboard} from "./canvas/canvasClipboard";
import { ModelingEnginePicker, useModelingEngine } from "./modeling/ModelingEnginePicker";
import { Fragment } from "react";
import { ModelingVersions, VersionPreview } from "./modeling/ModelingVersions";
import { assertIterationCurrent, iterationSnapshot, iterationChanges, type IterationBase } from "./modeling/modelingIteration";
import { CanvasDeletePicker } from "./canvas/CanvasDeletePicker";
import { ImageGenerationParams } from "./ImageGenerationParams";
import { ImageReferencePicker } from "./ImageReferencePicker";
import { flowNodes, flowEdges, nodeTypes, type StudioFlowNode } from "./canvas/StudioFlow";
import { StudioFlowCanvas } from './canvas/StudioFlowCanvas';
import { studioMotionDuration } from './canvas/studioMotion';
import { VideoFirstFrameReference, firstFrameParams } from "./VideoFirstFrameReference";
import { uploadFirstFrameImage } from "./uploadFirstFrameImage";
import { prepareVideoReferences,uploadVideoReference } from './prepareVideoReferences';
import { editingOutputSignature, finalEditingNode, finalEditingOperations } from './editing/finalEditingNode';
import { NodeGenerationControls } from "./NodeGenerationControls";
import { StudioNodeInspector, type StudioInspectorTab } from './canvas/StudioNodeInspector';
import { StudioNodeAgentPanel, type StudioNodeAgentAction } from './canvas/StudioNodeAgentPanel';
import { StudioNodeConnections } from './canvas/StudioNodeConnections';
import { studioPortLabel as portLabel } from './canvas/studioNodeUi';
import {prepareEditingReview} from "./editing/prepareEditingReview";
import { EditingNodeDialog } from "./editing/EditingNodeDialog";
import { connectMediaToEditing, editTimelineNode, attachEditingExport } from "./editing/editingNode";
import { downloadStudioBlob, saveBrowserPlayback } from "./studioMediaFiles";
import { ImageModelPreparation } from "./modeling/ImageModelPreparation";
import { CodeVideoDialog } from "./CodeVideoDialog";
import { canvasNodeDeleteOperations } from "./canvas/canvasNodeDelete";
import { ModelingDialog } from "./modeling/ModelingDialog";
import { FullScenePanel } from './modeling/FullScenePanel';
import { blankBlender, SceneDelivery, SceneActivity } from './modeling/SceneDelivery';
import { previousSceneFailure, taskFailureMessage } from './modeling/sceneFailure';
import type { AutomationModel } from './modeling/useFullSceneAutomation';
import { automationPhase } from './modeling/fullSceneAutomationLabels';
import { nodeTaskPhase, nodeTaskError } from './agents/nodeTaskLabels';
import { useFullSceneAutomation } from './modeling/useFullSceneAutomation';
import { fullSceneReviewReply } from './modeling/fullSceneReview';
import { readTimelineMediaDuration } from "./editing/timelineInsert";
import { isCanvasDeleteKey } from "./canvas/canvasDeleteKey";
import { VideoStylePanel } from "./VideoStylePanel";
import { matchScenePalette, styleDirections, type StyleProfile } from "./styleProfile";
import { blenderProductionProvenance } from './modeling/blenderProductionProvenance';
import { blenderProductionArtifactUrl } from "./modeling/BlenderProductionPanel";
import type { BlenderProductionTask } from "@jarvis/runtime/videoStudio/browser";
import { ScenePlanEditor } from "./modeling/ScenePlanEditor";
import { SceneReviewHistory } from './modeling/SceneReviewHistory';
import { BlenderGatewayEvidencePanel } from './modeling/BlenderGatewayEvidencePanel';
import { MediaEvidencePanel } from './production/MediaEvidencePanel';
import { captureMediaEvidence } from './mediaEvidence';
import { mediaReviewContextKey } from '@jarvis/runtime/videoStudio/browser';
import { assertSceneReviewCurrent } from './modeling/sceneReviewGuard';
import { sceneReviewContextKey, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { modelingPromptForVideo } from "./modeling/modelingPromptReuse";
import { FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { PiApprovalsPanel } from "./agents/PiApprovalsPanel";
import { HistoricalToolActivity, PiExecutionPanel } from "./agents/PiExecutionPanel";
import { PiModelPicker, piStudioModelKey as piModelKey } from "./providers/PiModelPicker";
import { compatibleModels, CHOICES_STORAGE_KEY, selectEngineModel, ENGINE_STORAGE_KEY, initialEngineSelection, isStudioEngine, reconcileEngineSelection, switchEngine } from "./providers/piEngineSelection";
import { StudioWorkflowStatus } from "./production/StudioWorkflowStatus";
import { ModelResultApply } from "./ModelResultApply";
import { agentProposalOutcome } from "./agents/agentProposalOutcome";
import { StudioAssetDetails, StudioNodeResults } from "./StudioNodeResults";
import { browserProjectStorage, forgetProject, loadStoredProject, prepareHistoryProject, readProjectHistorySnapshot, rememberProject, PROJECT_STORAGE_KEY } from "./projects/projectHistory";
import { useProjectPersistence } from "./projects/useProjectPersistence";
import { useProjectDatabase, hasMeaningfulProject } from "./projects/useProjectDatabase";
import { ProjectCenter } from "./projects/ProjectCenter";
import { applyProjectInfo, type ProjectInfo } from "../../studioProjectInfo";
import { useStudioChatHistory } from "./agents/useStudioChatHistory";
import type { ProjectPiInstance } from "../../canvas/history/studioNodeHistory";
import { importProjectArchive } from "./projects/projectArchive";
import { AutonomousNodeDialog } from "./agents/AutonomousNodeDialog";
import { NodeAgentTaskDialog } from './agents/NodeAgentTaskDialog';
import { ShotQualityAnalysisPanel } from "./production/ShotQualityAnalysisPanel";
import { ShotContinuationPanel } from "./production/ShotContinuationPanel";
import {
  applyProjectPatch,
  webModelingPlanSchema,
  fullBlenderSceneSchema,
  modelingScenePlanSchema,
  assertProductionNodeAllowed,
  applyCanvasJobResult as applyJobToProject,
  planCanvasWorkflow,
  isCanvasWorkflowActive,
  type CanvasWorkflowRun,
  type CanvasWorkflowConnection,
  buildStudioProductionFlow, findCanvasCycle, planCycleRepair,
  canConnectCanvasAgents, createCanvasConnectionCheck,
  resolveCanvasAgentInputs,
  createEmptyVideoProject,
  cloneVideoProject,
  createVideoStudioCapabilityRegistry,
  createVideoStudioPlannerPrompt,
  parseVideoProject,
  isVideoStudioGreeting,
  parseVideoStudioPlannerReply,
  type AssetKind,
  type DiscoveredModel,
  type ProjectPatchProposal,
  type StudioAsset,
  type StudioNode,
  type VisualConsistencyCard,
  type VideoProject
} from "@jarvis/runtime/videoStudio/browser";
import { buildShotContinuityRepairOperations, continuityParams, previousShotVideoNode, readShotContinuity } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { PiStudioStatus, PiThinkingLevel } from "../../agent/pi/agentService";
import type { ProviderConnectionSummary } from "../../videoStudioService";
import {
  Background,
  BackgroundVariant,
  MiniMap, type SelectionMode,
  type Edge,
  type ReactFlowInstance,
  type Connection,
  type NodeMouseHandler,
  type OnNodeDrag
} from "@xyflow/react";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronDown,
  MoreHorizontal,
  CircleAlert,
  Download,
  Clapperboard,
  FileText,
  Film,
  FolderOpen,
  Hand,
  History,
  Image as ImageIcon,
  Keyboard,
  Link2,
  LoaderCircle,
  Map as MapIcon, UsersRound,
  Maximize2,
  MousePointer2,
  Music2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Play,
  Type as TextIcon,
  Save,
  ArrowUpRight,
  CodeXml,
  Paperclip,
  ScanLine,
  Settings2,
  SquarePen,
  Server,
  Grid3X3,
  Network,
  Undo2,
  Sparkles,
  Upload,
  X
} from "lucide-react";
import type { AskAiConfig, AskAiRequest, AskAiResponse } from "../../llm";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { ProviderConfigDialog } from "./providers/ProviderConfigDialog";
import { StudioAddMenu } from "./canvas/StudioAddMenu";
import { StudioPanelResize } from "./StudioPanelResize";
import { clampEditorSize, EDITOR_PANEL_LIMITS, readEditorLayout, saveEditorLayout, type EditorPanelSize } from "./editorLayout";
import "./filmcraftWorkspace.css";
import { deleteLocalAssetFiles, loadLocalAssetFile, saveLocalAssetFiles } from "./localAssetStore";
import { StudioDeliveryDialog } from "./StudioDeliveryDialog";
import { NodeModelPicker } from "./providers/NodeModelPicker";
import { readWritingTextFile } from "./canvas/NodeWritingEditor";
import { supportsNodeCapability } from "@jarvis/runtime/videoStudio/browser";
import { watchCanvasWorkflow } from "./watchWorkflow";
import { arrangeCanvasNodes, positionsMatch, type LayoutPosition } from "./canvas/autoLayout";
import { parseCanvasCommand } from "./canvas/canvasCommand";
import {ShotChildEditor} from './canvas/ShotChildEditor';
import { StoryboardWorkbench } from './canvas/StoryboardWorkbench';
import { confirmTimedGeneration } from './canvas/confirmTimedGeneration';
import { prepareShotSubmission, type ShotSubmission } from './canvas/prepareShotSubmission';
import { StudioNodePromptEditor, nodePresentation, placeNewStudioNode } from "./canvas/StudioNodePresentation";
import "@xyflow/react/dist/style.css";
import "./videoStudio.css";
import "./projects/projectPiInstance.css";
import "./canvas/studioNodePresentation.css";
import "./canvas/nodeChainUi.css";
import "./canvas/nodeComposer.css";
import './canvas/nodeMotion.css';
import './canvas/studioNodePorts.css';
import './canvas/studioConnectionFeedback.css';
import './canvas/studioCanvasLayout.css';
import './studioSurface.css';
import './canvas/cuttingRoom.css';
import './canvas/canvasStudio.css';
import './canvas/inspectorSurface.css';
import './canvas/mediaFocus.css';

type VideoStudioProps = {
  askAi(request: AskAiRequest): Promise<AskAiResponse>;
  initialConfig?: AskAiConfig;
  onExit?(): void;
  initialProjectCenter?: boolean;
  initialCreationBrief?: string;
  initialContinueId?: string;
  initialPrompt?: string;
  providerBridge?: VideoStudioBridge;
  discoverCatalog?:import('./providers/cindy/DiscoveryPreview').DiscoverCatalog;
};

type StudioChatMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  localCommand?: boolean;
};

type SceneApproval={nodeId:string;route:AutomationModel;order?:FrameOrder};
type AfterFrames=SceneApproval|{nodeId:string;request:string;agentKey:string;order:FrameOrder};
type StoryboardTask = {portraitGroup?:string;source:string; direction:string; title:string; boardId?:string};
type PendingPlannerPatch = {
  editing?: {nodeId:string;exportMp4:boolean};
  proposal: ProjectPatchProposal & {
    summary: string;
    affectedNodeIds: string[];
    missingInputs: string[];
  };
  request: string;
  focusBoard?: string;
  storyboardRows?: ShotTableRow[];
  reviewedActors?: StudioNode[];
  iteration?: {base:IterationBase;changes:string[]};
  modelingReviewRound?: number;
  modelingReviewSource?: { nodeId: string; contextKey: string };
};

function IterationDraftPreview({pending}:{pending:PendingPlannerPatch}) {
  const [open,setOpen]=useState(false);
  const op=pending.proposal.operations.find(item=>item.type==="setNodeParams");
  const plan=modelingScenePlanSchema.safeParse(op?.params.modelingPlan);
  if(!pending.iteration||!plan.success)return null;
  const base=pending.iteration.base;
  const node:StudioNode={id:base.nodeId,title:base.title,capabilityId:"model.generate",capabilityVersion:"1",inputs:{},params:{},position:{x:0,y:0},status:"draft",approval:"required",outputAssetIds:[]};
  return <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>预览候选版本</summary>{open&&<VersionPreview node={node} plan={plan.data}/>}</details>;
}

type ModelingReviewSession = {
  projectId: string;
  nodeId: string;
  round: number;
  summaries: string[];
  trigger: number;
  active: boolean;
  requestId?: string;
  contextKey?: string;
};

type ExecutionModelOption = {
  connectionId: string;
  modelId: string;
  modelName: string;
  operationId: string;
};

type ActiveNodeJob = { job: VideoStudioJob; nodeId: string };

const capabilityRegistry = createVideoStudioCapabilityRegistry();
const validationCapabilities = capabilityRegistry.asValidationMap();
const plannerCapabilities = capabilityRegistry.list().map(record => record.definition);
const productionPhaseLabels = {
  requirements: "需求",
  preproduction: "策划",
  visuals: "视觉",
  motion: "动态",
  sound: "声音",
  edit: "剪辑",
  evaluation: "质检",
  delivery: "交付",
  production: "生产"
} as const;

function nowIso(): string {
  return new Date().toISOString();
}

function createInitialProject() {
  const createdAt = nowIso();
  const stored = loadStoredProject(browserProjectStorage, createdAt);
  return { ...stored, project: stored.project ?? createEmptyVideoProject({
    id: "project_current", title: "未命名视频", prompt: "等待用户定义视频需求",
    createdAt, initialRevisionId: "revision_initial"
  }) };
}

function createId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function assetIcon(kind: AssetKind): JSX.Element {
  if (kind === "image" || kind === "brand") return <ImageIcon size={17} />;
  if (kind === "video") return <Film size={17} />;
  if (kind === "audio") return <Music2 size={17} />;
  return <FileText size={17} />;
}

function ConsistencyCard({
  card,
  kind,
  assetIndex
}: {
  card: VisualConsistencyCard;
  kind: "character" | "scene";
  assetIndex: VideoProject["assetIndex"];
}): JSX.Element {
  const referenceAssets = (card.referenceAssetIds ?? [])
    .map(assetId => assetIndex[assetId])
    .filter((asset): asset is StudioAsset => Boolean(asset));
  const preview = referenceAssets.find(asset => asset.kind === "image");

  return (
    <article className={`studio-consistency-card is-${kind}`}>
      <div className="studio-consistency-preview">
        {preview ? <img alt={`${card.label} 参考图`} src={previewImageUri(preview.uri)} /> : (
          kind === "character" ? <span>{card.label.slice(0, 1).toUpperCase()}</span> : <ImageIcon size={17} />
        )}
      </div>
      <div className="studio-consistency-copy">
        <strong title={card.label}>{card.label}</strong>
        <p>{card.description}</p>
        <div className="studio-visual-anchors">
          {card.visualAnchors.map(anchor => <span key={anchor}>{anchor}</span>)}
        </div>
        {referenceAssets.length ? <small>{referenceAssets.length} 张参考素材</small> : null}
      </div>
    </article>
  );
}

function StudioAssetImage({ uri }: { uri: string }) {
  const [failedUri, setFailedUri] = useState("");
  return failedUri === uri ? <ImageIcon size={20} aria-label="素材暂不可用，需要恢复文件" /> : <img alt="" loading="lazy" src={previewImageUri(uri)} onError={() => setFailedUri(uri)} />;
}

function fileAssetKind(file: File): AssetKind {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "document";
}

function executionModelKey(option: Pick<ExecutionModelOption, "connectionId" | "modelId" | "operationId">): string {
  return JSON.stringify([option.connectionId, option.modelId, option.operationId]);
}

function approveNodeForExecution(
  project: VideoProject,
  nodeId: string,
  option: ExecutionModelOption,
  nextRevisionId: string,
  updatedAt: string
): VideoProject {
  const next = cloneVideoProject(project);
  const node = next.graph.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`Video Studio node ${nodeId} was not found.`);
  node.approval = "approved";
  node.providerBinding = {
    connectionId: option.connectionId,
    modelId: option.modelId,
    operationId: option.operationId
  };
  node.status = "queued";
  delete node.jobId;
  next.headRevision = nextRevisionId;
  next.updatedAt = updatedAt;
  return parseVideoProject(next);
}

export function VideoStudio({ askAi, initialConfig, onExit, discoverCatalog, providerBridge, initialProjectCenter = false, initialPrompt = "", initialCreationBrief, initialContinueId }: VideoStudioProps): JSX.Element {
  const [projectCenterOpen, setProjectCenterOpen] = useState(initialProjectCenter);
  // Consume launcher actions once. Returning to the library must not reopen the project.
  const [entry, setEntry] = useState(() => ({ initialCreationBrief, initialContinueId }));
  const [projectDeletionNotice, setProjectDeletionNotice] = useState('');
  const [initialProject] = useState(createInitialProject);
  const [project, setProject] = useState<VideoProject>(initialProject.project);
  const [startupWarning, setStartupWarning] = useState(initialProject.warning);
  const engineSelection=useModelingEngine(providerBridge);
  const [motionHostBusy,setMotionHostBusy]=useState(false);
  const [motionProgressOpen,setMotionProgressOpen]=useState(false);
  const [automationBusy, setAutomationBusy] = useState(false);
  const database = useProjectDatabase(project, providerBridge, (stored, metadata) => {
    // Active host automation keeps its exact source snapshot across browser refreshes.
    const preserve = metadata?.preserveHostRevision;
    const restored = projectCenterOpen || preserve ? stored : prepareHistoryProject(stored, nowIso());
    if (!projectCenterOpen && !preserve) restored.headRevision = revisionId();
    setProject(restored); setCanvasZoom(stored.graph.viewport.zoom);
    setWorkflowRunId(""); setWorkflowRun(undefined); setActiveNodeJob(undefined); recoveredJobIds.current.clear();
  }, { suspended: projectCenterOpen || automationBusy || motionHostBusy, onUpdate: setProject });
  const automation = useFullSceneAutomation({ project, bridge: providerBridge, ready: database.enabled && database.status === 'ready',
    flush: () => database.flush(false), adopt: database.adoptHostRevision, onBusy: setAutomationBusy });
  const motionExport=useCodeMotionTask({project,bridge:providerBridge,ready:database.enabled&&database.status==='ready',flush:()=>database.flush(false),adopt:database.adoptHostRevision,onBusy:setMotionHostBusy});
  const localPersistence = useProjectPersistence(project, initialProject.writable, !database.enabled);
  const projectSaveError = database.enabled ? database.error : localPersistence.projectSaveError;
  const historySaveError = database.enabled ? "" : localPersistence.historySaveError;
  const [databaseBusy, setDatabaseBusy] = useState(false);
  const databaseOperation = useRef(false);
  const databaseBlocked = database.enabled && (database.status !== "ready" || databaseBusy);
  useEffect(() => {
    if (database.enabled) { setHistoryProjects(database.records.map(record => record.project)); setHistoryWarnings(database.warnings); }
  }, [database.enabled, database.records, database.warnings]);
  const latestProject = useRef(project);
  useEffect(() => {
    if (projectCenterOpen || database.enabled && database.status !== "ready") return;
    const orphanIds = project.graph.nodes.filter(node => node.status === "queued" && !node.jobId).map(node => node.id);
    if (!orphanIds.length || !providerBridge?.listJobs) return;
    let disposed = false;
    void providerBridge.listJobs(project.id).then(jobs => {
      if (disposed) return;
      setProject(current => {
        if (current.id !== project.id) return current;
        let next = cloneVideoProject(current);
        for (const id of orphanIds) {
          const node = next.graph.nodes.find(item => item.id === id);
          if (!node || node.status !== "queued" || node.jobId) continue;
          const latest = jobs.filter(job => job.nodeId === id).sort((a,b) => b.createdAt.localeCompare(a.createdAt))[0];
          if (latest) next = applyJobToProject(next, id, latest);
          else node.status = "draft";
        }
        return next;
      });
    }).catch(() => { /* Keep the node locked when persisted task state cannot be checked. */ });
    return () => { disposed = true; };
  }, [project.id, providerBridge, database.enabled, database.status, projectCenterOpen]);
  const [layoutUndo, setLayoutUndo] = useState<{ projectId: string; before: LayoutPosition[]; after: LayoutPosition[] }>();
  const [layoutNotice, setLayoutNotice] = useState("");
  const [layoutFocus, setLayoutFocus] = useState(0);
  latestProject.current = project;
  const [localAssetsBusy, setLocalAssetsBusy] = useState(false);
  const [localAssetNotice, setLocalAssetNotice] = useState("");
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectTitle, setNewProjectTitle] = useState("");
  const [newProjectError, setNewProjectError] = useState("");
  const [projectPi, setProjectPi] = useState<ProjectPiInstance>();
  useEffect(() => {
    setProjectPi(undefined);
    if (!providerBridge?.getProjectPiInstance || database.status !== "ready" || !database.enabled || !hasMeaningfulProject(project)) return;
    let disposed = false;
    void providerBridge.getProjectPiInstance(project.id).then(instance => { if (!disposed) setProjectPi(instance); }).catch(() => { /* Never display another project's identity. */ });
    return () => { disposed = true; };
  }, [providerBridge, project.id, database.status, database.enabled]);
  const [historyError, setHistoryError] = useState("");
  const [historyWarnings, setHistoryWarnings] = useState<string[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyProjects, setHistoryProjects] = useState<VideoProject[]>([]);
  const historyImport = useRef<AbortController>();
  const importingFiles = useRef(false);
  const localAssetUrls = useRef(new globalThis.Map<string, string>());
  const missingLocalFiles = useRef(new Set<string>());
  const mounted = useRef(true);
  const [assetFilter, setAssetFilter] = useState<"all" | "image" | "video" | "audio">("all");
  const [prompt, setPrompt] = useState(initialPrompt);
  const [agentScriptUpload, setAgentScriptUpload] = useState<{ name: string; nodeId: string; characters: number; suggestion: string }>();
  const chatHistory = useStudioChatHistory(providerBridge, project.id, !database.enabled || database.status === "ready");
  const { messages, setMessages, conversationId } = chatHistory;
  const conversationScope = conversationId ? {conversationId} : {};
  const [chatHistoryOpen, setChatHistoryOpen] = useState(false);
  const composerDrafts = useRef(new Map<string, {text:string; file?:typeof agentScriptUpload}>());
  useEffect(() => { composerDrafts.current.clear(); setChatHistoryOpen(false); }, [project.id]);
  const [chatPane,setChatPane] = useState<HTMLDivElement|null>(null);
  const displayedChatProject = useRef("");
  const lastChatMessage = messages.at(-1);
  useEffect(() => {
    const element = chatPane;
    if (!element || !chatHistory.ready) return;
    if (displayedChatProject.current !== project.id || lastChatMessage?.role === "user" || element.scrollHeight - element.scrollTop - element.clientHeight < 180) element.scrollTop = element.scrollHeight;
    displayedChatProject.current = project.id;
  }, [chatPane, project.id, chatHistory.ready, lastChatMessage?.id]);
  const [iterationBase,setIterationBase]=useState<IterationBase>();
  useEffect(()=>{setIterationBase(undefined);},[project.id]);
  const [exportRevision,setExportRevision]=useState<string>();
  const editingProbe=useRef<AbortController>();
  useEffect(()=>()=>editingProbe.current?.abort(),[]);
  const [pendingPatch, setPendingPatch] = useState<PendingPlannerPatch>();
  const [modelingReview, setModelingReview] = useState<ModelingReviewSession>();
  const [sceneReviewHistoryRefresh, setSceneReviewHistoryRefresh] = useState(0);
  const [mediaEvidenceRefresh, setMediaEvidenceRefresh] = useState(0);
  const modelingReviewSession = useRef<ModelingReviewSession>();
  const stopModelingReview = useCallback(() => {
    const current = modelingReviewSession.current;
    modelingReviewSession.current = current ? { ...current, active: false, requestId: undefined, trigger: 0 } : undefined;
    setModelingReview(value => value ? { ...value, active: false, requestId: undefined, trigger: 0 } : value);
    if (current?.requestId) void providerBridge?.cancelPiStudioAgent?.(current.requestId).catch(() => {});
  }, [providerBridge]);
  const [planning, setPlanning] = useState(false);
  const [analyzingScript,setAnalyzingScript] = useState("");
  useEffect(()=>{
    const pane=chatPane;
    if(!pane)return;
    // Keep the latest reply visible as the composer grows, unless the reader
    // has scrolled back into history. Observe both idle and active turns.
    let pinned=pane.scrollHeight-pane.scrollTop-pane.clientHeight<36;
    const track=()=>{pinned=pane.scrollHeight-pane.scrollTop-pane.clientHeight<36;};
    const follow=()=>{if(pinned)pane.scrollTop=pane.scrollHeight;};
    pane.addEventListener("scroll",track,{passive:true});
    const changes=new MutationObserver(follow);
    changes.observe(pane,{childList:true,subtree:true,characterData:true});
    const resize=typeof ResizeObserver==='undefined'?undefined:new ResizeObserver(follow);
    resize?.observe(pane);
    return ()=>{pane.removeEventListener("scroll",track);changes.disconnect();resize?.disconnect();};
  },[chatPane,project.id]);
  const piEnabled = Boolean(providerBridge?.askPiStudioAgent && providerBridge.getPiStudioAgentStatus);
  const [savedProviders, setProviders] = useState<ProviderConnectionSummary[]>([]);
  const deepSeekConnection=savedProviders.find(p=>p.templateId==='deepseek-text' && p.baseUrl==='https://api.deepseek.com' && p.credentials.some(c=>c.enabled && c.health.status!=='blocked'))?.id;
  const [piStatus, setPiStatus] = useState<PiStudioStatus>();
  const [piSelection, setPiSelection] = useState(initialEngineSelection);
  const { choice: piChoice, engine: chatEngine } = piSelection;
  const piModels = useMemo(() => piStatus?.available ? compatibleModels(piStatus, chatEngine) : [], [piStatus, chatEngine]);
  const chosenPiModel = useMemo(() => piModels.find(model => piModelKey(model) === piChoice), [piModels, piChoice]);
  const setPiChoice = (choice: string) => setPiSelection(current => selectEngineModel(current, chatEngine, choice, piStatus));
  const changeAgentEngine = (engine: string) => {
    if (!isStudioEngine(engine)) return;
    try { localStorage.setItem(ENGINE_STORAGE_KEY, engine); } catch { /* Optional persistence. */ }
    setPiSelection(current => switchEngine(current, engine, piStatus));
  };
  useEffect(() => {
    if (!piSelection.initialized) return;
    try { localStorage.setItem(CHOICES_STORAGE_KEY, JSON.stringify(piSelection.choices)); } catch { /* Optional persistence. */ }
  }, [piSelection.choices, piSelection.initialized]);
  const piStatusSequence = useRef(0);
  const inFlightCatalog = useRef<Promise<void>>();
  const agentName = chatEngine === "codex" ? "Codex Agent" : chatEngine === "dsh" ? "DSH Agent" : "Pi Agent";
  const [piThinkingLevel, setPiThinkingLevel] = useState<PiThinkingLevel>(() => {
    try {
      const saved = localStorage.getItem("jarvis.videoStudio.piThinkingLevel");
      return saved && ["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto"].includes(saved) ? saved as PiThinkingLevel : "high";
    } catch { return "high"; }
  });
  const preferences=usePreferences();
  useVisibilityHost(providerBridge);
  const providerLayout=useProviderLayout(providerBridge);
  const layoutData=providerLayout?.data;
  const pickerModels=useMemo(()=>{
    const key=(m:typeof piModels[number])=>agentLayoutId(m.provider,deepSeekConnection);
    return orderedForDisplay(piModels,layoutData,key).map(model=>{
      const label=layoutData?.aliases[key(model)];
      return label?{...model,providerLabel:label}:model;
    });
  },[piModels,layoutData,deepSeekConnection]);
  const hiddenModels=useHiddenModels();
  const currentPreference=chosenPiModel ? preferenceKey(chosenPiModel.provider==='deepseek' && deepSeekConnection ? deepSeekConnection : chosenPiModel.provider,chosenPiModel.id) : undefined;
  const effort=currentPreference ? preferences[currentPreference]?.effort ?? piThinkingLevel : piThinkingLevel;
  function changeThinkingLevel(level:PiThinkingLevel){
    if(currentPreference && preferences[currentPreference]?.effort){
      savePreference(currentPreference,{...preferences[currentPreference],effort:level});
    }else setPiThinkingLevel(level);
  }
  const effectiveThinkingLevel: PiThinkingLevel = chatEngine === "dsh"
    ? ({ off: "off", minimal: "low", low: "low", medium: "high", high: "high", xhigh: "max", max: "max", auto: "auto" } as const)[effort]
    : effort;
  useEffect(() => { try { localStorage.setItem("jarvis.videoStudio.piThinkingLevel", piThinkingLevel); } catch { /* Optional browser persistence. */ } }, [piThinkingLevel]);
  const piRequest = useRef("");
  const [piAuditRequest, setPiAuditRequest] = useState<{projectId:string;requestId:string;engine?:typeof chatEngine}>({ projectId: "", requestId: "" });
  const piCancelled = useRef("");
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const refreshPiStatus = useCallback(async () => {
    if (!providerBridge?.getPiStudioAgentStatus) return;
    const sequence = ++piStatusSequence.current;
    try {
      const status = await providerBridge.getPiStudioAgentStatus();
      if (sequence !== piStatusSequence.current) return;
      setPiStatus(status);
      setPiSelection(current => reconcileEngineSelection(current, status));
    } catch {
      if (sequence !== piStatusSequence.current) return;
      const status = { available: false, configured: false, models: [], message: "无法连接本机 Studio 服务。" };
      setPiStatus(status);
      // Keep the preference for recovery, but the unavailable catalog blocks sending.
    }
  }, [providerBridge]);
  // Opening both pickers can share a read. Explicit refreshes after account changes always win.
  const catalogFailures=useRef(0);
  useEffect(()=>{
    if(!piEnabled || !piStatus || (piStatus.available && !piStatus.partialCatalog)){catalogFailures.current=0;return;}
    const delay=[1500,3500,8000,12000][catalogFailures.current];
    if(!delay)return;
    const retry=window.setTimeout(()=>{catalogFailures.current++;void refreshPiStatus();},delay);
    return ()=>window.clearTimeout(retry);
  },[piEnabled,piStatus,refreshPiStatus]);
  const openCatalog = useCallback(() => {
    if (inFlightCatalog.current) return;
    const pending = refreshPiStatus();
    inFlightCatalog.current = pending;
    void pending.finally(() => {
      if (inFlightCatalog.current === pending) inFlightCatalog.current = undefined;
    });
  }, [refreshPiStatus]);
  useEffect(() => { void refreshPiStatus(); return () => { inFlightCatalog.current = undefined; ++piStatusSequence.current; if (piRequest.current) void providerBridge?.cancelPiStudioAgent?.(piRequest.current).catch(() => {}); }; }, [refreshPiStatus, providerBridge]);
  const [plannerError, setPlannerError] = useState("");
  const [editorLayout, setEditorLayout] = useState(() => ({ ...readEditorLayout(browserProjectStorage, false), mode: "canvas" as const }));
  const [editorViewport, setEditorViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  useEffect(() => {
    const resize = () => setEditorViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", resize); return () => window.removeEventListener("resize", resize);
  }, []);
  const libraryMax = Math.max(200, Math.min(EDITOR_PANEL_LIMITS.libraryWidth[1], Math.floor(editorViewport.width * .25)));
  const sidebarMax = Math.max(280, Math.min(EDITOR_PANEL_LIMITS.sidebarWidth[1], Math.floor(editorViewport.width * .34)));
  const timelineMax = Math.max(160, Math.min(EDITOR_PANEL_LIMITS.timelineHeight[1], Math.floor(editorViewport.height * (editorViewport.width <= 720 ? .38 : .45))));
  const libraryWidth = Math.min(editorLayout.libraryWidth, libraryMax), sidebarWidth = Math.min(editorLayout.sidebarWidth, sidebarMax), timelineHeight = Math.min(editorLayout.timelineHeight, timelineMax);
  const [mobileAssetsOpen, setMobileAssetsOpen] = useState(false);
  const [sourceAssetId, setSourceAssetId] = useState("");
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(null);
  useEffect(() => { saveEditorLayout(browserProjectStorage, editorLayout); }, [editorLayout]);
  useEffect(() => { setSourceAssetId(""); setAgentScriptUpload(undefined); modelingReviewSession.current = undefined; setModelingReview(undefined); }, [project.id]);
  const changePanelSize = (key: EditorPanelSize, value: number) => setEditorLayout(current => ({ ...current, [key]: clampEditorSize(key, value) }));
  const [workbenchExpanded,setWorkbenchExpanded]=useState(false);
  useEffect(()=>setWorkbenchExpanded(false),[project.id,selectedNodeId]);
  const [groupSelection,setGroupSelection]=useState<string[]>([]);
  const clipboard=useRef<CanvasClipboard>();
  const selectedIds=selectedNodeId?[selectedNodeId]:groupSelection;
  const canvasSelection = useRef(selectedIds);
  canvasSelection.current=selectedIds;
  useEffect(()=>{clipboard.current=undefined;setGroupSelection([]);},[project.id]);

  const [codeVideoEditorMode, setCodeVideoEditorMode] = useState<"dialog" | "inspector">("dialog");
  useEffect(() => { setModelingReview(current => { if (current && (current.projectId !== project.id || current.nodeId !== selectedNodeId)) { modelingReviewSession.current = undefined; return undefined; } return current; }); }, [project.id, selectedNodeId]);
  useEffect(() => () => {
    const session = modelingReviewSession.current;
    modelingReviewSession.current = undefined;
    if (session?.requestId) void providerBridge?.cancelPiStudioAgent?.(session.requestId).catch(() => {});
  }, [project.id, selectedNodeId, providerBridge]);
  const [inspectorNavigation, setInspectorNavigation] = useState<{ nodeId: string; tab: StudioInspectorTab }>();
  const [chatOpen, setChatOpen] = useState(() => Boolean(initialPrompt) || typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 721px)").matches);
  useEffect(() => {
    if (editorViewport.width <= 900) setMobileAssetsOpen(false);
    if (editorViewport.width <= 720 && !planning) setChatOpen(false);
  }, [editorViewport.width]);
  const [panMode, setPanMode] = useState(false);
  const [castOpen,setCastOpen]=useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [edgesVisible, setEdgesVisible] = useState(true);
  const [snapEnabled, setSnapEnabled] = useState(false);
  const [canvasZoom, setCanvasZoom] = useState(project.graph.viewport.zoom);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<{ left: number; bottom: number }>();
  const [assetPicker, setAssetPicker] = useState<"all" | "generated">();
  const [videoResult, setVideoResult] = useState<{ nodeId: string; error?: string; busy?: string }>();
  const resultAction = useRef<AbortController>();
  const [frameDraft, setFrameDraft] = useState<{
    projectId: string; revision: string; source?: { nodeId: string; assetId: string }; error?: string;
  }>();
  const [insertionPoint, setInsertionPoint] = useState<{ x: number; y: number }>();
  const flowInstance = useRef<ReactFlowInstance<StudioFlowNode, Edge>>();
  const manualCanvasGesture = useRef(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const agentScriptInput = useRef<HTMLInputElement>(null);
  const agentToggle = useRef<HTMLButtonElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const chatSettingsButton=useRef<HTMLButtonElement>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [providerTemplateId, setProviderTemplateId] = useState<string>();
  const [autonomousNodeId, setAutonomousNodeId] = useState("");
  const [legacyTaskHistory, setLegacyTaskHistory] = useState(false);
  const [savedModels, setModels] = useState<DiscoveredModel[]>([]);
  const codexImages = useMemo(()=>codexImageCatalog(piStatus?.available ? piStatus.models : []),[piStatus]);
  const providers = useMemo(()=>[...savedProviders,...codexImages.providers],[savedProviders,codexImages]);
  const pickerProviders=useMemo(()=>{
    const key=(p:ProviderConnectionSummary)=>p.id.startsWith('codex-image-studio-chatgpt')?'subscription':'connection:'+p.id;
    return orderedForDisplay(providers,layoutData,key).map(provider=>{
      const label=layoutData?.aliases[key(provider)];
      return label?{...provider,name:label}:provider;
    });
  },[providers,layoutData]);
  const models = useMemo(()=>[...savedModels,...codexImages.models],[savedModels,codexImages]);
  const listedModels=useMemo(()=>models.filter(model=>!hiddenModels.has(preferenceKey(model.connectionId,model.remoteId))),[models,hiddenModels]);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerError, setProviderError] = useState("");
  const frames=useSceneFrames(listedModels,pickerProviders);
  const frameRun=useRef<Parameters<typeof verifyFrameRun>[1]&{after:AfterFrames}>();
  const [authorized,setAuthorized]=useState<SceneApproval&{project:VideoProject}>();
  const [threeReady,setThreeReady]=useState<{project:VideoProject;request:string;agentKey:string;nodeId:string}>();
  const [executionModel, setExecutionModel] = useState("");
  const [executionError, setExecutionError] = useState("");
  const [agentNotice,setAgentNotice]=useState("");
  useEffect(()=>setAgentNotice(""),[selectedNodeId]);
  const [executionBusyNodeId, setExecutionBusyNodeId] = useState("");
  const [fullSceneBusy, setFullSceneBusy] = useState(false);
  const [sceneSaveReceipt,setSceneSaveReceipt]=useState<{projectId:string;nodeId:string;revision:string;planKey:string;requestId:string}>();
  const [preparingVideo,setPreparingVideo]=useState<{projectId:string;nodeId:string;start:string}>();
  const [activeNodeJob, setActiveNodeJob] = useState<ActiveNodeJob>();
  const [nodeAgentTraces, setNodeAgentTraces] = useState<Record<string, NonNullable<VideoStudioJob["agentRun"]>>>({});
  const [pendingAgentLink, setPendingAgentLink] = useState<{ nodeId: string; portId: string }>();
  const portraitFollow=useRef<{id:string;group:string;projectId:string;revision:string;agent:string}>();
  const submittingWorkflow=useRef(false);
  const [workflowStarting, setWorkflowStarting] = useState(false);
  const [workflowRunId, setWorkflowRunId] = useState(() => { try { return localStorage.getItem("jarvis.videoStudio.workflowRunId") ?? ""; } catch { return ""; } });
  const [workflowRun, renderWorkflowRun] = useState<CanvasWorkflowRun>();
  // Command receipts and watcher snapshots race, including within one React batch.
  const currentWorkflow = useRef<CanvasWorkflowRun>();
  function setWorkflowRun(next: CanvasWorkflowRun | undefined) {
    const current = currentWorkflow.current;
    if (next && current?.id === next.id && (current.projectId !== next.projectId || current.baseRevision !== next.baseRevision ||
        (current.sequence ?? -1) > (next.sequence ?? -1))) return false;
    currentWorkflow.current = next;
    renderWorkflowRun(next);
    return true;
  }
  const [workflowConnection, setWorkflowConnection] = useState<CanvasWorkflowConnection>("polling");
  const workflowBusy = Boolean(workflowRunId) || workflowStarting;
  const layoutLocked = motionHostBusy || automation.busy || workflowBusy || Boolean(activeNodeJob) || Boolean(modelingReview?.active || modelingReview?.requestId) || planning || localAssetsBusy || databaseBlocked;
  const historySwitchLocked = layoutLocked || fullSceneBusy || automation.busy || Boolean(executionBusyNodeId) || historyLoading
    || project.graph.nodes.some(node => ["running", "queued", "retrying"].includes(node.status));
  // Reading a host-owned project must not save or regenerate its revision.
  const backgroundActive = Boolean(automation.task && (automation.task.status==='running'||automation.task.settling))
    || motionExport.task?.status==='running';
  const canBrowseBackground = backgroundActive && !databaseBlocked && !planning && !localAssetsBusy && !workflowBusy &&
    !activeNodeJob && !fullSceneBusy && !historyLoading && !executionBusyNodeId;
  const deletionLocked = historySwitchLocked || project.graph.nodes.some(node=>node.status==="paused");
  const [canvasUndo, setCanvasUndo] = useState<{
    projectId: string; afterRevision: string; before: VideoProject['graph']; after: VideoProject['graph'];
  } & ({ kind: 'delete'; title: string; edges: number }
    | { kind: 'frames'; ids: string[]; origin?: string; addedFrame?: string }
    | { kind: 'insert'; name: string; previous: VideoProject['timeline']; inserted: VideoProject['timeline'] })>();
  const historyEdits=useRef(new CanvasHistory());
  const [toolsOpen,setToolsOpen]=useState(false);
  const [multi,setMulti]=useState(false);
  const [partial,setPartial]=useState(true);
  const [compare,setCompare]=useState(false);
  const [adviceNode,setAdviceNode]=useState<StudioNode>();
  const [assetShelf,setAssetShelf]=useState(false);
  const [batchOpen,setBatchOpen]=useState(false);
  const [visualLibrary,setVisualLibrary]=useState(false);
  const [checkAssets,setCheckAssets]=useState<StudioAsset[]>();
  const [monitorOpen,setMonitorOpen]=useState(false);
  const [framePairId,setFramePairId]=useState('');
  const [recipeOpen,setRecipeOpen]=useState(false);
  const [selectionAssistant,setSelectionAssistant]=useState(false);
  const [parameterCopy,setParameterCopy]=useState<MediaSettings>();
  const [fullPreview,setFullPreview]=useState<StudioAsset>();
  const [contextPoint,setContextPoint]=useState<{left:number;top:number}>();
  const [collapsed,setCollapsed]=useState<string[]>([]);
  const groups=useMemo(()=>{
    const map=new Map<string,string[]>();
    for(const n of project.graph.nodes)if(n.groupId){
      if(!map.has(n.groupId))map.set(n.groupId,[]);
      map.get(n.groupId)!.push(n.id);
    }
    return [...map];
  },[project.graph.nodes]);
  const hidden=useMemo(()=>new Set(groups.flatMap(([id,ids])=>collapsed.includes(id)?ids:[])),[groups,collapsed]);
  const visibleIds=()=>project.graph.nodes.filter(n=>!hidden.has(n.id)).map(n=>n.id);
  const versions=useMemo(()=>toolsOpen||compare?localVersions(project,selectedIds):[],[toolsOpen,compare,project,selectedNodeId,groupSelection]);
  const canUndoCanvas = canvasUndo?.projectId === project.id && canvasUndo.afterRevision === project.headRevision;
  const frameLocked = deletionLocked || Boolean(pendingPatch);
  const resultLocked = useRef(frameLocked);
  resultLocked.current = frameLocked;
  useEffect(() => {
    historyEdits.current.clear();setMonitorOpen(false);setFramePairId('');setRecipeOpen(false);setAdviceNode(undefined);setAssetShelf(false);setBatchOpen(false);setVisualLibrary(false);setCheckAssets(undefined);setSelectionAssistant(false);setFullPreview(undefined);setParameterCopy(undefined);setToolsOpen(false);setMulti(false);setCompare(false);setCollapsed([]);
    setCanvasUndo(undefined); setFrameDraft(undefined); setVideoResult(undefined);
    return () => { resultAction.current?.abort(); resultAction.current = undefined; };
  }, [project.id]);
  const outputSignature = useMemo(() => editingOutputSignature(project), [project]);
  useEffect(()=>{
    // Do not turn a just-recovered interruption into a new revision via automatic wiring.
    if(automation.task?.status==='needs_attention'&&automation.task.currentRevision===project.headRevision)return;
    if(authorized||threeReady||projectCenterOpen||historySwitchLocked||project.graph.nodes.some(node=>node.status==='paused')||(!database.enabled&&!initialProject.writable))return;
    try{
      const operations=finalEditingOperations(project);if(!operations.length)return;
      const next=applyProjectPatch(project,{baseRevision:project.headRevision,summary:'产物汇入最终剪辑',operations},validationCapabilities,{revisionId:revisionId(),now:nowIso()}).project;
      historyEdits.current.includeEditingHub(project,next);
      setProject(current=>current===project?next:current);
    }catch(error){setExecutionError(error instanceof Error?error.message:'无法汇入最终剪辑节点')}
  },[outputSignature,projectCenterOpen,historySwitchLocked]);
  const canUndoLayout = layoutUndo?.projectId === project.id && positionsMatch(project.graph.nodes, layoutUndo.after);
  useEffect(() => {
    if (!layoutFocus) return;
    let next = 0;
    const frame = requestAnimationFrame(() => { next = requestAnimationFrame(() => { void flowInstance.current?.fitView({ padding: 0.25, minZoom: 0.05, maxZoom: 1, duration: studioMotionDuration() }); }); });
    return () => { cancelAnimationFrame(frame); cancelAnimationFrame(next); };
  }, [layoutFocus]);
  const objectUrls = useRef<string[]>([]);
  const recoveredJobIds = useRef(new Set<string>());

  useEffect(() => {
    const handleKey = (event: KeyboardEvent): void => {
      if (projectCenterOpen || project.graph.nodes.find(node => node.id === selectedNodeId)?.capabilityId === "timeline.compose") return;
      const target=event.target===window ? document.activeElement : event.target;
      if(event.defaultPrevented||event.isComposing)return;
      if(target instanceof Element && target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="dialog"]'))return;
      if(document.querySelector('dialog[open]'))return;
      if(!event.ctrlKey&&!event.metaKey&&!event.altKey && ['v','h'].includes(event.key.toLowerCase())){
        setPanMode(event.key.toLowerCase()==='h');return;
      }
      if(Array.from(document.querySelectorAll<HTMLElement>('[aria-modal="true"]')).some(el=>el.getClientRects().length>0))return;
      if(target!==document.body && !(target instanceof Element && target.closest('.studio-canvas-shell')))return;
      const focusedNode=target instanceof Element?target.closest<HTMLElement>(".react-flow__node")?.dataset.id:undefined;
      const ids=selectedIds.length?selectedIds:focusedNode?[focusedNode]:[];
      const key=event.key.toLowerCase();
      if(!event.altKey&&!event.ctrlKey&&!event.metaKey){
        if(event.key==='?'){event.preventDefault();setShortcutsOpen(true);return;}
        if(event.shiftKey && (event.code==='Digit1'||event.code==='Digit2')){
          event.preventDefault();focusSelection(event.code==='Digit2'?ids:[]);return;
        }
      }
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&['a','c','v','d'].includes(key)){
        if(event.repeat)return;
        if(key==='a'){
          event.preventDefault();setSelectedNodeId("");setGroupSelection(visibleIds());return;
        }
        if((key==='c'||key==='d')&&!ids.length)return;
        if(key==='c'){
          event.preventDefault();clipboard.current=copyCanvasNodes(project,ids);setLayoutNotice(`已复制 ${clipboard.current.nodes.length} 个节点`);return;
        }
        const contents=key==='d'?copyCanvasNodes(project,ids):clipboard.current;
        if(!contents?.nodes.length || contents.projectId!==project.id)return;
        event.preventDefault();
        if(deletionLocked)return;
        try{
          const current=latestProject.current;
          const paste=pasteCanvasNodes(current,contents);
          const next=applyProjectPatch(current,{baseRevision:current.headRevision,operations:paste.operations},validationCapabilities,{revisionId:revisionId(),now:nowIso()}).project;
          commitEdit(current,next,"复制节点");setSelectedNodeId("");setGroupSelection(paste.ids);setLayoutNotice(`已创建 ${paste.ids.length} 个副本`);
        }catch(error){setLayoutNotice(error instanceof Error?error.message:'粘贴失败');}
        return;
      }
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.repeat){
        if(key==='z'||key==='y'){
          event.preventDefault();const redo=key==='y'||event.shiftKey;
          if(!redo && canUndoCanvas)undoCanvasChange();else travelEdit(redo);
          return;
        }
        if(key==='g'){event.preventDefault();groupNodes(event.shiftKey);return;}
      }
      if(event.key==='Escape' && toolsOpen){setToolsOpen(false);return;}
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isCanvasDeleteKey(event) && ids.length) { event.preventDefault(); deleteCanvasNodes(ids); return; }
      if (event.key === "Escape") { setCastOpen(false);setShortcutsOpen(false); setSelectedNodeId("");setGroupSelection([]); }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [projectCenterOpen, selectedNodeId, groupSelection, deletionLocked, canUndoCanvas, canvasUndo, pendingPatch, project, hidden, toolsOpen]);

  const providerCatalogVersion = useRef(0);
  const refreshProviderCatalog = useCallback(async (): Promise<void> => {
    const version = ++providerCatalogVersion.current;
    if (!providerBridge) return;
    setProviderError("");
    try {
      const nextProviders = await providerBridge.listProviders();
      if (providerCatalogVersion.current !== version) return;
      const modelGroups = await Promise.allSettled(nextProviders.map(provider => providerBridge.listModels(provider.id)));
      if (providerCatalogVersion.current !== version) return;
      setProviders(nextProviders);
      setModels(modelGroups.flatMap(result => result.status === "fulfilled" ? result.value : []));
      const failures = modelGroups.flatMap((result, index) => result.status === "rejected" ? [nextProviders[index].name] : []);
      if (failures.length) setProviderError(`部分模型目录加载失败：${failures.join("、")}。其他服务商仍可使用。`);
    } catch (error) {
      if (providerCatalogVersion.current !== version) return;
      setProviderError(error instanceof Error ? error.message : String(error));
    }
  }, [providerBridge]);

  useEffect(() => {
    void refreshProviderCatalog();
    return () => { ++providerCatalogVersion.current; };
  }, [refreshProviderCatalog]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; historyImport.current?.abort(); for (const url of objectUrls.current) URL.revokeObjectURL(url); localAssetUrls.current.clear(); };
  }, []);

  useEffect(() => {
    if (projectCenterOpen || database.enabled && database.status !== "ready") return;
    const candidates = Object.values(project.assetIndex).filter(asset => asset.uri.startsWith("blob:")
      && asset.uri !== localAssetUrls.current.get(`${project.id}:${asset.id}`) && !missingLocalFiles.current.has(`${project.id}:${asset.id}:${asset.uri}`));
    if (!candidates.length) { if (!importingFiles.current) setLocalAssetsBusy(false); return; }
    let cancelled = false;
    setLocalAssetsBusy(true);
    void (async () => {
      const replacements: Record<string, { before: string; after: string }> = {};
      let missing = 0;
      try {
        for (const asset of candidates) {
          const key = `${project.id}:${asset.id}`;
          let url = localAssetUrls.current.get(key);
          if (!url) {
            const file = await loadLocalAssetFile(project.id, asset.id);
            if (cancelled) return;
            if (!file) { missing++; missingLocalFiles.current.add(`${key}:${asset.uri}`); continue; }
            url = URL.createObjectURL(file);
            localAssetUrls.current.set(key, url); objectUrls.current.push(url);
          }
          replacements[asset.id] = { before: asset.uri, after: url };
        }
        if (cancelled) return;
        setProject(current => {
          if (current.id !== project.id) return current;
          let changed = false;
          const assetIndex = { ...current.assetIndex };
          for (const [id, replacement] of Object.entries(replacements)) {
            if (assetIndex[id]?.uri !== replacement.before) continue;
            assetIndex[id] = { ...assetIndex[id], uri: replacement.after }; changed = true;
          }
          return changed ? { ...current, assetIndex } : current;
        });
        if (missing) setLocalAssetNotice(`${missing} 个旧素材没有本地文件记录，需要重新导入。已有片段与画布未删除。`);
      } catch {
        if (!cancelled) {
          for (const asset of candidates) missingLocalFiles.current.add(`${project.id}:${asset.id}:${asset.uri}`);
          setLocalAssetNotice("无法恢复本地素材，请检查浏览器存储权限。项目仍保留；可重新导入素材。");
        }
      } finally { if (!cancelled) setLocalAssetsBusy(false); }
    })();
    return () => { cancelled = true; };
  }, [project.id, project.assetIndex, database.enabled, database.status, projectCenterOpen]);

  function openNodeTask(nodeId:string):void {
    if(!project.graph.nodes.some(node=>node.id===nodeId))return;
    setSelectedNodeId('');setGroupSelection([]);setLegacyTaskHistory(false);setAutonomousNodeId(nodeId);
  }
  function nodeExecutionAction(node:StudioNode):StudioNodeAgentAction|undefined {
    const task=automation.task?.nodeId===node.id?automation.task:undefined;
    const scene=node.capabilityId==='model.generate'&&(node.params.modelingPlan===undefined||fullBlenderSceneSchema.safeParse(node.params.modelingPlan).success);
    if(!task && !(scene?automation.available:automation.nodeAvailable))return;
    return {
      label:task ? (task.status==='running'||task.settling?'查看本节点进度':'查看本节点记录') : '交给 Agent 自动处理',
      description:task ? '查看原任务，不会重启或重复生成。' : 'Agent 根据当前目标自动安排步骤、修复和检查。',
      disabled:task ? fullSceneBusy : planning||workflowBusy||databaseBlocked||Boolean(activeNodeJob)||fullSceneBusy||Boolean(pendingPatch)||automation.busy,
      onClick:()=>openNodeTask(node.id)
    };
  }
  function continueFromNode(nodeId:string,portId:string,point:{x:number;y:number}):void {
    if (historySwitchLocked) return;
    const source = project.graph.nodes.find(node => node.id === nodeId);
    if (!source) return;
    setPendingAgentLink({ nodeId, portId });
    setInsertionPoint(placeNewStudioNode({ x: source.position.x + 430, y: source.position.y }, project.graph.nodes));
    openAddMenu(point);
  }
  const checkConnection = useMemo(() => createCanvasConnectionCheck(project), [project]);
  const isValidCanvasConnection=useCallback((connection:Partial<Connection>):boolean => {
    const {source,target,sourceHandle,targetHandle}=connection;
    if(historySwitchLocked || workbenchExpanded || !source || !target || !sourceHandle || !targetHandle)return false;
    return checkConnection({id:'candidate_connection',sourceNodeId:source,sourcePortId:sourceHandle,targetNodeId:target,targetPortId:targetHandle});
  },[checkConnection,historySwitchLocked,workbenchExpanded]);
  const allNodes = useMemo(() => flowNodes(project, capabilityRegistry, {
    isConnectionAllowed:isValidCanvasConnection,
    selectedId: selectedNodeId, selectedIds:selectedNodeId?[]:groupSelection,
    deleteLocked:deletionLocked, onDelete:deleteCanvasNode,
    chainLocked: historySwitchLocked,
    onPromptChange(nodeId, value) {
      const node = project.graph.nodes.find(item => item.id === nodeId);
      if (node) { setCodeVideoEditorMode("inspector"); editCanvas([{ type: "setNodeParams", nodeId, params: { ...node.params, prompt: value } }], "编辑节点内容"); }
    },
    onOpen(nodeId) {
      setGroupSelection([]);setSelectedNodeId(nodeId);
      setCodeVideoEditorMode("dialog");
      setInspectorNavigation({ nodeId, tab: "content" });
    },
    onInput(nodeId) {
      setGroupSelection([]);setSelectedNodeId(nodeId);
      setCodeVideoEditorMode("inspector");
      setInspectorNavigation({ nodeId, tab: "connections" });
    },
    onVideoResults: nodeId => setVideoResult({nodeId}),
    onFrameDraft: frameLocked ? undefined : (nodeId, assetId) => openFrameDraft({nodeId, assetId}),
    onContinue:continueFromNode
  }), [project, selectedNodeId, groupSelection, historySwitchLocked, deletionLocked, frameLocked, isValidCanvasConnection]);
  const nodes=useMemo(()=>hidden.size?allNodes.map(n=>hidden.has(n.id)?{...n,hidden:true,selected:false}:n):allNodes,[allNodes,hidden]);
  const cycle = useMemo(()=>findCanvasCycle(project.graph),[project.graph.nodes,project.graph.edges]);
  const edges = useMemo(() => flowEdges(project, selectedNodeId ? [selectedNodeId] : groupSelection,
    new Set(cycle?.edgeIds)).filter(e=>!hidden.has(e.source)&&!hidden.has(e.target)), [project, selectedNodeId, groupSelection,cycle,hidden]);
  const assets = useMemo(() => Object.values(project.assetIndex).sort((left, right) =>
    right.createdAt.localeCompare(left.createdAt)
  ), [project.assetIndex]);
  const visibleAssets = useMemo(() => assetFilter === "all"
    ? assets
    : assets.filter(asset => asset.kind === assetFilter), [assetFilter, assets]);
  const pendingCast=useMemo(()=>draftCast(pendingPatch?.proposal.operations??[]),[pendingPatch]);
  const characterCards=useMemo(()=>{
    const original=project.brief.characterCards??[];
    return [...original,...project.graph.nodes.flatMap(n=>{
      const card=readCharacter(n);
      if(!card || original.some(c=>c.id===n.id))return [];
      const {asset}=portraitFor(project,n);
      return [{id:n.id,label:card.name,description:card.description,visualAnchors:[characterVisual(project,n)],
        referenceAssetIds:asset?[asset.id]:[]}];
    })];
  },[project]);
  const sceneCards = project.brief.sceneCards ?? [];
  const consistencyCardCount = characterCards.length + sceneCards.length;
  const selectedNode = project.graph.nodes.find(node => node.id === selectedNodeId);
  const showNodeGeneration = selectedNode && !isLocalShot(selectedNode) &&
    selectedNode.capabilityId!=='storyboard.plan' && selectedNode.capabilityId!=='video.style';
  const sceneEngine=selectedNode?.capabilityId!=='model.generate'?undefined:
    threeSceneSchema.safeParse(selectedNode.params.modelingPlan).success?'Three.js' as const:
    fullBlenderSceneSchema.safeParse(selectedNode.params.modelingPlan).success?'Blender' as const:undefined;
  const currentMovie=useMemo(()=>selectedNode&&sceneEngine?sceneMovie(project,selectedNode):undefined,[project,selectedNode,sceneEngine]);

  const codeVideoReady = Boolean(selectedNode?.capabilityId === "code.video" && (() => { try { return !!codeVideoSource(selectedNode, project.assetIndex); } catch { return false; } })());
  const codeVideoEditing = codeVideoReady && codeVideoEditorMode === "inspector";
  useEffect(() => {
    manualCanvasGesture.current = false;
    if (!selectedNode || ['model.generate', 'timeline.compose'].includes(selectedNode.capabilityId) || (codeVideoReady && !codeVideoEditing) || projectCenterOpen) return;
    const element = document.querySelector('.studio-canvas-shell > .react-flow');
    const card = Array.from(element?.querySelectorAll<HTMLElement>('.react-flow__node') ?? [])
      .find(node => node.dataset.id === selectedNodeId)?.querySelector<HTMLElement>('.studio-flow-node');
    let frame = 0;
    let lastTarget: {x:number;y:number;zoom:number} | undefined;
    const focus = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => {
      if (manualCanvasGesture.current) return;
      const canvas = element?.getBoundingClientRect(), instance = flowInstance.current;
      const current = latestProject.current.graph.nodes.find(node => node.id === selectedNodeId);
      if (!canvas || !instance || !current) return;
      // Controlled flow nodes can omit measured dimensions; use the rendered card before falling back.
      const measured = instance.getNode(current.id)?.measured;
      const width = card?.offsetWidth || measured?.width || 360, height = card?.offsetHeight || measured?.height || 330;
      if (!canvas.width || !canvas.height) return;
      const media=['video.generate','image.generate','image.edit'].includes(current.capabilityId);
      // Hover actions live outside the media frame so toggling them doesn't move the ports.
      // Reserve their full height even when React Flow clips its viewport above the composer.
      const actionsHeight = media ? card?.querySelector<HTMLElement>('.studio-node-actions')?.offsetHeight ?? 44 : 0;
      const zoom = Math.max(.15, Math.min(media?1.25:1, (canvas.height - 32) / (height + actionsHeight), (canvas.width - (media?124:60)) / width));
      // React Flow's internal viewport size can lag the composer's layout by one resize event.
      const target = {
        x: canvas.width / 2 - (current.position.x + width / 2) * zoom,
        y: media ? canvas.height - (current.position.y + height + actionsHeight) * zoom - 10 : canvas.height / 2 - (current.position.y + height / 2) * zoom,
        zoom
      };
      if (lastTarget && Math.abs(lastTarget.x-target.x)<.5 && Math.abs(lastTarget.y-target.y)<.5 && Math.abs(lastTarget.zoom-target.zoom)<.002) return;
      lastTarget=target;
      void instance.setViewport(target,{duration:studioMotionDuration(180)});
    }); };
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(focus);
    if (element) observer?.observe(element);
    if (card) observer?.observe(card);
    focus();
    return () => { cancelAnimationFrame(frame); observer?.disconnect(); };
  }, [project.id, selectedNodeId, projectCenterOpen, codeVideoReady, codeVideoEditing]);

  async function saveEditingMovie(blob: Blob, snapshot: VideoProject, nodeId:string, signal:AbortSignal) {
    const matches = () => latestProject.current.id === snapshot.id && latestProject.current.headRevision === snapshot.headRevision
      && JSON.stringify(latestProject.current.timeline) === JSON.stringify(snapshot.timeline)
      && JSON.stringify(latestProject.current.assetIndex) === JSON.stringify(snapshot.assetIndex);
    signal.throwIfAborted(); if (!matches()) throw Error("项目已变化，未应用旧成片。");
    const evidence = await persistRenderedMedia(blob, snapshot, nodeId, signal, 'final_video');
    const assetId = createId("asset");
    const uri=await storeMovie(snapshot.id,assetId,blob,signal);
    signal.throwIfAborted(); if (!mounted.current || !matches()) throw Error("项目已切换，未应用成片。");
    const durationSeconds = snapshot.timeline.clips.reduce((end, clip) => Math.max(end, clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds), 0);
    const asset: StudioAsset = { id: assetId, name: `${snapshot.graph.nodes.find(n=>n.id===nodeId)?.title ?? '剪辑'} · MP4 成片`, kind: "video", uri, mimeType: "video/mp4", durationSeconds, createdAt: nowIso(),
      provenance: { source: "generated", nodeId: nodeId, parentAssetIds: [...new Set(snapshot.timeline.clips.map(clip => clip.assetId))], params: { renderEngine: "ffmpeg-timeline", ...(frameReport(blob) && {frameQuality:frameReport(blob)!}), sourceRevision: snapshot.headRevision, ...(evidence ? { evidenceId: evidence.evidenceId, outputSha256: evidence.sha256 } : {}) } } };
    const next = attachEditingExport(latestProject.current, nodeId, asset, revisionId());
    setProject(next);
  }

  async function storeMovie(projectId: string, assetId: string, blob: Blob, signal: AbortSignal) {
    const uri = await saveBrowserPlayback(projectId, blob, 'mp4', signal);
    if (uri) return uri;
    await saveLocalAssetFiles([{ projectId, assetId, file: blob }]);
    signal.throwIfAborted();
    const local = URL.createObjectURL(blob);
    objectUrls.current.push(local);
    localAssetUrls.current.set(projectId+':'+assetId,local);
    return local;
  }

  async function persistRenderedMedia(blob: Blob, snapshot: VideoProject, nodeId: string, signal: AbortSignal, kind: 'code_video' | 'final_video') {
    const sourceKey = mediaReviewContextKey(snapshot, nodeId);
    const check = () => {
      signal.throwIfAborted();
      if (!mounted.current || mediaReviewContextKey(latestProject.current, nodeId) !== sourceKey) throw Error('视频源已变化，旧视频证据未应用');
    };
    check();
    if (!providerBridge?.recordMediaEvidence) return undefined;
    const captured = await captureMediaEvidence(blob, signal, kind);
    check();
    const result = await providerBridge.recordMediaEvidence({ project: snapshot, nodeId, requestId: createId('media_evidence'), sourceKey, ...captured });
    check(); setMediaEvidenceRefresh(value => value + 1);
    return { evidenceId: result.evidenceId, sha256: captured.media.sha256 };
  }

  async function reviewModelingScreenshot(imageDataUrl: string, options: { continuous?: boolean; capture?: import('../../canvas/scene/sceneReviewTypes').SceneReviewCapture } = {}): Promise<void> {
    const snapshot = latestProject.current;
    if (pendingPatch || planning || workflowBusy || localAssetsBusy || databaseBlocked) throw Error("请先完成当前任务或处理待审阅方案");
    if (modelingReviewSession.current?.requestId) throw Error("上一轮截图仍在识别中，请等待或停止");
    const node = snapshot.graph.nodes.find(item => item.id === selectedNodeId);
    if (!node || node.capabilityId !== "model.generate") throw new Error("请先打开要复核的建模节点");
    if (!providerBridge?.askPiStudioAgent) throw new Error("多模态 Agent 不可用，请先连接支持图片输入的模型");
    const contextKey = sceneReviewContextKey(snapshot, node.id);
    if (options.capture?.planKey !== undefined && options.capture.planKey !== sceneReviewPlanKey(node.params.modelingPlan)) throw Error('截图来自旧场景，请等待当前场景渲染后重新截图');
    const stored = modelingReviewSession.current ?? modelingReview;
    const previous = stored && stored.projectId === latestProject.current.id && stored.nodeId === node.id && stored.contextKey === contextKey
      ? stored
      : { projectId: latestProject.current.id, nodeId: node.id, round: 0, summaries: [], trigger: 0, active: false };
    const continuous = options.continuous === true || previous.active;
    const round = previous.round + 1;
    const history = previous.summaries.length
      ? `\n前几轮复核记录（只作为上下文，不要重复已解决问题）：\n${previous.summaries.slice(-8).map(summary => summary.slice(0, 1000)).join("\n")}` : "";
    const captureContext = options.capture ? `本轮截图来自浏览器 WebGL，物体为初始状态（0秒），视角端点 ${options.capture.endpoint}，实际相机 ${JSON.stringify(options.capture.camera)}；不是 Blender 渲染，不覆盖动画时序或最终成片验收。` : '本轮附图由页面提供；未记录准确视角与时刻，不可推断动画或成片已验收。';
    const request = `${captureContext}\n第${round}轮视觉复核建模节点「${node.title}」。请读取 studio-modeling Skill 的 references/review-loop.md，按其中规则结合本轮 WebGL 截图、当前节点参数和原始剧本目标进行视觉复核。${history}\n${continuous ? "连续优化模式：若发现问题，返回 ProjectPatchProposal。根对象只允许 baseRevision、summary、operations、affectedNodeIds、missingInputs 及可选成本字段，绝不要添加根级 sourceRequest。首个且唯一的 setBrief 操作必须原样保留当前 brief，并在该操作内部使用完整本轮请求作为 sourceRequest；其余操作仅 setNodeParams 修正当前节点的 modelingPlan，保留其他参数。系统通过校验后会自动应用、重新渲染并发送下一轮新截图。若已达目标，返回 kind=clarification 并说明视觉检查通过。使用 studio_node_get 读取节点和 studio_canvas_draft 校验草案；只读和草案工具可用，保持其他节点与原始剧本目标不变，不执行生成。" : "若发现问题，提交完整待审阅草案；若场景达到目标，只返回复核结论。只复核当前建模节点，不执行、不生成。"}`;
    const requestId = createId("scene_review");
    const chosen = chosenPiModel;
    if (!chosen) throw new Error("请选择已连接且支持图片输入的多模态 Agent 模型");
    if (chosen.inputModalities && !chosen.inputModalities.includes("image")) throw new Error("当前模型不支持图片输入，请切换到带有“图片输入”标记的多模态模型后重试");
    const session: ModelingReviewSession = { ...previous, active: continuous, requestId, contextKey };
    modelingReviewSession.current = session;
    setModelingReview(session);
    try {
      const response = await providerBridge.askPiStudioAgent({
        ...conversationScope, requestId, project: snapshot, request, selectedNodeId: node.id, engine: chatEngine,
        model: { provider: chosen.provider, id: chosen.id }, thinkingLevel: effectiveThinkingLevel,
        imageDataUrls: [imageDataUrl], workflowModeling: "local", visualReview: true,
        ...(options.capture ? { reviewCapture: options.capture } : {})
      });
      if (!mounted.current || modelingReviewSession.current !== session) return;
      assertSceneReviewCurrent(latestProject.current, { nodeId: node.id, contextKey });
      if (!response.text?.trim()) throw new Error("多模态模型没有返回视觉复核结果");
      const reply = parseVideoStudioPlannerReply(response.text, { expectedBaseRevision: snapshot.headRevision, expectedRequest: request });
      if (reply.kind === "proposal" && continuous) {
        const proposal = reply.proposal;
        if (proposal.affectedNodeIds.some(id => id !== node.id) || proposal.operations.some(operation => operation.type !== "setBrief" && (operation.type !== "setNodeParams" || operation.nodeId !== node.id))) {
          throw new Error("连续视觉优化只接受当前建模节点的参数修正，其他画布变更已拦截。");
        }
        const result = applyProjectPatch(snapshot, { ...proposal, operations: proposal.operations.filter(operation => operation.type !== "setBrief") }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
        const corrected = result.project.graph.nodes.find(item => item.id === node.id)!;
        const canonical = (value: unknown) => JSON.stringify(value, (_key, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
        const { modelingPlan: beforePlan, ...beforeParams } = node.params;
        const { modelingPlan: afterPlan, ...afterParams } = corrected.params;
        if (canonical(beforeParams) !== canonical(afterParams)) throw Error("视觉优化只能更新场景计划，请使用普通方案审阅");
        const parsed = webModelingPlanSchema.parse(afterPlan);
        if (!parsed.objects.some(object => !object.hidden)) throw Error("修正后的场景没有可见对象，已停止优化并保留原场景");
        if (canonical(webModelingPlanSchema.parse(beforePlan)) === canonical(parsed)) throw Error("本轮没有产生场景变化，已停止重复识别；请调整目标后重试");
        persistSceneChange(snapshot,result.project);
        latestProject.current = result.project;
        const next: ModelingReviewSession = { ...session, contextKey: sceneReviewContextKey(result.project, node.id), round, requestId: undefined, trigger: previous.trigger + 1, summaries: [...previous.summaries, `第${round}轮：${proposal.summary}`] };
        modelingReviewSession.current = next;
        setProject(result.project);
        setModelingReview(next);
        setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: `第${round}轮截图优化已校验并应用：${proposal.summary}；正在重新截图复核。` }]);
        return;
      }
      if (reply.kind === "proposal") {
        const next: ModelingReviewSession = { ...previous, contextKey, round, active: false, summaries: [...previous.summaries, `第${round}轮：${reply.proposal.summary}`] };
        modelingReviewSession.current = next; setModelingReview(next);
        setPendingPatch({ proposal: reply.proposal, request, modelingReviewRound: round, modelingReviewSource: { nodeId: node.id, contextKey } });
        setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: `第${round}轮建模视觉复核已完成：${reply.proposal.summary}` }]);
      } else {
        const next: ModelingReviewSession = { ...previous, contextKey, round, active: false, summaries: [...previous.summaries, `第${round}轮：${reply.message}`] };
        modelingReviewSession.current = next; setModelingReview(next);
        setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: `第${round}轮建模视觉复核：${reply.message}` }]);
      }
    } catch (error) {
      if (!mounted.current || modelingReviewSession.current !== session) return;
      if (modelingReviewSession.current === session) {
        const stopped: ModelingReviewSession = { ...(modelingReviewSession.current ?? session), active: false, requestId: undefined };
        modelingReviewSession.current = stopped; setModelingReview(stopped);
      }
      throw error;
    } finally {
      // A stopped or superseded reply cannot apply a patch, but its durable status still changed.
      if (mounted.current) setSceneReviewHistoryRefresh(value => value + 1);
    }
  }

  const productionFlow = useMemo(() => cycle ? {nodes:[]} : buildStudioProductionFlow(project), [project,cycle]);
  const productionPhases = useMemo(() => [...new Set(productionFlow.nodes.map(node => node.phase))], [productionFlow]);
  const executionModels = useMemo<ExecutionModelOption[]>(() => {
    if (!selectedNode) return [];
    return models.flatMap(model => model.capabilities.flatMap(capability => {
      if (!capability.verified || capability.status === "rejected" || !supportsNodeCapability(selectedNode.capabilityId, capability.id) || !capability.operationId) return [];
      return [{
        connectionId: model.connectionId,
        modelId: model.remoteId,
        modelName: model.displayName,
        operationId: capability.operationId
      }];
    }));
  }, [models, selectedNode]);

  useEffect(() => {
    if (!selectedNode) {
      setExecutionModel("");
      return;
    }
    const bound = selectedNode.providerBinding;
    const preferred = bound?.modelId && bound.operationId
      ? executionModels.find(option => option.connectionId === bound.connectionId &&
          option.modelId === bound.modelId && option.operationId === bound.operationId)
      : undefined;
    setExecutionModel(executionModelKey(preferred ?? {
      connectionId: "none",
      modelId: "none",
      operationId: "none"
    }));
  }, [executionModels, selectedNodeId, selectedNode?.providerBinding]);

  useEffect(() => {
    if (projectCenterOpen || workflowBusy || !activeNodeJob || !providerBridge || !["submitting", "queued", "running", "retrying"].includes(activeNodeJob.job.status)) {
      return;
    }
    let disposed = false;
    const nextPollAt = activeNodeJob.job.nextPollAt ? new Date(activeNodeJob.job.nextPollAt).getTime() : Date.now() + 1_000;
    const delay = activeNodeJob.job.status === "retrying" ? 3_000 : Math.min(5_000, Math.max(250, nextPollAt - Date.now()));
    const timeout = window.setTimeout(() => {
      void (async () => {
        try {
          const nextJob = ["retrying", "submitting"].includes(activeNodeJob.job.status)
              ? await providerBridge.getJob(activeNodeJob.job.id)
              : await providerBridge.pollJob(activeNodeJob.job.id);
          if (disposed) return;
          if (!nextJob) throw new Error("未找到后台任务，请查看执行日志。");
          if (nextJob.id !== activeNodeJob.job.id || nextJob.projectId !== project.id || nextJob.nodeId !== activeNodeJob.nodeId) throw new Error("任务结果与画布 Agent 不匹配。");
          setProject(current => applyJobToProject(current, activeNodeJob.nodeId, nextJob));
          if (nextJob.agentRun) setNodeAgentTraces(current => ({ ...current, [activeNodeJob.nodeId]: nextJob.agentRun! }));
          setActiveNodeJob(["submitting", "queued", "running", "retrying"].includes(nextJob.status)
            ? { job: nextJob, nodeId: activeNodeJob.nodeId }
            : undefined);
          if (nextJob.status === "failed" || nextJob.status === "paused") {
            setExecutionError(nextJob.error?.message ?? "素材任务未能完成。");
          }
        } catch (error) {
          if (!disposed) setExecutionError(error instanceof Error ? error.message : String(error));
        }
      })();
    }, delay);
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
    };
  }, [activeNodeJob, project, providerBridge, workflowBusy, projectCenterOpen]);

  useEffect(() => {
    if (projectCenterOpen || workflowBusy || !providerBridge || activeNodeJob || database.enabled && database.status !== "ready") return;
    const node = project.graph.nodes.find(item =>
      item.jobId && ["queued", "running", "retrying", "failed"].includes(item.status) && !recoveredJobIds.current.has(item.jobId)
    );
    if (!node?.jobId) return;
    const originalId=node.jobId;
    let disposed = false;
    void providerBridge.getJob(node.jobId).then(job => {
      if (disposed) return;
      recoveredJobIds.current.add(originalId);
      if(!job)return;
      if (job.id!==originalId || job.projectId !== project.id || job.nodeId !== node.id) throw new Error("任务结果与画布 Agent 不匹配。");
      if(latestProject.current.id!==project.id||latestProject.current.graph.nodes.find(n=>n.id===node.id)?.jobId!==originalId)return;
      setProject(current => current.id===project.id&&current.graph.nodes.find(n=>n.id===node.id)?.jobId===originalId
        ? applyJobToProject(current, node.id, job):current);
      if (job.agentRun) setNodeAgentTraces(current => ({ ...current, [node.id]: job.agentRun! }));
      if (["submitting", "queued", "running", "retrying"].includes(job.status)) {
        setActiveNodeJob({ job, nodeId: node.id });
      }
    }).catch(error => {
      if(!disposed)recoveredJobIds.current.add(originalId);
      if (!disposed) setExecutionError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      disposed = true;
    };
  }, [activeNodeJob, project, providerBridge, workflowBusy, database.enabled, database.status, projectCenterOpen]);

  useEffect(() => {
    try {
      if (workflowRunId) localStorage.setItem("jarvis.videoStudio.workflowRunId", workflowRunId);
      else localStorage.removeItem("jarvis.videoStudio.workflowRunId");
    } catch { setExecutionError("流程标识保存失败，请保留任务记录并导出备份。"); }
  }, [workflowRunId]);

  useEffect(() => {
    if (!workflowRunId || !providerBridge || database.enabled && database.status !== "ready") return;
    return watchCanvasWorkflow(providerBridge, workflowRunId, project.id, {
      onConnection: setWorkflowConnection,
      onMissing() {
        portraitFollow.current=undefined;
        frameRun.current=undefined;
        setExecutionError("流程记录不存在或服务已重启。请先检查原节点任务，不要直接重跑。");
        setWorkflowRunId("");
      },
      onError() { setExecutionError("流程状态暂时不可用，正在重新查询；不会重复启动流程。"); },
      onSnapshot(run) {
        if (latestProject.current.id !== run.projectId || run.id !== workflowRunId ||
            (currentWorkflow.current?.id === run.id && (currentWorkflow.current.sequence ?? -1) > (run.sequence ?? -1))) return;
        const portrait=portraitFollow.current;
        if(portrait && (portrait.id!==run.id || portrait.projectId!==run.projectId || portrait.revision!==run.baseRevision ||
          run.project.headRevision!==portrait.revision || latestProject.current.headRevision!==portrait.revision)){
          portraitFollow.current=undefined;setWorkflowRunId('');
          setPlannerError('角色任务对应的剧本或画布已变更，未覆盖项目或启动分镜。');return;
        }
        const chain=frameRun.current;
        if(chain && (chain.id!==run.id || run.project.id!==chain.projectId || chain.revision!==run.baseRevision ||
            run.project.headRevision!==chain.revision || latestProject.current.headRevision!==chain.revision)){
          frameRun.current=undefined;
          setWorkflowRunId('');
          setPlannerError('项目或首帧任务已变化，未覆盖画布或启动建模。请先查询原任务。');
          return;
        }
        if (!setWorkflowRun(run)) return;
        setProject(run.project);
        setNodeAgentTraces(current => ({ ...current, ...Object.fromEntries(Object.values(run.jobs).filter(job => job.agentRun).map(job => [job.nodeId, job.agentRun!])) }));
        setExecutionError(run.error ?? "");
        if (!isCanvasWorkflowActive(run)) {
          setWorkflowRunId("");
          const pending=frameRun.current;
          frameRun.current=undefined;
          if(!pending)return;
          try{
            verifyFrameRun(run,pending);
            const after=pending.after;
            if('request' in after)setThreeReady({...after,project:run.project});
            else setAuthorized({nodeId:after.nodeId,route:after.route,project:run.project});
          }catch(e){setPlannerError((e as Error).message);}
        }
      }
    });
  }, [workflowRunId, providerBridge, project.id, database.enabled, database.status]);

  function startWorkflow(target?: ShotSubmission): boolean {
    // A single unsplit video keeps its existing submit/retry path. Never fall back after a split error or cancellation.
    let submission;
    try { submission = prepareShotSubmission(project, providers, createId, target); }
    catch (error) { setExecutionError(error instanceof Error ? error.message : String(error)); return true; }
    if (target && 'videoId' in target && !submission.storyboardId) return false;
    if (!providerBridge?.startWorkflow) { setExecutionError('当前服务不支持分段提交，请更新服务后再试。'); return true; }
    if (historySwitchLocked || pendingPatch) { setExecutionError('请先处理当前任务或待审阅方案，再提交。'); return true; }
    void submitWorkflow(submission);
    return true;
  }

  function startFramePass(after:AfterFrames){
    const order=after.order;
    if(!order || frameRun.current || workflowBusy)return;
    try{
      const current=frames.preview(project,after.nodeId);
      if(JSON.stringify(current.order)!==JSON.stringify(order))throw Error(current.error||'分镜图片或模型已变化，请重新授权。');
      const staged=prepareShotSubmission(project,providers,createId,{boardId:order.boardId,routes:{image:order.image,imagesOnly:order.needed}});
      void submitWorkflow(staged,after);
    }catch(e){setPlannerError((e as Error).message);}
  }

  async function submitWorkflow({staged,storyboardId,storyboardImages,targetNodeId,portraitGroup}: ReturnType<typeof prepareShotSubmission> & {portraitGroup?:string},after?:AfterFrames,approvedIds?:string[]): Promise<void> {
    const report=after||portraitGroup?setPlannerError:setExecutionError;
    if (!providerBridge?.startWorkflow || (after&&(!providerBridge.getWorkflow||!providerBridge.stopWorkflow))) {report('当前服务不支持首帧流程，请更新服务。');return;}
    const workflowPlan = planCanvasWorkflow(staged, storyboardId, storyboardImages,targetNodeId,portraitGroup);
    const workflowBlockers = [...workflowPlan.blockers];
    const nodesById = new Map(staged.graph.nodes.map(node => [node.id,node]));
    const byRoute = new Map(models.map(model => [JSON.stringify([model.connectionId,model.remoteId]),model]));
    for (const id of workflowPlan.executeNodeIds) {
      const node = nodesById.get(id)!;
      const binding = node.providerBinding;
      const model = binding && byRoute.get(JSON.stringify([binding.connectionId,binding.modelId]));
      if (!model?.capabilities.some(capability => capability.verified && capability.status !== "rejected" &&
          supportsNodeCapability(node.capabilityId, capability.id) && capability.operationId === binding?.operationId)) {
        workflowBlockers.push(`「${node.title}」需要绑定已验证的模型与操作。`);
      }
    }
    if(after && (workflowPlan.executeNodeIds.length!==after.order?.needed.length ||
      JSON.stringify(storyboardImages)!==JSON.stringify(after.order.needed)))workflowBlockers.push('实际补图范围与授权不符，请重新核对。');
    if (workflowBlockers.length) { report(workflowBlockers.join("\n")); return; }
    if (!workflowPlan.executeNodeIds.length) { report("当前节点已具备输出，没有需要执行的步骤。"); return; }
    const planned=workflowPlan.executeNodeIds.map(id => nodesById.get(id)!);
    const reused=workflowPlan.reusedNodeIds.length;
    const branchSummary=portraitGroup?'本次仅生成 '+planned.length+' 张定妆图：'+planned.map(n=>n.title).join('、')+'。\n完成后发送角色图和剧本给 '+(chosenPiModel?.name??'规划模型')+' 规划分镜，另计对话用量。不会生成分镜首帧或视频。\n':targetNodeId ? [
      '运行到「'+nodesById.get(targetNodeId)!.title+'」',
      '执行 '+planned.length+' 个，复用 '+reused+' 个，跳过 '+(nodesById.size-planned.length-reused)+' 个。',
      ...planned.slice(0,8).map(n=>'· '+n.title+'（'+n.providerBinding!.modelId+'）'),
      ...(planned.length>8?['…另有 '+(planned.length-8)+' 个节点']:[]),''
    ].join('\n') : '';
    if(approvedIds && JSON.stringify(approvedIds)!==JSON.stringify(workflowPlan.executeNodeIds)){
      report('待执行节点已变化，请重新核对本批用量。');return;
    }
    if (!after && !approvedIds && !confirmTimedGeneration(staged, planned, providers, setExecutionError,branchSummary)) return;
    if(submittingWorkflow.current)return;
    submittingWorkflow.current=true;
    setWorkflowStarting(true);
    setExecutionError("");
    try {
      const prepared = await prepareVideoReferences(staged, workflowPlan.executeNodeIds, providerBridge, setExecutionError);
      if(latestProject.current.id!==project.id||latestProject.current.headRevision!==project.headRevision)throw Error('上传期间项目已变化，请重新确认后生成。');
      setExecutionError('');
      // Retain the exact node IDs even if the host's submission receipt is interrupted.
      if(!mounted.current)return;
      if(after && ('request' in after?after.agentKey!==currentThreeKey.current:JSON.stringify(liveSceneRoute.current)!==JSON.stringify(after.route)))
        throw Error('所选模型已变化，请重新授权。');
      if (staged !== project) { latestProject.current = staged; setProject(staged); }
      const run = await providerBridge.startWorkflow({ project: prepared, approvedNodeIds: workflowPlan.executeNodeIds, ...(portraitGroup&&{portraitGroup}), ...(targetNodeId && {targetNodeId}), ...(storyboardId && {storyboardId}), ...(storyboardImages !== undefined && {storyboardImages}) });
      if(!mounted.current || latestProject.current.id!==staged.id || latestProject.current.headRevision!==staged.headRevision)
        throw Error('项目已变化，未回填旧任务，请检查原任务状态。');
      if(run.projectId!==staged.id || run.project.id!==staged.id || run.baseRevision!==staged.headRevision || !run.id)
        throw Error('提交回执与当前项目不符，请先查询原流程，勿重复提交。');
      if(portraitGroup)portraitFollow.current={id:run.id,group:portraitGroup,projectId:project.id,revision:staged.headRevision,agent:threeKey};
      if(after)frameRun.current={id:run.id,projectId:staged.id,revision:staged.headRevision,ids:workflowPlan.executeNodeIds,
        boardId:storyboardId!,nodeId:after.nodeId,after};
      setWorkflowRun(run);
      setProject(run.project);
      setWorkflowRunId(run.id);
    } catch (error) { report(error instanceof Error ? error.message : String(error)); }
    finally { submittingWorkflow.current=false;setWorkflowStarting(false); }
  }

  async function stopWorkflow(): Promise<void> {
    portraitFollow.current=undefined;
    frameRun.current=undefined;
    if (!providerBridge?.stopWorkflow || !workflowRunId) return;
    try {
      const stopped = await providerBridge.stopWorkflow(workflowRunId);
      if (currentWorkflow.current?.id === workflowRunId && stopped.id === workflowRunId) setWorkflowRun(stopped);
    }
    catch { setExecutionError("停止请求未确认，请继续查询状态；不要重复启动流程。"); }
  }

  async function publishBlenderProduction(task: BlenderProductionTask) {
    const snapshot=latestProject.current,source=snapshot.graph.nodes.find(node=>node.id===task.nodeId);
    if(!mounted.current||task.projectId!==snapshot.id||!source||task.status!=='succeeded'||task.action!=='render')throw Error('生产任务来源不匹配');
    const plan=webModelingPlanSchema.parse(source.params.modelingPlan);
    const existing=Object.values(snapshot.assetIndex).find(asset=>asset.provenance.params?.productionTaskId===task.id&&asset.provenance.params?.sourceSceneNodeId===source.id);
    if(existing){const node=snapshot.graph.nodes.find(node=>node.outputAssetIds.includes(existing.id));if(node)setSelectedNodeId(node.id);return}
    // Same normalized JSON hash as the host service's productionPlanKey.
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(plan)));
    const key=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    const uri=blenderProductionArtifactUrl(task.artifacts?.video);
    if(task.planKey!==key||!uri||new URL(uri).pathname!==`/api/jarvis/blender-production/${encodeURIComponent(snapshot.id)}/${encodeURIComponent(task.id)}/scene.mp4`)throw Error('生产计划或真实产物地址不匹配');
    const durationSeconds=await readTimelineMediaDuration(uri,'video',new AbortController().signal);
    if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>10)throw Error('真实视频时长异常，旧成果未修改');
    const current=latestProject.current;
    if(!mounted.current||current.id!==snapshot.id||current.headRevision!==snapshot.headRevision||JSON.stringify(current.graph.nodes.find(node=>node.id===source.id)?.params.modelingPlan)!==JSON.stringify(source.params.modelingPlan))throw Error('项目已变化，未回填生产结果');
    const assetId=createId('asset');
    const asset:StudioAsset={id:assetId,name:`${source.title} · Blender MP4`,kind:'video',mimeType:'video/mp4',uri,durationSeconds,createdAt:nowIso(),provenance:{source:'generated',parentAssetIds:[],params:blenderProductionProvenance(task,snapshot.headRevision)}};
    const videoNode:StudioNode={id:createId('node'),title:asset.name,capabilityId:'asset.import',capabilityVersion:'1',position:{x:source.position.x+430,y:source.position.y},inputs:{},params:{assetIds:[assetId]},status:'succeeded',approval:'approved',outputAssetIds:[assetId]};
    const result=applyProjectPatch(current,{baseRevision:current.headRevision,summary:'Blender 真实生产视频回填（不重新渲染）',operations:[{type:'upsertAsset',asset},{type:'addNode',node:videoNode}],affectedNodeIds:[videoNode.id],missingInputs:[]},validationCapabilities,{revisionId:revisionId(),now:nowIso()});
    setProject(result.project);setSelectedNodeId(videoNode.id);
  }

  async function saveThreeSceneVideo(blob:Blob, plan:ThreeScenePlan, signal:AbortSignal) {
    const snapshot=latestProject.current, nodeId=selectedNodeId;
    const node=snapshot.graph.nodes.find(n=>n.id===nodeId);
    if(!node || !threeSceneSchema.safeParse(node.params.modelingPlan).success || sceneReviewPlanKey(node.params.modelingPlan)!==sceneReviewPlanKey(plan))throw Error("场景已变化，请重新导出");
    const sourceKey=sceneReviewContextKey(snapshot,nodeId),assetId=createId("asset");
    const uri=await storeMovie(snapshot.id,assetId,blob,signal);
    signal.throwIfAborted();
    const current=latestProject.current;
    if(!mounted.current || current.id!==snapshot.id || sceneReviewContextKey(current,nodeId)!==sourceKey)throw Error("场景已变化，未回填旧视频");
    const asset:StudioAsset={id:assetId,name:node.title+" · Three.js MP4",kind:"video",mimeType:"video/mp4",uri,durationSeconds:plan.durationSeconds,createdAt:nowIso(),
      provenance:{source:"generated",nodeId,parentAssetIds:[],params:{renderEngine:"threejs-program",sourceNodeId:nodeId,sourceRevision:snapshot.headRevision,modelingPlan:JSON.parse(JSON.stringify(plan))}}};
    const videoNode:StudioNode={id:createId("node"),title:asset.name,capabilityId:"asset.import",capabilityVersion:"1",position:{x:node.position.x+430,y:node.position.y},inputs:{},params:{assetIds:[assetId]},status:"succeeded",approval:"approved",outputAssetIds:[assetId]};
    const result=applyProjectPatch(current,{baseRevision:current.headRevision,summary:"Three.js 视频回填",operations:[{type:"upsertAsset",asset},{type:"addNode",node:videoNode}],affectedNodeIds:[videoNode.id],missingInputs:[]},validationCapabilities,{revisionId:revisionId(),now:nowIso()});
    setProject(result.project);
  }

  function revisionId(): string {
    return createId("revision");
  }

  async function saveProject(): Promise<void> {
    if (backgroundActive) return;
    if (chatHistory.enabled && !(await chatHistory.flush())) return;
    if (database.enabled ? !(await database.flush()) : !localPersistence.saveNow()) return;
    setMessages(current => [...current, {
      id: createId("system"),
      role: "system",
      text: "项目已保存到本机。"
    }]);
  }

  async function refreshProjectHistory(): Promise<void> {
    if (database.enabled) {
      try { await database.refresh(); }
      catch { setHistoryError("数据库历史读取失败，已保留上次列表。请重试，原数据未覆盖。"); }
      return;
    }
    const snapshot = readProjectHistorySnapshot(browserProjectStorage);
    setHistoryProjects(snapshot.projects); setHistoryWarnings(snapshot.warnings);
  }

  function closeProjectHistory(): void {
    const controller = historyImport.current;
    historyImport.current = undefined; controller?.abort();
    setHistoryLoading(false);
  }

  function dismissProjectPanels(): void {
    closeProjectHistory(); setDeliveryOpen(false); setSettingsOpen(false);
    closeVideoResult();
    setShortcutsOpen(false); setAddMenuOpen(false); setAssetPicker(undefined); setFrameDraft(undefined);
    setAutonomousNodeId("");
  }

  function activateProject(restored: VideoProject) {
    dismissProjectPanels();
    setProject(restored); setSelectedNodeId(""); setPendingPatch(undefined); setWorkflowRun(undefined);
    setWorkflowRunId(""); setActiveNodeJob(undefined); recoveredJobIds.current.clear();
    setNodeAgentTraces({}); setLayoutUndo(undefined); setLayoutNotice(""); setExecutionError("");
    setPlannerError(""); setPrompt(""); setPendingAgentLink(undefined); setInsertionPoint(undefined);
    setCanvasZoom(restored.graph.viewport.zoom); setMobileAssetsOpen(false); setLocalAssetNotice("");
    setPiAuditRequest({ projectId: "", requestId: "" }); setSourceAssetId(""); setProjectPi(undefined);
  }

  async function openProjectCenter() {
    if ((historySwitchLocked && !canBrowseBackground) || databaseOperation.current) return;
    setHistoryError("");
    try {
      if (chatHistory.enabled && !(await chatHistory.flush())) throw new Error("当前聊天尚未保存，请备份后再进入项目中心。");
      if (!canBrowseBackground && database.enabled && !(await database.flush())) throw new Error("当前项目尚未保存，请备份后再进入项目中心。");
      if (latestProject.current.graph.nodes.some(node => ["blender.render", "blender.video"].includes(node.capabilityId) && localStorage.getItem(`jarvis.blender-job.${latestProject.current.id}.${node.id}`))) throw new Error("请先核对 Blender 任务再进入项目中心。");
      dismissProjectPanels(); setProjectCenterOpen(true);
    } catch (error) { setHistoryError(error instanceof Error ? error.message : "未进入项目中心，原项目保留。"); setProviderError(error instanceof Error ? error.message : "请先保存当前项目。"); }
  }

  async function createManagedProject(info: ProjectInfo) {
    if (!database.enabled || databaseBlocked || historySwitchLocked || databaseOperation.current) throw new Error("项目数据库未就绪或仍有任务进行中，请等待后重试。");
    databaseOperation.current = true; setDatabaseBusy(true);
    try {
      if (hasMeaningfulProject(latestProject.current) && chatHistory.enabled && !(await chatHistory.flush())) throw new Error("原项目聊天未能保存，未新建项目；请先备份。");
      if (!(await database.flush())) throw new Error("原项目未能保存，未新建项目；请先备份。");
      if (latestProject.current.graph.nodes.some(node => ["blender.render", "blender.video"].includes(node.capabilityId) && localStorage.getItem(`jarvis.blender-job.${latestProject.current.id}.${node.id}`))) throw new Error("Blender 尚有未核对任务，请先核对再新建项目。");
      const empty = createEmptyVideoProject({ id: `project_${crypto.randomUUID()}`, title: info.title, prompt: info.prompt || "等待用户定义视频需求", createdAt: nowIso(), initialRevisionId: `revision_${crypto.randomUUID()}` });
      const fresh = applyProjectInfo(empty, info, empty.createdAt, empty.headRevision);
      // One backend transaction creates a fresh project and stable Pi instance identity.
      await database.persist(fresh, true);
      activateProject(fresh); setNewProjectOpen(false); setNewProjectTitle(""); setProjectCenterOpen(false);
    } finally { databaseOperation.current = false; setDatabaseBusy(false); }
  }

  async function createProject(event: FormEvent) {
    event.preventDefault(); setNewProjectError("");
    try { await createManagedProject({ title: newProjectTitle.trim() || "未命名视频", prompt: "等待用户定义视频需求", width: 1920, height: 1080, fps: 30 }); }
    catch (error) { setNewProjectError(error instanceof Error ? error.message : "新建失败，原项目保持不变。"); }
  }

  async function switchHistoricalProject(item: VideoProject): Promise<void> {
    if (databaseOperation.current) return;
    if (projectCenterOpen && item.id===project.id && (automation.busy || motionHostBusy)) {
      // The task controller already owns this snapshot. Reuse it in place,
      // including any revisions received while the center was visible.
      setHistoryError("");
      setProjectCenterOpen(false);
      // On small screens this is an overlay, not a sidebar. Keep the canvas
      // reachable even when task discovery is still in progress on resume.
      if (editorViewport.width > 720) setChatOpen(true);
      return;
    }
    if (historySwitchLocked) {
      setHistoryError('当前项目有任务进行中，可进入当前工作区查看进度。待任务结束后再切换其他项目。');
      return;
    }
    if (item.id===latestProject.current.id && !projectCenterOpen) return;
    databaseOperation.current = true;
    if (database.enabled) setDatabaseBusy(true);
    try {
      if (latestProject.current.graph.nodes.some(node => ["blender.render", "blender.video"].includes(node.capabilityId) && localStorage.getItem(`jarvis.blender-job.${latestProject.current.id}.${node.id}`))) throw new Error("Blender 尚有未核对任务，请回到渲染节点检查结果后再切换。");
      if (hasMeaningfulProject(latestProject.current) && chatHistory.enabled && !(await chatHistory.flush())) throw new Error("聊天记录未能可靠保存，未切换；请先下载聊天备份。");
      if (database.enabled ? !(await database.flush()) : !localPersistence.saveNow()) throw new Error("当前项目未能可靠保存，未切换；请先下载项目备份。");
      const source = database.enabled ? await database.get(item.id) : item;
      const restored = prepareHistoryProject(source, nowIso());
      restored.headRevision = revisionId();
      if (database.enabled) await database.persist(restored, true);
      else localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(restored));
      activateProject(restored); setProjectCenterOpen(false);
      // The database chat hook already owns the active project's messages.
      // Reopening the same project does not trigger a second hydration.
      if (!chatHistory.enabled && item.id !== project.id) {
        setMessages([{ id: createId("system"), role: "system", text: "已切换项目，原任务不会自动重新生成。" }]);
      }
    } catch (error) { setHistoryError(error instanceof Error ? error.message : "切换失败，当前项目未切换。请先备份本机数据。"); }
    finally { databaseOperation.current = false; if (mounted.current) setDatabaseBusy(false); }
  }

  async function removeHistoricalProject(id: string): Promise<void> {
    if (historySwitchLocked || databaseOperation.current || id === latestProject.current.id) return;
    try {
      if (database.enabled) {
        if (!(await database.flush())) throw new Error("当前编辑未保存，未移除历史项目。");
        await database.remove(id);
      } else forgetProject(localStorage, id, latestProject.current.id);
      await refreshProjectHistory(); setHistoryError("");
    } catch (error) { setHistoryError(error instanceof Error ? error.message : "移除失败，原记录仍保留。"); }
  }

  function arrangeNodes(undo = false): string {
    const report = (message: string) => { setLayoutNotice(message); return message; };
    if (layoutLocked) return report("画布暂时锁定，未调整节点位置。请等待当前操作结束或停止流程后重试。");
    if (!project.graph.nodes.length) return report("画布还没有节点，无需整理。");
    if (undo && (!canUndoLayout || !layoutUndo)) return report("没有可撤销的整理记录，或节点位置已变化；画布未修改。");
    const before = project.graph.nodes.map(node => ({ id: node.id, position: { ...node.position } }));
    try {
      const after = undo ? layoutUndo!.before : arrangeCanvasNodes(project.graph, new globalThis.Map(
        (flowInstance.current?.getNodes() ?? []).map(node => [node.id, { width: node.measured?.width ?? node.width, height: node.measured?.height ?? node.height }])
      ));
      if (positionsMatch(project.graph.nodes, after)) { setLayoutFocus(value => value + 1); return report("节点已排列整齐，无需调整。"); }
      const result = applyProjectPatch(project, {
        baseRevision: project.headRevision, summary: undo ? "撤销自动整理" : "自动整理节点",
        operations: after.map(item => ({ type: "moveNode" as const, nodeId: item.id, position: item.position }))
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      commitEdit(project,result.project,undo?"恢复布局":"自动整理");
      setLayoutUndo(undo ? undefined : { projectId: project.id, before, after });
      setPendingPatch(undefined);
      setLayoutFocus(value => value + 1);
      return report(undo ? "已恢复整理前的位置。" : `已整理 ${after.length} 个节点，未改变内容或连线。`);
    } catch (error) { return report(`整理失败：${error instanceof Error ? error.message : String(error)}`); }
  }

  function saveStyleProfile(projectId: string, nodeId: string, profile: StyleProfile) {
    const current = latestProject.current;
    if (current.id !== projectId || !current.graph.nodes.some(n => n.id === nodeId && n.capabilityId === "video.style")) return;
    const text = styleDirections(profile);
    const assetId = "style_" + nodeId;
    const asset: StudioAsset = { id: assetId, name: profile.source + " · 画风", kind: "text", uri: "jarvis-text:" + assetId, text,
      createdAt: nowIso(), provenance: { source: "generated", nodeId, parentAssetIds: [] } };
    const result = applyProjectPatch(current, { baseRevision: current.headRevision, operations: [
      { type: "upsertAsset", asset },
      { type: "setNodeParams", nodeId, params: { ...current.graph.nodes.find(n=>n.id===nodeId)!.params, prompt: text, styleProfile: profile } }
    ] }, validationCapabilities, {revisionId:revisionId(),now:nowIso()}).project;
    const node = result.graph.nodes.find(n=>n.id===nodeId)!;
    node.outputAssetIds=[assetId]; node.status="succeeded";
    latestProject.current = result;
    setProject(result);
  }

  function persistSceneChange(previous:VideoProject,next:VideoProject) {
    if (!database.enabled) return;
    // Enqueue both snapshots synchronously so rapid explicit saves retain every design.
    void Promise.all([database.persist(previous),database.persist(next)]).catch(error=>{
      setPlannerError(error instanceof Error?error.message:"场景版本写入失败");
    });
  }

  async function persistScenePlan(nodeId:string,plan:WebModelingPlan,requestId:string) {
    if(databaseBlocked||workflowBusy)throw Error('Scene workspace is locked');
    const current=latestProject.current;
    const node=current.graph.nodes.find(n=>n.id===nodeId&&n.capabilityId==='model.generate');
    if(!node)throw Error('Scene owner changed');
    const next=applyProjectPatch(current,{baseRevision:current.headRevision,summary:'保存网页导演场景（不生成）',operations:[
      {type:'setNodeParams',nodeId,params:{...node.params,modelingPlan:JSON.parse(JSON.stringify(plan))}}
    ]},validationCapabilities,{revisionId:revisionId(),now:nowIso()}).project;
    await database.persist(next,false,{guard:()=>mounted.current&&latestProject.current===current,backup:true,commit:()=>{
      setSceneSaveReceipt({projectId:current.id,nodeId,revision:next.headRevision,planKey:sceneReviewPlanKey(plan),requestId});
      historyEdits.current.clear();latestProject.current=next;setProject(next);
    }});
  }

  function editCanvas(operations: ProjectPatchProposal["operations"], summary: string): boolean {
    if (databaseBlocked) { setExecutionError("项目数据库正在读取或切换，暂不修改画布。"); return false; }
    if (workflowBusy) { setExecutionError("流程执行中，画布已锁定；请先停止后续调度。"); return false; }
    try {
      const result = applyProjectPatch(project, {
        baseRevision: project.headRevision, summary, operations
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      if(operations.some(op=>op.type==='setNodeParams' && op.params.modelingPlan &&
        project.graph.nodes.some(n=>n.id===op.nodeId && n.capabilityId==='model.generate' && JSON.stringify(n.params.modelingPlan)!==JSON.stringify(op.params.modelingPlan)))) {
        persistSceneChange(project,result.project);
        historyEdits.current.clear();setProject(result.project);
      }else commitEdit(project,result.project,summary);
      setPlannerError("");
      setExecutionError("");
      return true;
    } catch (error) {
      setPlannerError(error instanceof Error ? error.message : String(error));
      setExecutionError(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  function startCanvasBrief(brief: string): void {
    setChatOpen(true);
    setPrompt(brief);
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Studio prompt"]')?.focus());
  }

  function closeAddMenu(): void {
    setAddMenuOpen(false);
    setPendingAgentLink(undefined);
    setInsertionPoint(undefined);
    addButton.current?.focus();
  }

  function openAddMenu(point?: { x: number; y: number }): void {
    const rect = addButton.current?.getBoundingClientRect();
    const x = point?.x ?? (rect ? rect.right + 12 : 22);
    const y = point?.y ?? rect?.top ?? window.innerHeight - 100;
    setMenuAnchor({
      left: Math.max(12, Math.min(x, window.innerWidth - 312)),
      bottom: Math.max(16, Math.min(window.innerHeight - y + 12, window.innerHeight - 320))
    });
    setAddMenuOpen(true);
  }

  function closeVideoResult() {
    resultAction.current?.abort(); resultAction.current = undefined;
    setVideoResult(undefined);
  }

  async function useVideoResult(action: 'tail' | 'insert', assetId: string) {
    if (!videoResult || resultAction.current || frameLocked) return;
    const snapshot = latestProject.current;
    const { nodeId } = videoResult;
    const request = new AbortController();
    resultAction.current = request;
    setVideoResult({ nodeId, busy: action === 'tail' ? '正在本机提取尾帧…' : '正在核对片段时长…' });
    let stagedFile: string | undefined;
    const guard = () => {
      request.signal.throwIfAborted();
      if (!mounted.current || resultLocked.current || latestProject.current !== snapshot) {
        throw Error('项目或任务状态已变化，本次操作未应用。请核对版本后重试。');
      }
    };
    try {
      const asset = videoCandidates(snapshot, nodeId).find(item => item.id === assetId);
      if (!asset) throw Error('所选视频不在当前节点中，请重新选择。');
      let next: VideoProject;
      if (action === 'tail') {
        const tail = await prepareTailDraft(snapshot, nodeId, assetId, request.signal, providerBridge?.getVideoTail);
        guard();
        next = tail.project;
        const frameId = tail.frame.id;
        if (tail.file) {
          if (snapshot.assetIndex[frameId]) throw Error('末帧素材编号已存在，未覆盖原文件。');
          await saveLocalAssetFiles([{ projectId: snapshot.id, assetId: frameId, file: tail.file }]);
          stagedFile = frameId;
          guard();
          const uri = URL.createObjectURL(tail.file);
          next.assetIndex[frameId].uri = uri;
          localAssetUrls.current.set(`${snapshot.id}:${frameId}`, uri); objectUrls.current.push(uri);
        }
        setCanvasUndo({ kind: 'frames', ids: [tail.nodeId], origin: nodeId,
          addedFrame: snapshot.assetIndex[frameId] ? undefined : frameId,
          projectId: snapshot.id, afterRevision: next.headRevision, before: snapshot.graph, after: next.graph });
        setSelectedNodeId(tail.nodeId);
      } else {
        next = await insertVideoCandidate(snapshot, nodeId, assetId, request.signal);
        guard();
        setCanvasUndo({ kind: 'insert', name: asset.name, previous: snapshot.timeline, inserted: next.timeline,
          projectId: snapshot.id, afterRevision: next.headRevision, before: snapshot.graph, after: next.graph });
        setSelectedNodeId(nodeId);
      }
      commitEdit(snapshot,next,action==="tail"?"末帧续拍":"加入剪辑");
      setVideoResult(undefined); setGroupSelection([]); setLayoutNotice(''); setExecutionError('');
      if (editorViewport.width <= 720) setChatOpen(false);
    } catch (error) {
      if (stagedFile) await deleteLocalAssetFiles(snapshot.id, [stagedFile]).catch(() => {
        if (mounted.current) setLocalAssetNotice('未应用草稿，本地临时末帧清理失败。');
      });
      if (mounted.current && !request.signal.aborted) {
        const message = error instanceof Error ? error.message : '';
        const reason = /Failed to fetch|NetworkError|timeout|timed out/i.test(message)
          ? '未能连接本机媒体服务，请检查服务后重试。' : message;
        setVideoResult({ nodeId, error: `${action === 'tail' ? '未能提取尾帧' : '未能加入剪辑'}，原项目未更改。${reason}` });
      }
    } finally {
      if (resultAction.current === request) resultAction.current = undefined;
    }
  }

  function openFrameDraft(source?: { nodeId: string; assetId: string }) {
    if (frameLocked) return;
    setFrameDraft({ projectId: project.id, revision: project.headRevision, source });
  }

  function createFrameDrafts(shots: { assetId: string; prompt: string }[]) {
    if (!frameDraft || frameLocked) return;
    const current = latestProject.current;
    try {
      if (current.id !== frameDraft.projectId || current.headRevision !== frameDraft.revision) {
        throw Error('画布已变化，请重新打开并核对首帧。');
      }
      const { operations, ids } = buildFrameDrafts(current, shots, createId, frameDraft.source);
      const next = applyProjectPatch(current, {
        baseRevision: current.headRevision, summary: `从首帧创建 ${ids.length} 个视频草稿`, operations
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() }).project;
      setCanvasUndo({ kind: 'frames', projectId: current.id, afterRevision: next.headRevision,
        before: current.graph, after: next.graph, ids, origin: frameDraft.source?.nodeId });
      commitEdit(current,next,"视频建稿");
      setFrameDraft(undefined); setAssetPicker(undefined); setInsertionPoint(undefined); setPendingAgentLink(undefined);
      setGroupSelection([]); setLayoutNotice(''); setExecutionError('');
      if (editorViewport.width <= 720) setChatOpen(false);
      setSelectedNodeId(ids[0]);
    } catch (error) {
      setFrameDraft({ ...frameDraft, error: error instanceof Error ? error.message : '无法创建视频草稿，请核对首帧。' });
    }
  }

  function openEditingNode(): void {
    addCanvasNode("timeline.compose", "剪辑");
  }

  function addCanvasNode(capabilityId: string, title: string, asset?: StudioAsset): void {
    if (layoutLocked) return;
    if (capabilityId === "timeline.compose") {
      const existing = finalEditingNode(project);
      if (existing) {
        const operations = connectMediaToEditing(project, existing.id);
        if (pendingAgentLink && !project.graph.edges.some(edge => edge.sourceNodeId === pendingAgentLink.nodeId && edge.sourcePortId === pendingAgentLink.portId && edge.targetNodeId === existing.id)
          && !operations.some(op => op.type === "connectPorts" && op.edge.sourceNodeId === pendingAgentLink.nodeId && op.edge.sourcePortId === pendingAgentLink.portId)) {
          const edge = { id: createId("edge"), sourceNodeId: pendingAgentLink.nodeId, sourcePortId: pendingAgentLink.portId, targetNodeId: existing.id, targetPortId: "media" };
          if (canConnectCanvasAgents(project, edge)) operations.push({ type: "connectPorts", edge });
        }
        if (operations.length) editCanvas(operations, "产物汇入已有剪辑节点");
        setSelectedNodeId(existing.id); closeAddMenu(); return;
      }
    }
    if(pendingAgentLink?.portId==='storyboard' && (capabilityId==='model.generate'||capabilityId==='video.generate')){
      const boardId=pendingAgentLink.nodeId;
      try{
        const target=capabilityId==='model.generate' ? storyboardScenes(project,boardId,'all',engineSelection.engine,createId)
          : storyboardVideo(project,boardId,undefined,createId);
        if(!target.operations.length || editCanvas(target.operations,'从分镜表接续'+title)){
          setSelectedNodeId('nodeIds' in target ? target.nodeIds[0] : target.nodeId);
        }
      }catch(error){
        setSelectedNodeId(boardId);
        setExecutionError(error instanceof Error ? error.message : '请核对分镜表');
      }
      setPendingAgentLink(undefined);setInsertionPoint(undefined);setAddMenuOpen(false);
      return;
    }
    const capability = capabilityRegistry.get(capabilityId);
    if (!capability) return;
    const pane = document.querySelector(".studio-canvas-shell")?.getBoundingClientRect();
    const center = pane && flowInstance.current
      ? flowInstance.current.screenToFlowPosition({ x: pane.left + pane.width / 2 - 119, y: pane.top + pane.height / 2 - 50 })
      : { x: 100, y: 180 };
    const id = createId("node");
    const position = placeNewStudioNode(insertionPoint ?? center, project.graph.nodes, capabilityId);
    const node: StudioNode = {
      id, capabilityId, capabilityVersion: capability.version,
      title:capabilityId==='video.generate'&&title==='视频'?'视频 '+String(project.graph.nodes.filter(n=>n.capabilityId===capabilityId).length+1).padStart(2,'0'):title,
      ...(capability.manual ? { description: capability.manual.purpose } : {}),
      position,
      inputs: {}, params: {}, approval: asset ? "approved" : "required",
      status: asset ? "cached" : "draft", outputAssetIds: asset ? [asset.id] : []
    };
    const operations: ProjectPatchProposal["operations"] = [{ type: "addNode", node }];
    if (pendingAgentLink) {
      const port = compatibleAgentInput(capabilityId);
      if (!port) return;
      operations.push({ type: "connectPorts", edge: { id: createId("edge"), sourceNodeId: pendingAgentLink.nodeId,
        sourcePortId: pendingAgentLink.portId, targetNodeId: id, targetPortId: port.id } });
    }
    const candidate = applyProjectPatch(project, { baseRevision: project.headRevision, operations }, validationCapabilities, { revisionId: revisionId(), now: nowIso() }).project;
    const editing = finalEditingNode(candidate);
    if (editing) operations.push(...connectMediaToEditing(candidate, editing.id));
    editCanvas(operations, `添加${title}${pendingAgentLink ? "并连接 Agent 通道" : ""}`);
    setPendingAgentLink(undefined);
    setSelectedNodeId(id);
    if (capabilityId === "code.video") setCodeVideoEditorMode("dialog");
    setAddMenuOpen(false);
    setAssetPicker(undefined);
    setInsertionPoint(undefined);
    // Other nodes are focused once by the selected-node effect after measurement.
    if (['model.generate','timeline.compose'].includes(capabilityId) && (!insertionPoint || pendingAgentLink)) requestAnimationFrame(() => {
      void flowInstance.current?.setCenter(position.x + 190, position.y + (pendingAgentLink ? 230 : 170), {
        zoom: Math.max(0.35, Math.min(1, ((pane?.height ?? 600) - 100) / 440)), duration: studioMotionDuration(180)
      });
    });
  }

  function repairCycles() {
    if(!cycle || deletionLocked || pendingPatch)return;
    try {
      const cuts=planCycleRepair(project.graph);
      if(!cuts.length)return;
      const titles=new Map(project.graph.nodes.map(n=>[n.id,n.title]));
      const wires=cuts.map(e=>titles.get(e.sourceNodeId)+' / '+portLabel(e.sourcePortId)+' → '+titles.get(e.targetNodeId)+' / '+portLabel(e.targetPortId));
      const operations=cuts.map(edge=>({type:'disconnectPorts' as const,edgeId:edge.id}));
      const result=applyProjectPatch(project,{baseRevision:project.headRevision,summary:'修复画布循环依赖',operations},
        validationCapabilities,{revisionId:revisionId(),now:nowIso()});
      const stale=result.project.graph.nodes.filter((n,i)=>n.status==='stale' && project.graph.nodes[i].status!=='stale').length;
      if(!window.confirm(['断开以下 '+cuts.length+' 条连线？',...wires,
          '保留所有节点和素材。'+stale+' 个结果会标记为过期，本次不执行生成。'].join('\n')))return;
      if(latestProject.current.headRevision!==project.headRevision || latestProject.current.id!==project.id)return;
      commitEdit(project,result.project,"修复循环依赖");
      setExecutionError('');setPlannerError('');
      setLayoutNotice('已解除循环依赖，断开 '+cuts.length+' 条连线。');
    }catch(error){setLayoutNotice(error instanceof Error?error.message:'无法安全修复，请核对节点输入。');}
  }

  function explainInvalidLink(source:string,target:string){
    const candidate={id:'candidate_connection',sourceNodeId:source,targetNodeId:target,sourcePortId:'',targetPortId:''};
    const loop=findCanvasCycle({...project.graph,edges:[...project.graph.edges,candidate]});
    if(loop)setLayoutNotice('已阻止连线。'+loop.message);
    return loop?.message;
  }

  function connectNodes(connection: Connection): void {
    if (historySwitchLocked || workbenchExpanded || !connection.sourceHandle || !connection.targetHandle) return;
    if (!isValidCanvasConnection(connection)) {
      setExecutionError(explainInvalidLink(connection.source,connection.target) ?? "不能连接这些端口，请检查素材类型、重复连接或输入数量。");
      return;
    }
    editCanvas([{ type: "connectPorts", edge: {
      id: createId("edge"), sourceNodeId: connection.source, sourcePortId: connection.sourceHandle,
      targetNodeId: connection.target, targetPortId: connection.targetHandle
    } }], "连接节点");
  }

  function compatibleAgentInput(capabilityId: string) {
    const source = project.graph.nodes.find(node => node.id === pendingAgentLink?.nodeId);
    const output = source && capabilityRegistry.get(source.capabilityId, source.capabilityVersion)?.outputPorts.find(port => port.id === pendingAgentLink?.portId);
    const inputs=capabilityRegistry.get(capabilityId)?.inputPorts.filter(port=>
      !(capabilityId==='model.generate' && port.id==='storyboard' && source?.capabilityId!=='storyboard.plan') &&
      output?.assetKinds.some(kind=>port.assetKinds.includes(kind)))??[];
    if(capabilityId==='storyboard.plan' && output?.id==='shot')return inputs.find(port=>port.id==='shots');
    if(capabilityId==='storyboard.plan' && output?.id!=='script')return inputs.find(port=>port.id==='brief'||port.id==='reference');
    return inputs.find(port=>port.id===output?.id)??inputs[0];
  }

  async function requestModelingIteration(goal:string, base:IterationBase) {
    if(!goal||planning||workflowBusy||databaseBlocked||pendingPatch||piRequest.current||!chatHistory.ready||chatHistory.error)return;
    const model=chosenPiModel;
    const requestId=createId("iteration");
    try {
      if(!model||!providerBridge?.askPiStudioAgent)throw Error("请先选择已连接的 Agent 模型。");
      const snapshot=iterationSnapshot(latestProject.current,base);
      const request=`请基于节点「${base.title}」的历史版本 V${base.version} 优化，nodeId=${base.nodeId}。本次提供的项目快照中，这个节点的 modelingPlan 就是用户选定的基线。历史输出不能作为该基线的视觉验收依据。请调用 studio_node_get 读取，再用 studio_canvas_draft 提交该节点的完整 modelingPlan，首个 setBrief 保留原简报，其余只允许一个 setNodeParams。优化要求：${goal}`;
      piRequest.current=requestId;setPlanning(true);setPlannerError("");
      setPiAuditRequest({projectId:snapshot.id,requestId,engine:chatEngine});
      setMessages(current=>[...current,{id:requestId,role:"user",text:`基于「${base.title}」V${base.version}：${goal}`}]);
      const response=await providerBridge.askPiStudioAgent({...conversationScope,requestId,project:snapshot,request,selectedNodeId:base.nodeId,
        engine:chatEngine,modelingIteration:true,modelingEngine:engineSelection.preference,model:{provider:model.provider,id:model.id},thinkingLevel:effectiveThinkingLevel});
      if(!mounted.current||piRequest.current!==requestId||piCancelled.current===requestId||latestProject.current.id!==base.projectId)return;
      assertIterationCurrent(latestProject.current,base);
      const reply=parseVideoStudioPlannerReply(response.text,{expectedRequest:request,expectedBaseRevision:snapshot.headRevision});
      if(reply.kind!=="proposal"){setMessages(current=>[...current,{id:createId("assistant"),role:"assistant",text:reply.message}]);return;}
      const {operations,changes}=iterationChanges(latestProject.current,base,reply.proposal,goal);
      setPendingPatch({request:goal,proposal:{...reply.proposal,operations,affectedNodeIds:[base.nodeId]},iteration:{base,changes}});
      setMessages(current=>[...current,{id:createId("assistant"),role:"assistant",text:`基于 V${base.version} 的新版草案待审阅：${changes.join("、")}`}]);
      setIterationBase(undefined);setPrompt("");
    }catch(e){if(mounted.current&&latestProject.current.id===base.projectId&&piCancelled.current!==requestId)setPlannerError(e instanceof Error?e.message:"生成优化草案失败");}
    finally{if(piRequest.current===requestId){piRequest.current="";setPlanning(false);}}
  }

  const [segmentReview,setSegmentReview]=useState("");
  const segmentKey=JSON.stringify([project.id,project.headRevision,conversationId]);
  const segmentAvailable=!!providerBridge?.startWorkflow && !!providerBridge.libtvModel && !!pendingSegmentVideo(project);
  function openSegmentReview(){
    setSegmentReview(segmentKey);
    setPlannerError("");
    requestAnimationFrame(()=>{if(chatPane)chatPane.scrollTop=chatPane.scrollHeight;});
  }
  const conversationLocked = historySwitchLocked || !chatHistory.canSwitch || !!pendingPatch || !!authorized || !!threeReady;
  const chatChoices = [...chatHistory.conversations];
  for (const [id, draft] of composerDrafts.current) {
    if (!chatChoices.some(item=>item.id===id)) chatChoices.push({id, title:"草稿 · "+(draft.file?.name || draft.text.slice(0,42))});
  }
  function switchChat(id:string, initial = "") {
    if (conversationLocked) {
      setPlannerError(pendingPatch ? "请先应用或拒绝当前方案，再切换对话。" : "请等当前操作和聊天保存完成后再切换对话。");
      return;
    }
    setChatHistoryOpen(false);
    if (id === conversationId) { if (prompt.startsWith("/")) setPrompt(""); return; }
    if (!chatHistory.switchConversation(id)) return;
    const previousText = prompt.startsWith("/") ? "" : prompt;
    if (previousText || agentScriptUpload) composerDrafts.current.set(conversationId, {text:previousText,file:agentScriptUpload});
    else composerDrafts.current.delete(conversationId);
    const draft = composerDrafts.current.get(id);
    setPrompt(initial || draft?.text || "");
    setAgentScriptUpload(draft?.file);
    setSelectedNodeId(""); setGroupSelection([]); setInspectorNavigation(undefined);
    setPiAuditRequest({projectId:"",requestId:""}); setPlannerError(""); setIterationBase(undefined);
    setPendingAgentLink(undefined); threeShotSource.current = undefined;
    requestAnimationFrame(() => chatPane?.closest("aside")?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Studio prompt"]')?.focus());
  }

  const priorRequest=messages.at(-2);
  const failedFile=lastChatMessage?.role==="assistant" && /模型分镜分析格式无效|未找到剧本正文|未返回镜头列表|空镜头列表/.test(lastChatMessage.text)
    && priorRequest?.role==="user" ? scriptReference(priorRequest.text) : undefined;
  const staleFile=agentScriptUpload && !project.graph.nodes.some(node=>node.id===agentScriptUpload.nodeId);
  const missingFile=scriptReference(prompt) ?? (staleFile ? {name:agentScriptUpload.name,direction:prompt} :
    !prompt.trim() ? failedFile : undefined);
  const recoverFile=missingFile && (!agentScriptUpload || staleFile) && !project.graph.nodes.some(node=>
    node.capabilityId==="script.write" && node.params.importedFileName===missingFile.name) ? missingFile : undefined;

  async function runChatCommand(value:string) {
    if (!value || automation.busy || planning || localAssetsBusy || !chatHistory.ready || chatHistory.error) return;
    try {
      const command = parseStudioChatCommand(value);
      if (command && command.name !== "plan") {
        setPlannerError("");
        switch(command.name) {
          case "new": return switchChat(createId("chat"), command.argument);
          case "history": setPrompt(""); setChatHistoryOpen(true); return;
          case "switch": {
            const item = chatChoices[Number(command.argument)-1];
            if (!item) throw Error("找不到此对话，请输入 /history 查看编号。");
            return switchChat(item.id);
          }
          case "md":
            if (pendingPatch || historySwitchLocked) throw Error("请先处理当前任务或待审阅方案。");
            setPrompt(""); agentScriptInput.current?.click(); return;
          case "help":
            setPrompt("");
            setMessages(items => [...items,{id:createId("system"),role:"system",text:studioChatHelp,localCommand:true}]);
            return;
        }
      }
      if (iterationBase && !command) return await requestModelingIteration(value,iterationBase);
      const instruction=command ? command.argument : value;
      const reference=scriptReference(instruction);
      const selectedScriptRequest = selectedNode?.capabilityId==="script.write" &&
        !value.includes("\n") && /(?:这个|当前|这份|选中|按|根据|基于|把|将).{0,6}(?:剧本|脚本)/.test(value) && isStoryboardRequest(value);
      let scriptId = agentScriptUpload?.nodeId ?? (command?.name==="plan" || selectedScriptRequest ? selectedNodeId : undefined);
      if (reference) {
        const matches=project.graph.nodes.filter(node=>node.capabilityId==="script.write" &&
          node.params.importedFileName===reference.name);
        if (agentScriptUpload && !matches.some(node=>node.id===agentScriptUpload.nodeId))
          throw Error("消息中的文件名与当前附件不匹配，请核对要分析的剧本。未调用模型。");
        if (!matches.length) throw Error("当前项目中找不到《"+reference.name+"》的正文，请重新拖入文件或从历史载入。未调用模型。");
        const match=matches.find(node=>node.id===(agentScriptUpload?.nodeId ?? selectedNodeId)) ??
          (matches.length===1 ? matches[0] : undefined);
        if (!match) throw Error("当前项目有多份同名剧本，请先选中要分析的版本。未调用模型。");
        scriptId=match.id;
      }
      if (!scriptId && command) throw Error("请用 /md 上传剧本，或选中画布上的剧本节点。");
      if (!scriptId) return await planWorkflowRequest(value);
      await planScript(scriptId,reference?.direction ?? instruction);
    } catch (error) { setPlannerError((error as Error).message); }
  }

  function submitPlannerRequest(event: FormEvent) {
    event.preventDefault();
    void runChatCommand(prompt.trim());
  }

  async function planScript(scriptId:string, direction:string) {
    if (historySwitchLocked || pendingPatch) throw Error("请先处理当前任务或待审阅方案。");
    const script=project.graph.nodes.find(node=>node.id===scriptId && node.capabilityId==="script.write");
    if (!script) throw Error("找不到有效剧本，请重新选择或上传。");
    if (script.providerBinding && !["succeeded","cached"].includes(script.status)) throw Error("请先完成当前剧本生成，或解除绑定使用手写剧本。");
    const outputs=script.outputAssetIds.map(id=>project.assetIndex[id]).filter(asset=>asset?.kind==="text" && asset.text?.trim());
    if (outputs.length>1) throw Error("剧本有多个文本版本，请将目标正文放入单独的剧本节点。");
    const source=outputs[0]?.text || String(script.params.prompt??"");
    if (!source.trim()) throw Error("当前剧本为空，请先填写原文。");
    const title=agentScriptUpload?.nodeId===scriptId ? agentScriptUpload.name : script.title;
    const awaiting=portraitGroups.filter(group=>project.graph.nodes.some(n=>n.params.castBoardId===group&&n.params.castScriptId===scriptId&&n.params.castHash===shotBasis(source)));
    if(awaiting.length && !/重新分析|重新提取|重做角色|重建角色/.test(direction) && (!direction||/分镜|工作流|继续/.test(direction))){
      setAgentScriptUpload(undefined);setChatOpen(true);setPrompt('');
      setPlannerError('当前剧本已有角色卡，请在定妆图任务中继续；要重建请明确选择重新分析。');
      return;
    }
    const instruction=direction || "请先分析剧本建立角色卡，定妆图全部完成后再根据剧情和节奏创作分镜。";
    const request="《"+title+"》 "+instruction;
    if (request.length>20000) throw Error("请缩短补充要求，剧本正文已保存到节点。");
    const analysisOnly=explicitSingle(instruction) || /^(?:为什么|解释|请解释|帮我检查|只分析|仅分析|只总结|仅总结)/.test(instruction)
      || (/^分析一下/.test(instruction) && !/分镜|拆镜|工作流/.test(instruction));
    return planWorkflowRequest(request,scriptId,analysisOnly ? undefined : {source,direction:instruction,title});
  }

  function reviewStoryboard(task:StoryboardTask, scriptId:string|undefined, text:string, model:string) {
    if (latestProject.current.id!==project.id || latestProject.current.headRevision!==project.headRevision)
      throw Error("分析期间剧本或画布已变化，请根据当前版本重新规划。");
    const portraits=task.portraitGroup?readyPortraits(project,task.portraitGroup):undefined;
    const analyzed=parseStoryboardAnalysis(text,task.source,portraits?.entries.map(e=>e.actor)??[]);
    const result=promptStoryboard(project,task.source,createId,task.boardId,scriptId,{
      models:listedModels,direction:task.direction,analyzed,portraitGroup:task.portraitGroup
    });
    if(!result) throw Error("模型没有返回可用分镜。");
    const {boardId}=result;
    const analysis=model+" · "+task.title+"\n"+analyzed.analysis;
    if(result.duplicate){
      setInspectorNavigation({nodeId:boardId,tab:'content'});
      setSelectedNodeId(boardId);
      setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:analysis+"\n模型方案与已有分镜相同，已定位原表。"}]);
      return;
    }
    applyProjectPatch(project,result.proposal,validationCapabilities,{revisionId:revisionId(),now:nowIso()});
    const reviewedActors=portraits?.entries.map(({card},i)=>({...card,params:{...card.params,characterShots:analyzed.cast![i].shots}}));
    setPendingPatch({proposal:result.proposal,request:task.source,focusBoard:boardId,storyboardRows:analyzed.table.rows,reviewedActors});
    setSelectedNodeId('');setChatOpen(true);setPlannerError('');
    setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:analysis+"\n"+result.proposal.summary}]);
  }
  const missingLibTVBindings=useMemo(()=>mentionsLibTV(project.brief.prompt)
    ? libtvBoardBindings(project,listedModels,project.brief.prompt) : undefined,[project,listedModels]);
  function reviewLibTVBindings(proposal:NonNullable<typeof missingLibTVBindings>,request:string) {
    if(historySwitchLocked || pendingPatch || project.headRevision!==proposal.baseRevision)return;
    try {
      applyProjectPatch(project,proposal,validationCapabilities,{revisionId:revisionId(),now:nowIso()});
      setPendingPatch({proposal,request});
      setPlannerError("");
      setMessages(current=>[...current,{id:createId("user"),role:"user",text:request,localCommand:true},
        {id:createId("assistant"),role:"assistant",text:proposal.summary,localCommand:true}]);
    } catch (error) { setPlannerError((error as Error).message); }
  }
  const recoverMotion=useMemo(()=>{
    if(!project.graph.nodes.some(n=>n.status==='failed'&&n.providerBinding?.operationId==='libtv.video')||
       project.graph.nodes.some(n=>n.capabilityId==='storyboard.plan'))return;
    const last=[...messages].reverse().find(m=>m.role==='user');
    if(!last||!providerOnly(last.text))return;
    try{return previousMotionBrief(messages);}catch{return;}
  },[project.graph.nodes,messages]);
  const recentShots=useMemo(()=>{
    for(const msg of [...messages].reverse()){
      if(msg.role!=='user')continue;
      try{const table=parseTimedPrompt(msg.text);if(table)return {request:msg.text,count:table.rows.length};}catch{/* Keep older chat messages readable. */}
    }
  },[messages]);
  const threeShotSource=useRef<{projectId:string;nodeId:string;prefix:string}>();
  const threeKey=JSON.stringify([chatEngine,chosenPiModel?.provider,chosenPiModel?.id,effectiveThinkingLevel,engineSelection.preference]);
  const portraitGroups=useMemo(()=>pendingPortraitGroups(project),[project]);
  function startPortraitStage(group:string,binding?:ProviderBinding){
    if(historySwitchLocked||planning||pendingPatch||workflowBusy||submittingWorkflow.current)return;
    setPlannerError('');
    try{
      if(piEnabled&&(!chosenPiModel?.inputModalities?.includes('image')))
        throw Error('请先选择支持图片输入的分镜模型。');
      const batch=portraitBatch(project,group);
      const missing=batch.entries.filter(e=>!e.asset);
      if(missing.length){
        if(!binding||!providerBridge?.getWorkflow)throw Error('请选择可用的角色图片模型。');
        const operations=missing.map(({picture})=>({type:'bindProvider' as const,nodeId:picture.id,binding}));
        const staged=applyProjectPatch(project,{baseRevision:project.headRevision,operations},validationCapabilities,
          {revisionId:revisionId(),now:nowIso()}).project;
        void submitWorkflow({staged,storyboardId:undefined,storyboardImages:undefined,targetNodeId:undefined,portraitGroup:group});
      }else{
        void planWorkflowRequest('根据《'+batch.script.title+'》的定妆图规划剧情分镜',batch.script.id,{
          source:batch.source,direction:batch.direction,title:batch.script.title,portraitGroup:group,
          boardId:project.graph.nodes.some(n=>n.id===group)?group:undefined});
      }
    }catch(error){setPlannerError((error as Error).message);}
  }
  useEffect(()=>{
    const pending=portraitFollow.current;
    if(!pending||workflowBusy||!workflowRun||isCanvasWorkflowActive(workflowRun))return;
    portraitFollow.current=undefined;
    if(workflowRun.id!==pending.id||workflowRun.status!=='succeeded'||pending.projectId!==project.id||
      pending.revision!==project.headRevision||pending.agent!==threeKey||historySwitchLocked||pendingPatch||projectCenterOpen){
      setPlannerError('角色任务未完成，或项目、模型已变化。未自动规划分镜，请核对角色图。');return;
    }
    try{readyPortraits(project,pending.group);startPortraitStage(pending.group);}
    catch(error){setPlannerError((error as Error).message);}
  },[workflowBusy,workflowRun,project,historySwitchLocked,threeKey,pendingPatch,projectCenterOpen]);
  const currentThreeKey=useRef(threeKey);currentThreeKey.current=threeKey;
  const threeSource=threeShotSource.current;
  const threePreview=threeSource?.projectId===project.id && prompt.startsWith(threeSource.prefix)
    ?frames.threePreview(project,threeSource.nodeId):undefined;
  useLayoutEffect(()=>{
    if(!threeReady)return;
    setThreeReady(undefined);
    if(threeReady.project!==project||threeReady.agentKey!==threeKey||threeReady.nodeId!==threeShotSource.current?.nodeId||
        historySwitchLocked||projectCenterOpen||!threeShotSource.current||!threeReady.request.startsWith(threeShotSource.current.prefix)){
      setPlannerError('项目或模型已变化，未启动建模。');return;
    }
    void planWorkflowRequest(threeReady.request);
  },[threeReady]);
  async function planWorkflowRequest(request: string, scriptId?:string, task?:StoryboardTask): Promise<void> {
    if(pendingPatch?.iteration){setPlannerError("请先应用或拒绝当前建模版本草案。");return;}
    if (!request || piRequest.current || automation.busy || planning || modelingReviewSession.current?.active || modelingReviewSession.current?.requestId || !chatHistory.ready || chatHistory.error) return;
    if(!task && !scriptId && segmentAvailable && /^(?:重新|开始|继续)?生成(?:(?:其他|剩余|后续)(?:的)?镜头?)?[。！!]*$/.test(request)){
      if(historySwitchLocked || pendingPatch) {setPlannerError("请先处理当前任务或待审阅方案。");return;}
      setPrompt("");
      setMessages(current=>[...current,{id:createId("user"),role:"user",text:request,localCommand:true}]);
      openSegmentReview();
      return;
    }
    setSegmentReview("");
    const command = !task && !scriptId && parseCanvasCommand(request);
    if (command) {
      setPrompt(""); setPlannerError("");
      const result = arrangeNodes(command === "undo_arrange");
      setMessages(current => [...current, { id: createId("user"), role: "user", text: request, localCommand: true }, { id: createId("system"), role: "system", text: `本地画布操作：${result}`, localCommand: true }]);
      return;
    }
    if (workflowBusy || databaseBlocked) return;
    // A short continuation belongs to the applied board. Do not send a new
    // planner request or infer paid approval from these words.
    if(!scriptId && /^继续(?:生成|建模|创作)[。！!]*$/.test(request) && (webScenes.length || automation.available && deliveryScenes.length)){
      if(pendingPatch){setPlannerError('请先核对当前待审阅方案。');return;}
      setPrompt('');setPlannerError('');setSelectedNodeId('');setChatOpen(true);
      setMessages(current=>[...current,{id:createId('user'),role:'user',text:request,localCommand:true},
        {id:createId('system'),role:'system',text:'已定位现有分镜。请核对下方场景和模型，授权后继续。',localCommand:true}]);
      if(chatPane)requestAnimationFrame(()=>{chatPane.scrollTop=chatPane.scrollHeight;});
      return;
    }
    const threeSource=threeShotSource.current;
    const fromScene=!task && !scriptId && threeSource?.projectId===project.id && request.startsWith(threeSource.prefix) ? threeSource : undefined;
    if (!task && !scriptId && !fromScene && !explicitSingle(request) &&
        !/^(?:为什么|解释|请解释|帮我检查|分析一下|只分析|仅分析|查询|查看|仅核对|请仅核对)/.test(request)) {
      if (providerOnly(request)) {
        const previous=[...messages].reverse().find(m=>m.role==="user" && !providerOnly(m.text));
        if(previous && !pendingPatch && !historySwitchLocked && !isStoryboardRequest(previous.text)){
          const proposal=libtvBoardBindings(project,listedModels,previous.text);
          if(proposal){reviewLibTVBindings(proposal,request);setPrompt("");return;}
        }
        if (previous && isStoryboardRequest(previous.text) && !needsScriptBody(previous.text) && !explicitSingle(previous.text))
          task={source:previous.text,direction:request,title:"本对话的运镜剧本"};
      } else if (isStoryboardRequest(request)) {
        if (needsScriptBody(request)) {
          setPlannerError("请先选中要分析的剧本节点，或直接拖入剧本文件。未调用模型。");return;
        }
        task={source:request,direction:"先分析本次输入的剧本，按其中的创作要求生成分镜工作流。",title:"本轮输入"};
      }
    }
    if(!task && !pendingPatch && !scriptId && portraitGroups.length===1 && /^(继续|继续生成|继续分镜|继续生成分镜|生成分镜)[。！!]*$/.test(request)){
      try{
        const group=portraitGroups[0];
        if(portraitBatch(project,group).entries.some(e=>!e.asset)){
          setPlannerError('请先在角色定妆图任务里选择图片模型并确认用量，暂未提交分镜。');
        }else startPortraitStage(group);
      }catch(error){setPlannerError((error as Error).message);}
      return;
    }
    if(task && (historySwitchLocked || pendingPatch && !(providerOnly(request) && pendingPatch.focusBoard && pendingPatch.request===task.source))){
      setPlannerError("请先处理当前任务或待审阅方案。");return;
    }
    if (piEnabled && !chosenPiModel) { setPlannerError("请先选择与当前 Agent 引擎兼容的模型。"); return; }
    const framePlan=fromScene&&frames.threePreview(project,fromScene.nodeId);
    const direct=framePlan?.skip?.checked===true;
    if(fromScene&&framePlan){
      const preview=framePlan;
      if(preview.error){setPlannerError(preview.error);return;}
      if(preview.needed){
        if(!piEnabled||!chosenPiModel||!preview.order){setPlannerError('请选择首帧图片模型和支持看图的 Agent。');return;}
        setPlannerError('');
        startFramePass({nodeId:fromScene.nodeId,request,agentKey:threeKey,order:preview.order});
        return;
      }
    }
    if(direct)request+='\n本次明确跳过补图，不生成图片，不调用图片模型，不等待缺失的首帧。基于分镜描述、时间、运镜和已有参考图直接编写 Three.js 场景代码。此选择优先于原提示词中的生图要求。';
    const conversation: Array<{role:"user"|"assistant";text:string}> = [];
    for (let i = messages.length - 1; !task && i >= 0 && (!piEnabled || conversation.length < 12); i--) {
      const message = messages[i];
      if (message.id !== "studio_welcome" && !message.localCommand && (message.role === "user" || message.role === "assistant")) {
        conversation.push({role:message.role, text:piEnabled ? message.text.slice(0,2000) : message.text});
      }
    }
    conversation.reverse();
    setAnalyzingScript(task?(task.portraitGroup?'正在根据角色图规划剧情分镜':'正在分析《'+task.title+'》并提取角色'):'');
    setPrompt("");
    setPlanning(true);
    setPlannerError("");
    const requestId = createId("pi_request");
    setMessages(current => [...current, { id: piEnabled ? requestId : createId("user"), role: "user", text: request }]);
    if (!task && !piEnabled && isVideoStudioGreeting(request)) {
      setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: "你好！我可以帮你规划和制作视频。你想做什么内容？可以告诉我成片目标、时长、比例和风格；还没想好也可以先聊想法。方案会先供你审阅，不会自动生成或产生模型费用。" }]);
      setPlanning(false); return;
    }
    if (!piEnabled && !task) setPendingPatch(undefined);
    const isCurrent = () => mounted.current && latestProject.current.id === project.id &&
      (!piEnabled || (piRequest.current === requestId && piCancelled.current !== requestId));
    if (piEnabled) { piRequest.current = requestId; setPiAuditRequest({ projectId: project.id, requestId, engine:chatEngine }); }
    try {
      if (task) {
        const chosen=chosenPiModel;
        const story=task;
        const invoke=async(phase:'cast'|'shots')=>{
          const portraits=story.portraitGroup?readyPortraits(project,story.portraitGroup):undefined;
          const imageDataUrls=portraits?(await imageSheets(project,portraits.frames,new AbortController().signal,'ROLE')).images:undefined;
          if(!isCurrent()||latestProject.current.headRevision!==project.headRevision)throw Error('画布已变化，未提交分析。');
          const response=piEnabled?await providerBridge!.askPiStudioAgent!({
            ...conversationScope,requestId,project,request:scriptId?request:story.source,
            selectedNodeId:scriptId,storyboardAnalysis:{direction:story.direction,phase,portraitGroup:story.portraitGroup},
            engine:chatEngine,thinkingLevel:effectiveThinkingLevel,...(imageDataUrls&&{imageDataUrls}),
            ...(chosen&&{model:{provider:chosen.provider,id:chosen.id}})
          }):await askAi({message:(phase==='cast'?castSystemPrompt:storyboardSystemPrompt)+"\n"+
            storyboardInput(story.source,story.direction,phase==='shots'?portraits?.entries.map(e=>e.actor)??[]:undefined),
            ...(imageDataUrls&&{imageDataUrls}),locale:"zh",config:initialConfig,skipToolContexts:true});
          if(!isCurrent()||latestProject.current.headRevision!==project.headRevision)throw Error('分析期间画布已变化，请重新核对。');
          if(response.error||!response.configured||!response.text?.trim())
            throw Error(response.message||response.error||'模型没有返回分析结果。');
          return response.text;
        };
        if(!story.portraitGroup){
          const {analysis,cast}=parseCastAnalysis(await invoke('cast'),story.source);
          if(cast.length){
            const proposal=portraitDraft(project,story.source,scriptId,story.direction,cast,createId,story.boardId);
            applyProjectPatch(project,proposal,validationCapabilities,{revisionId:revisionId(),now:nowIso()});
            setPendingPatch({proposal,request:story.source});
            setSelectedNodeId('');setChatOpen(true);
            setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:analysis+"\n"+proposal.summary}]);
            if(agentScriptUpload?.nodeId===scriptId)setAgentScriptUpload(undefined);
            return;
          }
          setAnalyzingScript('未识别到出场角色，正在规划空景分镜');
        }
        reviewStoryboard(story,scriptId,await invoke('shots'),piEnabled ? chosen?.name ?? agentName : "规划模型");
        if (agentScriptUpload?.nodeId===scriptId) setAgentScriptUpload(undefined);
        return;
      }
      const plannerPrompt = piEnabled ? "" : createVideoStudioPlannerPrompt({
        project,
        request,
        capabilities: plannerCapabilities,
        models,
        conversation
      });
      const chosen = chosenPiModel;
      const refs=fromScene?await storyboardImages(project,fromScene.nodeId,new AbortController().signal,direct?'existing':'required'):undefined;
      if(refs&&fromScene){
        const guide=sceneBoardInput(project,fromScene.nodeId)!;
        request+='\n已附上第 '+guide.frames.map(f=>f.sequence).join('、')+' 镜首帧，按图中 SHOT 编号匹配主体比例、材质与配色。';
      }
      if(refs&&!piEnabled)throw Error('分镜建模需要可接收图片的 Agent，未发送纯文本请求。');
      if(!isCurrent())return;
      const response = piEnabled ? await providerBridge!.askPiStudioAgent!({ ...conversationScope, requestId, project, request, ...(refs&&{imageDataUrls:refs.images}), selectedNodeId:scriptId??fromScene?.nodeId??selectedNodeId, engine: chatEngine, modelingEngine:fromScene?'three':engineSelection.preference,...(fromScene&&chatEngine!=='dsh'&&{autoRepairThree:true as const}), thinkingLevel: effectiveThinkingLevel, ...(chosen ? { model: { provider: chosen.provider, id: chosen.id } } : {}), conversation }) : await askAi({ message: plannerPrompt, locale: "zh", config: initialConfig, skipToolContexts: true });
      if (!isCurrent()) return;
      if (response.error || !response.configured) throw new Error(response.message || response.error || "尚未配置可用的规划模型，请在模型设置中配置文本模型连接。");
      if (!response.text.trim()) throw new Error(response.message || "规划模型没有返回内容，请检查文本模型连接。");
      if(piEnabled && 'editing' in response && response.editing){
        const controller=new AbortController();
        editingProbe.current=controller;
        try{
          const review=await prepareEditingReview(project,response.editing,controller.signal);
          if(!isCurrent())return;
          if(latestProject.current.headRevision!==project.headRevision)throw Error('时间线版本已变化，请重新编排。');
          setPendingPatch({...review,request});
          setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:review.proposal.summary}]);
        }finally{if(editingProbe.current===controller)editingProbe.current=undefined;}
        return;
      }
      const reply = parseVideoStudioPlannerReply(response.text, {
        expectedBaseRevision: project.headRevision,
        expectedRequest: request
      });
      if(scriptId)setAgentScriptUpload(undefined);
      if (reply.kind === 'proposal') {
        setPendingPatch({proposal:reply.proposal,request});
        setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:reply.proposal.summary}]);
      } else setMessages(current=>[...current,{id:createId('assistant'),role:'assistant',text:reply.message}]);
    } catch (error) {
      if (!isCurrent()) return;
      const detail = error instanceof Error ? error.message : String(error);
      const message = detail.startsWith("Video Studio planner") ? "规划模型返回的画布方案格式不符合要求，画布未修改。请补充需求后重试，或检查文本模型是否支持结构化输出。" : detail;
      if (task&&!task.portraitGroup) setPrompt(current=>current || (scriptId ? task.direction : request));
      // The assistant message already carries the error and survives a reload.
      setPlannerError("");
      setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: `${piEnabled ? agentName : "方案生成失败"}：${message}` }]);
    } finally {
      if (!piEnabled || piRequest.current === requestId) { piRequest.current = ""; setPlanning(false); setAnalyzingScript(""); }
    }
  }

  async function cancelPiRequest() {
    const id = piRequest.current;
    if (!id || piCancelled.current === id || !providerBridge?.cancelPiStudioAgent) return;
    piCancelled.current = id;
    editingProbe.current?.abort();
    try { await providerBridge.cancelPiStudioAgent(id); if (piRequest.current !== id || latestProject.current.id !== project.id) return; setMessages(current => [...current, { id: createId("assistant"), role: "assistant", text: `${agentName} 已停止等待，未自动应用画布方案。已开始的工具操作不会自动撤销，请检查执行记录与任务状态。` }]); }
    catch { if (piRequest.current === id) setPlannerError("取消请求未确认，请等待当前请求结束。不会自动应用返回方案。"); }
  }

  function receiveFullSceneReview(result: Parameters<typeof fullSceneReviewReply>[1]) {
    if (!mounted.current || pendingPatch) throw Error('请先处理当前待审阅方案。');
    const reply = fullSceneReviewReply(latestProject.current, result);
    if (reply.kind === 'proposal') setPendingPatch({proposal:reply.proposal,request:result.request,
      modelingReviewSource:{nodeId:result.job.nodeId,contextKey:result.job.contextKey}});
    setMessages(current => [...current,{id:createId('assistant'),role:'assistant',text:reply.kind==='proposal'?reply.proposal.summary:reply.message}]);
    setSelectedNodeId(''); setChatOpen(true); setPlannerError('');
  }

  // Only a click on the delivery action can queue this in-memory authorization.
  const [deliveryTarget,setDeliveryTarget]=useState('');
  const deliveryPreview=useMemo(()=>{
    if(!pendingPatch)return project;
    if(!pendingPatch.proposal.operations.some(op=>op.type==='addNode'&&(op.node.capabilityId==='model.generate'||op.node.params.continuousBoardId)))return;
    try{return applyProjectPatch(project,pendingPatch.proposal,validationCapabilities,{revisionId:'preview_frames',now:project.updatedAt}).project;}
    catch{return;}
  },[project,pendingPatch]);
  const consumed=useRef<string>();
  const sceneRoute:AutomationModel|undefined=chosenPiModel && chatEngine!=='dsh' &&
    !(chatEngine==='codex' && chosenPiModel.provider.startsWith('studio-chatgpt'))
    ? {engine:chatEngine,model:{provider:chosenPiModel.provider,id:chosenPiModel.id},thinkingLevel:effectiveThinkingLevel} : undefined;
  const liveSceneRoute=useRef(sceneRoute);
  liveSceneRoute.current=sceneRoute;
  const blankTarget=selectedNode && blankBlender(selectedNode,engineSelection.engine) ? selectedNode : undefined;
  const oldSceneFailure=useMemo(()=>previousSceneFailure(project,automation.task),[project,automation.task]);
  const pausedScene=automation.task?.kind==='blender' && automation.task.status==='needs_attention' && !automation.task.settling
    ? project.graph.nodes.find(n=>n.id===automation.task?.nodeId && n.capabilityId==='model.generate' &&
      !n.jobId && fullBlenderSceneSchema.safeParse(n.params.modelingPlan).success) : undefined;
  const currentBoardId=selectedNode?.capabilityId==='storyboard.plan'?selectedNode.id:undefined;
  const linkedScenes=currentBoardId ? new Set(project.graph.edges.filter(e=>e.sourceNodeId===currentBoardId&&e.targetPortId==='storyboard').map(e=>e.targetNodeId)):undefined;
  const webScenes=project.graph.nodes.filter(node=>node.capabilityId==='model.generate' &&
    node.params.modelingEngine==='three' && (node.params.storyboardSequence||node.params.storyboardScene) &&
    !node.params.modelingPlan && !node.jobId && node.status==='draft' && node.approval!=='rejected' &&
    (!linkedScenes||linkedScenes.has(node.id)));
  function startWebScene(node:StudioNode){
    if(historySwitchLocked||pendingPatch||!webScenes.includes(node))return;
    try{
      const {request,source}=threeSceneRequest(project,node);
      threeShotSource.current=source;
      setSelectedNodeId('');
      void planWorkflowRequest(request);
    }catch(error){setPlannerError((error as Error).message);}
  }
  const deliveryScenes=pendingPatch
    ? pendingPatch.proposal.operations.flatMap(op=>op.type==='addNode'&&blankBlender(op.node,engineSelection.engine)?[op.node]:[])
    : project.graph.nodes.filter(node=>(!linkedScenes||linkedScenes.has(node.id)) &&
      (blankBlender(node,engineSelection.engine)||node===pausedScene));
  useEffect(()=>{
    if(!blankTarget)return;
    setDeliveryTarget(blankTarget.id);
    setSelectedNodeId('');
    setChatOpen(true);
    if(chatPane)requestAnimationFrame(()=>{chatPane.scrollTop=chatPane.scrollHeight;});
  },[blankTarget,chatPane]);
  useLayoutEffect(()=>{
    if(!authorized){consumed.current=undefined;return;}
    if(consumed.current===authorized.nodeId)return;
    consumed.current=authorized.nodeId;
    setAuthorized(undefined);
    const stillAuthorized=()=>JSON.stringify(liveSceneRoute.current)===JSON.stringify(authorized.route);
    if(project!==authorized.project || !stillAuthorized() || !automation.available || historySwitchLocked || projectCenterOpen){
      setPlannerError('项目、模型或任务状态已变化，未启动创作。请核对后重新授权。');return;
    }
    if(authorized.order){startFramePass(authorized);return;}
    void automation.startSceneAuto(authorized.nodeId,authorized.route,stillAuthorized);
  },[authorized,project,automation,historySwitchLocked,projectCenterOpen]);
  const deliveryAsset=automation.task?.status==='completed' && !automation.task.settling && automation.task.outputAssetId
    ? project.assetIndex[automation.task.outputAssetId] : undefined;
  function authorizeScene(nodeId:string,order?:FrameOrder){
    if(!sceneRoute||authorized||historySwitchLocked||!automation.available||!deliveryScenes.some(node=>node.id===nodeId))return;
    if(pendingPatch){applyPlannerPatch(false,nodeId,order);return;}
    setPlannerError('');
    setSelectedNodeId('');
    setAuthorized({nodeId,project,route:sceneRoute,order});
  }

  function applyPlannerPatch(continueModelingReview = false, autoSceneId?:string,order?:FrameOrder): void {
    if (workflowBusy) return;
    if (!pendingPatch) return;
    try {
      if(pendingPatch.editing){
        const {nodeId,exportMp4}=pendingPatch.editing;
        if(historySwitchLocked || pendingPatch.proposal.baseRevision!==project.headRevision ||
           !project.graph.nodes.some(n=>n.id===nodeId && n.capabilityId==='timeline.compose'))
          throw Error('剪辑版本或任务状态已变化，请重新核对。');
        const next=pendingPatch.proposal.operations.length
          ? editTimelineNode(project,nodeId,pendingPatch.proposal.operations,project.headRevision,revisionId())
          : project;
        setProject(next);
        setPendingPatch(undefined);
        setPlannerError("");
        setSourceAssetId("");
        setSelectedNodeId(nodeId);
        setExportRevision(exportMp4?next.headRevision:undefined);
        setMessages(current=>[...current,{id:createId('system'),role:'system',text:
          '已打开剪辑工作台，共 '+next.timeline.clips.length+' 个片段。'+(exportMp4?'正在准备导出 MP4。':'尚未导出。')}]);
        return;
      }
      if(pendingPatch.iteration)assertIterationCurrent(latestProject.current,pendingPatch.iteration.base);
      if (pendingPatch.modelingReviewSource) assertSceneReviewCurrent(latestProject.current, pendingPatch.modelingReviewSource);
      const result = applyProjectPatch(project, pendingPatch.proposal, validationCapabilities, {
        revisionId: revisionId(),
        now: nowIso()
      });
      if(autoSceneId){
        if(!sceneRoute || !result.project.graph.nodes.some(n=>n.id===autoSceneId && blankBlender(n,engineSelection.engine)))
          throw Error('方案中的创作目标发生变化，未启动自动任务。');
        setSelectedNodeId('');
        setAuthorized({project:result.project,nodeId:autoSceneId,route:sceneRoute,order});
      }
      if(!autoSceneId && pendingPatch.proposal.operations.some(op=>op.type==='addNode' ? op.node.capabilityId==='model.generate' :
        op.type==='setNodeParams' && Boolean(op.params.modelingPlan)))persistSceneChange(project,result.project);
      const outcome = agentProposalOutcome(pendingPatch.proposal);
      setProject(result.project);
      if(pendingPatch.iteration){
        latestProject.current=result.project;
        setSelectedNodeId(pendingPatch.iteration.base.nodeId);
      }
      if (continueModelingReview && pendingPatch.modelingReviewRound && selectedNode?.capabilityId === "model.generate") {
        setModelingReview(current => (modelingReviewSession.current = {
          projectId: project.id,
          nodeId: selectedNode.id,
          contextKey: sceneReviewContextKey(result.project, selectedNode.id),
          round: pendingPatch.modelingReviewRound!,
          active: false,
          summaries: current?.projectId === project.id && current.nodeId === selectedNode.id ? current.summaries : [],
          trigger: (current?.trigger ?? 0) + 1
        }));
        setSelectedNodeId(selectedNode.id);
      }
      setPendingPatch(undefined);
      setPlannerError("");
      if(!autoSceneId && pendingCast.some(n=>n.params.castScriptId)){
        setSelectedNodeId('');setChatOpen(true);
        requestAnimationFrame(()=>{void flowInstance.current?.fitView({nodes:outcome.addedNodeIds.map(id=>({id})),padding:0.25,maxZoom:1});});
      }else if(!autoSceneId && pendingPatch.focusBoard){
        const boardId=pendingPatch.focusBoard;
        setInspectorNavigation({nodeId:boardId,tab:'content'});setSelectedNodeId(boardId);

      }else if (!autoSceneId && outcome.addedNodeIds.length) {
        setSelectedNodeId(outcome.addedNodeIds.find(id => result.project.graph.nodes.find(n => n.id === id)?.capabilityId === "image.generate") ?? outcome.addedNodeIds[0]);
        requestAnimationFrame(() => requestAnimationFrame(() => { void flowInstance.current?.fitView({ nodes: outcome.addedNodeIds.map(id => ({ id })), padding: 0.3, minZoom: 0.2, maxZoom: 1, duration: studioMotionDuration() }); }));
      }
      setMessages(current => [...current, {
        id: createId("system"), role: "system", text: order ? "已应用方案，将先补齐分镜首帧，再启动 Blender 自动创作。" : autoSceneId ? "已应用方案，正在保存并启动 Blender 自动创作。" : outcome.message
      }]);
    } catch (error) {
      setPlannerError(error instanceof Error ? error.message : String(error));
    }
  }

  function rejectPlannerPatch(): void {
    if (!pendingPatch) return;
    if(pendingPatch.iteration){
      try {
        assertIterationCurrent(latestProject.current,pendingPatch.iteration.base);
        setIterationBase(pendingPatch.iteration.base);setPrompt(pendingPatch.request);
      }catch{setIterationBase(undefined);}
    }
    if (pendingPatch.modelingReviewRound) { modelingReviewSession.current = undefined; setModelingReview(undefined); }
    setMessages(current => [...current, {
      id: createId("system"),
      role: "system",
      text: "已拒绝本次方案，画布未发生变化。"
    }]);
    setPendingPatch(undefined);
  }

  function commitNodePositions(moved:StudioFlowNode[],leaderId=moved[0]?.id):void {
    if (!moved.length || layoutLocked || fullSceneBusy) return;
    const current=latestProject.current;
    const changed=moved.filter(item=>current.graph.nodes.some(node=>node.id===item.id && (node.position.x!==item.position.x || node.position.y!==item.position.y)));
    if(!changed.length)return;
    try {
      const result = applyProjectPatch(current, {
        baseRevision: current.headRevision,
        summary: `Move ${leaderId}`,
        operations: changed.map(item=>({ type: "moveNode" as const, nodeId:item.id, position:item.position })),
        affectedNodeIds: changed.map(item=>item.id),
        missingInputs: []
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      commitEdit(current,result.project,"移动节点");
    } catch (error) {
      setPlannerError(error instanceof Error ? error.message : String(error));
    }
  }
  const moveNode: OnNodeDrag<StudioFlowNode> = (_event,node,dragged) => commitNodePositions(dragged?.length?dragged:[node],node.id);

  function deleteSelectedCanvasNode() { deleteCanvasNode(selectedNodeId); }

  function deleteCanvasNode(id:string) { deleteCanvasNodes([id]); }

  function deleteCanvasNodes(ids:string[]) {
    const current=latestProject.current;
    const targets=current.graph.nodes.filter(item=>ids.includes(item.id));
    if(!targets.length)return;
    try {
      const operations=targets.flatMap(n=>canvasNodeDeleteOperations(current,n.id,deletionLocked));
      const next=applyProjectPatch(current,{baseRevision:current.headRevision,operations},validationCapabilities,{revisionId:revisionId(),now:nowIso()}).project;
      if(targets.some(n=>n.capabilityId==="timeline.compose") && !finalEditingNode(next))next.graph.autoEditingHubDismissed=true;
      setCanvasUndo({kind:'delete',projectId:current.id,afterRevision:next.headRevision,before:current.graph,after:next.graph,
        title:targets.length===1?targets[0].title:`${targets.length} 个节点`,edges:current.graph.edges.length-next.graph.edges.length});
      commitEdit(current,next,"删除节点");
      if(ids.includes(selectedNodeId))setSelectedNodeId("");
      setGroupSelection(previous=>previous.filter(id=>!ids.includes(id)));
      setLayoutNotice("");setExecutionError("");
    } catch(error){setLayoutNotice(error instanceof Error?error.message:"删除失败");}
  }

  function commitEdit(before:VideoProject,after:VideoProject,label:string){
    historyEdits.current.record(before,after,label);
    latestProject.current=after;
    setProject(after);
  }
  const dialogHistory = {
    undo:frameLocked?undefined:historyEdits.current.label(project),
    redo:frameLocked?undefined:historyEdits.current.label(project,true),
    travel:(redo:boolean)=>travelEdit(redo,true)
  };
  function travelEdit(redo:boolean,inDialog=false){
    if(frameLocked||latestProject.current.id!==project.id||latestProject.current.headRevision!==project.headRevision)return;
    const current=latestProject.current;
    const label=historyEdits.current.label(current,redo);
    if(!label)return;
    const next=historyEdits.current.step(current,redo,revisionId(),nowIso());
    if(!next){setLayoutNotice('项目已更新，编辑记录已清空。');return;}
    latestProject.current=next;setProject(next);setCanvasUndo(undefined);
    if(!inDialog){setSelectedNodeId('');setGroupSelection([]);setCollapsed([]);}
    else{
      const ids=new Set(next.graph.nodes.map(n=>n.id));
      setGroupSelection(prev=>prev.filter(id=>ids.has(id)));
      if(selectedNodeId&&!ids.has(selectedNodeId))setSelectedNodeId('');
      if(adviceNode&&!ids.has(adviceNode.id))setAdviceNode(undefined);
    }
    setLayoutNotice((redo?'已重做':'已撤销')+label);
  }
  function focusSelection(ids:string[]){
    setToolsOpen(false);
    void flowInstance.current?.fitView({nodes:ids.length?ids.map(id=>({id})):undefined,padding:.25,maxZoom:1,duration:studioMotionDuration()});
  }
  function alignNodes(axis:Alignment){
    if(frameLocked||layoutLocked||fullSceneBusy)return;
    const ids=new Set(selectedIds);
    const moves=alignSelection((flowInstance.current?.getNodes()??[]).filter(n=>ids.has(n.id)&&!n.hidden),axis);
    if(moves.length<2)return;
    const label=axis==='row'?'横向对齐':'纵向对齐';
    if(editCanvas(moves.map(m=>({type:'moveNode' as const,nodeId:m.id,position:m.position})),label)){
      setLayoutNotice(label+' · '+moves.length+' 个节点');
      focusSelection(selectedIds);
    }
  }
  function groupNodes(remove:boolean){
    if(frameLocked || selectedIds.length<(remove?1:2))return;
    const next=assignGroup(project,selectedIds,remove?undefined:createId('group'));
    commitEdit(project,{...next,updatedAt:nowIso(),headRevision:revisionId()},remove?'取消分组':'创建分组');
    setToolsOpen(true);
  }
  function newVersion(node:StudioNode){
    if(frameLocked)return;
    try{
      const {operations,id}=variation(project,node);
      if(!editCanvas(operations,'新建局部版本'))return;
      setToolsOpen(false);setMulti(false);setGroupSelection([]);setSelectedNodeId(id);
      setLayoutNotice('已保留原结果。请核对新版本参数，再点击生成。');
    }catch(error){setLayoutNotice((error as Error).message);}
  }
  function undoCanvasChange() {
    const current = latestProject.current;
    if (deletionLocked || !canvasUndo || current.id !== canvasUndo.projectId || current.headRevision !== canvasUndo.afterRevision) return;
    if (canvasUndo.kind !== 'delete' && pendingPatch) return;
    // A job can update nodes without a revision. Only viewport changes are safe to ignore.
    const beforeUndo = { ...canvasUndo.after, viewport: current.graph.viewport };
    if (JSON.stringify(current.graph) !== JSON.stringify(beforeUndo) ||
        (canvasUndo.kind === 'insert' && JSON.stringify(current.timeline) !== JSON.stringify(canvasUndo.inserted))) {
      setCanvasUndo(undefined); setLayoutNotice('画布已更新，无法撤销上次操作。'); return;
    }
    const next = { ...current, headRevision: revisionId(), updatedAt: nowIso(),
      graph: { ...canvasUndo.before, viewport: current.graph.viewport } };
    if (canvasUndo.kind === 'insert') next.timeline = canvasUndo.previous;
    if (canvasUndo.kind === 'frames' && canvasUndo.addedFrame) {
      // Drop only this reference. Local bytes can still belong to saved project history.
      next.assetIndex = { ...current.assetIndex };
      delete next.assetIndex[canvasUndo.addedFrame];
    }
    if(!historyEdits.current.step(current,false,next.headRevision,next.updatedAt)){setCanvasUndo(undefined);return;}
    latestProject.current = next; setProject(next); setCanvasUndo(undefined);
    if (canvasUndo.kind === 'insert') setLayoutNotice('已撤销加入剪辑');
    else if (canvasUndo.kind === 'frames') {
      setGroupSelection([]); setSelectedNodeId(canvasUndo.origin ?? '');
      if (!canvasUndo.origin) setLayoutFocus(value => value + 1);
      setLayoutNotice(`已撤销 ${canvasUndo.ids.length} 个视频草稿`);
    } else setLayoutNotice(`已恢复「${canvasUndo.title}」`);
  }
  function syncCanvasSelection(ids:string[]):void {
    if(ids.length===canvasSelection.current.length && ids.every(id=>canvasSelection.current.includes(id)))return;
    canvasSelection.current=ids;
    setSelectedNodeId('');setGroupSelection(ids);
  }
  const selectNode: NodeMouseHandler = (event, node) => {
    if(multi||event.shiftKey||event.metaKey||event.ctrlKey){
      const next=new Set(selectedIds);
      if(next.has(node.id))next.delete(node.id);else next.add(node.id);
      setSelectedNodeId("");setGroupSelection([...next]);return;
    }
    setGroupSelection([]);
    if (editorViewport.width <= 720) setChatOpen(false);
    setSelectedNodeId(node.id);
    if (project.graph.nodes.find(item => item.id === node.id)?.capabilityId === "code.video") setCodeVideoEditorMode("dialog");
    setInspectorNavigation({ nodeId: node.id, tab: 'content' });
  };

  async function importFiles(files: FileList | File[] | null): Promise<void> {
    if (workflowBusy || localAssetsBusy || importingFiles.current) return;
    if (!files?.length) return;
    if (files.length === 1 && /\.(md|markdown)$/i.test(files[0].name)) {
      setChatOpen(true);
      return importAgentScript(files[0]);
    }
    importingFiles.current = true; setLocalAssetsBusy(true); setLocalAssetNotice("");
    const projectId = project.id;
    const fileList = Array.from(files);
    const urls: string[] = [];
    try {
      const operations = fileList.map(file => {
        const uri = URL.createObjectURL(file);
        urls.push(uri);
        const asset: StudioAsset = {
          id: createId("asset"),
          kind: fileAssetKind(file),
          name: file.name,
          uri,
          ...(file.type ? { mimeType: file.type } : {}),
          provenance: { source: "upload", parentAssetIds: [] },
          createdAt: nowIso()
        };
        return { type: "upsertAsset" as const, asset };
      });
      let saved = true;
      const browserFiles = [];
      for (const [index, operation] of operations.entries()) {
        const file=fileList[index], asset=operation.asset;
        const format=asset.kind==='audio' && /\.wav$/i.test(file.name) ? 'wav' : undefined;
        const uri=format && await saveBrowserPlayback(projectId,file,format);
        if (uri) { URL.revokeObjectURL(asset.uri); asset.uri=uri; }
        else browserFiles.push({projectId,assetId:asset.id,file});
      }
      try { await saveLocalAssetFiles(browserFiles); }
      catch { saved = false; }
      if (!mounted.current || latestProject.current.id !== projectId) { for (const url of urls) URL.revokeObjectURL(url); return; }
      const current = latestProject.current;
      const result = applyProjectPatch(current, {
        baseRevision: current.headRevision,
        summary: "Import local assets",
        operations,
        affectedNodeIds: [],
        missingInputs: []
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      for (const operation of operations) if(operation.asset.uri.startsWith("blob:")) {
        objectUrls.current.push(operation.asset.uri);
        localAssetUrls.current.set(`${projectId}:${operation.asset.id}`, operation.asset.uri);
      }
      setProject(result.project);
      setLocalAssetNotice(saved ? `已保存 ${fileList.length} 个素材到本机，刷新后可恢复。` : "素材已导入，但本地文件保存失败（可能空间不足）。当前仍可预览，请勿刷新，先备份原文件。");
    } catch (error) {
      for (const url of urls) URL.revokeObjectURL(url);
      setPlannerError(error instanceof Error ? error.message : String(error));
    } finally { importingFiles.current = false; if (mounted.current) setLocalAssetsBusy(false); }
  }

  async function importAgentScript(file?: File, recoveredDirection?:string): Promise<void> {
    if (!file || importingFiles.current) return;
    if (historySwitchLocked || pendingPatch || !chatHistory.ready) {
      setPlannerError("请先处理当前任务或待审阅方案，再导入剧本。"); return;
    }
    const snapshot = latestProject.current;
    importingFiles.current = true; setLocalAssetsBusy(true);
    setPlannerError("");
    try {
      const text = await readWritingTextFile(file);
      const selected = snapshot.graph.nodes.find(node => node.id === selectedNodeId);
      const selectedWritingNode = recoveredDirection===undefined && selected?.capabilityId === "script.write" && selected.status === "draft" && !selected.providerBinding && !selected.outputAssetIds.length ? selected : undefined;
      const selectedText = String(selectedWritingNode?.params.prompt ?? "").trim();
      const useSelectedNode = Boolean(selectedWritingNode && !selectedText);
      const title = file.name.replace(/\.(txt|md|markdown)$/i, "").trim().slice(0,100) || "已上传剧本";
      let nodeId = selectedWritingNode?.id ?? "";
      const operations: ProjectPatchProposal["operations"] = [];
      if (useSelectedNode && selectedWritingNode) {
        operations.push({
          type: "setNodeParams",
          nodeId: selectedWritingNode.id,
          params: { ...selectedWritingNode.params, prompt: text, importedFileName: file.name }
        });
      } else {
        const pane = document.querySelector(".studio-canvas-shell")?.getBoundingClientRect();
        const center = pane && flowInstance.current
          ? flowInstance.current.screenToFlowPosition({ x: pane.left + pane.width / 2 - 119, y: pane.top + pane.height / 2 - 50 })
          : { x: 100, y: 180 };
        const preferred = selectedWritingNode
          ? { x: selectedWritingNode.position.x + 430, y: selectedWritingNode.position.y }
          : center;
        const position = placeNewStudioNode(preferred, snapshot.graph.nodes);
        nodeId = createId("node");
        const capability = capabilityRegistry.get("script.write");
        if (!capability) throw Error("剧本节点能力未注册，无法导入文件。");
        const node: StudioNode = {
          id: nodeId,
          capabilityId: "script.write",
          capabilityVersion: capability.version,
          title,
          position,
          inputs: {},
          params: { prompt: text, importedFileName: file.name },
          status: "draft",
          approval: "required",
          outputAssetIds: []
        };
        operations.push({ type: "addNode", node });
      }
      const result = applyProjectPatch(snapshot, {
        baseRevision: snapshot.headRevision,
        summary: useSelectedNode ? "从 Pi 面板导入剧本" : "从 Pi 面板新增剧本",
        operations,
        affectedNodeIds: [nodeId],
        missingInputs: []
      }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      if (!mounted.current || latestProject.current.id !== snapshot.id || latestProject.current.headRevision !== snapshot.headRevision) throw Error("上传期间项目已变化，剧本未应用，请重新选择文件。");
      setProject(result.project);
      setSelectedNodeId(nodeId);
      setInspectorNavigation({ nodeId, tab: "content" });
      setChatOpen(true);
      const suggestion = "请先分析刚上传的剧本，建立角色卡。等定妆图全部生成后，再按剧情规划分镜工作流。";
      setIterationBase(undefined); threeShotSource.current=undefined;
      setAgentScriptUpload({name:file.name,nodeId,characters:text.length,suggestion});
      setPrompt(current=>{
        const reference=scriptReference(current);
        if (reference?.name===file.name) return reference.direction || suggestion;
        if (current.trim() && current!==agentScriptUpload?.suggestion && current.trim()!=="/md") return current;
        return recoveredDirection || suggestion;
      });
    } catch (error) {
      setPlannerError(error instanceof Error ? error.message : "剧本未导入，请重试。");
    } finally {
      importingFiles.current=false;
      if (mounted.current) setLocalAssetsBusy(false);
    }
  }

  async function updateShotImage(boardId:string,row:ShotTableRow,sequence:number,shared:string,file?:File){
    const snapshot=latestProject.current;
    const board=snapshot.graph.nodes.find(n=>n.id===boardId);
    if(!board||!providerBridge||historySwitchLocked||pendingPatch||localAssetsBusy)throw Error('当前表格暂不可编辑。');
    setLocalAssetsBusy(true);
    try{
      const asset=file?await uploadFirstFrameImage(snapshot.id,file,providerBridge):undefined;
      if(!mounted.current || latestProject.current.id!==snapshot.id || latestProject.current.headRevision!==snapshot.headRevision)
        throw Error('分镜表已变化，请核对当前镜头后重试。');
      const operations:ProjectPatchProposal['operations']=[];
      if(asset)operations.push({type:'upsertAsset',asset});
      operations.push({type:'setNodeParams',nodeId:boardId,params:modelFrameParams(board,row,sequence,shared,asset?.id)});
      const next=applyProjectPatch(snapshot,{baseRevision:snapshot.headRevision,operations,summary:'更新第 '+sequence+' 镜建模参考图'},validationCapabilities,{revisionId:revisionId(),now:nowIso()});
      setProject(next.project);
    }finally{if(mounted.current)setLocalAssetsBusy(false);}
  }

  async function uploadImageReference(file: File): Promise<void> {
    const snapshot = latestProject.current, node = snapshot.graph.nodes.find(item => item.id === selectedNodeId);
    if (!providerBridge || !node || !["image.generate", "image.edit", "code.video"].includes(node.capabilityId) || workflowBusy || historySwitchLocked || localAssetsBusy) throw Error("当前图片节点不可编辑，请稍后重试。");
    setLocalAssetsBusy(true);
    try {
      const asset = await uploadFirstFrameImage(snapshot.id, file, providerBridge);
      if (!mounted.current || latestProject.current.id !== snapshot.id || latestProject.current.headRevision !== snapshot.headRevision) throw Error("上传期间项目已变化，图片参考未应用，请重新选择图片。");
      const result = applyProjectPatch(snapshot, { baseRevision: snapshot.headRevision, summary: "上传图片参考", operations: [
        { type: "upsertAsset", asset },
        { type: "setNodeInput", nodeId: node.id, portId: node.capabilityId==="image.generate"?"reference":"image", bindings: [{ kind: "asset", assetId: asset.id }] }
      ] }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      setProject(result.project);
    } finally { if (mounted.current) setLocalAssetsBusy(false); }
  }

  function videoModeOperations(node:StudioNode,mode:string):ProjectPatchProposal["operations"]{
    const params={...node.params};
    const operations:ProjectPatchProposal["operations"]=[];
    if(mode==='reference_image'&&params.last_frame_url)throw Error('请先移除尾帧，再切换图片参考。');
    if(mode==='reference_image' && typeof params.firstFrameAssetId==='string'){
      const imageId=params.firstFrameAssetId;
      const source=project.graph.edges.find(e=>e.targetNodeId===node.id&&e.targetPortId==='image');
      if(source){
        const ids=project.graph.nodes.find(n=>n.id===source.sourceNodeId)?.outputAssetIds.filter(id=>project.assetIndex[id]?.kind==='image');
        if(ids?.length!==1||ids[0]!==imageId)throw Error('请先核对上游图片连线，避免切换后使用其他图片。');
      }else if(imageId)operations.push({type:'setNodeInput',nodeId:node.id,portId:'image',bindings:[{kind:'asset',assetId:imageId}]});
      delete params.firstFrameAssetId;delete params.firstFrameSourceNodeId;
    }
    if(mode==='first_frame'&&(node.inputs.video?.length||params.reference_video_url||params.reference_audio_url||
       project.graph.edges.some(e=>e.targetNodeId===node.id&&['audio','video'].includes(e.targetPortId))))
      throw Error('请先移除参考音视频，再切换为首帧模式。');
    operations.push({type:'setNodeParams',nodeId:node.id,params:{...params,image_mode:mode}});
    return operations;
  }
  function setVideoReferenceMode(mode:string){
    if(!selectedNode||selectedNode.capabilityId!=='video.generate'||historySwitchLocked||selectedNode.params.timedShot)return;
    try{editCanvas(videoModeOperations(selectedNode,mode),'切换视频参考模式');}
    catch(e){setExecutionError((e as Error).message);}
  }
  async function setReferenceClip(file?:File){
    const node=selectedNode,snapshot=project;
    if(!node||!providerBridge||historySwitchLocked||localAssetsBusy||node.capabilityId!=='video.generate'||
        node.params.timedShot||node.params.storyboardInput)throw Error('当前节点不可编辑。');
    if(file&&(node.params.reference_video_url||node.params.last_frame_url||project.graph.edges.some(e=>e.targetNodeId===node.id&&e.targetPortId==='video')))
      throw Error('请先移除已有参考视频或尾帧。');
    const ops=file?videoModeOperations(node,'reference_image'):[];
    setLocalAssetsBusy(true);
    try{
      const video=file?await uploadVideoReference(project.id,file,providerBridge):undefined;
      if(!mounted.current||latestProject.current.id!==snapshot.id||latestProject.current.headRevision!==snapshot.headRevision)
        throw Error('项目版本已变化，未应用参考视频。');
      if(video)ops.push({type:'upsertAsset',asset:video});
      ops.push({type:'setNodeInput',nodeId:node.id,portId:'video',bindings:video?[{kind:'asset',assetId:video.id}]:[]});
      editCanvas(ops,video?'添加参考视频':'移除参考视频');
    }finally{if(mounted.current)setLocalAssetsBusy(false);}
  }

  async function uploadFirstFrame(file: File): Promise<void> {
    const snapshot = latestProject.current, node = snapshot.graph.nodes.find(item => item.id === selectedNodeId);
    if (!providerBridge || !node || node.capabilityId !== "video.generate" || workflowBusy || historySwitchLocked || localAssetsBusy) throw Error("当前节点不可编辑，请稍后重试。");
    setLocalAssetsBusy(true);
    try {
      const asset = await uploadFirstFrameImage(snapshot.id, file, providerBridge);
      if (!mounted.current || latestProject.current.id !== snapshot.id || latestProject.current.headRevision !== snapshot.headRevision) throw Error("上传期间项目已变化，首帧未应用，请重新选择图片。");
      const result = applyProjectPatch(snapshot, { baseRevision: snapshot.headRevision, summary: "上传首帧并保存图片参考", operations: [
        { type: "upsertAsset", asset },
        { type: "setNodeInput", nodeId: node.id, portId: "image", bindings: node.params.image_mode==='reference_image'?[{kind:'asset',assetId:asset.id}]:[] },
        { type: "setNodeParams", nodeId: node.id, params: node.params.image_mode==='reference_image'
          ? {...firstFrameParams(node),image_mode:'reference_image'} : { ...firstFrameParams(node), firstFrameAssetId: asset.id } }
      ] }, validationCapabilities, { revisionId: revisionId(), now: nowIso() });
      setProject(result.project);
    } finally { if (mounted.current) setLocalAssetsBusy(false); }
  }

  async function saveProvider(input: Parameters<VideoStudioBridge["saveProvider"]>[0]): Promise<ProviderConnectionSummary> {
    if (!providerBridge) throw new Error("桌面安全存储不可用。");
    setProviderBusy(true);
    setProviderError("");
    try {
      const connection = await providerBridge.saveProvider(input);
      await refreshProviderCatalog();
      return connection;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setProviderError(message);
      throw error;
    } finally {
      setProviderBusy(false);
    }
  }

  async function deleteProvider(connectionId: string): Promise<boolean> {
    if (!providerBridge) return false;
    setProviderBusy(true);
    setProviderError("");
    try {
      await providerBridge.deleteProvider(connectionId);
      await refreshProviderCatalog();
      return true;
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      setProviderBusy(false);
    }
  }

  async function mutateCredential(
    operation: "add" | "toggle" | "delete",
    input: Parameters<VideoStudioBridge["addProviderCredential"]>[0] |
      Parameters<VideoStudioBridge["setProviderCredentialEnabled"]>[0] |
      Parameters<VideoStudioBridge["deleteProviderCredential"]>[0]
  ): Promise<void> {
    if (!providerBridge) return;
    setProviderBusy(true);
    setProviderError("");
    try {
      if (operation === "add") {
        await providerBridge.addProviderCredential(input as Parameters<VideoStudioBridge["addProviderCredential"]>[0]);
      } else if (operation === "toggle") {
        await providerBridge.setProviderCredentialEnabled(input as Parameters<VideoStudioBridge["setProviderCredentialEnabled"]>[0]);
      } else {
        await providerBridge.deleteProviderCredential(input as Parameters<VideoStudioBridge["deleteProviderCredential"]>[0]);
      }
      await refreshProviderCatalog();
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderBusy(false);
    }
  }

  async function setCapabilityStatus(
    input: Parameters<VideoStudioBridge["setModelCapabilityStatus"]>[0]
  ): Promise<void> {
    if (!providerBridge) return;
    setProviderBusy(true);
    setProviderError("");
    try {
      const updated = await providerBridge.setModelCapabilityStatus(input);
      setModels(current => current.map(model =>
        model.connectionId === updated.connectionId && model.remoteId === updated.remoteId ? updated : model
      ));
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderBusy(false);
    }
  }

  async function discoverModels(connectionId: string): Promise<void> {
    if (!providerBridge) return;
    setProviderBusy(true);
    setProviderError("");
    try {
      const discovered = await providerBridge.discoverModels(connectionId);
      setModels(current => [
        ...current.filter(model => model.connectionId !== connectionId),
        ...discovered
      ]);
    } catch (error) {
      setProviderError(error instanceof Error ? error.message : String(error));
    } finally {
      setProviderBusy(false);
    }
  }

  async function executeSelectedNode(): Promise<void> {
    if (workflowBusy || localAssetsBusy) return;
    if (!providerBridge || !selectedNode || executionBusyNodeId) return;
    const option = executionModels.find(item => executionModelKey(item) === executionModel);
    if (!option) {
      setExecutionError("请选择一个具备已验证能力的模型。");
      return;
    }
    // A materialized segment is independently retryable; the board action submits the remaining batch.
    if(selectedNode.params.continuousBoardId){startWorkflow({targetNodeId:selectedNode.id});return;}
    if (selectedNode.capabilityId === 'video.generate' && !selectedNode.params.timedShot && startWorkflow({videoId:selectedNode.id})) return;
    setExecutionBusyNodeId(selectedNode.id);
    setExecutionError("");
    try {
      let acknowledgedUnknownJobId: string | undefined;
      {
        const latestJobs = providerBridge.listJobs ? await providerBridge.listJobs(project.id) : [];
        const latest = latestJobs.filter(job => job.nodeId === selectedNode.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        const previous = latest ?? (selectedNode.jobId ? await providerBridge.getJob(selectedNode.jobId) : undefined);
        if (previous?.status === "paused" && previous.pauseReason === "submission_outcome_unknown" && !previous.remoteTaskId) {
          acknowledgedUnknownJobId = previous.id;
        }
      }
      let approvedProject = approveNodeForExecution(
        project,
        selectedNode.id,
        option,
        revisionId(),
        nowIso()
      );
      assertProductionNodeAllowed(approvedProject, selectedNode.id);
      const target=approvedProject.graph.nodes.find(n=>n.id===selectedNode.id)!;
      const start=shotStart(approvedProject,target);
      let nextFrame:StudioAsset|undefined;
      if(start?.kind==='tail'){
        if(!providerBridge.getVideoTail)throw Error('请更新 Studio 服务以启用原片末帧提取。');
        const source=previousSegmentVideo(approvedProject,start.previous);
        nextFrame=await getVerifiedTail(providerBridge.getVideoTail,project.id,source,true);
        approvedProject.assetIndex[nextFrame.id]=nextFrame;
        target.params.tailFrameId=nextFrame.id;
        delete target.params.shotUploadId;
      }else if(start?.kind==='upload'){
        target.params.shotUploadId=start.asset.id;
        delete target.params.tailFrameId;
      }
      if(latestProject.current.id!==project.id||latestProject.current.headRevision!==project.headRevision)throw Error('项目已变化，未提交生成。');
      resolveCanvasAgentInputs(approvedProject, selectedNode.id);
      const warning=acknowledgedUnknownJobId?'上次提交结果未知，平台可能已计费。请先核对平台记录。批准将重新提交一次，可能重复计费，旧任务记录将保留。\n':'';
      if (!confirmTimedGeneration(approvedProject,[target],providers,setExecutionError,warning)) return;
      if(target.capabilityId==='video.generate')setPreparingVideo({projectId:project.id,nodeId:target.id,start:nowIso()});
      approvedProject = await prepareVideoReferences(approvedProject, [selectedNode.id], providerBridge, setExecutionError);
      if(latestProject.current.id!==project.id||latestProject.current.headRevision!==project.headRevision)throw Error('上传期间项目已变化，请重新确认后生成。');
      setExecutionError('');
      // Only a persisted backend job can put the canvas in the queued state.
      // The busy flag covers the request without destroying the previous result.
      const job = await providerBridge.submitNode({ project: approvedProject, nodeId: selectedNode.id, ...(acknowledgedUnknownJobId ? { acknowledgedUnknownJobId } : {}) });
      if (job.projectId !== approvedProject.id || job.nodeId !== selectedNode.id) throw new Error("任务结果与画布 Agent 不匹配。");
      if (job.agentRun) setNodeAgentTraces(current => ({ ...current, [selectedNode.id]: job.agentRun! }));
      setProject(current => {
        if(!start)return applyJobToProject(current,selectedNode.id,job);
        if(current.id!==project.id||current.headRevision!==project.headRevision)return current;
        const staged=cloneVideoProject(current);
        const bound=staged.graph.nodes.find(n=>n.id===selectedNode.id)!;
        if(nextFrame){
          staged.assetIndex[nextFrame.id]=nextFrame;
          bound.params.tailFrameId=nextFrame.id;
          delete bound.params.shotUploadId;
        }else if(start.kind==='upload'){
          bound.params.shotUploadId=start.asset.id;
          delete bound.params.tailFrameId;
        }
        return applyJobToProject(staged,selectedNode.id,job);
      });
      if (["submitting", "queued", "running", "retrying"].includes(job.status)) {
        setActiveNodeJob({ job, nodeId: selectedNode.id });
      } else if (job.status === "failed" || job.status === "paused") {
        setExecutionError(job.error?.message ?? "素材任务未能完成。");
      } else if (job.status === "succeeded") {
        setMessages(current => [...current, {
          id: createId("system"),
          role: "system",
          text: `${selectedNode.title} 已生成 ${job.outputs.length} 个素材。`
        }]);
      }
    } catch (error) {
      setExecutionError(error instanceof Error ? error.message : String(error));
    } finally {
      setPreparingVideo(undefined);
      setExecutionBusyNodeId("");
    }
  }

  const [checkedLibTV,setCheckedLibTV]=useState<{jobId:string;status:"ready"|"pending"|"failed"}>();
  const pausedLibTV=project.graph.nodes.filter(node=>node.status==="paused" && node.jobId &&
    node.providerBinding?.connectionId.startsWith("libtv-cli-"));
  async function recoverLibTV(node:StudioNode, inspectOnly:boolean) {
    if(!providerBridge?.recoverLibTVJob || !node.jobId || historySwitchLocked || pendingPatch)return;
    const {id:nodeId,jobId}=node;
    setExecutionBusyNodeId(nodeId);setExecutionError("");setPlannerError("");
    try {
      if(inspectOnly){
        if(!providerBridge.inspectLibTVJob)throw Error("请更新当前 Studio 服务再核对原任务。");
        const result=await providerBridge.inspectLibTVJob({projectId:project.id,nodeId,jobId});
        if(mounted.current && latestProject.current.id===project.id)setCheckedLibTV({jobId,status:result.status});
        return;
      }
      const job=await providerBridge.recoverLibTVJob({projectId:project.id,nodeId,jobId});
      if (!mounted.current || latestProject.current.id!==project.id || latestProject.current.headRevision!==project.headRevision ||
          latestProject.current.graph.nodes.find(n=>n.id===nodeId)?.jobId!==jobId) return;
      if(job.id!==jobId || job.projectId!==project.id || job.nodeId!==nodeId || !["succeeded","failed"].includes(job.status))
        throw Error("未确认本节点的最终结果，未重新生成。");
      setProject(current=>applyJobToProject(current,nodeId,job));
      if(job.agentRun)setNodeAgentTraces(current=>({...current,[nodeId]:job.agentRun!}));
      if(workflowRun?.jobs[nodeId]?.id===jobId)setWorkflowRun(undefined);
      setMessages(current=>[...current,{id:createId("system"),role:"system",localCommand:true,
        text:"「"+node.title+"」"+(job.status==="succeeded"?"已从 LibTV 找回原任务结果。":"原任务已确认失败。")+"未重新提交，后续任务仍停止。"}]);
    }catch(e){
      const reason=e instanceof Error?e.message:"原任务核对失败，未重新提交。";
      setExecutionError(reason);setPlannerError(reason);
    }finally{setExecutionBusyNodeId("");}
  }
  function recoveryButton(node:StudioNode) {
    const status=checkedLibTV?.jobId===node.jobId ? checkedLibTV?.status : undefined;
    const disabled=historySwitchLocked || !!pendingPatch;
    return <div key={node.id} className="studio-libtv-recovery">
      <strong>{node.title}</strong>
      {status && <small role="status">{status==="ready"?"原任务已完成，可找回结果。":status==="failed"?"原任务已确认失败。":"平台仍在处理，请稍后再查询。"}</small>}
      <button type="button" className="studio-secondary-button" disabled={disabled}
        onClick={()=>void recoverLibTV(node,true)}>{executionBusyNodeId===node.id?"正在核对…":"查询 LibTV 原任务"}</button>
      {(status==="ready"||status==="failed") && <button type="button" disabled={disabled} className="studio-primary-button"
        onClick={()=>void recoverLibTV(node,false)}>{status==="ready"?"找回原结果并回填":"同步失败状态"}</button>}
      <small>不会重新生成或继续后续任务。</small>
    </div>;
  }

  async function resumeOriginalNodeJob(): Promise<void> {
    if (!providerBridge || !activeNodeJob || activeNodeJob.job.status !== "retrying" || workflowBusy || executionBusyNodeId) return;
    const nodeId = activeNodeJob.nodeId;
    setExecutionBusyNodeId(nodeId); setExecutionError("");
    try {
      const approved = cloneVideoProject(project);
      const node = approved.graph.nodes.find(item => item.id === nodeId);
      if (!node) throw new Error("原任务节点不存在，请先查看执行记录。");
      node.approval = "approved";
      assertProductionNodeAllowed(approved, nodeId);
      // Both recovery buttons explicitly approve this one original job.
      const job = await providerBridge.resumeNode({ jobId: activeNodeJob.job.id, project: approved, nodeId });
      if (job.projectId !== latestProject.current.id || job.nodeId !== nodeId) throw new Error("任务结果与当前项目不匹配。");
      setProject(current => applyJobToProject(current, nodeId, job));
      setActiveNodeJob(["submitting", "queued", "running", "retrying"].includes(job.status) ? { job, nodeId } : undefined);
      if (job.error) setExecutionError(job.error.message);
    } catch (error) { setExecutionError(error instanceof Error ? error.message : "原任务恢复失败，未创建新任务。"); }
    finally { setExecutionBusyNodeId(""); }
  }

  async function cancelActiveNodeJob(): Promise<void> {
    if (!providerBridge || !activeNodeJob) return;
    setExecutionError("");
    try {
      const job = await providerBridge.cancelJob(activeNodeJob.job.id);
      if (job.projectId !== project.id || job.nodeId !== activeNodeJob.nodeId) throw new Error("任务结果与画布 Agent 不匹配。");
      setProject(current => applyJobToProject(current, activeNodeJob.nodeId, job));
      setActiveNodeJob(undefined);
    } catch (error) {
      setExecutionError(error instanceof Error ? error.message : String(error));
    }
  }

  // A launcher shortcut can arrive before the active project's conversation
  // has loaded. Do not consume it early: flush() must still guard real errors.
  const waitingForConversation = hasMeaningfulProject(project) && chatHistory.enabled && !chatHistory.ready && !chatHistory.error;
  const libraryReady = database.enabled && database.status === "ready" && !databaseBusy && !waitingForConversation;
  const recovery=<DraftRecovery db={database} locked={historySwitchLocked||databaseBlocked||Boolean(pendingPatch)}/>;
  if (projectCenterOpen) return <>{recovery}<ProjectCenter {...entry} initialContinueId={database.drafts.some(d=>d.project.id===entry.initialContinueId)?undefined:entry.initialContinueId} onEntryHandled={() => setEntry({ initialCreationBrief: undefined, initialContinueId: undefined })} bridge={providerBridge} ready={libraryReady} currentProjectId={hasMeaningfulProject(project) ? project.id : ""} error={historyError || database.error} notice={automation.lookupFailed?'Agent 状态暂不可用，可进入当前工作区，从画布编辑打开 Agent 任务核对。':backgroundActive ? `「${project.title}」后台任务正在运行，可进入当前工作区查看进度。编辑和项目切换暂时停用。` : projectDeletionNotice} onDelete={providerBridge?.deleteStoredProject && providerBridge.finishStoredProjectDeletion ? async card => {
    if (historySwitchLocked || databaseOperation.current) throw new Error('仍有操作进行中，请先结束后删除项目。');
    databaseOperation.current = true; setDatabaseBusy(true); setProjectDeletionNotice('');
    try {
      const empty = createEmptyVideoProject({id:'project_current',title:'未命名视频',prompt:'等待用户定义视频需求',createdAt:nowIso(),initialRevisionId:'revision_initial'});
      const current = latestProject.current.id === card.id;
      const warnings = await database.deleteProject(card, empty);
      if (current) { latestProject.current = empty; activateProject(empty); }
      setHistoryError(''); setProjectDeletionNotice(`已删除「${card.title}」。${warnings.join(' ')}`);
    } finally { databaseOperation.current = false; setDatabaseBusy(false); }
  } : undefined} onRetry={() => { setHistoryError(""); if (database.status === "error") database.retry(); }} onExit={onExit} onCreate={createManagedProject} onOpen={async record => { await switchHistoricalProject(record.project); }} onEdit={async (record, info) => {
    if(backgroundActive && record.project.id===project.id)throw Error('后台任务运行中，暂时无法修改当前项目信息。');
    await database.updateInfo(record, info);
  }} onArchive={async card => { await database.archive(card); }} /></>;

  const currentToolActivity = piEnabled && providerBridge && piAuditRequest.projectId === project.id ? <PiExecutionPanel engine={piAuditRequest.engine ?? chatEngine} bridge={providerBridge} requestId={piAuditRequest.requestId} active={planning} onExecution={effect => {
            const current = latestProject.current;
            if (effect.projectId !== current.id || effect.baseRevision !== current.headRevision) return;
            if(effect.kind==='tail' && effect.nodeId){
              setInspectorNavigation({nodeId:effect.nodeId,tab:'content'});
              setSelectedNodeId(effect.nodeId);
            }
            else if (effect.kind === "workflow") setWorkflowRunId(effect.id);
            else if (effect.kind === "catalog") void refreshProviderCatalog().catch(() => setExecutionError("模型目录已更新，但页面读取失败，请重新打开模型配置。"));
            else if (effect.kind === "autonomous" && effect.nodeId) openNodeTask(effect.nodeId);
            else if (effect.kind === "job" && effect.nodeId) void providerBridge.getJob(effect.id).then(job => {
              if (!job || job.projectId !== latestProject.current.id || effect.baseRevision !== latestProject.current.headRevision || job.nodeId !== effect.nodeId) return;
              setProject(value => applyJobToProject(value, job.nodeId, job));
              if (["submitting", "queued", "running", "retrying"].includes(job.status)) setActiveNodeJob({ job, nodeId: job.nodeId });
            }).catch(() => setExecutionError("任务已提交，但状态读取失败，请核对原任务，避免重复生成。"));
          }} /> : null;
  function renderNodeAssistant() {
    if (!selectedNode) return null;
    const disabled = planning || workflowBusy || databaseBlocked;
    const isScript = ['script.write', 'brief.input'].includes(selectedNode.capabilityId);
    const checkAction: StudioNodeAgentAction = {
      label: '检查输入', ariaLabel: '检查输入与原任务', disabled,
      onClick: () => { setChatOpen(true); setPrompt(`请调用工具检查选中节点「${selectedNode.title}」（nodeId=${selectedNode.id}）的输入、模型兼容性和原任务状态。只诊断，不修改或生成；素材元数据不代表文件可用或画面质量。`); }
    };
    const primaryAction: StudioNodeAgentAction = isScript ? {
      label: '分析剧本与流程', ariaLabel: '分析剧本并规划工作流', disabled,
      onClick: () => { setChatOpen(true); setPrompt(`请分析当前选中剧本节点「${selectedNode.title}」（nodeId=${selectedNode.id}），先用studio_script_read分页读取原文，再按场次、人物、对白、动作、连续性疑问与镜头建议组织带原文行号的分析，调用studio_script_validate校验引用。未读完标partial，不虚构剧情。然后基于分析提出一套原画布可审阅工作流方案，保留现有节点和原任务，不应用、不执行生成；缺失模型/预算/素材先列出。`); }
    } : selectedNode.capabilityId === 'video.generate' ? {
      label: '导演优化', ariaLabel: '导演优化选中镜头', disabled,
      onClick: () => { setChatOpen(true); setPrompt(`请为选中视频节点「${selectedNode.title}」（nodeId=${selectedNode.id}）优化导演提示词。先调用studio_director_methods与studio_get_node，必要时用studio_director_draft构造结构化镜头草案；保留原参数与无关节点，先返回原链路可审阅方案，不执行生成。有未核对任务则先报告，不覆盖。`); }
    } : checkAction;
    const secondaryActions: StudioNodeAgentAction[] = primaryAction === checkAction ? [] : [checkAction];
    if (["script.write", "storyboard.plan", "character.design", "scene.design"].includes(selectedNode.capabilityId) && !executionModels.length) {
      secondaryActions.push({
        label: '完善内容', ariaLabel: '交给 Agent 完善',
        onClick: () => {
          setChatOpen(true);
          setPrompt(`请完善节点「${selectedNode.title}」（${selectedNode.id}）的${nodePresentation(selectedNode).label}，保留其他节点。当前内容：\n${String(selectedNode.params.prompt ?? "尚未填写")}`);
        }
      });
    }
    const executionAction=nodeExecutionAction(selectedNode);
    return <StudioNodeAgentPanel primaryAction={primaryAction} secondaryActions={secondaryActions} executionAction={executionAction}
      moreAction={{ label: '调整节点与连线', ariaLabel: '让总控 Agent 调整此节点',
        description: '连线传递上游输出；输入未就绪时禁止提交。',
        onClick: () => {
          setChatOpen(true);
          setPrompt(`请检查并完善节点 Agent「${selectedNode.title}」（agentId=${selectedNode.id}）的配置和输入连线，保留无关节点；只提交可审阅的画布修改方案，不执行模型。`);
        }
      }}
      nodeId={selectedNode.id} notice={agentNotice}
      progress={isScript && providerBridge?.getScriptPlanningProgress ? <section className="studio-node-execution" aria-label="剧本规划进度"><strong>全剧工作流规划</strong><button type="button" disabled={planning||workflowBusy||databaseBlocked} onClick={async()=>{try{const progress=await providerBridge.getScriptPlanningProgress!({projectId:project.id,nodeId:selectedNode.id});setAgentNotice(progress.complete?'当前剧本规划已登记完成，无需继续。':`已应用${progress.appliedBatchCount}批、${progress.shotCount}镜；下一批从第${progress.nextLine}行开始。`)}catch(e){setAgentNotice(e instanceof Error?e.message:'无法读取规划进度')}}}>读取已应用进度</button><button type="button" disabled={planning||workflowBusy||databaseBlocked} onClick={async()=>{try{const progress=await providerBridge.getScriptPlanningProgress!({projectId:project.id,nodeId:selectedNode.id});if(progress.complete){setAgentNotice('规划已完成，不再重复请求。');return}setChatOpen(true);setPrompt(`继续规划当前剧本的完整工作流。先调用studio_script_progress确认进度，再从第${progress.nextLine}行开始分页读取；仅规划未覆盖范围，保持角色/场景稳定ID和已应用节点，不重复前批，不执行生成。`)}catch(e){setAgentNotice(e instanceof Error?e.message:'无法读取规划进度')}}}>继续规划下一批</button><small>进度只统计已应用到画布的规划批次，不代表素材已生成。</small></section> : undefined}
      trace={nodeAgentTraces[selectedNode.id] ? <details><summary>查看 Agent 执行记录</summary><code>{nodeAgentTraces[selectedNode.id].runId}</code>
        <ol>{nodeAgentTraces[selectedNode.id].events.map((event, index) => <li key={index}>{event.agentId} · {event.phase}{event.fromAgentId ? ` ← ${event.fromAgentId}` : ""}{event.portId ? ` / ${portLabel(event.portId)}` : ""}</li>)}</ol>
      </details> : undefined} />;
  }
  return (
    <CanvasImageAnchors project={project} frameDraft={frameLocked?undefined:openFrameDraft} verify={async ids=>{if(!providerBridge?.verifyProjectImages)throw Error('本机宿主不支持图片来源核对。');if(database.enabled&&!(await database.flush()))throw Error('请先保存项目，再核对图片。');return providerBridge.verifyProjectImages({projectId:project.id,assetIds:ids});}} locked={historySwitchLocked||databaseBlocked||Boolean(pendingPatch)||workflowBusy} manifest={node=>providers.find(p=>p.id===node.providerBinding?.connectionId)?.manifestId??''} apply={editCanvas}>
    {recovery}
    {databaseBlocked && <div className="studio-database-loading" role={database.status === "error" ? "alert" : "status"}>
      <strong>{database.status === "error" ? "项目数据库无法读取，原数据未覆盖" : databaseBusy ? "正在保存并切换项目…" : "正在读取本机 SQLite 项目库…"}</strong>
      {database.status === "error" && <><p>请先保留当前项目备份，再重试数据库连接。</p><button type="button" onClick={database.retry}>重试数据库连接</button><button type="button" onClick={() => {
        const url = URL.createObjectURL(new Blob([JSON.stringify(project)], { type: "application/json" }));
        const link = document.createElement("a"); link.href = url; link.download = "video-project-recovery.json"; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}>下载当前项目 JSON 备份</button></>}
    </div>}
    <main {...(databaseBlocked || (!blankTarget && ["timeline.compose", "model.generate"].includes(selectedNode?.capabilityId ?? "")) || (codeVideoReady && !codeVideoEditing) ? { inert: "", "aria-hidden": true as const } : {})} aria-busy={databaseBlocked} aria-label="AI Video Studio" className={`video-studio-workspace canvas-first filmcraft-editor is-node-editing${selectedNode && !['timeline.compose', 'model.generate'].includes(selectedNode.capabilityId) && (!codeVideoReady || codeVideoEditing) ? ' has-node-composer' : ''}${mobileAssetsOpen ? " assets-open" : ""}${chatOpen ? " chat-open" : ""}`}
      style={{ "--editor-library-width": `${libraryWidth}px`, "--editor-sidebar-width": `${sidebarWidth}px`, "--editor-timeline-height": `${timelineHeight}px` } as CSSProperties}>
      <div className="studio-editor-global-toolbar" ref={setToolbarTarget} />
      {(projectSaveError || historySaveError || startupWarning) && <div className="studio-persistence-notice">
        {projectSaveError && <p role="alert">{projectSaveError}</p>}{historySaveError && <p role="alert">{historySaveError}</p>}
        {startupWarning && <p role="status">{startupWarning}<button type="button" onClick={() => setStartupWarning("")}>关闭恢复提示</button></p>}
      </div>}
      {newProjectOpen && <div className="studio-history-backdrop" onClick={() => { if (!databaseBusy) setNewProjectOpen(false); }}>
        <section role="dialog" aria-modal="true" aria-label="新建项目与 Pi 实例" className="studio-project-history studio-new-project-dialog" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape" && !databaseBusy) setNewProjectOpen(false); }}>
          <h2>新建独立项目</h2><p>创建独立的空画布、聊天、节点历史和 Agent 会话，不复制原项目上下文，不自动调用模型或生成素材。</p>
          <form onSubmit={event => void createProject(event)}><label>项目名称<input aria-label="新项目名称" autoFocus maxLength={200} value={newProjectTitle} onChange={event => setNewProjectTitle(event.target.value)} placeholder="未命名视频" /></label>
          {newProjectError && <p role="alert" className="history-error">{newProjectError}</p>}
          <button type="button" disabled={databaseBusy} onClick={() => setNewProjectOpen(false)}>取消新建</button><button type="submit" disabled={databaseBusy || historySwitchLocked}>{databaseBusy ? "正在创建…" : "创建独立项目"}</button></form>
        </section>
      </div>}
      {selectedNode?.capabilityId === "timeline.compose" && <EditingNodeDialog autoExport={exportRevision?{revision:exportRevision,consume:()=>setExportRevision(undefined)}:undefined} key={`${project.id}:${selectedNode.id}`} project={project} node={selectedNode} agentAction={nodeExecutionAction(selectedNode)}
        disabled={layoutLocked || project.graph.nodes.some(node => ["running", "queued", "retrying", "paused"].includes(node.status))} initialSourceAssetId={sourceAssetId} timelineHeight={timelineHeight} onTimelineHeightChange={value => changePanelSize("timelineHeight", value)}
        evidencePanel={<MediaEvidencePanel project={project} nodeId={selectedNode.id} bridge={providerBridge} models={listedModels} refresh={mediaEvidenceRefresh} disabled={layoutLocked}/>}
        onClose={() => { setExportRevision(undefined);setSelectedNodeId(""); setSourceAssetId(""); }}
        onConnect={operations => editCanvas(operations, "产物节点汇入剪辑")}
        onEdit={(operations, baseRevision, direction) => {
          if (frameLocked) throw Error("当前任务正在执行，暂时锁定剪辑。");
          const next = editTimelineNode(latestProject.current, selectedNode.id, operations, baseRevision, revisionId());
          historyEdits.current.timeline(latestProject.current,next,direction);
          latestProject.current=next;setProject(next);return next.headRevision;
        }}
        onExport={async (blob, snapshot, signal) => {
          await saveEditingMovie(blob,snapshot,selectedNode.id,signal);
          downloadStudioBlob(blob, `${snapshot.title}.mp4`);
          setMessages(current=>[...current,{id:createId("system"),role:"system",text:"MP4 已回填最终剪辑节点，共 "+snapshot.timeline.clips.length+" 个片段，输出设置 "+snapshot.renderSettings.fps+" fps。"+describeQuality(frameReport(blob))}]);
        }} />}
      {motionProgressOpen && <MotionBatchDialog task={motionExport.task} error={motionExport.error} cancelling={motionExport.cancelling} onClose={()=>setMotionProgressOpen(false)} onCancel={()=>void motionExport.cancel()} onView={()=>{setMotionProgressOpen(false);if(motionExport.task?.outputNodeId)setSelectedNodeId(motionExport.task.outputNodeId);}}/>}
      {deliveryOpen && <StudioDeliveryDialog project={project} onRendered={async (blob, snapshot, signal) => { const node = finalEditingNode(snapshot); if (!node) throw Error('未找到成片剪辑节点，请先打开最终剪辑'); await saveEditingMovie(blob,snapshot,node.id,signal); }} close={() => setDeliveryOpen(false)} restore={async (input, signal) => {
        if (workflowBusy || localAssetsBusy || activeNodeJob || planning) throw new Error("当前任务未结束，暂不能替换项目。");
        signal.throwIfAborted();
        if (chatHistory.enabled && !(await chatHistory.flush())) throw new Error("聊天记录未能保存，未替换项目；请先下载聊天备份。");
        if (database.enabled && !(await database.flush())) throw new Error("当前项目未能保存，未替换项目。");
        await saveLocalAssetFiles(input.files);
        signal.throwIfAborted();
        if (database.enabled) await database.persist(input.project, true);
        else {
          rememberProject(localStorage, latestProject.current);
          localStorage.setItem("jarvis.videoStudio.previousProject.v1", JSON.stringify(latestProject.current));
          localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(input.project));
        }
        signal.throwIfAborted();
        setProject(input.project); setSelectedNodeId(""); setPendingPatch(undefined); setWorkflowRun(undefined); setWorkflowRunId(""); setNodeAgentTraces({});
        setMessages([{ id: createId("system"), role: "system", text: "项目包已导入。模型连接配置未导入，运行前请重新绑定模型。" }]);
      }} retain={(assetId, uri) => {
        localAssetUrls.current.delete(`${project.id}:${assetId}`);
        setProject(current => {
          if (current.assetIndex[assetId]?.uri !== uri) return current;
          return { ...current, assetIndex: { ...current.assetIndex, [assetId]: { ...current.assetIndex[assetId], uri: `blob:restore-${current.id}-${assetId}` } } };
        });
      }} />}
      {shortcutsOpen ? <div className="studio-add-backdrop" onClick={() => setShortcutsOpen(false)}>
        <section className="studio-asset-picker" role="dialog" aria-modal="true" aria-label="画布快捷键" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") setShortcutsOpen(false); }}>
          <header><strong>画布快捷键</strong><button autoFocus aria-label="关闭快捷键" onClick={() => setShortcutsOpen(false)} type="button"><X size={18} /></button></header>
          <dl className="studio-shortcuts"><div><dt>选择 / 框选</dt><dd>V · Shift 点击可多选</dd></div><div><dt>全选节点</dt><dd>Ctrl / ⌘ + A</dd></div><div><dt>复制 / 粘贴节点</dt><dd>Ctrl / ⌘ + C / V</dd></div><div><dt>创建副本</dt><dd>Ctrl / ⌘ + D</dd></div><div><dt>移动画布</dt><dd>H</dd></div><div><dt>删除节点</dt><dd>卡片垃圾桶或 Delete / Backspace</dd></div><div><dt>撤销 / 重做编辑</dt><dd>Ctrl / ⌘ + Z / Shift + Z</dd></div><div><dt>分组 / 取消分组</dt><dd>Ctrl / ⌘ + G / Shift + G</dd></div><div><dt>适应画布 / 定位选区</dt><dd>Shift + 1 / 2</dd></div><div><dt>画布编辑</dt><dd>右键节点或空白处</dd></div><div><dt>查看快捷键</dt><dd>?</dd></div><div><dt>添加节点</dt><dd>双击空白处</dd></div><div><dt>缩放</dt><dd>Ctrl + 滚轮</dd></div><div><dt>关闭详情</dt><dd>Esc</dd></div></dl>
        </section>
      </div> : null}
      {addMenuOpen ? <StudioAddMenu source={pendingAgentLink?{title:project.graph.nodes.find(node=>node.id===pendingAgentLink.nodeId)?.title??"当前节点",port:portLabel(pendingAgentLink.portId)}:undefined} anchor={menuAnchor} onAdd={addCanvasNode} onClose={closeAddMenu}
        compatibleIds={pendingAgentLink ? capabilityRegistry.list().filter(item => compatibleAgentInput(item.definition.id)).map(item => item.definition.id) : undefined}
        onUpload={() => { closeAddMenu(); uploadInput.current?.click(); }}
        onLibrary={() => { setAddMenuOpen(false); setAssetPicker("all"); }}
        onHistory={() => { setAddMenuOpen(false); setAssetPicker("generated"); }} /> : null}
      {videoResult && <VideoResultDialog project={project} nodeId={videoResult.nodeId} busy={videoResult.busy}
        locked={frameLocked || !!videoResult.busy} onClose={closeVideoResult}
        error={frameLocked ? '请先结束当前任务或处理待审批方案。' : videoResult.error ?? ''}
        onSelect={() => setVideoResult({ nodeId: videoResult.nodeId })}
        onTail={id => void useVideoResult('tail', id)} onInsert={id => void useVideoResult('insert', id)}/>}
      {frameDraft && <FrameDraftDialog images={assets} initialAssetId={frameDraft.source?.assetId}
        locked={frameLocked} error={frameLocked ? '请先结束当前任务或处理待审批方案。' : frameDraft.error ?? ''}
        onCancel={() => setFrameDraft(undefined)} onCreate={createFrameDrafts}/>}
      {assetPicker ? <div className="studio-add-backdrop" onClick={() => setAssetPicker(undefined)}>
        <section role="dialog" aria-modal="true" aria-label="选择项目素材" className="studio-asset-picker" onClick={event => event.stopPropagation()} onKeyDown={event => { if (event.key === "Escape") setAssetPicker(undefined); }}>
          <header><strong>{assetPicker === "generated" ? "本项目生成历史" : "项目素材库"}</strong><button autoFocus aria-label="关闭素材选择" onClick={() => setAssetPicker(undefined)} type="button"><X size={18} /></button></header>
          <button type="button" className="studio-picker-frames" disabled={frameLocked} onClick={() => openFrameDraft()}>
            <Film size={17} aria-hidden="true"/> 从项目图片创建视频草稿 <span>可多选</span>
          </button>
          <p>选择已有素材，添加到画布中复用。</p>
          {assets.filter(asset => assetPicker === "all" || asset.provenance.source === "generated").map(asset => <button className="studio-picker-item" key={asset.id} onClick={() => addCanvasNode("asset.import", asset.name, asset)} type="button">{assetIcon(asset.kind)}<span>{asset.name}</span><Plus size={15} /></button>)}
          {!assets.some(asset => assetPicker === "all" || asset.provenance.source === "generated") ? <p>暂无可选素材。上传文件或生成素材后会显示在这里。</p> : null}
        </section>
      </div> : null}
      {mobileAssetsOpen ? (
        <div aria-hidden="true" className="studio-assets-backdrop" onClick={() => setMobileAssetsOpen(false)} />
      ) : null}
      <aside
        aria-label="Studio asset workspace"
        hidden={!mobileAssetsOpen}
        className={`studio-assets-panel ${mobileAssetsOpen ? "mobile-open" : ""}`}
      >
        <header className="studio-brand">
          <span><Clapperboard size={18} /></span>
          <div>
            <strong>pi-漫剧</strong>
            <small>AI Video Canvas</small>
          </div>
          <button
            aria-label="关闭素材库"
            className="studio-assets-mobile-close studio-icon-button"
            onClick={() => setMobileAssetsOpen(false)}
            title="关闭素材库"
            type="button"
          >
            <X size={17} />
          </button>
        </header>

        <section
          aria-label="一致性资产"
          className={`studio-consistency-library ${consistencyCardCount ? "" : "is-empty"}`}
        >
          <header className="studio-consistency-heading">
            <div>
              <Sparkles size={13} />
              <strong>一致性资产</strong>
            </div>
            <span>{consistencyCardCount}</span>
          </header>
          <section aria-label="角色卡" className="studio-consistency-group">
            <header><span>角色卡</span><small>{characterCards.length}</small></header>
            {characterCards.length ? characterCards.map(card => (
              <ConsistencyCard assetIndex={project.assetIndex} card={card} key={card.id} kind="character" />
            )) : <p className="studio-consistency-empty">等待生成</p>}
          </section>
          <section aria-label="场景背景卡" className="studio-consistency-group">
            <header><span>场景 / 背景卡</span><small>{sceneCards.length}</small></header>
            {sceneCards.length ? sceneCards.map(card => (
              <ConsistencyCard assetIndex={project.assetIndex} card={card} key={card.id} kind="scene" />
            )) : <p className="studio-consistency-empty">等待生成</p>}
          </section>
        </section>

        <div className="studio-assets-heading">
          <div>
            <strong>项目素材</strong>
            <span>{assets.length}</span>
          </div>
          <button type="button" className="studio-icon-button studio-asset-import" title="导入素材"
            disabled={workflowBusy || localAssetsBusy} onClick={() => uploadInput.current?.click()}>
            <Upload size={16} aria-hidden="true" />导入
          </button>
          <input
            accept="image/*,video/*,audio/*,.pdf,.txt,.md,.markdown"
            aria-label="导入素材"
            ref={uploadInput}
            hidden
            multiple
            disabled={workflowBusy || localAssetsBusy}
            onChange={event => { void importFiles(event.target.files); event.target.value = ""; }}
            type="file"
          />
        </div>

        <div className="studio-asset-filters" role="group" aria-label="按素材类型筛选">
          <button aria-pressed={assetFilter === "all"} onClick={() => setAssetFilter("all")} type="button">全部</button>
          <button aria-pressed={assetFilter === "image"} onClick={() => setAssetFilter("image")} type="button">
            <ImageIcon size={14} /> 图片
          </button>
          <button aria-pressed={assetFilter === "video"} onClick={() => setAssetFilter("video")} type="button">
            <Film size={14} /> 视频
          </button>
          <button aria-pressed={assetFilter === "audio"} onClick={() => setAssetFilter("audio")} type="button"><Music2 size={14} /> 音频</button>
        </div>

        <div className="studio-asset-list" aria-busy={localAssetsBusy}>
          {localAssetsBusy && <p role="status">正在保存或恢复本地素材…</p>}
          {localAssetNotice && <p role="status">{localAssetNotice}</p>}
          {visibleAssets.map(asset => (
            <article className={`studio-asset-row${sourceAssetId === asset.id ? " is-selected" : ""}`} data-asset-id={asset.id} key={asset.id}>
              {asset.kind==='image'&&<AnchorImage compact asset={asset} characterId={characterCards.find(c=>c.referenceAssetIds?.includes(asset.id))?.id}/>}
              <button type="button" className="studio-asset-preview" aria-label={`预览素材：${asset.name}`} aria-pressed={sourceAssetId === asset.id} onClick={() => { setSourceAssetId(asset.id); openEditingNode(); }}>
              <span className={`studio-asset-icon kind-${asset.kind}`}>
                {asset.kind === "image" ? <StudioAssetImage uri={asset.uri} /> : assetIcon(asset.kind)}
              </span>
              <div>
                <strong title={asset.name}>{asset.name}</strong>
                <small>{asset.kind} · {asset.provenance.source === "generated" ? "AI 生成" : "本地素材"}</small>
              </div>
              </button>
            </article>
          ))}
          {!visibleAssets.length && !localAssetsBusy ? (
            <div className="studio-assets-empty">
              <ImageIcon size={24} aria-hidden="true" />
              <strong aria-live="polite">{assets.length ? "当前分类没有素材" : "暂无素材"}</strong>
              {assets.length ? <button type="button" onClick={() => setAssetFilter("all")}>查看全部素材</button> :
                <span>点击上方「导入」添加图片、视频或音频。生成结果也会保存在这里。</span>}
            </div>
          ) : null}
        </div>

        <footer className="studio-provider-summary">
          <span><span className="studio-live-dot" /> {providers.length} 个模型连接</span>
          <strong>{models.filter(model => model.capabilities.some(capability => capability.verified)).length} 个已识别模型</strong>
        </footer>
      </aside>

      {mobileAssetsOpen && <StudioPanelResize label="调整素材库宽度" className="studio-library-resize" orientation="vertical" value={libraryWidth} min={EDITOR_PANEL_LIMITS.libraryWidth[0]} max={libraryMax} onChange={value => changePanelSize("libraryWidth", value)} />}
      <section className="studio-center-column timeline-collapsed">
        {toolbarTarget && createPortal(<><header className="studio-toolbar">
          <div className="studio-project-title">
            {onExit ? (
              <button aria-label="切换工作区" className="studio-icon-button" onClick={async () => { if (await chatHistory.flush() && (canBrowseBackground || (database.enabled ? await database.flush() : localPersistence.saveNow()))) onExit(); }} title="切换工作区" type="button">
                <ArrowLeft size={18} />
              </button>
            ) : null}
            <Clapperboard className="project-slate" size={20} aria-hidden />
            <div>
              <strong title={project.title}>{project.title}</strong>
              <span>{project.renderSettings.width} × {project.renderSettings.height} · {project.renderSettings.fps} FPS</span>
            </div>
            <button type="button" aria-label="项目中心" className="studio-icon-button" title="项目中心" disabled={(historySwitchLocked && !canBrowseBackground) || databaseBlocked} onClick={() => void openProjectCenter()}><ChevronDown size={14} /></button>
          </div>
          <span className="studio-autosave-status" role="status">{database.error || localPersistence.projectSaveError ? "保存异常" : database.status === "loading" ? "正在读取…" : "自动保存"}</span>
          <div className="studio-toolbar-actions">
            <button aria-label="打开素材库" className="studio-mobile-assets-toggle studio-icon-button" onClick={() => setMobileAssetsOpen(true)} title="打开素材库" type="button"><ImageIcon size={17} /></button>
            <div role="group" aria-label="剪辑与预览" className="cut-tools">
              <button type="button" aria-label="打开剪辑节点" title="打开剪辑节点" disabled={layoutLocked} onClick={() => openEditingNode()}><Film size={16} /><span>剪辑</span></button>
              <button type="button" aria-label="预览成片" title={finalEditingNode(project) ? '在剪辑工作区预览成片' : '先添加剪辑节点'} disabled={layoutLocked || !finalEditingNode(project)} onClick={() => {
                const target = finalEditingNode(project);
                if (!target) return;
                closeAddMenu();
                setSourceAssetId('');
                setSelectedNodeId(target.id);
              }}><Play size={15} /><span>预览</span></button>
            </div>
            <button aria-label="导出视频" title="导出视频" className="studio-history-button" type="button" disabled={historySwitchLocked || databaseBlocked} onClick={() => setDeliveryOpen(true)}><Download size={17} /><span>导出视频</span></button>
            <button ref={agentToggle} aria-label={chatOpen ? "收起 Agent" : "打开 Agent"} title={chatOpen ? "收起 Agent" : "打开 Agent"} aria-expanded={chatOpen} className="studio-agent-toggle" onClick={() => setChatOpen(value => !value)} type="button">{chatOpen ? <PanelRightClose size={17} /> : <PanelRightOpen size={17} />}<span>Agent</span></button>
            <details className="studio-toolbar-more" onKeyDown={event => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }}>
              <summary aria-label="项目操作" title="项目操作"><MoreHorizontal size={18} /></summary>
              <div onClick={event => { if ((event.target as HTMLElement).closest("button")) event.currentTarget.parentElement?.removeAttribute("open"); }}>
                <button aria-label="新建项目" className="studio-history-button" type="button" disabled={!database.enabled || databaseBlocked || historySwitchLocked} onClick={() => { dismissProjectPanels(); setNewProjectError(""); setNewProjectTitle(""); setNewProjectOpen(true); }}><Plus size={17} /><span>新建项目</span></button>
                <button aria-label="保存项目" className="studio-history-button" disabled={backgroundActive} onClick={saveProject} type="button"><Save size={17} /><span>保存项目</span></button>
                <hr />
                <button className="studio-agent-toggle" type="button" aria-label="运行到选中节点"
                  title={selectedNode?'只运行「'+selectedNode.title+'」及必要上游':'请先选中目标节点'}
                  disabled={!selectedNode || !!cycle || historySwitchLocked || !!pendingPatch || !providerBridge?.startWorkflow}
                  onClick={()=>selectedNode && startWorkflow({targetNodeId:selectedNode.id})}><Play size={15}/><span>运行到选中节点</span></button>
                <button className="studio-agent-toggle" aria-label="让 Agent 检查当前画布" type="button" disabled={workflowBusy || planning || databaseBlocked} onClick={() => { setChatOpen(true); setPrompt("请先调用工具检查当前画布的节点、输入、模型适配和原任务状态，列出真实阻塞与建议。不要应用修改或执行生成；没有分析工具的能力请明确说明。"); }}><Sparkles size={15} /><span>Agent 检查画布</span></button>
                <hr />
                <button aria-label="模型与中转配置" className="studio-history-button" onClick={() => setSettingsOpen(true)} type="button"><Server size={17} /><span>模型与中转配置</span></button>
              </div>
            </details>
          </div>
        </header>
        <div className="studio-toolbar-activity">
          {automation.lookupFailed&&<button type="button" onClick={()=>setMonitorOpen(true)}>核对 Agent 状态</button>}
          {(automation.task || automation.busy || automation.error) && <span role="status">
            Agent：{automation.waitingForAgent ? "等待当前请求结束" : automation.task ? (automation.task.status !== 'running' && automation.task.settling ? '正在收尾已提交的操作' : (automation.task.kind === 'node' ? nodeTaskPhase[automation.task.phase] : automationPhase[automation.task.phase])) : '正在确认任务状态'}{automation.error && ` · ${nodeTaskError(automation.error)}`}
            {automation.task && project.graph.nodes.some(node=>node.id===automation.task?.nodeId) && <button type="button" aria-label="查看 Agent 执行进度" onClick={()=>openNodeTask(automation.task!.nodeId)}>进度与记录</button>}
            {automation.busy && <button type="button" onClick={() => void automation.stop()}>停止自动任务</button>}
          </span>}
          {motionExport.task && <MotionRenderProgress task={motionExport.task} cancelling={motionExport.cancelling} onOpen={()=>setMotionProgressOpen(true)} onCancel={()=>void motionExport.cancel()}/>}
        </div></>, toolbarTarget)}

        <section aria-label="Studio canvas workspace" className="studio-canvas-shell" data-selecting={multi} onContextMenu={event=>{
          if(!(event.target instanceof Element)||event.target.closest('input,textarea,[contenteditable=true],select,video'))return;
          const id=event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
          if(!id&&!event.target.matches('.react-flow__pane,.react-flow__nodesselection-rect'))return;
          event.preventDefault();
          if(id&&!selectedIds.includes(id)){setSelectedNodeId('');setGroupSelection([id]);}
          if(!id&&event.target.matches('.react-flow__pane')){setSelectedNodeId('');setGroupSelection([]);}
          const rect=event.currentTarget.getBoundingClientRect();
          setContextPoint(rect.width<650?undefined:{
            left:Math.max(12,Math.min(rect.width-322,event.clientX-rect.left)),
            top:Math.max(58,Math.min(rect.height-590,event.clientY-rect.top))
          });
          setToolsOpen(true);
        }} onClickCapture={event=>{
          if(!multi || !(event.target instanceof Element))return;
          const id=event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id;
          if(!id || event.target.closest('input,textarea,select,[contenteditable=true]'))return;
          event.preventDefault();event.stopPropagation();
          setSelectedNodeId('');
          setGroupSelection(selectedIds.includes(id)?selectedIds.filter(x=>x!==id):[...selectedIds,id]);
        }}>
          {cycle && <div className="studio-cycle-warning" role="alert">
            <span>{cycle.message}</span>
            <button type="button" disabled={deletionLocked || !!pendingPatch} onClick={repairCycles}>检查并修复环路</button>
          </div>}
          <div className="canvas-view-bar">
          <div className="canvas-workflow-tools" role="group" aria-label="工作流操作">
          <button className="canvas-run" aria-label="运行流程" title="运行流程" disabled={!!cycle || workflowBusy || localAssetsBusy || Boolean(activeNodeJob) || planning || !providerBridge?.startWorkflow} onClick={() => void startWorkflow()} type="button"><Play size={15} />运行流程</button>
          <details aria-label="Dynamic production flow" className="studio-production-flow">
            <summary><span className="studio-live-dot" />生产过程 <span>{nodes.length} 节点</span><span className="canvas-link-count">{project.graph.edges.length} 连线</span><ChevronDown size={12} /></summary>
            <div>
              <strong>统一需求</strong>
              <span>{project.brief.objective ?? "等待结构化"}</span>
            </div>
            <div aria-label="Production phases" className="studio-production-phases">
              {productionPhases.length
                ? productionPhases.map(phase => <i key={phase}>{productionPhaseLabels[phase]}</i>)
                : <i>等待方案</i>}
            </div>
            <small>{cycle ? '请先处理循环依赖' : productionFlow.nodes.some(node => node.phase === "evaluation") ? "质检失败仅返工问题分支" : "方案需包含质检回路"}</small>
          </details>
          </div>
            <div className="studio-canvas-statusbar" role="group" aria-label="画布视图">
              <button aria-label="资产管理" title="资产管理" aria-expanded={mobileAssetsOpen} onClick={() => setMobileAssetsOpen(value => !value)} type="button"><FolderOpen size={16} /><span>资产管理</span></button>
              <span className="studio-status-divider" />
              <button type="button" className="cast-toggle" aria-label="角色预览" title="角色预览" aria-expanded={castOpen} aria-controls={castOpen?'canvas-cast':undefined}
                onClick={()=>setCastOpen(value=>!value)}><UsersRound size={16}/><span>角色预览</span></button>
              <span className="view-rule" />
              <button aria-label="画布编辑" title="画布编辑与分组" aria-expanded={toolsOpen} type="button" onClick={()=>{setContextPoint(undefined);setToolsOpen(!toolsOpen);}}><Layers3 size={16}/></button>
              <button aria-label="切换小地图" title="小地图" aria-pressed={minimapOpen} onClick={() => setMinimapOpen(value => !value)} type="button"><MapIcon size={16} /></button>
              <button aria-label="切换节点连线" title="节点连线" aria-pressed={edgesVisible} onClick={() => setEdgesVisible(value => !value)} type="button"><Link2 size={16} /></button>
              <button aria-label="网格吸附" title="网格吸附" aria-pressed={snapEnabled} onClick={() => setSnapEnabled(value => !value)} type="button"><Grid3X3 size={16} /></button>
            </div>
          </div>
          {castOpen && <CanvasCastPreview key={'cast-'+project.id} project={project} getTail={providerBridge?.getVideoTail} close={()=>setCastOpen(false)} locate={id=>{
            setCastOpen(false);setGroupSelection([]);setSelectedNodeId(id);setInspectorNavigation({nodeId:id,tab:'content'});
            requestAnimationFrame(()=>{void flowInstance.current?.fitView({nodes:[{id}],padding:0.25,maxZoom:1,duration:studioMotionDuration()});});
          }}/>}
          {multi&&!toolsOpen&&<button type="button" className="canvas-multi-exit" onClick={()=>setMulti(false)}>结束多选 · {selectedIds.length}</button>}
          {toolsOpen && <section className="canvas-edits" aria-label="编辑选区" style={contextPoint&&{...contextPoint,right:'auto',maxHeight:'calc(100% - '+(contextPoint.top+64)+'px)'}}>
            <header><strong>画布编辑 · 已选 {selectedIds.length}</strong><button type="button" onClick={()=>setToolsOpen(false)}>收起</button></header>
            <div>
              <button type="button" aria-pressed={multi} onClick={()=>{setMulti(!multi);setPanMode(false);setToolsOpen(false);}}>连续多选</button>
              <button type="button" aria-pressed={partial} onClick={()=>setPartial(!partial)}>{partial?'相交框选':'完整框选'}</button>
              <button type="button" onClick={()=>{setSelectedNodeId('');setGroupSelection(visibleIds().filter(id=>!selectedIds.includes(id)));}}>反选</button>
              <button type="button" onClick={()=>{setSelectedNodeId('');setGroupSelection(visibleIds());}}>全选可见</button>
              <button type="button" disabled={frameLocked||selectedIds.length<2} onClick={()=>groupNodes(false)}>创建分组</button>
              <button type="button" disabled={frameLocked||!project.graph.nodes.some(n=>n.groupId&&selectedIds.includes(n.id))} onClick={()=>groupNodes(true)}>取消分组</button>
            </div>
            <div>
              <button type="button" disabled={frameLocked||layoutLocked||selectedIds.length<2} onClick={()=>alignNodes('row')}>横向对齐</button>
              <button type="button" disabled={frameLocked||layoutLocked||selectedIds.length<2} onClick={()=>alignNodes('column')}>纵向对齐</button>
              <button type="button" disabled={!selectedIds.length} onClick={()=>focusSelection(selectedIds)}>定位选区</button>
            </div>
            {groups.map(([id,ids],i)=><div key={id}>
              <button type="button" onClick={()=>{setCollapsed(prev=>prev.filter(x=>x!==id));setSelectedNodeId('');setGroupSelection(ids);}}>选择组 {i+1} · {ids.length} 个</button>
              <button type="button" onClick={()=>{
                setCollapsed(prev=>prev.includes(id)?prev.filter(x=>x!==id):[...prev,id]);
                setSelectedNodeId('');setGroupSelection([]);
              }}>{collapsed.includes(id)?'展开':'折叠'}组 {i+1}</button>
            </div>)}
            <div>
              <button type="button" disabled={frameLocked||!historyEdits.current.label(project)} onClick={()=>travelEdit(false)}>撤销编辑</button>
              <button type="button" disabled={frameLocked||!historyEdits.current.label(project,true)} onClick={()=>travelEdit(true)}>重做编辑</button>
              <small>Ctrl+Z 撤销 · Ctrl+Shift+Z 重做 · Ctrl+G 分组。折叠只影响显示。</small>
            </div>
            <div>
              {versions.length>0&&<button type="button" onClick={()=>setCheckAssets(versions)}>画面质检</button>}
              {versions.length>0&&<button type="button" onClick={()=>setFullPreview(versions[0])}>全屏预览</button>}
              <button type="button" disabled={versions.length<2} onClick={()=>setCompare(true)}>版本对比 · {versions.length}</button>
              <button type="button" disabled={frameLocked||selectedIds.length!==1} onClick={()=>{
                const source=project.graph.nodes.find(n=>n.id===selectedIds[0]);if(source)newVersion(source);
              }}>局部重生成</button>
              <small>对比所选节点的本地图片或视频。重生成先创建待审批副本，保留旧版及下游连线。</small>
            </div>
            <div><button type="button" onClick={()=>setMonitorOpen(true)}>Agent 任务</button>
              <button type="button" onClick={()=>setRecipeOpen(true)}>节点注册</button>
              {selectedIds.length===1&&project.graph.nodes.some(n=>n.id===selectedIds[0]&&n.capabilityId==='video.generate')&&
                <button type="button" onClick={()=>setFramePairId(selectedIds[0])}>首尾帧配对</button>}
              <button type="button" onClick={()=>setAssetShelf(true)}>素材管理</button>
              {selectedIds.length===1&&<button type="button" onClick={()=>setAdviceNode(project.graph.nodes.find(n=>n.id===selectedIds[0]))}>模型助手</button>}{linkedBoards(project).length>0&&<button type="button" onClick={()=>setBatchOpen(true)}>分镜批改</button>}<button type="button" onClick={()=>setVisualLibrary(true)}>视觉库</button><button type="button" onClick={()=>setSelectionAssistant(true)}>选区助手</button><small>项目约定 · 角色审阅 · 批量改稿</small></div>
            <MediaTools key={JSON.stringify([project.id,...selectedIds])} project={project} locked={frameLocked}
              node={selectedIds.length===1?project.graph.nodes.find(n=>n.id===selectedIds[0]):undefined}
              clipboard={parameterCopy} copy={setParameterCopy} patch={editCanvas}
              save={(graph,label)=>{if(!frameLocked)commitEdit(project,{...project,graph,headRevision:revisionId(),updatedAt:nowIso()},label);}}
              position={()=>flowInstance.current?.screenToFlowPosition({x:window.innerWidth/2-150,y:window.innerHeight/2-100})??{x:60,y:60}}
              select={id=>{setToolsOpen(false);setGroupSelection([]);setMulti(false);setSelectedNodeId(id);}}/>
            <ViewBookmarks key={project.id} projectId={project.id} current={()=>flowInstance.current?.getViewport()}
              go={view=>{manualCanvasGesture.current=true;setToolsOpen(false);void flowInstance.current?.setViewport(view,{duration:studioMotionDuration()});}}/>
          </section>}
          {adviceNode&&project.graph.nodes.some(n=>n.id===adviceNode.id)&&<ModelAdviceDialog history={dialogHistory} key={'advice-'+project.id} project={project}
            node={project.graph.nodes.find(n=>n.id===adviceNode.id)!} providers={savedProviders} models={listedModels}
            locked={frameLocked||providerBusy} apply={editCanvas} close={()=>setAdviceNode(undefined)}
            probe={providerBridge?.probeProvider ? id => providerBridge.probeProvider!(id) : undefined}
            discover={providerBridge?.discoverModels?async id=>{const result=await providerBridge.discoverModels(id);await refreshProviderCatalog();return result.length;}:undefined}/>}
          {assetShelf&&<AssetShelf key={'shelf-'+project.id} project={project} locked={frameLocked||localAssetsBusy}
            notice={localAssetNotice} close={()=>setAssetShelf(false)} importMedia={files=>void importFiles(files)}
            remove={id=>{if(!frameLocked)commitEdit(project,{...removeLocalRecord(project,id),headRevision:revisionId(),updatedAt:nowIso()},'移除素材记录');}}/>}
          {batchOpen&&<BatchShots bind={change=>{
            if(frameLocked||latestProject.current!==project)throw Error('项目已变化，请重新核对。');
            const next=bindShotVisual(project,change,validationCapabilities,{revisionId:revisionId(),now:nowIso()});
            commitEdit(project,next,change.remove?'解锁分镜设定':'锁定分镜设定');
          }} history={dialogHistory} key={'batch-'+project.id} project={project} locked={frameLocked}
            initial={linkedBoards(project).find(n=>selectedIds.includes(n.id))?.id}
            apply={editCanvas} close={()=>setBatchOpen(false)}/>}
          {visualLibrary&&<VisualLibrary history={dialogHistory} key={'library-'+project.id} project={project} ids={selectedIds} images={versions.filter(a=>a.kind==='image')} locked={frameLocked}
            save={(next,label)=>commitEdit(project,{...next,headRevision:revisionId(),updatedAt:nowIso()},label)}
            bind={(shelf,card,videoRef)=>commitEdit(project,lockCard(project,shelf,card,selectedIds,validationCapabilities,{revisionId:revisionId(),now:nowIso()},videoRef),'锁定视觉设定')}
            close={()=>setVisualLibrary(false)}/>}
          {checkAssets&&<MediaCheckDialog assets={checkAssets} close={()=>setCheckAssets(undefined)}/>}
          {framePairId&&project.graph.nodes.filter(n=>n.id===framePairId).map(node=><FramePairDialog
            key={'pair-'+node.id+'-'+project.headRevision} project={project} node={node} locked={frameLocked}
            manifest={providers.find(p=>p.id===node.providerBinding?.connectionId)?.manifestId??''}
            close={()=>setFramePairId('')} apply={editCanvas}/>)}
          {monitorOpen&&<AgentMonitor key={'monitor-'+project.id} project={project} controller={automation} bridge={providerBridge}
            sources={{motion:motionExport.task,run:workflowRun,job:activeNodeJob?.job}}
            chat={{projectId:project.id,conversationId,messages,unavailable:!chatHistory.ready||Boolean(chatHistory.error),
              activeRequest:planning&&piAuditRequest.projectId===project.id&&piRequest.current===piAuditRequest.requestId?piAuditRequest.requestId:undefined}}
            connected={database.enabled&&Boolean(providerBridge?.getNodeAgentTask||providerBridge?.getFullSceneAutomation)}
            focus={id=>{setMonitorOpen(false);setToolsOpen(false);focusSelection([id]);}}
            close={()=>setMonitorOpen(false)}/>}
          {recipeOpen&&<RecipeDialog key={'recipe-'+project.id} project={project} locked={frameLocked||planning||Boolean(iterationBase)}
            close={()=>setRecipeOpen(false)}
            save={recipes=>{
              if(latestProject.current!==project)throw Error('项目已变化，请重新核对。');
              historyEdits.current.clear();
              const next={...project,graph:{...project.graph,recipes},headRevision:revisionId(),updatedAt:nowIso()};
              latestProject.current=next;setProject(next);
            }}
            insert={ops=>{
              if(latestProject.current!==project||!editCanvas(ops,'插入自定义节点'))return false;
              setRecipeOpen(false);setToolsOpen(false);setMulti(false);setSelectedNodeId('');
              setGroupSelection(ops.flatMap(op=>op.type==='addNode'?[op.node.id]:[]));return true;
            }}
            position={()=>flowInstance.current?.screenToFlowPosition({x:window.innerWidth/2-150,y:window.innerHeight/2-100})??{x:60,y:60}}/>}
          {selectionAssistant&&<AgentSelectionDialog project={project} ids={selectedIds} locked={frameLocked||planning||Boolean(iterationBase)}
            save={constraints=>commitEdit(project,{...project,brief:{...project.brief,constraints},headRevision:revisionId(),updatedAt:nowIso()},'更新项目约定')}
            apply={operations=>editCanvas(operations,'批量追加描述')}
            compose={text=>{
              const draft=[prompt.trimEnd(),text].filter(Boolean).join('\n\n');
              if(draft.length>20000||prompt.trimStart().startsWith('/'))return false;
              setSelectionAssistant(false);setToolsOpen(false);setMulti(false);setSelectedNodeId('');setGroupSelection(selectedIds);
              setChatHistoryOpen(false);startCanvasBrief(draft);return true;
            }} close={()=>setSelectionAssistant(false)}/>}
          {fullPreview&&<FullPreview asset={fullPreview} close={()=>setFullPreview(undefined)}/>}
          {compare&&<VersionCompare assets={versions} close={()=>setCompare(false)}/>}
          <VideoProgressScope projectId={project.id} preparing={preparingVideo} single={activeNodeJob?.job}
            run={workflowRun?.id===workflowRunId?workflowRun:undefined}>
          <StudioFlowCanvas
            key={project.id}
            {...(workbenchExpanded ? {inert:'','aria-hidden':true as const} : {})}
            deleteKeyCode={null}
            colorMode="dark"
            defaultViewport={project.graph.viewport}
            edges={edgesVisible ? edges : cycle ? edges.filter(edge=>edge.className?.includes('is-cyclic')) : []}
            fitView={nodes.length > 0 && project.graph.viewport.x === 0 && project.graph.viewport.y === 0 && project.graph.viewport.zoom === 1}
            fitViewOptions={{ maxZoom: 1 }}
            maxZoom={2.2}
            minZoom={0.05}
            nodeTypes={nodeTypes}
            nodes={nodes}
            onNodeClick={selectNode}
            onInit={instance => {
              flowInstance.current = instance;
              // A desktop viewport restored in a sidebar can put every node outside the frame.
              const canvas = document.querySelector('.studio-canvas-shell > .react-flow');
              if (!canvas || !nodes.length || canvas.clientWidth > 600 || !canvas.clientWidth) return;
              const { x, y, zoom } = instance.getViewport();
              const visible = nodes.some(node => {
                const left = x + node.position.x * zoom;
                const top = y + node.position.y * zoom;
                return left >= 0 && left + 260 * zoom <= canvas.clientWidth && top >= 0 && top + 150 * zoom <= canvas.clientHeight;
              });
              if (!visible) void instance.fitView({ padding: 0.12, maxZoom: 1, duration: 0 });
            }}
            onConnect={connectNodes}
            onConnectEnd={(event, state) => {
              if (!historySwitchLocked && !workbenchExpanded && !state.isValid && state.fromNode && state.toNode && state.toHandle) {
                if(state.fromHandle?.type==='source')explainInvalidLink(state.fromNode.id,state.toNode.id);
                else explainInvalidLink(state.toNode.id,state.fromNode.id);
                return;
              }
              if (historySwitchLocked || workbenchExpanded || state.isValid || !state.fromNode || state.fromHandle?.type !== "source" || !state.fromHandle.id
                || !(event.target instanceof Element) || !event.target.closest(".react-flow__pane")) return;
              const point = "changedTouches" in event ? event.changedTouches[0] : event;
              if (!point) return;
              setPendingAgentLink({ nodeId: state.fromNode.id, portId: state.fromHandle.id });
              setInsertionPoint(flowInstance.current?.screenToFlowPosition({ x: point.clientX, y: point.clientY }));
              openAddMenu({ x: point.clientX, y: point.clientY });
            }}
            isValidConnection={isValidCanvasConnection}
            connectOnClick
            connectionRadius={28}
            onMoveStart={event => { if(event) manualCanvasGesture.current=true; }}
            onMove={(_event, viewport) => setCanvasZoom(current => Math.round(current*100)===Math.round(viewport.zoom*100)?current:viewport.zoom)}
            onMoveEnd={(_event, viewport) => { if (!layoutLocked && !fullSceneBusy) setProject(current => current.graph.viewport.x === viewport.x && current.graph.viewport.y === viewport.y && current.graph.viewport.zoom === viewport.zoom ? current : { ...current, graph: { ...current.graph, viewport } }); }}
            onSelectionEnd={()=>{
              const ids=flowInstance.current?.getNodes().filter(n=>n.selected).map(n=>n.id)??[];
              setSelectedNodeId("");setGroupSelection(ids);
            }}
            onPaneClick={event => {
              setToolsOpen(false);setGroupSelection([]);setSelectedNodeId("");
              if (event.detail === 2) {
                setInsertionPoint(flowInstance.current?.screenToFlowPosition({ x: event.clientX, y: event.clientY }));
                openAddMenu({ x: event.clientX, y: event.clientY });
              }
            }}
            zoomOnDoubleClick={false}
            onNodeDragStart={() => { manualCanvasGesture.current=true; }}
            onNodeDragStop={moveNode}
            onPositionsCommit={commitNodePositions}
            onSelectionIdsChange={multi ? undefined : syncCanvasSelection}
            selectNodesOnDrag={!multi}
            panOnScroll
            panOnDrag={panMode || backgroundActive ? true : [1, 2]}
            nodesDraggable={!panMode && !layoutLocked && !fullSceneBusy && !workbenchExpanded}
            nodesConnectable={!historySwitchLocked && !workbenchExpanded}
            snapToGrid={snapEnabled}
            snapGrid={[24, 24]}
            proOptions={{ hideAttribution: true }}
            selectionMode={(partial?'partial':'full') as SelectionMode}
            selectionOnDrag={!panMode && !backgroundActive}
            multiSelectionKeyCode={['Shift','Meta','Control']}
          >
            <Background color="#2c3038" gap={24} size={1} variant={BackgroundVariant.Dots} />
            {minimapOpen ? <MiniMap ariaLabel="画布小地图" maskColor="rgba(9, 10, 12, 0.72)" pannable zoomable /> : null}
          {!nodes.length ? (
            <div className="studio-canvas-empty nowheel nopan">
              <strong>添加第一个节点</strong>
              <div className="first-node" role="group" aria-label="快速添加节点">
                <button type="button" disabled={layoutLocked} onClick={() => addCanvasNode('brief.input', '文本')}><TextIcon size={19}/>添加文本</button>
                <button type="button" disabled={layoutLocked} onClick={() => addCanvasNode('image.generate', '图片')}><ImageIcon size={19}/>添加图片</button>
                <button type="button" disabled={layoutLocked} onClick={() => addCanvasNode('video.generate', '视频')}><Film size={19}/>添加视频</button>
                <button type="button" disabled={layoutLocked} onClick={() => addCanvasNode('storyboard.plan', '分镜表')}><Clapperboard size={19}/>添加分镜</button>
              </div>
              <p>或让 Agent 从模板开始策划</p>
              <div className="brief-templates" role="group" aria-label="创作起点">
                <button aria-label="产品广告" onClick={() => startCanvasBrief("帮我策划一支 15 秒产品广告，先梳理角色、场景和分镜方案。")} type="button"><Clapperboard size={22} /><span>产品广告<small>从创意到镜头策划</small></span></button>
                <button aria-label="故事短片" onClick={() => startCanvasBrief("帮我策划一段故事短片，先设计角色卡、背景卡和镜头。")} type="button"><Film size={22} /><span>故事短片<small>构建叙事与分镜</small></span></button>
                <button aria-label="角色与世界" onClick={() => startCanvasBrief("先帮我建立主角的角色卡和场景背景卡，保持后续镜头的视觉一致性。")} type="button"><ImageIcon size={22} /><span>角色与世界<small>保持人物与场景一致</small></span></button>
              </div>
            </div>
          ) : null}
          </StudioFlowCanvas>
          </VideoProgressScope>
          <StudioWorkflowStatus key={'workflow-'+project.id} performance={{ projectId: project.id, bridge: providerBridge,
            projects: database.records.map(({project: item}) => ({id: item.id, title: item.title, nodes: item.graph.nodes})),
            nodes: project.graph.nodes, locate: id => {
            setSelectedNodeId(id);
            requestAnimationFrame(() => { void flowInstance.current?.fitView({ nodes: [{ id }], padding: 0.25, maxZoom: 1, duration: studioMotionDuration() }); });
          } }} run={workflowRun?.projectId === project.id && (!workflowBusy || workflowRun.id === workflowRunId) ? workflowRun : undefined}
            busy={workflowBusy} connection={workflowConnection}
            onControl={providerBridge?.controlWorkflow && workflowRun?.baseRevision === project.headRevision &&
              (workflowRunId === workflowRun?.id || (!workflowBusy && workflowRun && !isCanvasWorkflowActive(workflowRun))) ? async command => {
                const { runId, projectId, baseRevision, sequence } = command;
                const matches = (run?: CanvasWorkflowRun) => run?.id === runId && run.projectId === projectId &&
                  run.baseRevision === baseRevision && run.project.id === projectId && latestProject.current.id === projectId &&
                  latestProject.current.headRevision === baseRevision;
                if (!matches(currentWorkflow.current) || currentWorkflow.current?.sequence !== sequence) throw Error('队列已更新');
                const receipt = await providerBridge.controlWorkflow!(command);
                if (!mounted.current || !matches(currentWorkflow.current)) return;
                if (!matches(receipt) || receipt.sequence == null || receipt.sequence < sequence) throw Error('队列回执不匹配');
                // Only the watcher may replace the canvas or advance automatic follow-up steps.
                setWorkflowRun(receipt);
              } : undefined}
            canStop={Boolean(workflowRunId)} onStop={() => void stopWorkflow()} onClose={() => setWorkflowRun(undefined)} />

          <div className="studio-canvas-bottom">
            <div className="studio-canvas-statusbar canvas-zoom" role="group" aria-label="缩放工具">
              <button aria-label="缩小画布" title="缩小画布" onClick={() => void flowInstance.current?.zoomOut({duration:studioMotionDuration()})} type="button"><Minus size={16} /></button>
              <select aria-label="画布缩放" value={String(Math.round(canvasZoom * 100))} onChange={event => void flowInstance.current?.zoomTo(Number(event.target.value) / 100,{duration:studioMotionDuration()})}>
                {[...new Set([25, 50, 75, 100, 150, 200, Math.round(canvasZoom * 100)])].sort((a, b) => a - b).map(zoom => <option key={zoom} value={zoom}>{zoom}%</option>)}
              </select>
              <button aria-label="放大画布" title="放大画布" onClick={() => void flowInstance.current?.zoomIn({duration:studioMotionDuration()})} type="button"><Plus size={16} /></button>
              <span className="view-rule" />
              <button aria-label="适应画布" title="适应画布" onClick={() => void flowInstance.current?.fitView({ padding: 0.25, maxZoom: 1, duration:studioMotionDuration() })} type="button"><Maximize2 size={16} /></button>
            </div>

            {!multi && !selectedNodeId && !canUndoCanvas && groupSelection.length>0 && <p className="studio-layout-notice" role="status">已选 {groupSelection.length} 个节点</p>}
            {canUndoCanvas && canvasUndo?.kind === 'delete' && <div className="studio-layout-notice studio-delete-notice" role="status">
              <span>已删除「{canvasUndo.title}」{canvasUndo.edges>0?`及 ${canvasUndo.edges} 条连线`:""}</span>
              <button type="button" disabled={deletionLocked} onClick={undoCanvasChange} title="撤销最近一次删除（Ctrl / ⌘ + Z）">撤销删除</button>
            </div>}
            {canUndoCanvas && canvasUndo?.kind === 'insert' && <div className="studio-frame-notice" role="status">
              <span title={canvasUndo.name}>已加入剪辑 · {canvasUndo.name}</span>
              <button type="button" onClick={openEditingNode} disabled={frameLocked}>查看剪辑</button>
              <button type="button" onClick={undoCanvasChange} disabled={frameLocked}>撤销加入</button>
            </div>}
            {canUndoCanvas && canvasUndo?.kind === 'frames' && <div className="studio-frame-notice" role="status">
              <span>已建 {canvasUndo.ids.length} 个视频草稿</span>
              {canvasUndo.ids.length > 1 && <button type="button" onClick={() => {
                const index = (canvasUndo.ids.indexOf(selectedNodeId) + 1) % canvasUndo.ids.length;
                setGroupSelection([]); setSelectedNodeId(canvasUndo.ids[index]);
              }}>切换镜头</button>}
              <button type="button" disabled={frameLocked} onClick={undoCanvasChange} title="撤销本批草稿（Ctrl / ⌘ + Z）">撤销建稿</button>
            </div>}
            {layoutNotice ? <p className="studio-layout-notice" role="status">{layoutNotice}</p> : null}
            <div className="canvas-tool-rail">
            <nav aria-label="画布工具栏" className="studio-floating-dock">
              <button ref={addButton} aria-label="添加节点" title="添加节点" aria-expanded={addMenuOpen} className="studio-dock-add" onClick={() => { setInsertionPoint(undefined); if (addMenuOpen) closeAddMenu(); else openAddMenu(); }} type="button"><Plus size={22} /></button>
              <CanvasDeletePicker key={project.id} nodes={project.graph.nodes} disabled={deletionLocked} onDelete={deleteCanvasNode}/>
              <i aria-hidden />
              <button aria-label="选择工具" title="选择工具 (V)" aria-pressed={!panMode} onClick={() => setPanMode(false)} type="button"><MousePointer2 size={20} /></button>
              <button aria-label="移动画布" title="移动画布 (H)" aria-pressed={panMode} onClick={() => setPanMode(true)} type="button"><Hand size={20} /></button>
              <i aria-hidden />
              <button aria-label="自动整理节点" title="自动整理节点：按连线从左到右排列" disabled={layoutLocked || !nodes.length} onClick={() => arrangeNodes()} type="button"><Network size={20} /></button>
              <button aria-label="撤销自动整理" title="撤销上次整理；后续移动或增删节点后不可用" disabled={layoutLocked || !canUndoLayout} onClick={() => arrangeNodes(true)} type="button"><Undo2 size={20} /></button>
              <i />
              <button aria-label="项目素材库" title="项目素材库" onClick={() => setAssetPicker("all")} type="button"><FolderOpen size={20} /></button>
              <button aria-label="生成历史" title="本项目生成历史" onClick={() => setAssetPicker("generated")} type="button"><History size={20} /></button>
              <button aria-label="画布快捷键" title="画布快捷键" onClick={() => setShortcutsOpen(true)} type="button"><Keyboard size={20} /></button>
            </nav>
            </div>
          </div>

          {codeVideoReady && !codeVideoEditing && selectedNode?.capabilityId === "code.video" && <CodeVideoDialog onBatch={selectedNode.params.motionSequence ? () => { setMotionProgressOpen(true); void motionExport.start(selectedNode.id); setSelectedNodeId(''); } : undefined} agentAction={selectedNode.params.motionProgram ? {label:'让 Agent 修改代码',description:'读取本节点源码，按新需求原位修订',disabled:layoutLocked,onClick:()=>{setPrompt(`请读取代码视频节点「${selectedNode.title}」（nodeId=${selectedNode.id}）的现有源码，根据我的优化需求修改，再用 studio_code_motion_draft 的 nodeId 参数原位提交；保留其他节点与连线。优化需求：`);setSelectedNodeId('');setChatOpen(true);}} : nodeExecutionAction(selectedNode)} evidencePanel={<MediaEvidencePanel project={project} nodeId={selectedNode.id} bridge={providerBridge} models={listedModels} refresh={mediaEvidenceRefresh} disabled={layoutLocked}/>} node={selectedNode} onSaveCode={(html, durationSeconds) => editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params:{...selectedNode.params,durationSeconds,motionProgram:motionProgramSchema.parse({version:1,kind:'canvas-motion',title:selectedNode.title.slice(0,100),html,durationSeconds})}}], '保存代码动画源码')} code={codeVideoSource(selectedNode, project.assetIndex)} onClose={() => { setSelectedNodeId(""); setCodeVideoEditorMode("dialog"); }} onEdit={() => setCodeVideoEditorMode("inspector")} onVideo={async (blob, durationSeconds, signal) => { const snapshot = project; if (mediaReviewContextKey(latestProject.current, selectedNode.id) !== mediaReviewContextKey(snapshot, selectedNode.id)) throw Error('代码视频源已变化，请重新录制'); const evidence = await persistRenderedMedia(blob, snapshot, selectedNode.id, signal, 'code_video'); const assetId = createId("asset"), durationUri = URL.createObjectURL(blob); let actualDuration = durationSeconds; try { actualDuration = await readTimelineMediaDuration(durationUri, "video", new AbortController().signal); } finally { URL.revokeObjectURL(durationUri); } if (!Number.isFinite(actualDuration) || actualDuration <= 0 || actualDuration > 10) throw Error("代码视频时长异常，未应用"); const uri = URL.createObjectURL(blob); await saveLocalAssetFiles([{ projectId: snapshot.id, assetId, file: blob }]); signal.throwIfAborted(); if (!mounted.current || latestProject.current.id !== snapshot.id || latestProject.current.headRevision !== snapshot.headRevision) throw Error("项目已变化，未应用代码视频"); const asset: StudioAsset = { id: assetId, name: `${selectedNode.title} · MP4`, kind: "video", mimeType: "video/mp4", uri, durationSeconds: actualDuration, createdAt: nowIso(), provenance: { source: "generated", nodeId: selectedNode.id, parentAssetIds: selectedNode.outputAssetIds, params: { renderEngine: "code-video-sandbox", ...(evidence ? { evidenceId: evidence.evidenceId, outputSha256: evidence.sha256 } : {}) } } }; const videoNode: StudioNode = { id: createId("node"), title: asset.name, capabilityId: "asset.import", capabilityVersion: "1", position: { x: selectedNode.position.x + 430, y: selectedNode.position.y }, inputs: {}, params: { assetIds: [asset.id] }, status: "succeeded", approval: "approved", outputAssetIds: [asset.id] }; const candidate = cloneVideoProject(snapshot); candidate.graph.nodes.push(videoNode); const operations: ProjectPatchProposal["operations"] = [{ type: "upsertAsset", asset }, { type: "addNode", node: videoNode }]; const editing = finalEditingNode(snapshot); if (editing) { const edge = { id: createId("edge"), sourceNodeId: videoNode.id, sourcePortId: "asset", targetNodeId: editing.id, targetPortId: "media" }; if (canConnectCanvasAgents(candidate, edge)) operations.push({ type: "connectPorts", edge }); } const result = applyProjectPatch(snapshot, { baseRevision: snapshot.headRevision, summary: "代码视频沙箱渲染回填画布", operations, affectedNodeIds: [videoNode.id], missingInputs: [] }, validationCapabilities, { revisionId: revisionId(), now: nowIso() }); objectUrls.current.push(uri); localAssetUrls.current.set(`${snapshot.id}:${assetId}`, uri); setProject(result.project); setSelectedNodeId(videoNode.id); }} />}
          {selectedNode?.capabilityId === "model.generate" && !blankTarget && <ModelingDialog title={selectedNode.title}
            preview={sceneEngine?{engine:sceneEngine,movie:currentMovie,versions:(selectedNode.params.modelingPlan && providerBridge?.listModelingVersions&&providerBridge.getNodeHistoryDetail&&<ModelingVersions bridge={providerBridge} projectId={project.id} node={selectedNode} flush={database.flush} blocked={historySwitchLocked||Boolean(pendingPatch)||!piEnabled} onChoose={(version,plan)=>{if(plan.version===3)engineSelection.choose("three");setIterationBase({projectId:project.id,nodeId:selectedNode.id,title:selectedNode.title,sequence:version.sequence,version:version.version,plan,contextKey:sceneReviewContextKey(project,selectedNode.id)});setSelectedNodeId('');setChatOpen(true);setPlannerError('');}}/>)}:undefined}
            agentAction={!threeSceneSchema.safeParse(selectedNode.params.modelingPlan).success && (selectedNode.params.modelingPlan!==undefined||automation.task?.nodeId===selectedNode.id)?nodeExecutionAction(selectedNode):undefined} onClose={()=>setSelectedNodeId("")} onDelete={deleteSelectedCanvasNode} deleteDisabled={deletionLocked}>{threeSceneSchema.safeParse(selectedNode.params.modelingPlan).success || (selectedNode.params.modelingPlan===undefined && (selectedNode.params.modelingEngine ?? engineSelection.engine)==='three') ? <><ThreeScenePanel
              value={selectedNode.params.modelingPlan} goal={selectedNode.params.storyboardScene ? String(selectedNode.params.sourceRequest ?? ''):undefined} disabled={layoutLocked||Boolean(pendingPatch)}
              repair={chosenPiModel&&chatEngine!=='dsh'&&providerBridge?.askPiStudioAgent ? {
                label:agentName+' · '+chosenPiModel.name,key:JSON.stringify([project.id,project.headRevision,selectedNode.id,threeKey]),
                run:async signal=>{
                  const requestId=createId('three_repair');
                  const cancel=()=>void providerBridge.cancelPiStudioAgent?.(requestId).catch(()=>{});
                  signal.addEventListener('abort',cancel,{once:true});
                  try{
                    const response=await providerBridge.askPiStudioAgent!({...conversationScope,requestId,project,request:'修复当前 Three.js 源码并试渲',repairThree:true,
                      selectedNodeId:selectedNode.id,engine:chatEngine,modelingEngine:'three',thinkingLevel:effectiveThinkingLevel,
                      model:{provider:chosenPiModel.provider,id:chosenPiModel.id}});
                    signal.throwIfAborted();
                    if(!response.configured||response.error||response.engine!==chatEngine||response.provider!==chosenPiModel.provider||
                        response.model!==chosenPiModel.id||latestProject.current.headRevision!==project.headRevision)
                      throw Error('修复回执或项目版本不符，未应用。');
                    return response.text;
                  }finally{signal.removeEventListener('abort',cancel);}
                }
              }:undefined}
              onSave={plan=>editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params:{...selectedNode.params,modelingPlan:JSON.parse(JSON.stringify(plan))}}],"保存 Three.js 源码")}
              onVideo={saveThreeSceneVideo}
              onBackground={engineSelection.capability?.threeFrameExport && database.enabled && database.status==='ready' &&
                providerBridge?.startCodeMotionRender && providerBridge.getCodeMotionRender && providerBridge.cancelCodeMotionRender
                ? ()=>{setMotionProgressOpen(true); void motionExport.start(selectedNode.id); setSelectedNodeId('');} : undefined}
              onGenerate={()=>{
                try{
                  const {request,source}=threeSceneRequest(project,selectedNode);
                  threeShotSource.current=source;
                  setPrompt(request);
                  engineSelection.choose('three');setSelectedNodeId('');setChatOpen(true);
                }catch(e){setExecutionError((e as Error).message);}
              }}
            /></> : fullBlenderSceneSchema.safeParse(selectedNode.params.modelingPlan).success ? <><FullScenePanel key={`${project.id}:${selectedNode.id}`} project={project} node={selectedNode} bridge={providerBridge} flush={()=>database.flush(false)} disabled={layoutLocked||automation.busy||Boolean(pendingPatch)} onBusyChange={setFullSceneBusy} onReviewResult={receiveFullSceneReview} reviewModel={chosenPiModel?{engine:chatEngine,provider:chosenPiModel.provider,id:chosenPiModel.id,name:`${agentName} · ${chosenPiModel.name}`,thinkingLevel:effectiveThinkingLevel}:undefined}/></> : <ScenePlanEditor savedSceneRequestId={sceneSaveReceipt?.projectId===project.id&&sceneSaveReceipt.nodeId===selectedNode.id?sceneSaveReceipt.requestId:undefined} savedScenePlanKey={sceneSaveReceipt?.projectId===project.id&&sceneSaveReceipt.nodeId===selectedNode.id?sceneSaveReceipt.planKey:undefined} persistScene={database.enabled?(plan,requestId)=>persistScenePlan(selectedNode.id,plan,requestId):undefined} savedSceneRevision={sceneSaveReceipt?.projectId===project.id&&sceneSaveReceipt.nodeId===selectedNode.id?sceneSaveReceipt.revision:undefined} creativeAdopt={database.adoptHostRevision} creativeOnBusy={setFullSceneBusy} creativeFlush={()=>database.flush(false)} creativeRoute={chosenPiModel?{engine:chatEngine,model:{provider:chosenPiModel.provider,id:chosenPiModel.id},thinkingLevel:effectiveThinkingLevel}:undefined} bridge={providerBridge} onProductionVideo={publishBlenderProduction} revision={project.headRevision} versionPanel={providerBridge?.listModelingVersions && providerBridge.getNodeHistoryDetail ? (blocked,active)=>
            <ModelingVersions key={project.id+selectedNode.id+project.headRevision} bridge={providerBridge} projectId={project.id} node={selectedNode} flush={database.flush}
              active={active} blocked={blocked||Boolean(pendingPatch)||!piEnabled||databaseBlocked} onChoose={(version,plan)=>{
                setIterationBase({projectId:project.id,nodeId:selectedNode.id,title:selectedNode.title,sequence:version.sequence,version:version.version,plan,contextKey:sceneReviewContextKey(project,selectedNode.id)});
                setSelectedNodeId("");setChatOpen(true);setPlannerError("");
                requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Studio prompt"]')?.focus());
              }}/> : undefined} reviewHistory={<><SceneReviewHistory project={project} nodeId={selectedNode.id} bridge={providerBridge} requestId={`${modelingReview?.requestId ?? ''}:${sceneReviewHistoryRefresh}`}/><details className="web-scene-gateway-advanced"><summary>外部 Blender 观察 · 高级</summary><BlenderGatewayEvidencePanel project={project} nodeId={selectedNode.id} bridge={providerBridge} models={listedModels} disabled={layoutLocked} onEvidenceChanged={() => setSceneReviewHistoryRefresh(value => value + 1)}/></details></>} projectId={project.id} engine={engineSelection.engine} exportBlocked={engineSelection.blocked} enginePicker={locked=><ModelingEnginePicker state={engineSelection} disabled={locked}/>} referencePanel={<ImageModelPreparation project={project} node={selectedNode} disabled={layoutLocked} onParams={params=>editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params}],"关联场景参考图（不上传、不执行）")}/>} key={`${project.id}:${selectedNode.id}`} node={selectedNode} disabled={layoutLocked} characterCards={project.brief.characterCards??[]} onSave={plan=>editCanvas([{type:"setNodeParams",nodeId:selectedNode.id,params:{...selectedNode.params,modelingPlan:JSON.parse(JSON.stringify(plan))}}],"保存网页导演场景（不生成）")} onMultiModalReview={reviewModelingScreenshot} reviewTrigger={modelingReview?.projectId===project.id&&modelingReview.nodeId===selectedNode.id?modelingReview.trigger:0} reviewRound={modelingReview?.projectId===project.id&&modelingReview.nodeId===selectedNode.id?modelingReview.round:0} reviewActive={Boolean(modelingReview?.active)} reviewMessage={modelingReview?.requestId?`正在识别第 ${modelingReview.round+1} 轮截图…`:modelingReview?.summaries.at(-1)} onStopReview={stopModelingReview} reviewModelName={chosenPiModel ? `${agentName} · ${chosenPiModel.name}` : undefined} reviewDisabled={Boolean(pendingPatch)||!chosenPiModel} onVideo={async blob=>{const scenePlan=webModelingPlanSchema.parse(selectedNode.params.modelingPlan),cameraName=scenePlan.cameras?.find(camera=>camera.id===scenePlan.activeCameraId)?.name;const projectId=project.id,assetId=createId("asset"),sourceId=selectedNode.id;const durationUri=URL.createObjectURL(blob);let durationSeconds:number;try{durationSeconds=await readTimelineMediaDuration(durationUri,"video",new AbortController().signal)}finally{URL.revokeObjectURL(durationUri)}if(!Number.isFinite(durationSeconds)||durationSeconds<=0||durationSeconds>10)throw Error("导出视频时长异常，未应用");await saveLocalAssetFiles([{projectId,assetId,file:blob}]);if(!mounted.current||latestProject.current.id!==projectId||JSON.stringify(latestProject.current.graph.nodes.find(n=>n.id===sourceId)?.params.modelingPlan)!==JSON.stringify(selectedNode.params.modelingPlan))throw Error("项目已切换，未应用导出视频");const current=latestProject.current,uri=URL.createObjectURL(blob);const asset:StudioAsset={id:assetId,name:[selectedNode.title,cameraName,"网页MP4"].filter(Boolean).join(" · "),kind:"video",mimeType:"video/mp4",uri,durationSeconds,createdAt:nowIso(),provenance:{source:"generated",parentAssetIds:[],params:{sourceSceneNodeId:sourceId,...(scenePlan.activeCameraId?{sourceCameraId:scenePlan.activeCameraId,sourceCameraName:cameraName??""}:{}),renderEngine:"threejs-rapier",modelingPlan:JSON.parse(JSON.stringify(selectedNode.params.modelingPlan))}}};const videoNode:StudioNode={id:createId("node"),title:asset.name,capabilityId:"asset.import",capabilityVersion:"1",position:{x:selectedNode.position.x+430,y:selectedNode.position.y},inputs:{},params:{assetIds:[asset.id]},status:"succeeded",approval:"approved",outputAssetIds:[asset.id]};const result=applyProjectPatch(current,{baseRevision:current.headRevision,summary:"网页导演MP4回填画布",operations:[{type:"upsertAsset",asset},{type:"addNode",node:videoNode}],affectedNodeIds:[videoNode.id],missingInputs:[]},validationCapabilities,{revisionId:revisionId(),now:nowIso()});objectUrls.current.push(uri);localAssetUrls.current.set(`${projectId}:${assetId}`,uri);setProject(result.project);setSelectedNodeId(videoNode.id);}} onBlenderVideo={async input=>{if(!providerBridge?.renderModelingScene)throw Error("Blender 渲染服务不可用，请重启预览服务或改用 Three.js");const rendered=await providerBridge.renderModelingScene(input);if(!mounted.current||latestProject.current.id!==input.projectId||JSON.stringify(latestProject.current.graph.nodes.find(n=>n.id===input.nodeId)?.params.modelingPlan)!==JSON.stringify(selectedNode.params.modelingPlan))throw Error("项目已切换，未应用 Blender 渲染结果");const cameraName=input.plan.cameras?.find(camera=>camera.id===input.plan.activeCameraId)?.name,assetId=createId("asset"),uri=`/api/jarvis/studio-media/${encodeURIComponent(input.projectId)}/${encodeURIComponent(rendered.id)}/scene.mp4`;const asset:StudioAsset={id:assetId,name:[selectedNode.title,cameraName,"Blender MP4"].filter(Boolean).join(" · "),kind:"video",mimeType:"video/mp4",uri,durationSeconds:rendered.durationSeconds,createdAt:rendered.createdAt,provenance:{source:"generated",parentAssetIds:[],params:{sourceSceneNodeId:input.nodeId,...(input.plan.activeCameraId?{sourceCameraId:input.plan.activeCameraId,sourceCameraName:cameraName??""}:{}),renderEngine:"blender",modelingPlan:JSON.parse(JSON.stringify(input.plan))}}};const videoNode:StudioNode={id:createId("node"),title:asset.name,capabilityId:"asset.import",capabilityVersion:"1",position:{x:selectedNode.position.x+430,y:selectedNode.position.y},inputs:{},params:{assetIds:[asset.id]},status:"succeeded",approval:"approved",outputAssetIds:[asset.id]};const result=applyProjectPatch(latestProject.current,{baseRevision:latestProject.current.headRevision,summary:"Blender 导演 MP4 回填画布",operations:[{type:"upsertAsset",asset},{type:"addNode",node:videoNode}],affectedNodeIds:[videoNode.id],missingInputs:[]},validationCapabilities,{revisionId:revisionId(),now:nowIso()});setProject(result.project);setSelectedNodeId(videoNode.id);return rendered;}}/>}</ModelingDialog>}
          {selectedNode && !["timeline.compose","model.generate"].includes(selectedNode.capabilityId) && (!codeVideoReady || codeVideoEditing) ? (
            <StudioNodeInspector key={selectedNode.id} node={selectedNode}
              media={['video.generate','image.generate','image.edit'].includes(selectedNode.capabilityId)?{
                project,manifest:providers.find(p=>p.id===selectedNode.providerBinding?.connectionId)?.manifestId,
                tails:selectedNode.capabilityId==='video.generate'&&providerBridge?.getVideoTail?
                  <VideoTailPanel get={providerBridge.getVideoTail} project={project} node={selectedNode}/>:undefined,
                disabled:historySwitchLocked,setMode:setVideoReferenceMode,clip:providerBridge?.uploadReferenceVideo?setReferenceClip:undefined
              }:undefined} onExpandedChange={setWorkbenchExpanded} error={executionError} onClose={()=>setSelectedNodeId("")} onDelete={deleteSelectedCanvasNode} deleteDisabled={deletionLocked}
              tab={inspectorNavigation?.nodeId === selectedNode.id ? inspectorNavigation.tab : 'content'}
              onTabChange={tab => setInspectorNavigation({ nodeId: selectedNode.id, tab })}
              results={selectedNode.outputAssetIds.length ? <StudioNodeResults project={project} node={selectedNode}/> : undefined}
              prompt={selectedNode.capabilityId==='storyboard.shot'?<ShotChildEditor key={selectedNode.id} node={selectedNode} project={project}
                disabled={historySwitchLocked||!!pendingPatch} apply={editCanvas} open={id=>{setSelectedNodeId(id);setInspectorNavigation({nodeId:id,tab:'content'});}}/>:selectedNode.capabilityId === 'storyboard.plan' ? <StoryboardWorkbench key={`${project.id}:${selectedNode.id}`} project={project} board={selectedNode} frameSelection={frames.selection(project,selectedNode.id)}
                uploadModelImage={providerBridge?.uploadReferenceImage?(row,seq,shared,file)=>updateShotImage(selectedNode.id,row,seq,shared,file):undefined}
                activeTask={activeNodeJob?.nodeId===selectedNode.id?{busy:Boolean(executionBusyNodeId)||workflowBusy,cancel:()=>void cancelActiveNodeJob(),
                  resume:activeNodeJob.job.status==='retrying'?()=>void resumeOriginalNodeJob():undefined}:undefined}
                recentShots={recentShots} importShots={request=>{
                  setChatOpen(true);
                  void planWorkflowRequest(request,undefined,{source:request,direction:"分析剧本后编排分镜。",title:"最近的运镜提示词",boardId:selectedNode.id});
                }}
                defaultEngine={engineSelection.engine} openOutput={id=>{setInspectorNavigation({nodeId:id,tab:'content'});setSelectedNodeId(id);}}
                providers={providers} models={models} createId={createId} disabled={historySwitchLocked || Boolean(pendingPatch)} apply={editCanvas}
                submit={providerBridge?.startWorkflow ? routes => startWorkflow({boardId:selectedNode.id,routes}) : undefined}
                submitDirect={providerBridge?.startWorkflow ? videoId => { if(project.graph.nodes.some(n=>n.id===videoId && n.params.continuousBoardId)){startWorkflow({targetNodeId:videoId});return;} if (!startWorkflow({videoId})) setExecutionError('请在首段视频节点选择可用模型。'); } : undefined}
                configure={() => setSettingsOpen(true)}
                connectCodex={providerBridge?.listChatGptAccounts ? ()=>{setProviderTemplateId('chatgpt-subscription');setSettingsOpen(true);} : undefined} copyResult={text => {
                  const id = createId('node');
                  const position = placeNewStudioNode({x:selectedNode.position.x,y:selectedNode.position.y+440},project.graph.nodes,'storyboard.plan');
                  editCanvas([{type:'addNode',node:{id,position,title:'分镜表 · 编辑副本',capabilityId:'storyboard.plan',capabilityVersion:selectedNode.capabilityVersion,
                    params:{prompt:text},inputs:structuredClone(selectedNode.inputs),status:'draft',approval:'required',outputAssetIds:[]}},
                    ...project.graph.edges.filter(e => e.targetNodeId === selectedNode.id&&e.targetPortId!=='shots').map(e => ({type:'connectPorts' as const,edge:{...e,id:createId('edge'),targetNodeId:id}}))], '复制生成结果为手写分镜');
                  setSelectedNodeId(id);
                }}/> : selectedNode.capabilityId === 'video.style' ? <VideoStylePanel projectId={project.id} key={project.id+selectedNode.id} node={selectedNode} models={listedModels} bridge={providerBridge} disabled={layoutLocked}
                scenes={project.graph.nodes.filter(n=>n.capabilityId==='model.generate' && webModelingPlanSchema.safeParse(n.params.modelingPlan).success)}
                onApplyPalette={(id,profile)=>{
                  const target=project.graph.nodes.find(n=>n.id===id);
                  const parsed=webModelingPlanSchema.safeParse(target?.params.modelingPlan);
                  if(!target||!parsed.success)return;
                  const plan=parsed.data;
                  const [background,...colors]=matchScenePalette([plan.background??'#20232b',...plan.objects.map(o=>o.color)],profile.palette);
                  const styled={...plan,background,objects:plan.objects.map((o,i)=>({...o,color:colors[i]}))};
                  editCanvas([{type:'setNodeParams',nodeId:id,params:{...target.params,modelingPlan:JSON.parse(JSON.stringify(styled))}}],'应用视频参考配色');
                  setSelectedNodeId(id);
                }}
                onSave={profile=>saveStyleProfile(project.id,selectedNode.id,profile)}
                onCompose={request=>{setSelectedNodeId("");setChatOpen(true);setPrompt(request);}}/> : <div className="studio-composer-draft">{selectedNode.capabilityId === 'asset.import' && <div className="studio-import-details">{selectedNode.outputAssetIds.map(id => project.assetIndex[id]).filter((asset): asset is StudioAsset => Boolean(asset)).map(asset => <div key={asset.id}><strong>{asset.name}</strong><StudioAssetDetails asset={asset}/></div>)}</div>}{selectedNode.capabilityId === 'video.generate' && modelingPromptForVideo(project) && <button type="button" className="studio-composer-reference-link" onClick={() => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, prompt: modelingPromptForVideo(project) } }], "复用3D场景物体提示词")}>复用3D场景物体提示词</button>}<StudioNodePromptEditor node={selectedNode} disabled={historySwitchLocked}
                onCharacterChange={(field,value)=>editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params:{...selectedNode.params,[field]:value}}],'编辑角色设定')}
                onChange={value => editCanvas([
                { type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, prompt: value } }
              ], "编辑节点内容")} /></div>}
              controls={providerBridge?.recoverLibTVJob && pausedLibTV.includes(selectedNode) ? recoveryButton(selectedNode) : selectedNode.capabilityId==='script.write'?<button className="studio-primary-button" type="button" disabled={historySwitchLocked||!!pendingPatch}
                onClick={()=>{
                  setChatOpen(true);
                  void planScript(selectedNode.id,"").catch(error=>setExecutionError((error as Error).message));
                }} title="使用当前 Agent 模型分析剧本，可能计费">按剧本展开分镜子节点</button>:showNodeGeneration && <NodeGenerationControls libtvModel={providerBridge?.libtvModel} node={selectedNode} project={project} providers={providers} disabled={historySwitchLocked} onChange={params => editCanvas([{ type: 'setNodeParams', nodeId: selectedNode.id, params }], '设置节点常用参数')}/>}
              references={selectedNode.capabilityId === 'video.generate' && selectedNode.params.timedShot ? <small>分段时长由分镜表控制，剪辑时按表裁切。</small> : selectedNode.capabilityId === 'video.generate' ? <VideoFirstFrameReference key={`${project.id}:${selectedNode.id}`} project={project} node={selectedNode}
                  disabled={workflowBusy || historySwitchLocked || databaseBlocked || localAssetsBusy || Boolean(activeNodeJob) || Boolean(executionBusyNodeId)}
                  onUpload={uploadFirstFrame}
                  onChange={({ params, bindings }) => editCanvas([
                    { type: "setNodeInput", nodeId: selectedNode.id, portId: "image", bindings },
                    { type: "setNodeParams", nodeId: selectedNode.id, params }
                  ], "设置视频首帧图片")} /> : ['image.generate','image.edit','code.video'].includes(selectedNode.capabilityId) ? <ImageReferencePicker key={`${project.id}:${selectedNode.id}`} project={project} node={selectedNode}
                  disabled={workflowBusy || historySwitchLocked || databaseBlocked || localAssetsBusy || Boolean(activeNodeJob) || Boolean(executionBusyNodeId)}
                  onUpload={uploadImageReference}
                  onChange={({ params, bindings }) => editCanvas([
                    { type: "setNodeInput", nodeId: selectedNode.id, portId: selectedNode.capabilityId==="image.generate"?"reference":"image", bindings },
                    { type: "setNodeParams", nodeId: selectedNode.id, params }
                  ], "设置图片参考")} /> : undefined}
              model={showNodeGeneration && <NodeModelPicker key={selectedNode.id} node={selectedNode} models={models} providers={pickerProviders}
                disabled={workflowBusy || Boolean(activeNodeJob) || Boolean(executionBusyNodeId)}
                onConfigure={templateId => { setProviderTemplateId(templateId); setSettingsOpen(true); }}
                onBind={binding => editCanvas([{ type: "bindProvider", nodeId: selectedNode.id, binding }], "自动保存节点模型（不执行）")} />}
              execution={showNodeGeneration && (["brief.input", "image.generate", "video.generate", "code.video", "audio.tts", "audio.music"].includes(selectedNode.capabilityId) || executionModels.length > 0) ? <section className="studio-node-execution studio-composer-execution">
                <strong>节点执行</strong>
                {!executionModels.length ? (
                  <span>没有发现具备 {selectedNode.capabilityId} 的已验证模型</span>
                ) : null}
                <div>
                  {activeNodeJob?.nodeId === selectedNode.id ? (
                    <>
                      {activeNodeJob.job.status === "retrying" && <button className="studio-primary-button" disabled={Boolean(executionBusyNodeId) || workflowBusy} onClick={() => void resumeOriginalNodeJob()} type="button">批准继续原任务（可能产生费用）</button>}
                      <button className="studio-secondary-button" disabled={Boolean(executionBusyNodeId)} onClick={() => void cancelActiveNodeJob()} type="button"><X size={14} />取消任务</button>
                    </>
                  ) : (
                    <button
                      className="studio-primary-button studio-composer-run"
                      aria-label="生成" title={!providerBridge ? '执行服务未连接' : executionBusyNodeId === selectedNode.id ? '正在提交任务' : activeNodeJob ? '请先处理原任务' : !executionModels.some(option => executionModelKey(option) === executionModel) ? '请先选择可用模型' : workflowBusy ? '流程正在运行' : '确认生成当前节点，可能计费'}
                      disabled={
                        !providerBridge
                        || !executionModels.some(option => executionModelKey(option) === executionModel)
                        || executionBusyNodeId === selectedNode.id
                        || Boolean(activeNodeJob) || workflowBusy
                      }
                      onClick={() => void executeSelectedNode()}
                      type="button"
                    >
                      {executionBusyNodeId === selectedNode.id ? <LoaderCircle size={14} /> : <ArrowUp size={16} />}
                      <span>生成</span>
                    </button>
                  )}
                </div>
                {(!providerBridge || !executionModels.some(option => executionModelKey(option) === executionModel)) && <small className="studio-composer-execution-hint">{!providerBridge ? '执行服务未连接' : !executionModels.length ? '未发现可用模型' : '请先选择模型'}</small>}

              </section> : null}
              connections={<StudioNodeConnections project={project} node={selectedNode} disabled={historySwitchLocked} onSelect={nodeId=>{setSelectedNodeId(nodeId);setInspectorNavigation({nodeId,tab:'content'});}} onDisconnect={edgeId=>editCanvas([{type:"disconnectPorts",edgeId}],"断开节点连线")}
                onContinue={(portId,point)=>continueFromNode(selectedNode.id,portId,point)}
                onShowResults={()=>setInspectorNavigation({nodeId:selectedNode.id,tab:'results'})}/>}
              agent={renderNodeAssistant()}>
              {selectedNode.capabilityId === "image.generate" && selectedNode.params.creationGoal === "object-to-3d" && <section className="studio-node-execution" aria-label="建模任务进度"><strong>建模链路：参考图 → GLB</strong><p>{selectedNode.outputAssetIds.some(id => project.assetIndex[id]?.kind === "image") ? "已有参考图结果；请核对图片后进入图片转3D。此处不代表已有GLB。" : "当前仅建立参考图节点，尚未生成图片或GLB。请先在下方选择图片模型，再单独批准生成。"}</p><small>物体网格后端已移除，等待替代服务；图像或视频Key不能自动转为建模能力。</small></section>}
              {selectedNode.capabilityId === "video.generate" ? <section className="studio-node-execution" aria-label="视频参数">
                <ShotContinuationPanel key={`continuation:${project.id}:${selectedNode.id}`} project={project} node={selectedNode} models={listedModels} bridge={providerBridge}
                  disabled={workflowBusy || historySwitchLocked || databaseBlocked || Boolean(activeNodeJob) || Boolean(executionBusyNodeId) || Boolean(pendingPatch)}
                  onReview={proposal => { if (proposal.baseRevision !== latestProject.current.headRevision) { setPlannerError("项目版本已变化，请重新规划下一镜内容。"); return; }
                    setPendingPatch({ proposal: { ...proposal, summary: proposal.summary ?? "尾帧衔接下一镜内容", affectedNodeIds: proposal.affectedNodeIds ?? [], missingInputs: proposal.missingInputs ?? [] }, request: "根据本镜结束采样帧与原剧本优化已有下一镜内容，不改变工作流框架" }); setChatOpen(true); }}/>
                <ShotQualityAnalysisPanel key={`${project.id}:${selectedNode.id}`} projectId={project.id} node={selectedNode} videos={selectedNode.outputAssetIds.map(id => project.assetIndex[id]).filter((asset): asset is StudioAsset => Boolean(asset && asset.kind === "video" && asset.uri))}
                  models={listedModels} bridge={providerBridge} disabled={workflowBusy || historySwitchLocked || databaseBlocked || Boolean(activeNodeJob) || Boolean(executionBusyNodeId)}/>
                {(() => { const continuity = readShotContinuity(selectedNode); const previous = previousShotVideoNode(project, selectedNode); return <section className="studio-continuity-panel" aria-label="镜头连续性">
                  <strong>镜头连续性</strong>
                  <small>{continuity ? `镜头 ${continuity.sequence} · ${continuity.relation === "continuation" ? "接续上一镜" : continuity.relation === "match" ? "匹配剪辑" : "独立镜头"}` : "此节点尚未登记为连续镜头"}</small>
                  <div className="studio-continuity-actions">
                    <button type="button" className="studio-secondary-button" onClick={() => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { shotId: continuity?.shotId ?? selectedNode.id, sequence: continuity?.sequence ?? 1, relation: continuity?.relation ?? "opening", characterAssetIds: continuity?.characterAssetIds ?? [], sceneAssetIds: continuity?.sceneAssetIds ?? [] }) }], "登记镜头连续性")}>登记镜头</button>
                    <button type="button" className="studio-secondary-button" onClick={() => { const operations = buildShotContinuityRepairOperations(project); if (operations.length) editCanvas(operations, "修复全部镜头连续性"); }}>修复整条镜头链路</button>
                    {previous ? <button type="button" className="studio-secondary-button" onClick={() => { const previousShot = readShotContinuity(previous); const edge = { id: `continuity_${selectedNode.id}_${previous.id}`, sourceNodeId: previous.id, sourcePortId: "video", targetNodeId: selectedNode.id, targetPortId: "video" }; if (canConnectCanvasAgents(project, edge)) editCanvas([{ type: "connectPorts", edge }, { type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { prevShotId: previousShot?.shotId ?? previous.id, relation: "continuation", previousShotAssetId: previous.outputAssetIds[0], referenceVideoAssetId: previous.outputAssetIds[0] }) }, { type: "setNodeParams", nodeId: previous.id, params: continuityParams(previous, { nextShotId: continuity?.shotId ?? selectedNode.id }) }], "接续上一镜"); }}>接续上一镜</button> : null}
                  </div>
                  {continuity ? <><label>镜头编号<input aria-label="镜头编号" type="number" min={1} value={continuity.sequence} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { sequence: Number(event.target.value) }) }], "设置镜头编号")} /></label><label>关系<select aria-label="镜头关系" value={continuity.relation} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { relation: event.target.value as "opening" | "continuation" | "cut" | "match" }) }], "设置镜头关系")}><option value="opening">开场</option><option value="continuation">接续上一镜</option><option value="match">匹配剪辑</option><option value="cut">直接切换</option></select></label><label>连续性要求<textarea aria-label="连续性要求" defaultValue={continuity.continuityPrompt ?? ""} onBlur={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { continuityPrompt: event.target.value.trim() }) }], "设置连续性要求")} placeholder="动作、视线、光线和主体位置如何承接上一镜…" /></label><label>上一镜尾帧地址<input aria-label="上一镜尾帧地址" type="url" defaultValue={continuity.previousShotOutFrame ?? ""} placeholder="https://…/shot-01-out.jpg（可选）" onBlur={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { previousShotOutFrame: event.target.value.trim() }) }], "设置上一镜尾帧")} /></label><label>当前镜首帧地址<input aria-label="当前镜首帧地址" type="url" defaultValue={continuity.currentShotFirstFrame ?? ""} placeholder="https://…/shot-02-first.jpg（可选）" onBlur={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: continuityParams(selectedNode, { currentShotFirstFrame: event.target.value.trim() }) }], "设置当前镜首帧")} /></label></> : null}
                  {continuity?.prevShotId ? <small>上一镜：{continuity.prevShotId} · {previous ? "已找到视频节点" : "等待上一镜节点"}</small> : null}
                </section>; })()}
                {(() => {
                const manifest=providers.find(provider=>provider.id===selectedNode.providerBinding?.connectionId)?.manifestId;
                const model=selectedNode.providerBinding?.modelId ?? '';
                const adapter=shotVideoAdapter(manifest ?? '',model);
                const vidu=manifest==='vidu', kling=manifest==='kling', officialSeedance=manifest==='volcengine-seedance';
                const wan=manifest==='dashscope-wan27-i2v' || manifest==='dashscope-wan27-t2v';
                const jimeng=model==='jimeng_ti2v_v30_pro';
                const noReferences=wan || (adapter==='liblib-video' && !acceptsEndFrame(adapter,model)) || adapter==='kling-preview' || (vidu && model==='viduq3-pro');
                const seedance25=officialSeedance && /seedance[-_.]?2[-_.]?5/i.test(model);
                const endLabel=!selectedNode.params.timedShot && !selectedNode.params.storyboardInput && acceptsEndFrame(adapter,model) ? (adapter==='libtv-video'?'LibTV CLI':adapter==='liblib-video'?'LiblibAI':wan?'万相':vidu?'Vidu':kling?'可灵':'Seedance') : undefined;
                return <>
                <label>图片用途<select aria-label="视频图片用途" value={String(selectedNode.params.image_mode ?? "first_frame")} onChange={event => setVideoReferenceMode(event.target.value)}><option value="first_frame">首帧图片</option>{((!jimeng && !noReferences) || selectedNode.params.image_mode==="reference_image")&&<option disabled={jimeng || noReferences} value="reference_image">多图参考（需模型支持）</option>}</select></label>
                {adapter==='liblib-video' && <small>仅支持公网 HTTPS 图片。首帧可连接上游图片，使用本地图片时需配置公网签名地址。</small>}
                {((!vidu && !jimeng && !wan && manifest!=='studio-libtv-cli' && adapter!=='liblib-video' && adapter!=='kling-preview') || !!selectedNode.params.reference_video_url) && <label>{kling?'参考视频地址':'参考视频地址 / Ark 素材 ID'}<input key={`${selectedNode.id}:mp4`} aria-label="视频参考 MP4 地址" type="url" defaultValue={String(selectedNode.params.reference_video_url ?? "")} placeholder={kling?"https://…/reference.mp4":"https://…/reference.mp4 或 asset://…"} onBlur={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, reference_video_url: event.target.value.trim() } }], "设置 MP4 视频参考")} /></label>}
                {(endLabel || !!selectedNode.params.last_frame_url) &&
                  <label>{endLabel?'尾帧图片地址':'请清除不支持的尾帧'}
                    <input key={`${selectedNode.id}:last`} aria-label={endLabel?endLabel+' 尾帧图片地址':'清除不支持的尾帧'} type="url"
                      defaultValue={String(selectedNode.params.last_frame_url ?? "")} placeholder="https://…/last.png（可选）"
                      onBlur={event => {
                        const url=event.target.value.trim();
                        if(url!==(selectedNode.params.last_frame_url??''))editCanvas([{type:"setNodeParams",nodeId:selectedNode.id,
                          params:{...selectedNode.params,last_frame_url:url}}],url?'设置尾帧':'清除尾帧');
                      }}/>
                  </label>}
                {officialSeedance && <>
                  <label>参考音频地址<input key={`${selectedNode.id}:audio`} aria-label="Seedance 参考音频地址" type="url" defaultValue={String(selectedNode.params.reference_audio_url ?? "")} placeholder="https://…/voice.wav 或连接音频节点" onBlur={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, reference_audio_url: event.target.value.trim() } }], "设置 Seedance 参考音频")}/></label>
                  <label>任务类型<select aria-label="Seedance 任务类型" value={String(selectedNode.params.omni_reference_task_type ?? "auto")} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, omni_reference_task_type: event.target.value } }], "设置 Seedance 任务类型")}><option value="auto">自动判断</option><option value="reference">参考素材生成</option><option value="edit">编辑参考视频</option><option value="extend">延长参考视频</option></select></label>
                  <label><input type="checkbox" aria-label="Seedance 生成同步音频" checked={selectedNode.params.generate_audio !== false} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, generate_audio: event.target.checked } }], "设置 Seedance 同步音频")}/>生成同步音频</label>
                  <label><input type="checkbox" aria-label="Seedance 添加 AI 水印" checked={selectedNode.params.watermark === true} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, watermark: event.target.checked } }], "设置 Seedance 水印")}/>添加 AI 水印</label>
                  {seedance25 && <label>输出格式<select aria-label="Seedance 输出格式" value={String(selectedNode.params.output_format ?? "mp4")} onChange={event => editCanvas([{ type: "setNodeParams", nodeId: selectedNode.id, params: { ...selectedNode.params, output_format: event.target.value } }], "设置 Seedance 输出格式")}><option value="mp4">MP4 · 通用播放</option><option value="mov">MOV · 专业后期</option></select></label>}
                  <small>首尾帧、全模态参考是互斥输入模式；上传文件保存在本机。远程模型引用视频或音频时需要可访问的 HTTPS 地址或平台素材 ID。</small>
                </>}
                {vidu && ((selectedNode.providerBinding?.modelId==='viduq4-preview' && selectedNode.params.image_mode==='reference_image') || !!selectedNode.params.reference_audio_url) &&
                  <label>参考音频地址<input key={selectedNode.id+':vidu-audio'} aria-label="Vidu 参考音频地址" type="url" placeholder="https://…/voice.mp3"
                    defaultValue={String(selectedNode.params.reference_audio_url??'')}
                    onBlur={event=>editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params:{...selectedNode.params,reference_audio_url:event.target.value.trim()}}],'设置 Vidu 参考音频')}/></label>}
                {vidu ? <small>首尾帧模式需先选择首帧。Q4 Preview 图片参考支持最多 15 张图和 3 段 3–12 秒 MP3。生成链接 24 小时有效。</small> : jimeng ? <small>即梦视频 3.0 Pro 仅支持文字或一张 JPEG、PNG 首帧，限已开通账号。</small> : <small>建模节点 video 输出可连接本节点 video 输入。请确认公网地址确实对应该 MP4；本地 MP4 供远程模型使用时需提供可访问的链接。</small>}
                <small>参数范围以所选模型为准，不兼容参数会在提交前拦截。</small>
                </>; })()}
              </section> : null}
              {selectedNode.capabilityId === 'image.generate' && <ImageGenerationParams hideSize node={selectedNode} onChange={params=>editCanvas([{type:'setNodeParams',nodeId:selectedNode.id,params}],'设置图片参数')}/>}
            </StudioNodeInspector>
          ) : null}
        </section>

      </section>

      {chatOpen && <StudioPanelResize label="调整侧栏宽度" className="studio-sidebar-resize" orientation="vertical" reverse value={sidebarWidth} min={EDITOR_PANEL_LIMITS.sidebarWidth[0]} max={sidebarMax} onChange={value => changePanelSize("sidebarWidth", value)} />}
      <ChatScriptDropZone open={chatOpen} blocked={historySwitchLocked || !!pendingPatch || !chatHistory.ready}
        onFile={file=>void importAgentScript(file)} onError={setPlannerError}>
        <header className="studio-chat-header">
          <div>
            <span><Sparkles size={17} /></span>
            <div>
              <strong>{piEnabled ? agentName : "Pi Agent"}</strong>
              {piEnabled && !piStatus && <small>正在检查 Agent 配置</small>}
            </div>
          </div>
          <button type="button" aria-label="新对话" title={pendingPatch?"请先应用或拒绝待审阅方案":"新对话 · 保留画布和素材"}
            className="studio-icon-button" disabled={conversationLocked} onClick={()=>switchChat(createId("chat"))}><SquarePen size={16}/></button>
          <button type="button" aria-label="对话历史" title="对话历史" aria-expanded={chatHistoryOpen}
            className="studio-icon-button" onClick={()=>setChatHistoryOpen(open=>!open)}><History size={16}/></button>
          <button
            ref={chatSettingsButton}
            aria-label="模型与中转配置"
            aria-haspopup="dialog"
            aria-expanded={settingsOpen}
            className="studio-icon-button"
            onClick={() => { setProviderTemplateId(piEnabled?'routes':undefined); setSettingsOpen(true); }}
            title={piEnabled ? "模型与中转配置 · 智能路由" : "模型与中转配置"}
            type="button"
          >
            <Settings2 size={17} />
          </button>
          <button aria-label="关闭聊天面板" title="收起 Agent" className="studio-icon-button" onClick={() => { setChatOpen(false); agentToggle.current?.focus(); }} type="button"><PanelRightClose size={17} /></button>
        </header>

        <div ref={setChatPane} aria-label="Studio messages" className="studio-chat-messages">
          {chatHistory.enabled && <section aria-label="数据库聊天历史" className="studio-chat-history-status">
            <span role="status" className={chatHistory.ready && !chatHistory.error && !chatHistory.saving ? "chat-saved" : undefined}>{conversationId && !chatHistory.error && chatHistory.ready && messages.length===1 && messages[0].id==="studio_welcome" ? "新对话 · 共用当前画布和素材" : chatHistory.error ? "聊天记录保存或读取异常" : !chatHistory.ready ? "正在读取聊天记录…" : chatHistory.saving ? "正在保存聊天记录…" : "聊天记录已保存"}</span>
            {chatHistory.error && <div role="alert"><p>{chatHistory.error}</p><button type="button" onClick={chatHistory.retry}>重试聊天记录</button><button type="button" onClick={chatHistory.downloadBackup}>下载聊天备份</button></div>}
            {chatHistory.hasMore && chatHistory.ready && <button type="button" disabled={chatHistory.loadingOlder} onClick={() => void chatHistory.loadOlder()}>{chatHistory.loadingOlder ? "正在读取…" : "加载更早的聊天记录"}</button>}
          </section>}
          {messages.map(message => (
            <Fragment key={message.id}><article className={`studio-chat-message ${message.role}${message.id === "studio_welcome" ? " is-welcome" : ""}`} key={message.id}>
              <span>{message.role === "user" ? "你" : message.role === "assistant" ? "AI" : <Check size={13} />}</span>
              {message.id === "studio_welcome" && piEnabled && messages.length === 1 ? <div className="studio-welcome-copy">
                <strong>想从哪里开始？</strong>
                <p>描述你的想法，或选一条建议再补充细节。修改画布前会先请你确认。</p>
                <div className="studio-welcome-actions">{[
                  {icon: ScanLine, label: "检查画布", text: "查看节点，检查缺失的输入和未完成任务。"},
                  {icon: CodeXml, label: "代码动画", text: "用代码制作一段动画，按镜头生成可预览的 Canvas 源码。画面要求是"},
                  {icon: Clapperboard, label: "设计运镜", text: "按当前建模引擎设计一段连续运镜。主体、场景和镜头要求是"}
                ].map(({icon: Icon, label, text}) => <button type="button" key={label} disabled={planning || Boolean(prompt.trim())} onClick={() => {
                  setPrompt(text);
                  chatPane?.closest("aside")?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Studio prompt"]')?.focus();
                }}><Icon size={16} aria-hidden="true" />{label}<ArrowUpRight size={14} aria-hidden="true" /></button>)}</div>
              </div> : <p>{message.text}</p>}
            </article>
            {message.role==="user" && message.id===piAuditRequest.requestId && currentToolActivity}
            {message.role==="user" && /^(pi_request_|iteration_)/.test(message.id) && providerBridge?.loadToolHistory
              && !(piAuditRequest.projectId===project.id && message.id===piAuditRequest.requestId) &&
              <HistoricalToolActivity bridge={providerBridge} projectId={project.id} requestId={message.id}/>}
            </Fragment>
          ))}

          {planning ? (
            <article className="studio-chat-message assistant planning">
              <span><LoaderCircle size={14} /></span>
              <p>{analyzingScript ? analyzingScript+"…" : piEnabled ? `${agentName} 正在分析当前画布…` : "正在读取项目结构、可用能力和已验证模型..."}</p>
              {piEnabled && providerBridge?.cancelPiStudioAgent ? <button type="button" className="studio-secondary-button" onClick={() => void cancelPiRequest()}>停止</button> : null}
            </article>
          ) : null}

          {!messages.some(message=>message.id===piAuditRequest.requestId) && currentToolActivity}
          {providerBridge?.recoverLibTVJob && !workflowBusy && pausedLibTV.map(recoveryButton)}
          {missingLibTVBindings && !pendingPatch && !agentScriptUpload && !planning && <button type="button"
            className="studio-secondary-button" disabled={historySwitchLocked} title={missingLibTVBindings.summary}
            onClick={()=>reviewLibTVBindings(missingLibTVBindings,"按当前简报补齐 LibTV 模型绑定")}>
            审阅 LibTV 绑定 · {missingLibTVBindings.affectedNodeIds.length} 个节点
          </button>}
          {recoverMotion && !agentScriptUpload && !pendingPatch && !planning && <button type="button" className="studio-secondary-button"
            disabled={historySwitchLocked} onClick={()=>{
              void planWorkflowRequest("使用 LibTV 分析上次运镜",undefined,{source:recoverMotion.request,direction:"使用 LibTV，分析上次的剧本和连续运镜，重新规划分镜工作流。",title:"上次运镜"});
            }}>让模型重新分析上次运镜</button>}

          {!pendingPatch && !agentScriptUpload && !planning && workflowRun?.projectId===project.id &&
            project.graph.nodes.filter(node=>node.params.continuousBoardId&&workflowRun.plan.executeNodeIds.includes(node.id))
              .map(node=><ReferenceOrder project={project} video={node} key={node.id}/>)}
          {!pendingPatch&&!agentScriptUpload&&!planning&&portraitGroups.map(group=>
            <PortraitStage key={group} group={group} project={project} models={listedModels} disabled={historySwitchLocked}
              start={binding=>startPortraitStage(group,binding)} configure={()=>setSettingsOpen(true)}
              open={id=>{setSelectedNodeId(id);setInspectorNavigation({nodeId:id,tab:'content'});}}/>)}
          {pendingPatch ? (
            <section aria-label="Pending canvas proposal" className="studio-patch-review">
              <header>
                <div>
                  <Sparkles size={15} />
                  <strong>待应用方案</strong>
                </div>
                <span>{pendingPatch.proposal.operations.length} 项变更</span>
              </header>
              <p>{pendingPatch.proposal.summary}</p>
              <CastPanel cards={pendingPatch.reviewedActors??pendingCast} project={pendingPatch.reviewedActors?project:undefined}/>
              {deliveryPreview?.graph.nodes.filter(node=>node.params.continuousBoardId&&pendingPatch.proposal.affectedNodeIds.includes(node.id))
                .map(node=><ReferenceOrder key={node.id} project={deliveryPreview} video={node} expanded/>)}
              {pendingPatch.storyboardRows && <details className="studio-storyboard-preview">
                <summary>查看模型分镜与原文依据 · {pendingPatch.storyboardRows.length} 镜</summary>
                {pendingPatch.storyboardRows.map((row,index)=><article key={index}>
                  <strong>第 {index+1} 镜 · {row.duration} 秒 · {row.framing}</strong>
                  <CastFaces cards={pendingPatch.reviewedActors??pendingCast} sequence={index+1}/>
                  <p>镜头描述　{row.description}</p><p>运镜　{row.motion}</p>{row.action&&<p>动作与对白　{row.action}</p>}<p>分析　{row.analysis}</p>
                  <small>原文　{row.source}</small>
                </article>)}
              </details>}
              {pendingPatch.iteration&&<div>
                <strong>优化基线：{pendingPatch.iteration.base.title} · V{pendingPatch.iteration.base.version}</strong>
                <p>{pendingPatch.iteration.changes.join("；")}</p>
                <IterationDraftPreview pending={pendingPatch}/>
              </div>}
              <dl>
                <div><dt>影响节点</dt><dd>{pendingPatch.proposal.affectedNodeIds.length}</dd></div>
                {pendingPatch.storyboardRows ? <div><dt>模型分析</dt><dd>已完成</dd></div> :
                  <div><dt>模型调用</dt><dd>{pendingPatch.proposal.estimatedCallCount ?? "待执行时确认"}</dd></div>}
                <div><dt>预估成本</dt><dd>{pendingPatch.proposal.estimatedCostCents === undefined ? "未提供" : `¥${(pendingPatch.proposal.estimatedCostCents / 100).toFixed(2)}`}</dd></div>
              </dl>
              {pendingPatch.proposal.missingInputs.length ? (
                <p className="studio-patch-warning"><CircleAlert size={14} /> {pendingPatch.proposal.missingInputs.join("、")}</p>
              ) : null}
              <div>
                <button className="studio-secondary-button" onClick={rejectPlannerPatch} type="button">
                  <X size={15} />
                  拒绝
                </button>
                <button className="studio-primary-button" onClick={() => applyPlannerPatch()} type="button">
                  <Check size={15} />
                  {pendingPatch.editing?(pendingPatch.editing.exportMp4?"确认并导出 MP4":"应用并预览"):pendingPatch.iteration?"应用为新版本":pendingCast.some(n=>n.params.castScriptId)?"应用角色卡":"应用方案"}
                </button>
                {pendingPatch.modelingReviewRound ? <button className="studio-secondary-button" onClick={() => applyPlannerPatch(true)} type="button">
                  <Sparkles size={15} />
                  应用并截图复核下一轮
                </button> : null}
              </div>
            </section>
          ) : null}

          {frameRun.current && workflowRunId && <div role="status" className="scene-delivery-result">
            正在按顺序准备首帧 · {workflowRun?.completedNodeIds.length??0} / {frameRun.current.ids.length}，完成后自动建模。请保持页面打开。
            <button type="button" onClick={()=>void stopWorkflow()}>停止补图和建模</button>
          </div>}
          {!threePreview && !pendingPatch && !planning && !workflowBusy && !automation.busy && webScenes.length>0 &&
            <ThreeStoryboardDelivery key={project.id} scenes={webScenes} preferredId={selectedNodeId}
              disabled={historySwitchLocked||!chatHistory.ready||!!chatHistory.error||!!prompt.trim()}
              modelName={piEnabled&&chosenPiModel&&chatEngine!=='dsh'?agentName+' · '+chosenPiModel.name:undefined}
              preview={id=>frames.threePreview(project,id)} start={startWebScene}/>}
          {threePreview && !workflowBusy && <section className="scene-delivery"><ThreeFramePicker preview={threePreview} disabled={historySwitchLocked}/><p>发送后将试渲三帧，源码错误最多自动修复一次，可能计费。</p></section>}
          {automation.available && !workflowBusy && deliveryScenes.length>0 && !automation.busy && !planning && !pendingPatch?.iteration && !pendingPatch?.modelingReviewRound &&
            <SceneDelivery key={pendingPatch?.proposal.baseRevision??project.id+deliveryTarget+(currentBoardId??'')} scenes={deliveryScenes}
              frames={id=>deliveryPreview?frames.preview(deliveryPreview,id):{error:'请先核对并应用分镜方案。'}}
              preferredId={pendingPatch?undefined:deliveryTarget} pausedId={pausedScene?.id} revised={oldSceneFailure} apply={!!pendingPatch} authorize={authorizeScene}
              disabled={historySwitchLocked||!!authorized} brief={pendingPatch?.proposal.operations.find(op=>op.type==='setBrief')?.brief.prompt??project.brief.prompt}
              modelName={sceneRoute ? agentName+' · '+chosenPiModel?.name : undefined}/>}
          {automation.waitingForAgent && <div role="status" className="scene-delivery-result">
            <strong>等待当前 Agent 请求结束</strong>
            <span>空闲后将按本次授权启动，最多等待 5 分钟。可随时取消等待，不影响原请求。</span>
            <button type="button" onClick={()=>void automation.stop()}>取消等待</button>
          </div>}
          {!automation.waitingForAgent && automation.task?.kind==='blender' && !oldSceneFailure && <div className="scene-delivery-result" role="status">
            <strong>Blender · {automation.busy ? (automation.task.settling && automation.task.status!=='running'?'正在核验成片':automationPhase[automation.task.phase])
              : deliveryAsset ? '成片已回填画布' : automation.task.status==='cancelled'?'已停止':automation.task.status==='completed'?'任务已完成':'需要处理'}</strong>
            {automation.busy && <SceneActivity task={automation.task}/>}
            {automation.task.status==='needs_attention' && automation.task.lastRun?.diagnostic && <span>
              {automation.task.lastRun.diagnostic.exception}{automation.task.lastRun.diagnostic.line && ` · 第 ${automation.task.lastRun.diagnostic.line} 行`}，已保留场景源码
            </span>}
            {automation.task.error && <span>{taskFailureMessage(automation.task)}</span>}
            {deliveryAsset && <><video controls preload="metadata" src={deliveryAsset.uri}/><a download href={deliveryAsset.uri}>下载 MP4</a></>}
          </div>}
          {automation.error && <p role="alert" className="studio-inline-error">{nodeTaskError(automation.error)}</p>}
          {segmentAvailable && providerBridge?.libtvModel && !pendingPatch && !agentScriptUpload && !planning && !workflowBusy && (
            segmentReview===segmentKey ? <SegmentReview key={segmentKey} project={project} providers={providers}
              query={providerBridge.libtvModel} createId={createId} disabled={historySwitchLocked}
              submit={(submission,ids)=>{if(!historySwitchLocked && !pendingPatch && latestProject.current===project){
                setSegmentReview('');void submitWorkflow(submission,undefined,ids);
              }}}
              close={()=>setSegmentReview("")}/> :
              <button type="button" className="studio-secondary-button" disabled={historySwitchLocked} onClick={openSegmentReview}>核对分段生成用量</button>
          )}
          {plannerError ? <p className="studio-inline-error">{plannerError}</p> : null}
          {recoverFile && chatOpen && providerBridge && !planning && !pendingPatch &&
            <ScriptRecovery key={JSON.stringify([project.id,conversationId,recoverFile.name])}
              projectId={project.id} bridge={providerBridge} name={recoverFile.name} disabled={historySwitchLocked || !chatHistory.ready}
              load={file=>void importAgentScript(file,recoverFile.direction)}/>}
        </div>

        {projectPi?.projectId === project.id && <p className="studio-project-instance" title={projectPi.instanceId} data-pi-instance-id={projectPi.instanceId}>项目独立会话</p>}
        {piEnabled && piStatus && !piModels.length && <div className="chat-model-setup">
          <details>
            <summary><ChevronDown size={14} aria-hidden="true" />{piStatus.available ? "暂无可用模型" : "模型目录暂时不可用"}</summary>
            <div>
              <p>请配置模型供应商，或切换到已有模型的引擎。配置后可继续编辑当前草稿。</p>
              {piStatus.message && <p>{piStatus.message}</p>}
              <button type="button" onClick={()=>{catalogFailures.current=0;openCatalog();}}>重试读取目录</button>
            </div>
          </details>
          <button type="button" aria-haspopup="dialog" title="管理模型供应商" onClick={()=>{setProviderTemplateId(undefined);setSettingsOpen(true);}}>配置模型<ArrowUpRight size={14} aria-hidden="true" /></button>
        </div>}
        <ChatCommandMenu prompt={prompt} historyOpen={chatHistoryOpen} conversations={chatChoices}
          active={conversationId} disabled={conversationLocked} close={()=>setChatHistoryOpen(false)}
          run={command=>{if(command==="/switch"){setPrompt("/switch ");setChatHistoryOpen(true);}else void runChatCommand(command);}}/>
        <form aria-label="Studio planner composer" className="studio-chat-composer" onSubmit={submitPlannerRequest}>
          {piEnabled && providerBridge ? <PiApprovalsPanel project={project} bridge={providerBridge} projectId={project.id} revision={project.headRevision} active={planning} requestId={piAuditRequest.projectId === project.id ? piAuditRequest.requestId : ""} /> : null}
          <input
              ref={agentScriptInput}
              type="file"
              accept=".txt,.md,.markdown,text/plain,text/markdown"
              aria-label="上传剧本"
              hidden
              disabled={historySwitchLocked || !!pendingPatch || !chatHistory.ready}
              onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; void importAgentScript(file); }}
          />
          {agentScriptUpload && <div className="studio-agent-script-file">
            <span className="studio-agent-script-status" role="status" title={agentScriptUpload.name}>
              {staleFile ? "剧本已删除" : "已载入"} {agentScriptUpload.name} · {agentScriptUpload.characters.toLocaleString()+" 字"}
            </span>
            <button type="button" aria-label="移除剧本引用" title="保留画布上的剧本节点" onClick={()=>{
              if(prompt===agentScriptUpload.suggestion)setPrompt("");
              setAgentScriptUpload(undefined);
            }}><X size={14}/></button>
          </div>}
          {iterationBase&&<div className="modeling-base-chip"><strong>{iterationBase.title} · 基于 V{iterationBase.version}</strong>
            <button type="button" disabled={planning} onClick={()=>setIterationBase(undefined)}>取消版本优化</button></div>}
          <textarea
            aria-label="Studio prompt"
            maxLength={iterationBase?19000:20000}
            onChange={event => {setPrompt(event.target.value);setChatHistoryOpen(false);}}
            onKeyDown={event => {
              if (event.key==="Escape") {setChatHistoryOpen(false);if(prompt.startsWith("/"))setPrompt("");return;}
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.form?.requestSubmit();
              }
            }}
            placeholder={iterationBase?"说明这版哪里不理想，以及希望保留或调整什么…":"描述创意，或输入 / 查看命令…"}
            rows={1}
            value={prompt}
          />
          <div className="studio-composer-tools">
            <button
              type="button"
              className="studio-agent-script-upload"
              disabled={historySwitchLocked || !!pendingPatch || !chatHistory.ready}
              onClick={() => agentScriptInput.current?.click()}
              aria-label="上传剧本文档" title="点击上传，或将 Markdown、TXT 文件拖到对话框任意位置"
            >
              <Paperclip size={15} aria-hidden="true" />附加剧本
            </button>
            <ModelingEnginePicker compact state={engineSelection} disabled={planning || workflowBusy}/>
            {piEnabled && <small className="studio-cost-note" title="文本对话可能计费，不会自动生成素材">对话可能计费</small>}
          </div>
          <footer>
            {piEnabled ? <div className="studio-pi-controls"><label className="studio-pi-thinking-control"><span>引擎</span><select aria-label="Agent 引擎" value={chatEngine} disabled={automation.busy || planning || Boolean(modelingReview?.active || modelingReview?.requestId)} onChange={event => {
              changeAgentEngine(event.target.value);
            }}><option value="pi">Pi</option><option value="codex">Codex</option><option value="dsh">DSH</option></select></label><PiModelPicker deepSeekConnection={deepSeekConnection} engine={chatEngine} onOpen={openCatalog} onManage={()=>setSettingsOpen(true)} models={pickerModels} value={piChoice} onChange={setPiChoice} disabled={automation.busy || planning || Boolean(modelingReview?.active || modelingReview?.requestId)} /><label className="studio-pi-thinking-control" title="仅影响后续 Agent 对话，不改变素材模型参数"><span>思考</span><select aria-label="思考级别" value={effectiveThinkingLevel} disabled={automation.busy || planning} onChange={event => changeThinkingLevel(event.target.value as PiThinkingLevel)}><option value="off">关闭</option>{chatEngine !== "dsh" && <option value="minimal">极简</option>}<option value="low">低</option>{chatEngine !== "dsh" && <option value="medium">中</option>}<option value="high">高</option>{chatEngine !== "dsh" && <option value="xhigh">很高</option>}<option value="max">最大</option><option value="auto">自动</option></select></label></div> : <span>{models.length ? `${models.length} 个模型可用` : "等待配置模型"}</span>}
            <button aria-label={piEnabled ? `发送给 ${agentName}` : "生成画布方案"} disabled={automation.busy || planning || workflowBusy || localAssetsBusy || !chatHistory.ready || Boolean(chatHistory.error) || !prompt.trim()} title={piEnabled ? `发送给 ${agentName}` : "生成画布方案"} type="submit">
              <ArrowUp size={18} />
            </button>
          </footer>
          {piEnabled && piStatus?.partialCatalog && piModels.length>0 && chatEngine!=="dsh" &&
            (!chosenPiModel || chosenPiModel.provider===piStatus.partialCatalog.provider) &&
            <small className="studio-pi-hint" role="status">{piStatus.partialCatalog.state==="loading"?"正在后台刷新 GPT 目录。":"GPT 远端目录暂不可用，已保留本机配置。"}
              <button type="button" onClick={()=>{catalogFailures.current=0;openCatalog();}}>重试读取目录</button>
            </small>}
        </form>
      </ChatScriptDropZone>

      {autonomousNodeId && !legacyTaskHistory ? <NodeAgentTaskDialog project={project} nodeId={autonomousNodeId} controller={{...automation,startSceneAuto:async(id,model,valid)=>{
          const preview=frames.preview(project,id);
          if(!preview.needed&&!preview.error)return automation.startSceneAuto(id,model,valid);
          if(historySwitchLocked||pendingPatch||!valid?.())return;
          if(preview.order && JSON.stringify(model)===JSON.stringify(sceneRoute)){
            setAutonomousNodeId('');setChatOpen(true);setPlannerError('');
            startFramePass({nodeId:id,route:model,order:preview.order});
          }else{
            setAutonomousNodeId('');setChatOpen(true);setPlannerError(preview.error||'请选择首帧图片模型和支持看图的 Agent。');
          }
        }}}
        model={chosenPiModel && chatEngine !== 'dsh' ? { engine: chatEngine, model: { provider: chosenPiModel.provider, id: chosenPiModel.id }, thinkingLevel: effectiveThinkingLevel } : undefined}
        disabled={workflowBusy || Boolean(activeNodeJob) || planning || fullSceneBusy || databaseBlocked || Boolean(pendingPatch)}
        onClose={() => setAutonomousNodeId('')} onSelect={setAutonomousNodeId} onHistory={() => setLegacyTaskHistory(true)}
        modelControls={<fieldset disabled={automation.busy||workflowBusy}><legend>显式选择 Agent 路由</legend><SceneFramePicker preview={frames.preview(project,autonomousNodeId)} disabled={historySwitchLocked}/>
          <label>任务引擎<select aria-label="任务引擎" value={chatEngine === 'dsh' ? '' : chatEngine} onChange={event => changeAgentEngine(event.target.value)}><option value="" disabled>选择 Pi/Codex</option><option value="pi">Pi</option><option value="codex">Codex</option></select></label>
          <PiModelPicker deepSeekConnection={deepSeekConnection} engine={chatEngine} onOpen={openCatalog} onManage={() => setSettingsOpen(true)} models={pickerModels} value={piChoice} onChange={setPiChoice} disabled={automation.busy || chatEngine === 'dsh'}/>
          <label>任务思考级别<select aria-label="任务思考级别" value={effectiveThinkingLevel} onChange={event => changeThinkingLevel(event.target.value as PiThinkingLevel)}>{['off','minimal','low','medium','high','xhigh','max','auto'].map(level => <option key={level} value={level}>{level}</option>)}</select></label>
        </fieldset>}/> : null}
      {autonomousNodeId && legacyTaskHistory ? <AutonomousNodeDialog historicalOnly project={project} nodeId={autonomousNodeId} models={models} bridge={providerBridge} onClose={() => setAutonomousNodeId("")}
        onApply={(run, jobId) => {
          const job = run.jobs.find(item => item.id === jobId); const input = run.generationInputs.find(item => item.jobId === jobId);
          if (!job || !input || run.projectId !== project.id || run.revisionId !== project.headRevision) { setExecutionError("画布版本已变化，请保留原结果并人工核对。"); return; }
          setProject(current => {
            if (current.headRevision !== run.revisionId) return current;
            const next = structuredClone(current); const node = next.graph.nodes.find(item => item.id === run.nodeId);
            if (!node) return current;
            node.params = { ...node.params, prompt: input.prompt };
            node.providerBinding = { connectionId: job.connectionId, modelId: input.modelId, operationId: job.operationId };
            const applied = applyJobToProject(next, node.id, job); applied.headRevision = revisionId(); return applied;
          }); setAutonomousNodeId("");
        }} /> : null}
      <ProviderConfigDialog onCatalogChanged={refreshProviderCatalog} layout={providerLayout} discoverCatalog={discoverCatalog} onAgentChanged={refreshPiStatus} storageBridge={providerBridge}
        routes={{deepSeekConnection,engine:chatEngine,choice:piChoice,choices:piSelection.choices,disabled:planning||workflowBusy,
          refresh:piEnabled?refreshPiStatus:undefined,available:piStatus?.available,select:(engine,key)=>{
          changeAgentEngine(engine); setPiSelection(current=>selectEngineModel(current,engine,key,piStatus));
        }}}
        initialTemplateId={providerTemplateId}
        bridgeAvailable={Boolean(providerBridge)}
        busy={providerBusy}
        error={providerError}
        models={savedModels}
        piModels={piStatus?.models}
        piConfigured={Boolean(piStatus?.configured)}
        piThinkingLevel={piThinkingLevel}
        onAddCredential={input => mutateCredential("add", input)}
        onClose={() => {
          if(!planning)void refreshPiStatus();
          setSettingsOpen(false);
          if(providerTemplateId==='routes')chatSettingsButton.current?.focus({preventScroll:true});
          setProviderTemplateId(undefined);
        }}
        onDelete={deleteProvider}
        onDeleteCredential={input => mutateCredential("delete", input)}
        onDiscover={discoverModels}
        onSave={saveProvider}
        onSetCapabilityStatus={setCapabilityStatus}
        onSetCredentialEnabled={input => mutateCredential("toggle", input)}
        open={settingsOpen}
        providers={savedProviders}
      />
    </main>
    </CanvasImageAnchors>
  );
}
