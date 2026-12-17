import type { VideoStudioBridge } from "../../videoStudioBridge";
import { subscribeStudioWorkflowEvents } from "./workflowEvents";

export function createStudioPreviewBridge(): VideoStudioBridge | undefined {
  if (window.location.protocol !== "http:" || window.location.hostname !== "127.0.0.1") return undefined;
  async function call<T>(method: keyof VideoStudioBridge, input?: unknown): Promise<T> {
    const body=JSON.stringify({method,input});
    const response = await fetch("/api/jarvis/video-studio", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Jarvis-Studio": "1" },
      body,
      ...((method==='updateModelVisibility'||method==='updateProviderLayout') && new Blob([body]).size<60000 ? {keepalive:true} : {})
    });
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("请重新启动最新版本的预览服务以启用 Studio API。");
    const data = await response.json() as { result: T; error?: string };
    if (!response.ok) throw new Error(data.error ?? "Studio API 请求失败。");
    return data.result;
  }
  return {
    startCodeMotionRender: input => call('startCodeMotionRender',input),
    getCodeMotionRender: input => call('getCodeMotionRender',input),
    cancelCodeMotionRender: input => call('cancelCodeMotionRender',input),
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
    getModelingEngineCapabilities: input => call('getModelingEngineCapabilities',input),
    renderModelingScene: input => call('renderModelingScene', input),
    getScriptPlanningProgress: input=>call('getScriptPlanningProgress',input),
    getPiSystemTools: () => call("getPiSystemTools"),
    getPiWorkspaceStatus: () => call("getPiWorkspaceStatus"),
    loadToolHistory: input=>call('loadToolHistory',input),
    getPiToolAudit: requestId => call("getPiToolAudit", requestId),
    getPiToolApprovals: projectId => call("getPiToolApprovals", projectId),
    resolvePiToolApproval: input => call("resolvePiToolApproval", input),
    prepareLocalCodexLink:()=>call('prepareLocalCodexLink'), linkLocalCodexAccount:ticket=>call('linkLocalCodexAccount',ticket),
    getLocalCodexLogin:()=>call('getLocalCodexLogin'),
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
    startWorkflow: input => call("startWorkflow", input), getWorkflow: id => call("getWorkflow", id), stopWorkflow: id => call("stopWorkflow", id),
    getProviderLayout:()=>call('getProviderLayout'),
    updateProviderLayout:input=>call('updateProviderLayout',input),
    getModelVisibility:()=>call('getModelVisibility'),
    updateModelVisibility:input=>call('updateModelVisibility',input),
    listProviders: () => call("listProviders"), saveProvider: input => call("saveProvider", input),
    deleteProvider: id => call("deleteProvider", id), discoverModels: id => call("discoverModels", id), listModels: id => call("listModels", id),
    addProviderCredential: input => call("addProviderCredential", input), setProviderCredentialEnabled: input => call("setProviderCredentialEnabled", input),
    deleteProviderCredential: input => call("deleteProviderCredential", input), setModelCapabilityStatus: input => call("setModelCapabilityStatus", input),
    submitNode: input => call("submitNode", input), resumeNode: input => call("resumeNode", input), pollJob: id => call("pollJob", id),
    cancelJob: id => call("cancelJob", id), getJob: id => call("getJob", id)
  };
}
