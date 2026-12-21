import { z } from 'zod';

const messages = {
  workflow_not_ready:"工作流尚未满足执行条件，未发起审批。请核对当前分镜、执行范围和生成参数。",
  libtv_duplicate:'本轮已经提交过 LibTV 任务，请查询原流程，勿重复生成。',
  tool_input_invalid: "工具参数未通过校验，请根据 issues 修正字段类型、格式或必填项后重试。",
  tool_execution_failed: "工具执行失败，后端未完成本次操作；请根据当前请求和工具返回的 issues 修正后重试。",
  canvas_binding_invalid: "模型绑定未通过校验。请从 studio_capabilities 或 studio_libtv_models 复制完整的 connectionId、modelId、operationId，并为目标节点提交 bindProvider。未修改画布。",
  canvas_proposal_invalid: "画布编辑草案格式无效，请根据 issues 修正 ProjectPatchProposal 后重新提交。根对象只能包含 baseRevision、summary、operations、affectedNodeIds、missingInputs 及可选成本字段；sourceRequest 只能放在首个 setBrief 操作中。",
  scene_plan_invalid: "3D 场景参数未通过校验，请根据 issues 中的字段规则修正并重新提交同一建模方案，保留建模与连续运镜。",
  scene_plan_json_invalid: "planJson 必须是合法的 JSON 场景对象；修正 JSON 格式后重新调用 studio_web_scene_draft，不要删掉建模节点。",
  scene_plan_empty: "3D 建模草案没有可见对象，无法生成场景；请至少提交一个对象，并保留楼梯、地面或主体等实际建模内容。",
  workspace_not_configured: "尚未配置 Pi 文件工作区。请在本机设置 JARVIS_PI_WORKSPACE_ROOT 后重启 Electron 后端；不要改用主目录或其他未授权路径。",
  workspace_root_invalid: "工作区配置无效。请使用存在的专用目录的真实绝对路径，不使用符号链接、系统根目录或整个主目录，然后重启 Electron 后端。",
  workspace_path_denied: "路径不在允许范围：仅支持工作区内相对路径（根目录用 .），拒绝隐藏路径、凭据文件、符号链接与硬链接内容。请使用允许的普通文件。",
  workspace_not_found: "工作区内未找到这个文件或目录。请先列出允许目录，再使用返回的相对路径。",
  workspace_file_limit: "只允许读取不超过 64 KiB 的普通文本文件。请缩小文件或选择较小的文本文件。",
  workspace_binary: "文件不是受支持的 UTF-8 文本，未返回内容。请提供 UTF-8 文本文件。",
  workspace_access_denied: "本机文件权限不允许访问此路径。请由用户检查目录和文件权限，Pi 不会自行修改权限。",
  workspace_changed: "读取期间文件或路径已变化，已停止本次读取。请确认文件稳定后重新请求并审批。",
  workspace_permission_denied: "宿主安全授权检查未通过，文件操作未继续。请检查本机权限状态并重新请求审批。",
} as const;
export type PiToolErrorCode = keyof typeof messages;
/** Only finite, host-owned error codes may be exposed to a model. Never include raw exceptions. */
export class PiToolError extends Error {
  constructor(public readonly code: PiToolErrorCode) { super(messages[code]); this.name = "PiToolError"; }
}
export type PiToolValidationIssue = { path: string; code: string; message: string };
export class PiToolValidationError extends PiToolError {
  readonly #issues: ReadonlyArray<Readonly<PiToolValidationIssue>>;
  constructor(issues: PiToolValidationIssue[], code: PiToolErrorCode = 'scene_plan_invalid') {
    super(code);
    this.#issues = Object.freeze(issues.map(issue => Object.freeze({ ...issue })));
  }
  get issues() { return this.#issues; }
}
export function piToolErrorMessage(code: unknown): string | undefined {
  return typeof code === "string" && Object.hasOwn(messages, code) ? messages[code as PiToolErrorCode] : undefined;
}
function zodIssues(error: z.ZodError): ReadonlyArray<Readonly<PiToolValidationIssue>> {
  return error.issues.slice(0, 12).map(issue => ({
    path: issue.path.map(part => typeof part === 'number' ? String(part) : part).join('.') || '$',
    code: issue.code,
    message: issue.code === 'invalid_type' ? `应为 ${issue.expected}`
      : issue.code === 'unrecognized_keys' ? '包含不支持的字段'
      : issue.code === 'invalid_enum_value' ? `允许值：${issue.options.join('、')}`
      : issue.code === 'too_small' ? `长度或数值不能小于 ${issue.minimum}`
      : issue.code === 'too_big' ? `长度或数值不能大于 ${issue.maximum}`
      : '格式不符合工具参数契约'
  }));
}

export function publicPiToolFailure(error: unknown): { code: PiToolErrorCode; message: string; issues?: ReadonlyArray<Readonly<PiToolValidationIssue>> } {
  if (error instanceof PiToolError) {
    const message = piToolErrorMessage(error.code)!;
    return { code: error.code, message, ...(error instanceof PiToolValidationError ? { issues: error.issues } : {}) };
  }
  if (error instanceof z.ZodError) return { code: 'tool_input_invalid', message: messages.tool_input_invalid, issues: zodIssues(error) };
  return { code: 'tool_execution_failed', message: messages.tool_execution_failed };
}
