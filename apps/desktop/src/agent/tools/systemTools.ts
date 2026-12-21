import {orderedInput} from '../../libtv/orderedInput';
import { carriesSource, describeToolParameters } from './toolContracts';
import {inputSummary,outputSummary} from './toolSummary';
import { z } from "zod";
import { motionProgramSchema, threeSceneSchema, fullBlenderSceneSchema } from '@jarvis/runtime/videoStudio/browser';
import { publicPiToolFailure, type PiToolErrorCode, type PiToolValidationIssue } from "./errors";
import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { PiToolApprovalOutcome } from "./approvals";

export type PiToolContext = { requestId: string; toolCallId?: string; selectedNodeId?: string; sourceRequest?: string; project: VideoProject; signal: AbortSignal };
export type PiToolHandler = (input: Record<string, string>, context: PiToolContext) => Promise<unknown>;
export type PiToolDescriptor = { resultMaxBytes?: number; name: string; label: string; policy: "read" | "approval" | "user_only"; availability: "ready" | "approval_ready" | "not_connected" | "approval_not_connected" | "user_only"; parameters: Record<string, unknown> };
export type PiToolExecutionRef = { kind: "job" | "workflow" | "autonomous" | "catalog" | "tail"; id: string; projectId: string; baseRevision: string; nodeId?: string };
export type PiToolAudit = { id: string; requestId: string; tool: string; label?: string; inputSummary?:string; outputSummary?:string; status: string; timestamp: string; startedAt: string; durationMs?: number; archiveFailed?: boolean; failureCode?: PiToolErrorCode; failureIssues?: ReadonlyArray<Readonly<PiToolValidationIssue>>; execution?: PiToolExecutionRef };
const id = z.string().trim().min(1).max(200);
const empty = z.object({}).strict();
const editingInput = z.object({
  cutsJson:z.string().max(12000).optional().describe("可选，已看图选择的切点数组 JSON，每项 clipId,startSeconds,sourceInSeconds,sourceOutSeconds，单位秒"),
  nodeId:id.optional().describe("最终剪辑节点 ID，默认使用最后一个剪辑节点"),
  nodeIdsJson:z.string().min(2).max(12000).optional().describe("按拼接顺序排列的媒体节点 ID 数组 JSON。省略时按分镜顺序，已有时间线导出时保留原剪辑"),
  fps:z.string().regex(/^(?:[1-9]|[1-5][0-9]|60)$/).optional().describe("可选输出帧率，默认沿用项目导出设置")
}).strict();
const definitions = [
  ["studio_libtv_models","查询本机 LibTV CLI 的真实图片和视频模型或指定型号参数","read",z.object({
    kind:z.string().regex(/^(image|video)$/).max(5).optional().describe('image 或 video'),
    modelId:id.optional().describe('目录内的 modelId，传入时查询参数')
  }).strict()],
  ["studio_libtv_generate","通过 LibTV CLI 生成一项素材并回填画布（会上传所选参考图，可能计费）","approval",empty],
  ["studio_capabilities", "查询当前创作功能、编辑操作契约、模型和页面操作边界", "read", empty],
  ["studio_canvas_draft", "校验节点、连线、模型和剪辑编辑方案并送原审阅流程（不应用、不执行）", "read", z.object({proposalJson:z.string().min(2).max(256000)}).strict()],
  ["studio_node_get", "读取当前节点完整参数、端口、模型与输入状态", "read", z.object({nodeId:id}).strict()],
  ["studio_workflow_plan", "检查目标节点或整图执行顺序、可复用节点和阻塞项（不执行）", "read", z.object({
    targetNodeId:id.optional().describe("只计划此节点与必要上游。省略时检查整图")
  }).strict()],
  ["studio_code_motion_draft", "提交分镜代码动画（HTML Canvas，尚未渲染）", "read", z.object({planJson:z.string().min(2).max(256000),nodeId:id.optional()}).strict()],
  ["studio_web_scene_draft", "提交 Three.js 场景代码（v3，兼容 v1 几何）", "read", z.object({planJson:z.string().min(1).max(256000),nodeId:z.string().min(1).max(200).optional()}).strict()],
  ["studio_blender_scene_draft", "校验完整Blender场景程序并送原建模节点审阅（v2，不执行代码）", "read", z.object({planJson:z.string().min(2).max(256000)}).strict()],
  ["studio_skills_list", "发现项目内置创作Skills及其工具就绪状态", "read", empty],
  ["studio_skill_get", "读取指定版本化Skill操作步骤与边界（不执行）", "read", z.object({id}).strict()],
  ["studio_skill_cli", "按指定 Skill 调用对应的 Studio CLI/宿主接口", "read", z.object({ skillId: id, command: id, argsJson: z.string().max(256000) }).strict()],
  ["studio_script_workflow", "将全文剧本分析编译为整体待审阅工作流（不应用、不执行）", "read", z.object({nodeId:id,planJson:z.string().min(2).max(12_000)}).strict()],
  ["studio_script_progress", "读取当前剧本已应用规划批次与下一待规划行（不登记完成）", "read", z.object({nodeId:id}).strict()],
  ["studio_script_read", "读取选中剧本的带行号原文（分页）", "read", z.object({nodeId:id,startLine:z.string().min(1).max(6).regex(/^[1-9][0-9]{0,5}$/)}).strict()],
  ["studio_script_validate", "校验剧本分析范围及原文引用（不应用、不生成）", "read", z.object({nodeId:id,analysisJson:z.string().min(2).max(12_000)}).strict()],
  ["studio_blender_gateway_status", "显式查询已配置实时 Blender Gateway 的只读就绪状态（不启动、不安装、不取帧）", "read", empty],
  ["studio_3d_capabilities", "查询网页场景、物理预演与MP4导出能力边界（不生成）", "read", empty],
  ["studio_director_methods", "查看导演方法模板与能力边界", "read", empty],
  ["studio_director_draft", "为指定当前画布节点构造待审阅导演草案（不应用、不执行）", "read", z.object({ nodeId: id, methodId: id, shotJson: z.string().min(2).max(16_000) }).strict()],
  ["studio_project_library", "查看本地项目目录", "read", empty],
  ["studio_project_get", "读取当前项目数据库记录", "read", empty],
  ["studio_providers_list", "查看素材模型连接（不含凭据）", "read", empty],
  ["studio_models_list", "查看连接的模型目录", "read", z.object({ connectionId: id }).strict()],
  ["studio_node_history_list", "查看当前项目节点历史", "read", empty],
  ["studio_node_history_get", "查看当前项目指定节点历史", "read", z.object({ nodeId: id }).strict()],
  ["studio_jobs_list", "查看当前项目任务", "read", empty],
  ["studio_job_get", "读取当前项目的任务记录（不主动轮询模型）", "read", z.object({ id }).strict()],
  ["studio_workflow_get", "读取当前项目工作流", "read", z.object({ id }).strict()],
  ["studio_autonomous_list", "查看当前项目自主节点任务", "read", empty],
  ["studio_autonomous_get", "读取当前项目自主节点任务", "read", z.object({ id }).strict()],
  ["studio_assets_list", "查看当前项目素材元数据", "read", empty],
  ["studio_asset_get", "读取当前项目素材元数据", "read", z.object({ id }).strict()],
  ["studio_timeline_get", "读取当前项目时间线", "read", empty],
  ["studio_editing_match","发送所选相邻镜头的原始及候选切点缩略图给当前模型（可能计费）","approval",empty],
  ["studio_video_tail","在本机提取视频原片末帧并在节点展示（不生成、不上传）","read",z.object({nodeId:id}).strict()],
  ["studio_editing_prepare", "按节点顺序编排素材并送剪辑审阅（不导出）", "read", editingInput],
  ["studio_editing_export", "准备本机 MP4 拼接和回填，点击确认后由本机 FFmpeg 导出", "read", editingInput],
  ["system_workspace_get", "查看项目源码工作区状态、规则与上限（不读取文件）", "read", empty],
  ["system_state_get", "读取系统运行状态", "read", empty],
  ["system_skills_get", "读取系统技能库", "read", empty],
  ["system_skill_stats_get", "读取技能统计", "read", empty],
  ["system_memory_get", "读取系统记忆", "read", empty],
  ["system_meetings_get", "读取会议会话状态", "read", empty],
  ["system_meeting_audio_get", "读取会议音频管线状态", "read", empty],
  ...[
    ["studio_project_save", "保存项目"], ["studio_project_archive", "归档项目"],
    ["studio_node_submit", "提交素材生成节点"], ["studio_node_resume", "继续原生成任务"], ["studio_job_poll", "向素材模型轮询任务"], ["studio_job_cancel", "取消生成任务"],
    ["studio_workflow_start", "启动工作流"], ["studio_workflow_stop", "停止工作流"],
    ["studio_autonomous_start", "启动自主节点"], ["studio_autonomous_stop", "停止自主节点"],
    ["studio_provider_save", "修改素材模型连接"], ["studio_provider_delete", "删除素材模型连接"], ["studio_models_discover", "发现远端素材模型"], ["studio_model_capability_set", "修改模型能力认证"],
    ["system_event_publish", "发布系统事件"], ["system_skills_save", "保存技能库"], ["system_skill_import", "导入技能"], ["system_skill_export", "导出技能"], ["system_memory_save", "保存系统记忆"],
    ["system_file_read", "读取批准工作区内的文本文件"], ["system_file_write", "通过安全文件接口写入文件"], ["system_path_list", "列出批准工作区内的目录"], ["system_file_search", "在批准工作区内搜索文本（有范围上限）"], ["system_terminal_run", "运行终端命令"], ["system_desktop_execute", "执行桌面操作"],
    ["system_meeting_create", "创建会议会话"], ["system_meeting_update", "更新会议会话"], ["system_meeting_transcript_ingest", "处理会议转写"], ["system_audio_device_register", "注册音频设备"], ["system_audio_bridge_start", "启动会议音频管线"], ["system_audio_bridge_stop", "停止会议音频管线"], ["system_audio_devices_scan", "扫描系统音频设备"], ["system_meeting_windows_scan", "扫描会议窗口"], ["system_feishu_status", "检查飞书 CLI"], ["system_feishu_sync", "同步飞书会议"], ["system_speech_synthesize", "合成语音"],
  ].map(([name, label]) => [name, label, "approval", empty] as const),
  ...[
    ["system_credentials_manage", "凭据与登录管理"], ["system_permission_resolve", "用户批准或拒绝权限"], ["system_capability_issue", "用户授权能力令牌"], ["system_sandbox_manage", "用户配置安全沙箱"],
  ].map(([name, label]) => [name, label, "user_only", empty] as const),
] as const;

