export type AgentHubView = "home" | "task" | "studio";

export type AgentHubDomain = {
  id: "video" | "image" | "meeting" | "desktop" | "vision" | "security" | "general";
  initials: string;
  title: string;
  description: string;
};

export const AGENT_HUB_DOMAINS: readonly AgentHubDomain[] = [
  { id: "video", initials: "VI", title: "视频创作", description: "脚本、分镜、素材、剪辑与渲染" },
  { id: "image", initials: "IM", title: "图像生成", description: "文生图、图像编辑与视觉资产" },
  { id: "meeting", initials: "ME", title: "会议助手", description: "入会、转写、问答与纪要" },
  { id: "desktop", initials: "DE", title: "桌面执行", description: "文件、终端、应用与系统操作" },
  { id: "vision", initials: "VS", title: "视觉理解", description: "屏幕、图像与多模态识别" },
  { id: "security", initials: "SC", title: "安全权限", description: "工具授权、沙箱与审计记录" },
  { id: "general", initials: "OR", title: "通用协作", description: "研究、规划、问答与任务编排" }
];

export type MessageIdentity = {
  id: string;
  role: "user" | "assistant" | "system";
};

export function viewForMessages(messages: readonly MessageIdentity[]): Exclude<AgentHubView, "studio"> {
  return messages.some(message => message.role === "user") ? "task" : "home";
}

export type ContextPanelState = {
  kind: "closed" | "artifacts" | "production";
  autoOpenedForTaskId?: string;
};

export function reconcileContextPanel(
  state: ContextPanelState,
  taskId: string | undefined,
  artifactCount: number
): ContextPanelState {
  if (!taskId || artifactCount < 1 || state.autoOpenedForTaskId === taskId) {
    return state;
  }

  return {
    kind: state.kind === "production" ? "production" : "artifacts",
    autoOpenedForTaskId: taskId
  };
}
