import { parseVideoStudioPlannerReply } from "@jarvis/runtime/videoStudio/browser";
/** Describe structural errors only. Never expose raw model output, values, URLs or secrets. */
export function validateAgentReply(text: string, baseRevision: string, request: string) {
  try {
    const reply = parseVideoStudioPlannerReply(text, { expectedBaseRevision: baseRevision, expectedRequest: request });
    if (/^(?:查看节点|查看画布|列出节点|节点列表|有哪些节点|检查节点状态)[\s。！？?!]*$/.test(request.trim()) && reply.kind !== "clarification") throw Error("query_proposal");
    return reply;
  } catch (cause) {
    const issues = cause && typeof cause === "object" && "issues" in cause && Array.isArray(cause.issues) ? cause.issues : [];
    const fields = issues.slice(0, 8).map((issue: any) => Array.isArray(issue.path) ? issue.path.filter((part: unknown) => typeof part === "number" || typeof part === "string" && /^[a-zA-Z][a-zA-Z0-9_]{0,60}$/.test(part)).join(".") : "").filter(Boolean);
    const message = cause instanceof Error ? cause.message : "";
    const reason = fields.length ? `字段缺失或类型错误：${fields.join("、")}`
      : message.includes("source request") ? "方案未保留本轮用户请求 sourceRequest"
      : message.includes("base revision") ? "方案基线版本与当前画布不符"
      : message.includes("setBrief") ? "方案必须先且仅有一次 setBrief"
      : message.includes("query_proposal") ? "只读查询不应返回修改方案"
      : "回复不是有效的聊天文本或画布方案";
    return { kind: "invalid" as const, reason };
  }
}