const secretKey = /^(?:api[-_]?key|authorization|password|secret|access[-_]?token|refresh[-_]?token|capabilityTokens|capabilityTokenId|headers|rawMetadata|credential|credentials)$/i;
export function sanitizePiToolResult(value: unknown, depth = 0, preserveScene = false): unknown {
  if (depth > 20) return "[深度上限]";
  // Only strict, model-authored source is preserved, never arbitrary host fields.
  if (preserveScene && value && typeof value === 'object' && [2,3].includes(Number((value as {version?:unknown}).version))) {
    const scene = ((value as {version?:unknown}).version===3?threeSceneSchema:fullBlenderSceneSchema).safeParse(value);
    if (scene.success) return scene.data;
  }
  if (preserveScene && value && typeof value === 'object' && (value as {kind?:unknown}).kind === 'canvas-motion') {
    const parsed = motionProgramSchema.safeParse(value); if (parsed.success) return parsed.data;
  }
  if (typeof value === "string") return value.slice(0, 12_000).replace(/(?:https?:\/\/|data:|blob:|file:\/\/)[^\s"<>]+/gi, "[资源地址已省略]").replace(/\bBearer\s+\S+|\bsk-[A-Za-z0-9_-]{10,}/g, "[凭据已隐藏]");
  if (Array.isArray(value)) return value.slice(0, 200).map(item => sanitizePiToolResult(item, depth + 1, preserveScene));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).slice(0, 500).map(([key, item]) => [key, secretKey.test(key) ? "[敏感字段已隐藏]" : sanitizePiToolResult(item, depth + 1, preserveScene)]));
  return value;
}

