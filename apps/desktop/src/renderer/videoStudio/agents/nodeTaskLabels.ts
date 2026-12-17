export const nodeTaskStatus: Record<string, string> = { running: '进行中', completed: '节点任务完成', needs_attention: '需要处理', cancelled: '已停止' };
export const nodeTaskPhase: Record<string, string> = { rendering: '执行节点', repairing: '修正内容', reviewing: '复核实际结果', exporting: '交付结果', finished: '任务结束' };
const errors: Record<string, string> = {
  BUSY: '已有任务仍在运行或收尾，请先查看原任务。',
  ENGINE_UNSUPPORTED: '所选引擎或账号尚不支持持续工具任务；未切换模型。',
  MODEL_UNAVAILABLE: '所选任务模型不可用，请检查原连接。',
  GENERATION_MODEL_UNAVAILABLE: '节点的生成模型或协议尚不可用，请检查原模型绑定。',
  GENERATION_APPROVAL_REQUIRED: '请先为此节点确认完整的生成模型和协议。',
  UPSTREAM_REQUIRED: '上游输入尚未就绪，请先完成原依赖节点。',
  STALE: '项目已发生变化，任务已停止以保留你的修改。',
  MODEL_BUDGET: '已到后台模型请求上限，保留当前结果。',
  GENERATION_BUDGET: '已到后台生成提交上限，保留当前结果。',
  TOOL_BUDGET: '已到后台工具上限，保留当前结果。',
  REPAIR_BUDGET: '已到后台修复上限，保留当前结果。',
  TIMEOUT: '已到后台时限，后续调用已停止。',
  INCOMPLETE: '模型会话已结束，节点尚未完成规定的交付。',
  INTERRUPTED: '服务曾中断；未重放可能计费的调用。',
  EVIDENCE_CHANGED: '交付证据已改变，旧复核不代表当前结果。',
  LEGACY_ENTRY_RETIRED: '请使用统一节点任务入口；旧运行记录仍可查看和停止。'
};
export function nodeTaskError(message: string): string {
  if(message==='FULL_SCENE_AUTOMATION_FRAMES_REQUIRED')return '分镜首帧尚未全部就绪，未启动建模。';
  if(message==='FULL_SCENE_AUTOMATION_REFERENCE_CHANGED')return '分镜参考图已变化，请重新核对后再授权。';
  if (message === 'FULL_SCENE_AUTOMATION_BUSY' || message === 'FULL_SCENE_BUSY')
    return '另一个任务正在运行或收尾，本次未重复启动。请查看进度与记录。';
  return message.startsWith('NODE_AGENT_TASK_') ? errors[message.slice('NODE_AGENT_TASK_'.length)] ?? '任务需要处理，请查看运行记录；当前版本与结果已保留。' : message;
}
