import { createBlenderProductionService } from './canvas/scene/blenderProductionService';
import { createBlenderProductionBridge } from './canvas/scene/blenderProductionBridge';
export { handleBlenderProductionArtifact } from './canvas/scene/blenderProductionBridge';
import {isVideoQuery,publicVideoState} from './originalVideoCheck';
import {publicProbe, validProbeId} from './providerProbe';
import {createVideoTailPreview} from './media/videoTailPreview';
import {ShotTailError} from './media/shotTail';
import {createLibTVClient,withLibTV,invokeFile} from './libtv/client';
import {mkdir} from 'node:fs/promises';
import {createLibTVInstaller,localLibTVInstallRequest} from './libtv/install';
import {createLibTVGenerator,createLibTVRecovery,inspectLibTVJob} from './libtv/generate';
import {LibTVError} from '@jarvis/runtime/videoStudio/browser';
import {createThreeSmokeTest} from './canvas/scene/threeSmoke';
import {acceptsShotFrame} from '@jarvis/runtime/videoStudio/browser';
import {LiblibInputError,ViduInputError, KlingInputError, JimengInputError} from '@jarvis/runtime/videoStudio/providerHub';
import {unsupportedFrameInput} from '@jarvis/runtime/videoStudio/jobs';
import {createProviderLayoutStore} from './providerLayoutStore';
import {createModelVisibilityStore} from './modelVisibilityStore';
import {createMotionRenderService} from './canvas/motion/service';
import {withProjectDeletion, ProjectDeletionError} from './projects/projectDeletion';
import {createCopilotAccount} from './agent/pi/copilotAccount';
import {cacheVideoOutput} from './media/playbackStore';
export {storeBrowserPlayback} from './media/playbackStore';
export { serveStudioLocalMedia } from "./media/studioLocalMedia";
export { createReferenceMediaGateway } from "./media/referenceMediaGateway";
import { getScriptPlanningProgress } from "./scriptPlanningProgress";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { createJsonVideoStudioProviderStore, createVideoStudioService } from "./videoStudioService";
import { createFileSecretStore, createWindowsSecretStore, ensureFileSecretKey } from "./videoStudioSecrets";
import {verifyProjectImageFiles} from './media/verifyProjectImages';
import { createJsonVideoStudioJobStore, createVideoStudioExecutionService } from "./videoStudioExecutionService";
import { isWorkflowQueueCommand, publicWorkflowPerformance, workflowPerformanceInput, type VideoStudioBridge } from "./videoStudioBridge";
import type { CanvasWorkflowEvent } from "@jarvis/runtime/videoStudio/browser";
import { createJsonCanvasWorkflowStore } from "./canvas/workflow/canvasWorkflowStore";
import { createProjectDatabase, ProjectDatabaseError } from "./projectDatabase";
import { withStudioNodeHistoryJobs } from "./canvas/history/studioNodeHistoryJobs";
import { createStudioChatReader } from "./agent/pi/chatHistoryImport";
import { createPiStudioTools } from "./agent/pi/tools";
import { getPiWorkspaceStatus } from "./agent/tools/workspaceTools";
import { readConfiguredGpt } from "./agent/pi/configuredGpt";
import { createLocalCodexLoginProbe } from "./agent/pi/localCodexLogin";
import { createSubscriptionAccounts } from "./agent/pi/subscriptionAccounts";
import { PiStudioAgentError } from "./agent/pi/agentService";
import { createStudioAgentService } from "./agent/agentService";
import { ShotContinuationError } from "./shotContinuation";
import { createMediaStorageService, MediaStorageError } from './media/mediaStorageService';
import {createAssetAgentService}from './canvas/scene/assetAgentService';
import { createBlenderSceneRenderService } from './blenderSceneRenderService';
import { createFullSceneService } from './canvas/scene/fullSceneService';
import { createFullSceneAutomation } from './canvas/scene/fullSceneAutomation';
import {createHdriAssetService}from './canvas/scene/hdriAssetService';
import {createModelAssetService}from './canvas/scene/modelAssetService';
import { createCreativeTaskAdapter, recordCreativeReview, type CreativeTask } from './canvas/execution/creativeTaskAdapter';
import { createNodeAgentTaskRuntime } from './canvas/execution/nodeAgentTaskRuntime';
import { createNodeAutomationAdapter } from './canvas/execution/nodeAutomationAdapter';
import { loadNodeTaskProjectLibrary } from './canvas/execution/nodeTaskProjectLibrary';
import type { NodeAutomationTask } from './canvas/execution/nodeAutomationTypes';
import { createSceneReviewEvidenceStore } from './canvas/scene/sceneReviewEvidence';
import { createBlenderGatewayClient } from './canvas/scene/blenderGatewayClient';
import { createBlenderGatewayService } from './canvas/scene/blenderGatewayService';

/** Explicit host configuration only; absent/invalid deployment stays unavailable. */
function gatewayConfig() {
  const fields = ['ENDPOINT', 'GATEWAY_ID', 'HOST_ID', 'DSH_SESSION_ID', 'AGENT_ID', 'SESSION_ID', 'INSTANCE_ID'].map(key => process.env[`JARVIS_BLENDER_GATEWAY_${key}`]?.trim());
  if (!fields.every(Boolean)) return undefined;
  const [endpoint, gatewayId, hostId, dshSessionId, agentId, sessionId, instanceId] = fields as string[];
  return { endpoint, gatewayId, hostId, dshSessionId, agentId, sessionId, instanceId };
}