const workspacePath = z.string().min(1).max(1024).describe("配置工作区内的相对路径；目录根使用 .，不允许隐藏路径或符号链接");
const executionSchemas: Record<string, z.AnyZodObject> = {
  studio_editing_match:z.object({clipIdsJson:z.string().max(4000).optional().describe("相邻视频 clip ID 的 JSON 数组，默认当前时间线，最多 12 镜")}).strict(),
  studio_libtv_generate:z.object({
    connectionId:z.string().max(64).regex(/^libtv-cli-[a-f0-9]{24}$/).describe('studio_libtv_models 返回的账号连接 ID'),
    modelId:id.describe('目录返回的完整 modelId，图片以 libtv-image- 开头，视频以 libtv-video- 开头'),
    prompt:z.string().trim().min(1).max(10000).describe('提交给 LibTV 的画面提示词'),
    ratio:z.string().max(16).optional(),resolution:z.string().max(16).optional(),
    duration:z.string().max(3).regex(/^[1-9][0-9]{0,2}$/).optional().describe('视频秒数，默认 5'),
    imageAssetIdsJson:z.string().max(6000).optional().describe('按上传顺序列出项目图片 ID 的 JSON 数组。Seedance 2.5/2.6 必须在 prompt 中按序标明 {{图1}}、{{图2}} 等每张图的用途和描述。')
  }).strict(),
  studio_workflow_start: z.object({ targetNodeId:id.optional().describe("与计划使用相同目标 ID，省略时执行整图"),nodeIdsJson: z.string().min(2).max(12000).describe("studio_workflow_plan 返回的 executeNodeIds 完整 JSON 数组；批准仅针对这些节点") }).strict(),
  studio_autonomous_start: z.object({ configJson: z.string().min(2).max(12000).describe("JSON: nodeId、goal、controller:{connectionId,modelId}、modelIds、policy:{maxRounds,maxToolCalls,maxTokens,maxDurationMs,maxCostMicros,controllerCallCostMicros,generationCostMicros}；可选evaluateImages。不包含project或approved") }).strict(),
  studio_models_discover: z.object({ connectionId: id }).strict(),
  system_file_read: z.object({ path: workspacePath }).strict(),
  system_path_list: z.object({ path: workspacePath }).strict(),
  system_file_search: z.object({ path: workspacePath, query: z.string().min(1).max(200).refine(value => !!value.trim()).describe("区分大小写的字面文本，不是正则表达式") }).strict(),
  studio_node_submit: z.object({ nodeId: id }).strict(),
  studio_node_resume: z.object({ jobId: id, nodeId: id }).strict(),
  studio_job_poll: z.object({ id }).strict(), studio_job_cancel: z.object({ id }).strict(),
  studio_workflow_stop: z.object({ id }).strict(), studio_autonomous_stop: z.object({ id }).strict(),
};
export function createPiSystemToolRegistry(handlers: Partial<Record<string, PiToolHandler>> = {}, options: {
  archive?: (projectId:string,row:PiToolAudit)=>Promise<void>;
  approve?: (name: string, label: string, input: Record<string, string>, context: PiToolContext) => Promise<boolean | PiToolApprovalOutcome>;
} = {}) {
  const audit: PiToolAudit[] = [];
  let sequence = 0;
  const table = new Map(definitions.map(([name, label, policy, schema]) => [name as string, { name, label, policy, schema: executionSchemas[name] ?? schema }]));
  const availability = (entry: { name: string; policy: string }): PiToolDescriptor["availability"] => entry.policy === "user_only" ? "user_only" : entry.policy === "approval" ? handlers[entry.name] && options.approve && executionSchemas[entry.name] ? "approval_ready" : "approval_not_connected" : handlers[entry.name] ? "ready" : "not_connected";
  const catalog: PiToolDescriptor[] = [...table.values()].map(entry => ({
    name: entry.name, label: entry.label, policy: entry.policy, availability: availability(entry),
    parameters: describeToolParameters(entry.schema),
    ...(carriesSource(entry.name) ? {resultMaxBytes: 256 * 1024} : entry.name==='studio_capabilities' ? {resultMaxBytes:128*1024} : {})
  }));
  return {
    list(): PiToolDescriptor[] { return structuredClone(catalog); },
    audit(requestId?: string) { return audit.filter(entry => !requestId || entry.requestId === requestId).map(entry => structuredClone(entry)); },
    async execute(name: string, input: unknown, context: PiToolContext): Promise<unknown> {
      const started = Date.now();
      const row: PiToolAudit = { id: `${context.requestId}:${++sequence}`, requestId: context.requestId, tool: table.has(name) ? name : "unknown_tool", label: table.get(name)?.label, inputSummary:"参数尚未校验", status: "validating", timestamp: new Date(started).toISOString(), startedAt: new Date(started).toISOString() };
      audit.unshift(row); if (audit.length > 200) audit.length = 200;
      const update = (status: string) => { row.status = status; row.timestamp = new Date().toISOString(); };
      let status = "rejected";
      try {
        if (context.signal.aborted) { status = "cancelled"; return { status }; }
        const entry = table.get(name);
        if (!entry) { status = "unknown_tool"; return { status }; }
        if (entry.policy !== "read" && availability(entry) !== "approval_ready") { status = availability(entry); return { status, message: "该能力尚未接入可信用户审批执行链，未执行；模型不能自行批准。" }; }
        const handler = handlers[name];
        if (!handler) { status = "not_connected"; return { status, message: "当前运行环境尚未接入这个后端能力。" }; }
        const args = entry.schema.parse(input) as Record<string, string>;
        if(name==='studio_libtv_generate')orderedInput(args,context.project);
        row.inputSummary=inputSummary(args);
        const executionContext = { ...context, project: structuredClone(context.project) };
        if (entry.policy === "approval") {
          update("awaiting_approval");
          const approved = await options.approve!(name, entry.label, structuredClone(args), { ...executionContext, project: structuredClone(executionContext.project) });
          const decision = approved === true ? "approved" : approved && typeof approved === "object" ? approved.decision : "rejected";
          if (decision !== "approved" || context.signal.aborted) {
            status = context.signal.aborted || decision === "cancelled" ? "cancelled" : decision === "expired" ? "approval_expired" : "denied";
            const message = decision === "expired" ? "审批等待已超过 90 秒，工具未执行。请说明过期情况，不要自动重复请求审批；用户重新提出请求后再继续。" : decision === "disposed" ? "审批服务已关闭，工具未执行。" : status === "cancelled" ? "请求已取消，工具未执行。" : "用户未批准，工具未执行；不要重复请求同一操作的审批。";
            return { status, message };
          }
        }
        update("running");
        const result = await handler(args, executionContext);
        // A nested command can be denied, expired or invalid. Its wrapper
        // must not turn that result into a completed generation receipt.
        if(name==='studio_skill_cli' && result && typeof result==='object' && 'status' in result &&
           typeof result.status==='string' && result.status!=='completed'){
          status=result.status;
          return sanitizePiToolResult(result);
        }
        if (name === "studio_models_discover") row.execution = { kind: "catalog", id: args.connectionId, projectId: context.project.id, baseRevision: context.project.headRevision };
        const effectKinds: Record<string, PiToolExecutionRef["kind"]> = { studio_video_tail:"tail", studio_libtv_generate:"workflow", studio_node_submit: "job", studio_node_resume: "job", studio_job_poll: "job", studio_job_cancel: "job", studio_workflow_start: "workflow", studio_workflow_stop: "workflow", studio_autonomous_start: "autonomous", studio_autonomous_stop: "autonomous" };
        if (effectKinds[name] && result && typeof result === "object" && "id" in result && typeof result.id === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(result.id) && "projectId" in result && result.projectId === context.project.id) {
          const nodeId = "nodeId" in result && typeof result.nodeId === "string" && context.project.graph.nodes.some(node => node.id === result.nodeId) ? result.nodeId : undefined;
          row.execution = { kind: effectKinds[name], id: result.id, projectId: context.project.id, baseRevision: context.project.headRevision, ...(nodeId ? { nodeId } : {}) };
        }
        if (context.signal.aborted) { status = "cancelled"; return { status }; }
        row.outputSummary=outputSummary(name,result);
        status = "completed";
        const clean=sanitizePiToolResult(result,0,carriesSource(name));
        // Only the approved cut tool may attach locally encoded contact sheets.
        // Never loosen ordinary URL redaction or serialize pixels in the audit.
        const nested=name==='studio_skill_cli' && args.command==='studio_editing_match';
        if(name==='studio_editing_match'||nested){
          const raw=nested?(result as any)?.result:result;
          const target=nested?(clean as any)?.result:clean;
          const images=(raw as any)?.imageDataUrls;
          if(Array.isArray(images) && images.length>0 && images.length<=3 && images.every(v=>
            typeof v==='string' && v.length<=420000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+=*$/.test(v))){
            (target as any).imageDataUrls=images;
          }
        }
        return {status,result:clean};
      } catch (error) { status = context.signal.aborted ? "cancelled" : "failed"; const detail = status === "failed" ? publicPiToolFailure(error) : undefined; if (detail) { row.failureCode = detail.code; if (detail.issues?.length) row.failureIssues = detail.issues; } return { status, ...(detail ?? { message: "工具参数或后端调用失败。原始异常及私有数据不会返回模型。" }) }; }
      finally {
        row.outputSummary ??= status==="failed" ? "调用失败，无成功结果" : status==="cancelled" ? "已停止等待，未返回结果" : "未执行，无输出";
        update(status);
        row.durationMs = Math.max(0, Date.now() - started);
        try { await options.archive?.(context.project.id,row); }
        catch { row.archiveFailed=true; } // A persistence error must never repeat an executed tool.
      }
    }
  };
}
export type PiSystemToolRegistry = ReturnType<typeof createPiSystemToolRegistry>;
