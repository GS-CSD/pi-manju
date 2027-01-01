import { workflowPerformanceInput, type VideoStudioBridge } from "../../videoStudioBridge";
import { subscribeStudioWorkflowEvents } from "./workflowEvents";

// Only locally authored diagnostics may cross the project UI's error boundary.
export class StudioConnectionError extends Error {}

export function isFrontendDev(): boolean {
  return Boolean(document.querySelector('meta[name="pi-manju-mode"][content="frontend-dev"]'));
}

export function createStudioPreviewBridge(): VideoStudioBridge | undefined {
  if (isFrontendDev()) return undefined;
  if (window.location.protocol !== "http:" || window.location.hostname !== "127.0.0.1") return undefined;
  async function call<T>(method: keyof VideoStudioBridge, input?: unknown): Promise<T> {
    const body=JSON.stringify({method,input});
    let response: Response;
    try {
      response = await fetch("/api/jarvis/video-studio", {
        method: "POST", headers: { "Content-Type": "application/json", "X-Jarvis-Studio": "1" },
        body,
        ...((method==='updateModelVisibility'||method==='updateProviderLayout') && new Blob([body]).size<60000 ? {keepalive:true} : {})
      });
    } catch {
      throw new StudioConnectionError("无法连接预览服务。请先保留当前编辑，确认完整 Studio 正在运行，再打开终端显示的地址。");
    }
    const readLibrary = method === "loadProjectLibrary" || method === "loadProjectCatalog";
    if (response.status === 403) throw new StudioConnectionError("Studio 拒绝了请求（可能是 Host 不匹配）。请使用启动终端显示的完整地址和端口。");
    if (response.status === 404) throw new StudioConnectionError("此地址未提供 Studio API（404）。请停止旧版 dev，用 corepack pnpm start 启动，打开终端显示的地址并强制刷新。");
    if (!response.headers.get("content-type")?.toLowerCase().includes("application/json")) {
      throw new StudioConnectionError("此地址返回了网页而非 Studio API 数据。请使用 corepack pnpm start 输出的完整 Studio 地址，并强制刷新。");
    }
    const invalid = "收到不完整的 Studio 数据。请保留编辑，确认前端和宿主版本一致后重新构建并启动。";
    let data: { result?: T; error?: string; mode?: string; code?: string };
    try { data = await response.json(); }
    catch { throw new StudioConnectionError(invalid); }
    if (!data || typeof data !== "object") throw new StudioConnectionError(invalid);
    if (!response.ok) {
      if (data.mode === "frontend-dev") throw new StudioConnectionError("当前是前端开发模式，没有项目数据库。请运行 corepack pnpm start 后打开完整 Studio 地址。");
      if (response.status === 503 && data.code === "PROJECT_DATABASE_INIT" && typeof data.error === "string") {
        // The host maps initialization errors to fixed diagnostics, never raw SQLite exceptions.
        throw new StudioConnectionError(data.error);
      }
      if (readLibrary && data.error !== "未知的 Studio 操作。") {
        if (data.code === "PROJECT_DATABASE_VERSION") throw new StudioConnectionError("项目库由更高版本的 Studio 创建。请使用匹配或更新的版本打开，不要删除数据库。");
        if (data.code === "PROJECT_INVALID") throw new StudioConnectionError("项目数据未通过校验。请保留原始项目及浏览器存储，检查旧版项目的兼容性。");
        if (response.status === 413) throw new StudioConnectionError("导入的本地项目数据过大。请先备份浏览器中的项目，再分批导入。");
        throw new StudioConnectionError("Studio 数据操作失败，无法读取项目库。请检查数据目录读写权限、磁盘空间和启动日志，再重试读取。不要删除数据库。");
      }
      // Other operations rely on the host's domain errors (e.g. conflicts and approvals).
      throw new Error(typeof data.error === "string" ? data.error : "Studio API 请求失败。");
    }
    // A void operation or a missing record legitimately serializes to {}.
    if (readLibrary) {
      const result = data.result as { projects?: unknown; warnings?: unknown; total?: number } | undefined;
      if (!Array.isArray(result?.projects) || !Array.isArray(result.warnings) ||
          (method === "loadProjectCatalog" && (!Number.isSafeInteger(result.total) || Number(result.total) < 0))) {
        throw new StudioConnectionError(invalid);
      }
    }
    return data.result as T;
  }
  return {
    startBlenderProduction: input => call('startBlenderProduction', input),
    getBlenderProduction: input => call('getBlenderProduction', input),
    cancelBlenderProduction: input => call('cancelBlenderProduction', input),
    startCodeMotionRender: input => call('startCodeMotionRender',input),
    getCodeMotionRender: input => call('getCodeMotionRender',input),
    cancelCodeMotionRender: input => call('cancelCodeMotionRender',input),
    reviewCreativeTask: input=>call('reviewCreativeTask',input),
    startCreativeTask: input=>call('startCreativeTask',input),
    getCreativeTask: input=>call('getCreativeTask',input),
    cancelCreativeTask: input=>call('cancelCreativeTask',input),
    startNodeAgentTask: input => call('startNodeAgentTask', input),
    getNodeAgentTask: input => call('getNodeAgentTask', input),
    cancelNodeAgentTask: input => call('cancelNodeAgentTask', input),
    getSceneStartState: () => call('getSceneStartState'),
    startFullSceneAutomation: input => call('startFullSceneAutomation', input),
    getFullSceneAutomation: input => call('getFullSceneAutomation', input),
    cancelFullSceneAutomation: input => call('cancelFullSceneAutomation', input),
    startFullScene: input => call('startFullScene', input),
    getFullScene: input => call('getFullScene', input),
    cancelFullScene: input => call('cancelFullScene', input),
    reviewFullScene: input => call('reviewFullScene', input),
    getMediaStorageStatus: () => call('getMediaStorageStatus'),
    uploadReferenceVideo: input => call('uploadReferenceVideo', input),
    uploadReferenceImage: input => call('uploadReferenceImage', input),
    getBlenderGatewayStatus: () => call('getBlenderGatewayStatus'),
    captureBlenderEvidence: input => call('captureBlenderEvidence', input),
    reviewBlenderEvidence: input => call('reviewBlenderEvidence', input),
    recordMediaEvidence: input => call('recordMediaEvidence', input),
    reviewMediaEvidence: input => call('reviewMediaEvidence', input),
    listSceneReviewEvidence: input => call('listSceneReviewEvidence', input),
    getSceneReviewEvidence: input => call('getSceneReviewEvidence', input),
    searchFreeAssets:input=>call('searchFreeAssets',input),
    downloadFreeAsset:input=>call('downloadFreeAsset',input),
    getFreeAsset:input=>call('getFreeAsset',input),
    cancelFreeAsset:input=>call('cancelFreeAsset',input),
    getModelingEngineCapabilities: input => call('getModelingEngineCapabilities',input),
    renderModelingScene: input => call('renderModelingScene', input),
    getScriptPlanningProgress: input=>call('getScriptPlanningProgress',input),
    getPiSystemTools: () => call("getPiSystemTools"),
    getPiWorkspaceStatus: () => call("getPiWorkspaceStatus"),
    loadToolHistory: input=>call('loadToolHistory',input),
    getCodexReconnect: requestId=>call("getCodexReconnect",requestId),
    getPiToolAudit: requestId => call("getPiToolAudit", requestId),
    getPiToolApprovals: projectId => call("getPiToolApprovals", projectId),
    resolvePiToolApproval: input => call("resolvePiToolApproval", input),
    prepareLocalCodexLink:()=>call('prepareLocalCodexLink'), linkLocalCodexAccount:ticket=>call('linkLocalCodexAccount',ticket),
    getLocalCodexLogin:()=>call('getLocalCodexLogin'),
    libtvInstall:action=>call('libtvInstall',action),
    libtvAccount:action=>call('libtvAccount',action),
    libtvModel:input=>call('libtvModel',input),
    copilotAccount: action=>call('copilotAccount',action),
    listChatGptAccounts: () => call('listChatGptAccounts'), addChatGptAccount:name=>call('addChatGptAccount',name),
    updateChatGptAccount:row=>call('updateChatGptAccount',row), removeChatGptAccount:id=>call('removeChatGptAccount',id),
    getChatGptAccount: id => call('getChatGptAccount',id),
    startChatGptLogin: id => call('startChatGptLogin',id),
    cancelChatGptLogin: id => call('cancelChatGptLogin',id),
    disconnectChatGptAccount: id => call('disconnectChatGptAccount',id),
    getPiStudioAgentStatus: () => call("getPiStudioAgentStatus"),
    askPiStudioAgent: input => call("askPiStudioAgent", input),
    cancelPiStudioAgent: id => call("cancelPiStudioAgent", id),
    getProjectPiInstance: input => call("getProjectPiInstance", input),
    listModelingVersions: input=>call("listModelingVersions",input),
    loadNodeHistory: input => call("loadNodeHistory", input),
    getNodeHistoryDetail: input => call("getNodeHistoryDetail", input),
    loadStudioChat: input => call("loadStudioChat", input),
    appendStudioChat: input => call("appendStudioChat", input),
    loadProjectCatalog: input => call("loadProjectCatalog", input),
    loadProjectLibrary: input => call("loadProjectLibrary", input),
    saveStoredProject: input => call("saveStoredProject", input),
    getStoredProject: id => call("getStoredProject", id),
    removeStoredProject: input => call("removeStoredProject", input),
    deleteStoredProject: input => call("deleteStoredProject", input),
    finishStoredProjectDeletion: input => call("finishStoredProjectDeletion", input),
    listJobs: id => call("listJobs", id),
    analyzeShot: input => call("analyzeShot", input),
    getShotContinuationContext: input => call("getShotContinuationContext", input),
    draftShotContinuation: input => call("draftShotContinuation", input),
    startAutonomousNode: input => call("startAutonomousNode", input), getAutonomousNode: id => call("getAutonomousNode", id),
    listAutonomousNodes: id => call("listAutonomousNodes", id), stopAutonomousNode: id => call("stopAutonomousNode", id),
    onWorkflowChanged: subscribeStudioWorkflowEvents,
    getWorkflowPerformance: async input => call("getWorkflowPerformance", workflowPerformanceInput(input)),
    controlWorkflow: input => call("controlWorkflow", input),
    startWorkflow: input => call("startWorkflow", input), getWorkflow: id => call("getWorkflow", id), stopWorkflow: id => call("stopWorkflow", id),
    getProviderLayout:()=>call('getProviderLayout'),
    updateProviderLayout:input=>call('updateProviderLayout',input),
    getModelVisibility:()=>call('getModelVisibility'),
    updateModelVisibility:input=>call('updateModelVisibility',input),
    listProviders: () => call("listProviders"), saveProvider: input => call("saveProvider", input),
    probeProvider: id => call("probeProvider", id),
    deleteProvider: id => call("deleteProvider", id), discoverModels: id => call("discoverModels", id), listModels: id => call("listModels", id),
    addProviderCredential: input => call("addProviderCredential", input), setProviderCredentialEnabled: input => call("setProviderCredentialEnabled", input),
    deleteProviderCredential: input => call("deleteProviderCredential", input), setModelCapabilityStatus: input => call("setModelCapabilityStatus", input),
    checkOriginalVideo: input => call('checkOriginalVideo', input),
    submitNode: input => call("submitNode", input), resumeNode: input => call("resumeNode", input), pollJob: id => call("pollJob", id),
    verifyProjectImages:input=>call('verifyProjectImages',input),
    getVideoTail: input=>call("getVideoTail",input),
    inspectLibTVJob: input=>call("inspectLibTVJob",input),
    recoverLibTVJob: input=>call("recoverLibTVJob",input),
    cancelJob: id => call("cancelJob", id), getJob: id => call("getJob", id)
  };
}