export function createPreviewStudioBridge(directory: string, onWorkflowChanged?: (event: CanvasWorkflowEvent) => void, initializedProjects?: ReturnType<typeof createProjectDatabase>, isolatedTest?: {requestLimit:3; getGptConnections?:(selected?:string)=>Promise<import('./videoStudioService').StudioGptConnection[]>}): VideoStudioBridge {
  // Containers use an explicit external master key; Windows continues to use DPAPI.
  const secretKeyFile = process.env.JARVIS_SECRET_KEY_FILE?.trim() || path.join(directory, "secret.key");
  if (process.platform !== "win32" && !process.env.JARVIS_SECRET_KEY_FILE) ensureFileSecretKey(secretKeyFile);
  const secrets = process.platform === "win32"
    ? createWindowsSecretStore(path.join(directory, "credentials.dpapi.json"))
    : createFileSecretStore(path.join(directory, "credentials.encrypted.json"), secretKeyFile);
  const modelVisibility=createModelVisibilityStore(directory);
  const providerLayout=createProviderLayoutStore(directory);
  const providerStore = createJsonVideoStudioProviderStore(path.join(directory, "providers.json"));
  const libtv=createLibTVClient(directory);
  const libtvInstaller=createLibTVInstaller(directory,{
    probe:(file,cwd)=>invokeFile(file,['--version'],cwd,true),
    installed:async()=>{
      await mkdir(libtv.root,{recursive:true,mode:0o700});
      try{return /\d+\.\d+\.\d+/.test(await libtv.call(['--version'],libtv.root));}catch{return false;}
    },
    recheck:async()=>{await libtv.state('refresh');}
  });
  const {service,executionStore}=withLibTV(libtv,createVideoStudioService({ secrets, providerStore, fetchImpl: fetch }),providerStore);
  const mediaStorage = createMediaStorageService({ directory: path.join(directory, 'media-storage'), publicBaseUrl: process.env.JARVIS_PUBLIC_MEDIA_BASE_URL });
  const freeHdris=createHdriAssetService(path.join(directory,'hdri-assets'));
  const freeModels=createModelAssetService(path.join(directory,'model-assets'));
  const freeAssets=createAssetAgentService(path.join(directory,'free-assets'));
  const assetProject=async(id:string)=>{if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id)||!await projects.get(id))throw Error('素材项目不存在');};
  const blenderScene = createBlenderSceneRenderService(path.join(directory, "outputs"));
  const sceneReviews = createSceneReviewEvidenceStore(path.join(directory, 'scene-reviews'));
  const projects = initializedProjects ?? createProjectDatabase(path.join(directory, "projects.sqlite"));
  const desktopRoot = process.env.JARVIS_DESKTOP_ROOT ?? path.dirname(directory);
  const testThree=createThreeSmokeTest(desktopRoot);
  const motionRenders=createMotionRenderService({testThree,directory:path.join(directory,'outputs'),script:path.join(process.env.JARVIS_DESKTOP_ROOT??path.dirname(directory),'scripts/motion-render-worker.mjs'),getProject:id=>projects.get(id),saveProject:input=>projects.save(input)});
  const fullScenes: ReturnType<typeof createFullSceneService> = createFullSceneService({
    directory: path.join(directory, 'outputs'), timeoutMs: 10 * 60 * 1000, getProject: async id => (await projects.get(id))?.project,
    cancelReview: requestId => pi.cancel(requestId)
  });
  const limit=process.env.JARVIS_STUDIO_CONNECTION_CONCURRENCY?.trim();
  const execution = createVideoStudioExecutionService({ secrets, providerStore:executionStore, fetchImpl: fetch,
    recoverLibTV:createLibTVRecovery(libtv,path.join(directory,'outputs')),
    libtv:createLibTVGenerator(libtv,path.join(directory,'outputs')),
    maxPerConnection:limit && /^[1-4]$/.test(limit) ? Number(limit) : undefined,
    canReadWorkflowPerformance: id => projects.hasActiveProject(id),
    workflowConnectionIds: id => projects.workflowConnectionIds(id),
    cacheVideo: (projectId, uri) => cacheVideoOutput(path.join(directory,'outputs'),projectId,uri),
    codexImage: input=>pi.generateImage(input),
    prepareVideoReferences: async (variables, adapter) => mediaStorage.prepareVideoInputs(await mediaStorage.prepareImageInputs(variables, acceptsShotFrame(adapter))),
    prepareLiblibImages:process.env.JARVIS_PUBLIC_MEDIA_BASE_URL?.trim()
      ? variables=>mediaStorage.prepareImageInputs(variables,'liblib-url'):undefined,
    prepareJimengImages: variables => mediaStorage.prepareImageInputs(variables, 'url-only'),
    prepareCodeVideoInputs: variables => mediaStorage.prepareImageInputs(variables, true),
    jobs: withStudioNodeHistoryJobs(createJsonVideoStudioJobStore(path.join(directory, "jobs")), projects), workflows: createJsonCanvasWorkflowStore(path.join(directory, "workflows.json")), outputDirectory: path.join(directory, "outputs"), pollIntervalMs: 10_000 });
  if (onWorkflowChanged) execution.subscribeWorkflow(onWorkflowChanged);
  const gateway = createBlenderGatewayService({ client: createBlenderGatewayClient(gatewayConfig()), evidence: sceneReviews, analyze: (input, signal) => execution.analyzeShot(input, signal) });
  const loadChat = createStudioChatReader(projects, path.join(directory, "pi-agent"));
  const configuredWorkspace = process.env.JARVIS_PI_WORKSPACE_ROOT;
  const workspaceRoot = configuredWorkspace === undefined
    ? path.resolve(directory, "../../..")
    : configuredWorkspace.trim() ? path.resolve(configuredWorkspace) : undefined;
  const getVideoTail=createVideoTailPreview(path.join(directory,'outputs'),async id=>(await projects.get(id))?.project);
  const tools = createPiStudioTools({ getVideoTail, editingOutputs:path.join(directory,"outputs"), projects, libtv, providers: service, execution, workspaceRoot, workspaceExcludedRoots: [path.resolve(directory)], runtimeModels: async (): Promise<import("./agent/pi/agentService").PiStudioModel[]> => pi.runtimeModels(), blenderGatewayStatus: () => gateway.status(), modelingCapabilities: () => blenderScene.capabilities(), fullSceneCapabilities: () => fullScenes.capabilities() });
  const localCodexLogin = createLocalCodexLoginProbe();
  const copilot = createCopilotAccount(secrets);
  const subscriptions = createSubscriptionAccounts(path.join(directory, "pi-agent", "chatgpt-account"));
  const pi = createStudioAgentService({ testThree, tools, persistSessions: true, directory: path.join(directory, "pi-agent"), workerPath: path.join(desktopRoot, "dist/agents/pi/worker.mjs"), getModels: async () => (await Promise.all((await service.listProviderConnections()).map(provider => service.listModels(provider.id)))).flat(), getSubscriptions: isolatedTest?async()=>[]:subscriptions.routes, getGptConnections: isolatedTest?.getGptConnections ?? (async selected => {
    const [connections,configured,copilotConnection]=await Promise.all([service.getGptAgentConnections(selected),readConfiguredGpt(directory,desktopRoot,selected),copilot.connection(selected).catch(()=>undefined)]);
    return [...connections, ...(configured ? [configured] : []), ...(copilotConnection?.models.length ? [copilotConnection] : [])];
  }), getDshConnection: isolatedTest?async()=>undefined:() => service.getDeepSeekConnection() });
  const taskOptions = {
    ...(isolatedTest?{requestLimit:isolatedTest.requestLimit}:{}),directory: path.join(directory, 'outputs'), getProject: (id: string) => projects.get(id), saveProject: projects.save,
    isAgentBusy: () => pi.isBusyForTask() || fullScenes.isBusy() || production.isBusy(),
    assertProjectIdle: (id: string) => execution.assertProjectDeletable(id),
    runAgent: (input: import('./agent/pi/agentService').PiStudioAgentInput, scoped: import('./canvas/execution/nodeAgentTaskTypes').NodeAgentScopedExecution) => pi.ask(input, scoped),
    cancelAsk: (id: string) => pi.cancel(id)
  };
  const nodeTasks = createNodeAgentTaskRuntime(taskOptions);
  const sceneAutomation = createFullSceneAutomation({ ...taskOptions, scenes: fullScenes, sharedRuntime: nodeTasks });
  nodeTasks.register(createNodeAutomationAdapter({ execution, outputDirectory: taskOptions.directory }));
  let modelingRenders = 0;
  const productionService=createBlenderProductionService({directory:path.join(directory,'outputs','production')});
  nodeTasks.register(createCreativeTaskAdapter({production:productionService,hdris:freeHdris,models:freeModels,assets:freeAssets,previous:async(id,projectId,nodeId)=>{
    const task=await nodeTasks.get({projectId,nodeId,taskId:id});return task?.kind==='creative'?task as CreativeTask:undefined;
  }}));
  const production = createBlenderProductionBridge({
    directory: path.join(directory, 'outputs', 'production'),
    service: productionService,
    getProject: id => projects.get(id),
    assertIdle: async id => {
      if (pi.isBusyForTask() || fullScenes.isBusy() || nodeTasks.isBusy() || motionRenders.isBusy() || modelingRenders) throw Error('BLENDER_PRODUCTION_BUSY');
      await execution.assertProjectDeletable(id);
    },
  });
  const withoutActiveTask = <T>(action: () => T): T => { if (nodeTasks.isBusy() || production.isBusy()) throw Error('NODE_AGENT_TASK_BUSY'); return action(); };
  const bridge: VideoStudioBridge = {
    ...production.api,
    searchFreeAssets:async i=>{await assetProject(i.projectId);return freeAssets.search(i)},
    downloadFreeAsset:async i=>{await assetProject(i.projectId);return freeAssets.start(i)},
    getFreeAsset:async i=>{await assetProject(i.projectId);return freeAssets.get(i)},
    cancelFreeAsset:async i=>{await assetProject(i.projectId);return freeAssets.cancel(i)},
    reviewCreativeTask: input=>withoutActiveTask(()=>recordCreativeReview(input,{verifyPreview:productionService.verifyPreview,getTask:i=>nodeTasks.get(i),getProject:projects.get,saveProject:projects.save})),
    startCreativeTask: input=>withoutActiveTask(async()=>await nodeTasks.start('creative',input) as CreativeTask),
    getCreativeTask: async input=>{const task=await nodeTasks.get(input);return task?.kind==='creative'?task as CreativeTask:undefined;},
    cancelCreativeTask: async input=>{const current=await nodeTasks.get(input);if(current?.kind!=='creative')throw Error('NODE_AGENT_TASK_INVALID_TARGET');return await nodeTasks.cancel(input) as CreativeTask;},
    startCodeMotionRender: input => withoutActiveTask(() => motionRenders.start(input)),
    getCodeMotionRender: input => motionRenders.get(input),
    cancelCodeMotionRender: input => motionRenders.cancel(input),
    startNodeAgentTask: input => withoutActiveTask(async () => await nodeTasks.start('node', input) as NodeAutomationTask),
    getNodeAgentTask: async input => await nodeTasks.get(input) as NodeAutomationTask | undefined,
    cancelNodeAgentTask: async input => await nodeTasks.cancel(input) as NodeAutomationTask | undefined,
    getSceneStartState: async () => nodeTasks.isBusy() || production.isBusy() ? 'task' : fullScenes.isBusy() ? 'render'
      : pi.isBusyForTask() ? 'agent' : 'ready',
    startFullSceneAutomation:input=>withoutActiveTask(()=>sceneAutomation.start(input)),
    getFullSceneAutomation:input=>sceneAutomation.get(input),
    cancelFullSceneAutomation:async input=>{const task=await sceneAutomation.cancel(input);if(!task)throw Error('FULL_SCENE_AUTOMATION_NOT_FOUND');return task;},
    verifyProjectImages:async input=>{
      if(!input||typeof input.projectId!=='string'||!Array.isArray(input.assetIds)||input.assetIds.some(id=>typeof id!=='string'))throw Error('无效的图片核对参数。');
      const record=await projects.get(input.projectId);if(!record)throw Error('项目不存在。');
      return verifyProjectImageFiles(record.project,input.assetIds,path.join(directory,'outputs'));
    },
    getMediaStorageStatus: () => mediaStorage.getStatus(), uploadReferenceVideo: input => mediaStorage.upload(input), uploadReferenceImage: input => mediaStorage.uploadImage(input),
    getModelingEngineCapabilities: async input => ({ ...await blenderScene.capabilities(input?.refresh===true), threeFrameExport: true }),
    renderModelingScene: input => withoutActiveTask(async () => {
      modelingRenders++;
      try { return await blenderScene.render(input); } finally { modelingRenders--; }
    }),
    startFullScene: input => { if (pi.isBusyForTask()||nodeTasks.isBusy()||production.isBusy()) throw Error('FULL_SCENE_BUSY'); return fullScenes.start(input); },
    getFullScene: input => fullScenes.get(input),
    cancelFullScene: input => {if(nodeTasks.isBusy())throw Error('FULL_SCENE_BUSY');return fullScenes.cancel(input);},
    reviewFullScene: input => { if (pi.isBusyForTask()||nodeTasks.isBusy()||production.isBusy()) throw Error('FULL_SCENE_BUSY'); return fullScenes.review(input, request => pi.ask(request)); },
    getScriptPlanningProgress: async input=>{const stored=await projects.get(input.projectId);if(!stored)throw Error('项目不可用');return getScriptPlanningProgress(stored.project,input.nodeId,projects)},
    getPiSystemTools: async () => pi.tools(),
    getPiWorkspaceStatus: () => getPiWorkspaceStatus(workspaceRoot, true),
    loadToolHistory:projects.loadToolHistory,
    getCodexReconnect: async requestId=>pi.reconnectStatus(requestId),
    getPiToolAudit: async requestId => pi.toolAudit(requestId),
    getPiToolApprovals: async projectId => tools.approvals.list(projectId),
    resolvePiToolApproval: async input => { tools.approvals.resolve(input); },
    getLocalCodexLogin:localCodexLogin,
    prepareLocalCodexLink:async()=>{if(await localCodexLogin()!=="chatgpt")throw Error("Codex 未使用 ChatGPT 登录");return subscriptions.prepareLocal();},
    linkLocalCodexAccount:async ticket=>{if(await localCodexLogin()!=="chatgpt")throw Error("本机登录已变化");return subscriptions.linkLocal(ticket);},
    libtvInstall:async action=>libtvInstaller.action(action),
    libtvAccount:action=>{
      if(!['status','login','refresh'].includes(action))throw new LibTVError('未知的 LibTV CLI 操作。');
      return libtv.state(action);
    },
    libtvModel:input=>libtv.spec(input.connectionId,input.modelId),
    copilotAccount: action=>{if(action==="status" || action==="start" || action==="cancel" || action==="disconnect")return Promise.resolve(copilot[action]());throw Error("未知账号操作");},
    listChatGptAccounts: subscriptions.list, addChatGptAccount: subscriptions.add,
    updateChatGptAccount: subscriptions.update, removeChatGptAccount: subscriptions.remove,
    getChatGptAccount: id=>subscriptions.action("status",id), startChatGptLogin: id=>subscriptions.action("start",id),
    cancelChatGptLogin:id=>subscriptions.action("cancel",id), disconnectChatGptAccount:id=>subscriptions.action("disconnect",id),
    getPiStudioAgentStatus: () => pi.status(),
    askPiStudioAgent: input => {
      if (fullScenes.isBusy()||nodeTasks.isBusy()||production.isBusy()) throw Error('FULL_SCENE_BUSY');
      return input?.visualReview === true ? sceneReviews.review(input, () => pi.ask(input)) : pi.ask(input);
    },
    ...gateway.bridge,
    captureBlenderEvidence: input => withoutActiveTask(() => gateway.bridge.captureBlenderEvidence(input)),
    reviewBlenderEvidence: input => withoutActiveTask(() => gateway.bridge.reviewBlenderEvidence(input)),
    recordMediaEvidence: input => sceneReviews.recordMedia(input),
    reviewMediaEvidence: input => withoutActiveTask(() => sceneReviews.reviewMedia(input, analysis => execution.analyzeShot(analysis))),
    listSceneReviewEvidence: input => sceneReviews.list(input),
    getSceneReviewEvidence: input => sceneReviews.get(input),
    cancelPiStudioAgent: async id => { await gateway.bridge.cancelPiStudioAgent(id); pi.cancel(id); },
    getProjectPiInstance: input => projects.getProjectPiInstance(input),
    listModelingVersions: projects.listModelingVersions,
    loadNodeHistory: async input => {
      await projects.loadNodeHistory(input); // Validate before reconciling existing jobs.
      for (const job of await execution.listJobs(input.projectId)) await projects.recordJobState(job);
      return projects.loadNodeHistory(input);
    },
    getNodeHistoryDetail: input => projects.getNodeHistoryDetail(input),
    loadStudioChat: input => loadChat(input),
    appendStudioChat: input => projects.appendChat(input),
    loadProjectCatalog: input => projects.catalog(input),
    loadProjectLibrary: input => loadNodeTaskProjectLibrary(projects, id => nodeTasks.isBusy(id), input),
    saveStoredProject: input => {if(nodeTasks.isBusy(input.project.id))throw Error('NODE_AGENT_TASK_BUSY');return projects.save(input);},
    getStoredProject: id => projects.get(id),
    removeStoredProject: input => projects.remove(input),
    listJobs: id => execution.listJobs(id),
    analyzeShot: input => withoutActiveTask(() => execution.analyzeShot(input)),
    getShotContinuationContext: input => execution.getShotContinuationContext(input),
    draftShotContinuation: input => withoutActiveTask(() => execution.draftShotContinuation(input)),
    startAutonomousNode: input => withoutActiveTask(() => execution.startAutonomousNode(input)),
    getAutonomousNode: id => execution.getAutonomousNode(id),
    listAutonomousNodes: id => execution.listAutonomousNodes(id),
    stopAutonomousNode: id => execution.stopAutonomousNode(id),
    startWorkflow: input => withoutActiveTask(() => execution.startWorkflow(input)),
    getWorkflow: id => execution.getWorkflow(id),
    getWorkflowPerformance: input => execution.getWorkflowPerformance(input),
    controlWorkflow: input => input.type === 'pause' ? execution.controlWorkflow(input) : withoutActiveTask(() => execution.controlWorkflow(input)),
    stopWorkflow: id => execution.stopWorkflow(id),
    getProviderLayout:providerLayout.read,
    updateProviderLayout:providerLayout.update,
    getModelVisibility:modelVisibility.read,
    updateModelVisibility:modelVisibility.update,
    listProviders: () => service.listProviderConnections(),
    saveProvider: input => service.saveProviderConnection(input),
    deleteProvider: id => service.deleteProviderConnection(id),
    probeProvider: id => service.probeProvider(id),
    discoverModels: id => service.discoverModels(id),
    listModels: id => service.listModels(id),
    addProviderCredential: input => service.addProviderCredential(input),
    setProviderCredentialEnabled: input => service.setProviderCredentialEnabled(input.connectionId, input.alias, input.enabled),
    deleteProviderCredential: input => service.deleteProviderCredential(input.connectionId, input.alias),
    setModelCapabilityStatus: input => service.setModelCapabilityStatus(input.connectionId, input.modelId, input.capabilityId, input.status),
    submitNode: input => withoutActiveTask(() => execution.submitNode(input.project, input.nodeId, input.acknowledgedUnknownJobId, true)),
    resumeNode: input => withoutActiveTask(() => execution.resumeNode(input.jobId, input.project, input.nodeId)),
    checkOriginalVideo: input => withoutActiveTask(async()=>{
      if(!isVideoQuery(input))throw Error('原任务参数无效。');
      const saved=await projects.get(input.projectId);
      if(!saved?.project.graph.nodes.some(n=>n.id===input.nodeId&&n.capabilityId==='video.generate'))
        throw Error('请先核对当前项目的视频节点。');
      return execution.checkOriginalVideo(input);
    }),
    pollJob: id => execution.pollJob(id),
    cancelJob: id => execution.cancelJob(id),
    getVideoTail,
    inspectLibTVJob: async input=>{
      const job=await execution.getJob(input.jobId);
      if(!job || job.projectId!==input.projectId || job.nodeId!==input.nodeId)
        throw new LibTVError("项目和任务不匹配，未查询。");
      if(job.manifestId==="studio-libtv-cli" && job.status==="succeeded")return {status:"ready" as const};
      if(job.manifestId==="studio-libtv-cli" && job.status==="failed")return {status:"failed" as const};
      const record=await projects.get(input.projectId);
      const node=record?.project.graph.nodes.find(n=>n.id===input.nodeId && n.jobId===job.id);
      if(!node)throw new LibTVError("当前节点与原任务不匹配，未查询。");
      const tag=node.params.timedShot;
      const first=tag && typeof tag==="object" && !Array.isArray(tag) && tag.role==="image" && tag.sequence===1;
      return inspectLibTVJob(libtv,job,first ? String(node.params.prompt??"").trim() : undefined);
    },
    recoverLibTVJob: input => withoutActiveTask(async()=>{
      const record=await projects.get(input.projectId);
      if(!record)throw new LibTVError("当前项目不可用，未查询。");
      return execution.recoverLibTVJob(input.jobId,record.project,input.nodeId);
    }),
    getJob: id => execution.getJob(id)
  };
  const result=withProjectDeletion(bridge, {directory, projects, execution, isAgentBusy: () => pi.isBusyForDeletion() || fullScenes.isBusy() || nodeTasks.isBusy() || motionRenders.isBusy() || modelingRenders > 0 || production.isBusy()});
  if(!isolatedTest)return result;
  // Fail closed at the bridge, so direct calls and the original same-origin RPC share the boundary.
  const allowed=new Set(['startCreativeTask','getCreativeTask','cancelCreativeTask','reviewCreativeTask','getStoredProject','saveStoredProject','loadProjectCatalog','loadProjectLibrary']);
  const denied=()=>{throw Object.assign(Error('隔离测试仅允许创作任务入口；其他模型及执行入口已禁用。'),{code:'ISOLATED_TEST_ENTRY_DISABLED'});};
  return Object.freeze(Object.fromEntries(Object.entries(result).map(([key,value])=>[key,typeof value==='function'&&!allowed.has(key)?denied:value]))) as VideoStudioBridge;
}

