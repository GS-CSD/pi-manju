import {StopNodeTaskButton} from './StopNodeTaskButton';
import { useRef } from 'react';
import type { AutomationModel, FullSceneAutomationController } from '../modeling/useFullSceneAutomation';
import { nodeTaskPhase, nodeTaskStatus, nodeTaskError } from './nodeTaskLabels';
import { NODE_TASK_POLICY, NODE_TASK_MAX_GENERATIONS } from './nodeTaskDefaults';

export function NodeAgentTaskControls({ controller, nodeId, scope, model, disabled }: {
  controller: FullSceneAutomationController; nodeId: string; scope: string; model?: AutomationModel; disabled?: boolean;
}) {
  const key = JSON.stringify([nodeId, scope, model]);
  const live = useRef(key); live.current = key;
  const task = controller.task?.nodeId === nodeId ? controller.task : undefined;
  return <section aria-label="节点任务" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <h3>{task && controller.busy ? '执行进度' : '交给 Agent 处理'}</h3>
    <details className="studio-node-task-guidance"><summary>处理范围与人工交接</summary>
    <p>仅在当前节点和版本内执行；保留原始需求、模型绑定、规格和参考输入。未知生成不自动重发。</p>
    <p>本地导入、浏览器录制、代码视频、剪辑和试听可能需要人工交接；不会把链接、元数据或抽样帧当作全片验收。</p></details>
    <details><summary>安全限制与费用说明</summary><p>后台固定上限：生成提交 {NODE_TASK_MAX_GENERATIONS} 次、修复 {NODE_TASK_POLICY.maxRepairs} 次、工具 {NODE_TASK_POLICY.maxToolCalls} 次、任务控制模型请求 {NODE_TASK_POLICY.maxToolCalls + 1} 次、总时长 {NODE_TASK_POLICY.maxDurationMs / 60000} 分钟。模型不能扩大权限或预算；生成服务内部请求、分段和轮询可能另行计费。价格未知，不承诺金额封顶。</p></details>
    <div hidden={Boolean(task && controller.busy)}>
    {!model && <p className="studio-node-task-hint">选择模型后即可开始处理。</p>}
    <button className="studio-node-task-start" type="button" disabled={disabled || controller.busy || !controller.nodeAvailable || !model} onClick={() => {
      const authorized = live.current;
      void controller.startNode(nodeId, model!, NODE_TASK_POLICY, NODE_TASK_MAX_GENERATIONS, () => live.current === authorized);
    }}>开始处理</button>
    </div>
    {controller.busy && (!controller.task || task) && <StopNodeTaskButton key={task?.id ?? 'starting'} stop={controller.stop}/>}
    {controller.error && <p role="alert">{nodeTaskError(controller.error)}</p>}
    {task && <><p role="status">{nodeTaskStatus[task.status]} · {nodeTaskPhase[task.phase]}{task.settling ? ' · 正在收尾已提交操作' : ''} · 生成 {task.generations ?? 0}/{task.maxGenerations ?? '—'}</p><p>{task.message || (task.error && nodeTaskError(task.error))}</p><details><summary>查看完整运行记录</summary><ol>{task.history.map((entry, index) => <li key={index}>{entry.at} · {entry.code}</li>)}</ol></details></>}
  </section>;
}
