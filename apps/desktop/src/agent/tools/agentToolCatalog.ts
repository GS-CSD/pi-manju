import type { PiToolDescriptor } from "./systemTools";

export type AgentToolGroup = {
  id: "inspect" | "plan" | "media" | "workflow" | "scene" | "system";
  label: string;
  decision: string;
  tools: Array<{ name: string; label: string; availability: PiToolDescriptor["availability"] }>;
};

const groups: Array<Pick<AgentToolGroup, "id" | "label" | "decision"> & { test: (name: string) => boolean }> = [
  { id: "inspect", label: "读取与核对", decision: "先读取真实状态，再决定下一步", test: name => /^(studio_(video_tail|capabilities|project|get|node_get|jobs|job_get|workflow_get|assets|asset_get|timeline|providers|models|node_history)|system_(workspace|state|skills|memory))/.test(name) },
  { id: "plan", label: "规划与草案", decision: "由 Codex 根据当前请求和 Skill 选择一个规划入口", test: name => /^(studio_(editing_|canvas_draft|script_|director_|code_motion_draft|web_scene_draft|blender_scene_draft|skill))/.test(name) },
  { id: "media", label: "素材与模型", decision: "由对应 Skill 选择 CLI 或已绑定供应商", test: name => /^(studio_(libtv_|models_discover|node_(submit|resume)|job_(poll|cancel)))/.test(name) },
  { id: "workflow", label: "工作流调度", decision: "先核对范围，再请求精确审批", test: name => /^(studio_(workflow_|autonomous_))/.test(name) },
  { id: "scene", label: "场景与建模", decision: "读取建模 Skill 后选择 Three.js 或 Blender 入口", test: name => /^(studio_(3d_|blender_|scene_))/.test(name) },
  { id: "system", label: "系统能力", decision: "仅在工具目录显示已接入并满足审批时使用", test: () => true }
];

export function groupAgentTools(tools: PiToolDescriptor[]): AgentToolGroup[] {
  const result = groups.map(({ test: _test, ...group }) => ({ ...group, tools: [] as AgentToolGroup["tools"] }));
  for (const tool of tools) {
    const group = groups.find(item => item.test(tool.name)) ?? groups.at(-1)!;
    result.find(item => item.id === group.id)!.tools.push({ name: tool.name, label: tool.label, availability: tool.availability });
  }
  return result.filter(group => group.tools.length);
}

export const agentToolRoutingPrompt = `工具路由遵循三层职责。Skill 只描述方法和边界，不执行接口。Codex 负责理解请求、选择 Skill、读取状态并决定调用顺序。实际接口调用优先使用 studio_skill_cli({skillId,command,argsJson})，由 Skill 允许列表把请求转到对应的 Studio CLI 或宿主接口；不要绕过 Skill 直接猜接口。宿主工具只负责契约校验、用户审批、调用 CLI 或供应商接口，以及返回真实结果。不要根据关键词或旧助手回复替 Codex 决策。需要生成时先读取对应模型或任务状态，已有任务先查询或恢复，只有明确范围后才请求审批。`;