export function studioPreviewRequestAllowed(request: Pick<IncomingMessage, "headers" | "method">, expectedHost: string): boolean {
  return request.method === "POST"
    && request.headers.host === expectedHost
    && request.headers.origin === `http://${expectedHost}`
    && request.headers["x-jarvis-studio"] === "1"
    && request.headers["content-type"]?.split(";", 1)[0].trim() === "application/json"
    && (!request.headers["sec-fetch-site"] || request.headers["sec-fetch-site"] === "same-origin");
}

const methods = new Set<keyof VideoStudioBridge>(['reviewCreativeTask','startCreativeTask','getCreativeTask','cancelCreativeTask','startBlenderProduction', 'getBlenderProduction', 'cancelBlenderProduction', "startCodeMotionRender","getCodeMotionRender","cancelCodeMotionRender",
  'deleteStoredProject', 'finishStoredProjectDeletion',
  'startNodeAgentTask','getNodeAgentTask','cancelNodeAgentTask',
  'getSceneStartState','startFullSceneAutomation','getFullSceneAutomation','cancelFullSceneAutomation',
  'verifyProjectImages', 'getVideoTail', 'getMediaStorageStatus', 'uploadReferenceVideo', 'uploadReferenceImage',
  'getBlenderGatewayStatus', 'captureBlenderEvidence', 'reviewBlenderEvidence',
  "libtvInstall", "libtvAccount", "libtvModel", "copilotAccount", "prepareLocalCodexLink", "linkLocalCodexAccount", "getLocalCodexLogin", "listChatGptAccounts", "addChatGptAccount", "updateChatGptAccount", "removeChatGptAccount", "getChatGptAccount", "startChatGptLogin", "cancelChatGptLogin", "disconnectChatGptAccount", "getScriptPlanningProgress", "getPiSystemTools", "getPiWorkspaceStatus", "getPiToolAudit", "getCodexReconnect", "loadToolHistory", "getPiToolApprovals", "resolvePiToolApproval", "getPiStudioAgentStatus", "askPiStudioAgent", "cancelPiStudioAgent",
  "getProjectPiInstance", "listModelingVersions", "loadNodeHistory", "getNodeHistoryDetail", "loadStudioChat", "appendStudioChat", "loadProjectCatalog", "loadProjectLibrary", "saveStoredProject", "getStoredProject", "removeStoredProject", "recordMediaEvidence", "reviewMediaEvidence", "listSceneReviewEvidence", "getSceneReviewEvidence", "searchFreeAssets", "downloadFreeAsset", "getFreeAsset", "cancelFreeAsset", "getModelingEngineCapabilities", "renderModelingScene", "startFullScene", "getFullScene", "cancelFullScene", "reviewFullScene",
  "listJobs",
  "startAutonomousNode", "getAutonomousNode", "listAutonomousNodes", "stopAutonomousNode",
  "analyzeShot",
  "getShotContinuationContext", "draftShotContinuation",
  "getProviderLayout", "updateProviderLayout", "getModelVisibility", "updateModelVisibility", "listProviders", "saveProvider", "deleteProvider", "probeProvider", "discoverModels", "listModels", "addProviderCredential",
  "setProviderCredentialEnabled", "deleteProviderCredential", "setModelCapabilityStatus", "submitNode", "resumeNode", "checkOriginalVideo", "pollJob", "cancelJob", "getJob", "inspectLibTVJob", "recoverLibTVJob", "startWorkflow", "getWorkflow", "getWorkflowPerformance", "controlWorkflow", "stopWorkflow"
]);

export async function handleStudioPreviewRequest(request: IncomingMessage, response: ServerResponse, expectedHost: string, getBridge: () => VideoStudioBridge): Promise<void> {
  const send = (status: number, value: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
    response.end(JSON.stringify(value));
  };
  if (!studioPreviewRequestAllowed(request, expectedHost)) { send(403, { error: "Studio 仅允许同源本机页面调用。" }); return; }
  let size = 0;
  let method: keyof VideoStudioBridge | undefined;
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of request) {
      const bytes = Buffer.from(chunk);
      size += bytes.length;
      if (size > 192 * 1024 * 1024) { send(413, { error: "Studio 请求过大。" }); return; }
      chunks.push(bytes);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { method?: keyof VideoStudioBridge; input?: unknown };
    const limit = body?.method === 'uploadReferenceImage' ? 180 : body?.method === 'uploadReferenceVideo' ? 44 : body?.method === "loadProjectLibrary" ? 32 : ["saveStoredProject", "askPiStudioAgent", "captureBlenderEvidence", "reviewBlenderEvidence", "recordMediaEvidence", "reviewMediaEvidence", "listSceneReviewEvidence", "getSceneReviewEvidence", "getShotContinuationContext", "draftShotContinuation"].includes(body?.method ?? "") ? 3 : 2;
    if (size > limit * 1024 * 1024) { send(413, { error: "Studio 请求过大。" }); return; }
    if (!body || !body.method || !methods.has(body.method)) { send(400, { error: "未知的 Studio 操作。" }); return; }
    method = body.method;
    if(method==='libtvInstall'){
      if(!localLibTVInstallRequest(request,expectedHost)){send(403,{error:'安装仅限本机直接打开的 Studio 页面；远程或代理访问请使用官方安装入口。'});return;}
      if(!['status','start'].includes(body.input as string) || Object.keys(body).some(key=>!['method','input'].includes(key))){send(400,{error:'无效的 LibTV 安装操作。'});return;}
    }
    if(method==='checkOriginalVideo'){
      if(!isVideoQuery(body.input)){send(400,{error:'无效的原任务参数。'});return;}
      try{
        const state=await getBridge().checkOriginalVideo!(body.input);
        send(200,{result:publicVideoState(state)});
      }catch{send(400,{error:'原任务无法核对，请检查项目、连接和队列状态。'});}
      return;
    }
    if (method === 'probeProvider') {
      if (!validProbeId(body.input)) { send(400, {error:'无效的连接标识。'}); return; }
      try {
        const result = await getBridge().probeProvider!(body.input);
        send(200, {result:publicProbe(result)});
      } catch { send(400, {error:'连接测试失败。'}); }
      return;
    }
    const performanceQuery = method === "getWorkflowPerformance" ? workflowPerformanceInput(body.input) : undefined;
    if (method === "controlWorkflow" && !isWorkflowQueueCommand(body.input)) {
      send(400, { error: "无效的队列控制参数。" }); return;
    }
    const bridge = getBridge();
    // Dispatch is restricted to the explicit bridge allowlist; each service validates domain input.
    if (performanceQuery) {
      const { projectId } = performanceQuery;
      const result = await bridge.getWorkflowPerformance!(performanceQuery);
      send(200, { result: publicWorkflowPerformance(projectId, result) }); return;
    }
    const call = bridge[body.method] as (input: unknown) => Promise<unknown>;
    send(200, { result: await call(body.input) });
  } catch (error) {
    if (method && ['startBlenderProduction', 'getBlenderProduction', 'cancelBlenderProduction'].includes(method)) { send(400, { error: 'Blender 生产操作失败，请核对项目版本、阶段批准和活动任务。' }); return; }
    if (method === "getWorkflowPerformance") { send(400, { error: "工作流统计不可用。" }); return; }
    if (method === "controlWorkflow") { send(400, { error: "队列操作失败，请刷新并核对项目与流程版本。" }); return; }
    if(method==='getProviderLayout'||method==='updateProviderLayout'){
      send(400,{error:'无法读写本机供应商显示设置，请检查名称和配置文件。'});return;
    }
    if(method==='getModelVisibility'||method==='updateModelVisibility'){
      send(400,{error:'无法读写本机模型显示配置，请检查数据目录或配置文件。'});return;
    }
    if(method==='verifyProjectImages'){send(400,{error:error instanceof Error?error.message:'无法核对本项目图片。'});return;}
    if (error instanceof ProjectDeletionError) { send(409, {error:error.message}); return; }
    if (!method && size > 2 * 1024 * 1024) { send(413, { error: "Studio 请求过大。" }); return; }
    if (method && ['getMediaStorageStatus', 'uploadReferenceVideo', 'uploadReferenceImage'].includes(method)) { send(400, { error: error instanceof MediaStorageError ? error.message : '素材处理失败，请检查文件大小和上传授权。' }); return; }
    if(error&&typeof error==='object'&&'code' in error&&error.code==='ISOLATED_TEST_ENTRY_DISABLED'){send(403,{error:'隔离测试仅开放创作任务；此入口已禁用，未发送模型请求。',code:'ISOLATED_TEST_ENTRY_DISABLED'});return;}
    if (['askPiStudioAgent', 'recordMediaEvidence', 'reviewMediaEvidence'].includes(method ?? '') && error && typeof error === 'object' && 'code' in error && error.code === 'SCENE_REVIEW_CAPACITY') { send(400, { error: '本地截图复核存储已达容量上限，本轮未调用模型；请备份并管理本地记录后重试。' }); return; }
    if (method === 'askPiStudioAgent' && error && typeof error === 'object' && 'code' in error && error.code === 'PI_CANCELLED' && !(error instanceof PiStudioAgentError)) { send(400, { error: '截图复核已取消，本轮结果未应用。', code: 'PI_CANCELLED' }); return; }
    if (error instanceof PiStudioAgentError) { send(error.code === "PI_BUSY" ? 429 : 400, { error: error.message, code: error.code }); return; }
    if (method && ['getBlenderGatewayStatus', 'captureBlenderEvidence', 'reviewBlenderEvidence'].includes(method)) { send(400, { error: '实时 Blender 证据请求失败：请检查宿主配置、会话、画面与源版本；未自动安装、重试或验收。' }); return; }
    if (method === 'reviewMediaEvidence' || method === 'recordMediaEvidence') { send(400, { error: '视频证据保存或抽帧复核失败，请检查版本、视频及存储容量；未自动重试或验收。' }); return; }
    if (method === 'listSceneReviewEvidence' || method === 'getSceneReviewEvidence') { send(400, { error: '截图复核记录读取失败，请检查项目版本和本地存储权限。' }); return; }
    if (method === "analyzeShot") { send(400, { error: "镜头分析请求失败。请检查所选模型是否支持图片输入、连接权限和余额；视频素材未更改。" }); return; }
    if (method && ["getShotContinuationContext", "draftShotContinuation"].includes(method)) { send(400, { error: error instanceof ShotContinuationError ? error.message : "下一镜内容规划未完成。请检查原文版本与引用、现有下一镜和参考图是否仍为未执行草稿，以及模型图片输入能力；工作流框架未修改。" }); return; }
    if (error instanceof Error && /^NODE_AGENT_TASK_[A-Z_]{1,80}$/.test(error.message)) { send(409, { error: error.message, code: error.message }); return; }
    if (method && ['startNodeAgentTask','getNodeAgentTask','cancelNodeAgentTask'].includes(method)) { send(400, { error: '节点任务请求失败，请检查授权、版本、模型绑定与预算；未自动重试或切换模型。' }); return; }
    if (method && ['startFullScene', 'getFullScene', 'cancelFullScene', 'reviewFullScene','startFullSceneAutomation','getFullSceneAutomation','cancelFullSceneAutomation'].includes(method)) { send(400, {error: error instanceof Error && /^FULL_SCENE_[A-Z_]+$/.test(error.message) ? error.message : '完整场景操作失败；未切换为无隔离执行。'}); return; }
    if (method && ["getPiStudioAgentStatus", "askPiStudioAgent", "cancelPiStudioAgent"].includes(method)) { send(400, { error: "Pi Agent 请求失败，请检查项目快照和本机 Pi 配置；画布未修改。" }); return; }
    if (method === "discoverModels" && error instanceof Error) {
      const match = /^Provider discovery failed with HTTP ((?:4|5)\d{2})\.$/.exec(error.message);
      if (match) { send(400, { error: `模型目录读取失败（HTTP ${match[1]}），请核对 API Key、接口权限和 DeepSeek 账户状态。` }); return; }
      if (/Provider secret (?:resolution failed|reference .* could not be resolved)/i.test(error.message)) {
        send(400, { error: "DeepSeek 的 API Key 无法从安全存储读取，请重新填写 DeepSeek API Key。" });
        return;
      }
      if (/Provider discovery request failed|Provider discovery response|Provider model discovery endpoint/i.test(error.message)) {
        send(400, { error: "DeepSeek 模型目录读取失败，请检查 DeepSeek API Key、网络连接和账户权限。" });
        return;
      }
    }
    if (method === "prepareLocalCodexLink" || method === "linkLocalCodexAccount") {
      send(400,{error:"无法核实当前本机账号。请在 Codex 更新登录后重试；仅钥匙串保存的登录可改用 Studio 独立授权。"});return;
    }
    if (error instanceof ProjectDatabaseError) { send(["PROJECT_CONFLICT", "CHAT_CONFLICT"].includes(error.code) ? 409 : 400, { error: error.message, code: error.code }); return; }
    if (method && ["getProjectPiInstance", "listModelingVersions", "loadNodeHistory", "getNodeHistoryDetail", "loadStudioChat", "appendStudioChat", "loadProjectCatalog", "loadProjectLibrary", "saveStoredProject", "getStoredProject", "removeStoredProject"].includes(method)) { send(503, { error: "本机项目数据库读写失败，请检查磁盘空间和权限；当前编辑仍需保留备份。" }); return; }
    if (error instanceof Error) {
      if (/Provider secret (?:resolution failed|is unavailable)/i.test(error.message)) {
        send(400, { error: "当前官方渠道的 API Key 不可用，请在模型配置中重新填写后再试。" });
        return;
      }
      if (/Provider (?:connection|model) .* (?:was not found|not found)/i.test(error.message)) {
        send(400, { error: "当前节点绑定的模型连接或模型已不存在，请重新选择官方渠道和模型。" });
        return;
      }
    }
    if(error instanceof LibTVError || error instanceof LiblibInputError || error instanceof ViduInputError || error instanceof KlingInputError || error instanceof JimengInputError || error instanceof MediaStorageError){send(400,{error:error.message});return;}
    if(error instanceof Error && error.message===unsupportedFrameInput){
      send(400,{error:unsupportedFrameInput});return;
    }
    if(method==='getVideoTail'){
      send(400,{error:error instanceof ShotTailError?error.message:'无法读取本机视频，请检查原片是否存在或重新下载。'});return;
    }
    if(method==="recoverLibTVJob"  || method==="inspectLibTVJob"){send(400,{error:"核对未完成，请确认账号、项目与原任务一致。未重新提交。"});return;}
    if(method==='startCreativeTask'&&error instanceof Error&&error.message==='NODE_AGENT_TASK_BASE_PLAN_CHANGED'){
      send(400,{error:'NODE_AGENT_TASK_BASE_PLAN_CHANGED：父任务与当前计划不一致，请选择新的基础任务。当前编辑已保留。'});return;
    }
    if(method==='reviewCreativeTask'&&error instanceof Error&&error.message==='NODE_AGENT_TASK_PREVIEW_PROOF_REQUIRED'){send(400,{error:'NODE_AGENT_TASK_PREVIEW_PROOF_REQUIRED：旧小样缺少产物证明，请重新预览后再审片。原工程仍可下载。'});return;}
    if(method==='reviewCreativeTask'){send(400,{error:'小样、当前计划或审片定位未能核实，未记录已查看。'});return;}
    // Validation errors can contain submitted values. Do not echo request bodies or keys.
    send(400, { error: "Studio 请求失败。请检查连接地址、模型权限和参数；预览服务重启后需要重新填写 API Key。" });
  }
}
