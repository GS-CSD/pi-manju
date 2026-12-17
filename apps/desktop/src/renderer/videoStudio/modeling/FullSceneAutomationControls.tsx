import {taskFailureMessage} from './sceneFailure';
import {StopNodeTaskButton} from '../agents/StopNodeTaskButton';
import { useRef } from 'react';
import type { AutomationModel, FullSceneAutomationController } from './useFullSceneAutomation';
import { automationStatus, automationPhase, automationEvent } from './fullSceneAutomationLabels';
import { NODE_TASK_POLICY } from '../agents/nodeTaskDefaults';

export function FullSceneAutomationControls({ controller, nodeId, scope, model, modelName, disabled, creationMode = 'existing' }: {
  controller: FullSceneAutomationController; nodeId: string; scope: string; model?: AutomationModel; modelName?: string; disabled?: boolean; creationMode?: 'blank' | 'existing';
}) {
  const modelKey = JSON.stringify(model);
  const liveScope = useRef(''); liveScope.current = JSON.stringify([nodeId, scope, modelKey, creationMode]);
  const task = controller.task?.nodeId === nodeId ? controller.task : undefined;
  const movie = task?.lastRun?.movie;
  const blank = creationMode === 'blank';
  // Adopted first-source revisions change the next action, never the active session's identity.
  const activeBlank = task?.creationMode === 'blank' && (task.status === 'running' || task.settling);
  const title = (activeBlank || blank) ? '从空白创作并生成视频' : '自动修复与视频交付';
  return <section aria-label={title} style={{ minWidth: 0, overflowWrap: 'anywhere', padding: 12 }}>
    <h3>{title}</h3>
    {(activeBlank || blank) && <p>同一 Agent 会话从当前节点目标和项目需求起稿，编写完整 Blender Python、实际执行、看图修改并导出视频；不会先另开会话生成草案。</p>}
    <details><summary>查看任务模型</summary><p>{task?.route ? '任务固定模型：' : '下一次任务模型：'}{task?.route ? `${task.route.engine} · ${task.route.provider}/${task.route.modelId} · ${task.route.thinkingLevel ?? '默认思考级别'}` : <>{model ? `${modelName ?? model.model.id} · ${model.engine} · ${model.model.provider}/${model.model.id} · ${model.thinkingLevel ?? '默认思考级别'}` : '请先选择任务模型'}</>}</p></details>
    {!blank && <p>下一次任务将继续修订已有源码，不会再次从空白创作。</p>}
    <p>渲染计划、修复、取证和导出由 Agent 决定；已有可信设置不暗降。验证通过后自动把 MP4 回填画布。遇到需要人工处理的问题会暂停交接。</p>
    <details><summary>安全限制与费用说明</summary><p>后台固定上限：修复 {NODE_TASK_POLICY.maxRepairs} 次、工具 {NODE_TASK_POLICY.maxToolCalls} 次、任务控制模型请求 {NODE_TASK_POLICY.maxToolCalls + 1} 次、总时长 {NODE_TASK_POLICY.maxDurationMs / 60000} 分钟。模型不能扩大权限或预算。可能产生费用或消耗订阅额度，价格未知，不保证金额封顶。</p></details>
    {task?.renderConstraints && <p>任务渲染目标：{task.renderConstraints.engine} · 最低采样 {task.renderConstraints.samples}{task.renderConstraints.device && ` · ${task.renderConstraints.device}`}</p>}
    <div hidden={Boolean(task && controller.busy)}>
    {!model && <p className="studio-node-task-hint">选择模型后即可开始处理。</p>}
    <button className="studio-node-task-start" type="button" disabled={disabled || !controller.available || controller.busy || !model} onClick={() => { const authorizedScope = liveScope.current; void controller.startSceneAuto(nodeId, model!, () => liveScope.current === authorizedScope); }}>{blank ? '开始创作视频' : '继续修订视频'}</button>
    </div>
    {controller.busy && (!controller.task || task) && <StopNodeTaskButton key={task?.id ?? 'starting'} stop={controller.stop}/>}
    {controller.waitingForAgent && <p role="status">正在等待当前 Agent 请求结束，空闲后自动启动。最多等待 5 分钟，停止等待不影响原请求。</p>}
    {controller.error && <p role="alert">{controller.error}</p>}
    {!controller.waitingForAgent && task && <><p role="status">{automationStatus[task.status]} · {task.status !== 'running' && task.settling ? '正在收尾已提交的操作' : automationPhase[task.phase]} · 模型请求 {task.modelCalls ?? 0}/{task.policy.maxToolCalls + 1} · 工具 {task.toolCalls}/{task.policy.maxToolCalls} · 修复 {task.repairs}/{task.policy.maxRepairs}</p>
      {(task.error || task.message) && <p>{task.error ? (taskFailureMessage(task)) : task.message}</p>}
      <ol>{task.history.slice(-5).map((entry, index) => <li key={index}>{automationEvent[entry.code] ?? automationPhase[entry.phase]}</li>)}</ol>
      <details><summary>查看完整运行记录</summary>{task.error && <p>{task.error}</p>}<ol>{task.history.map((entry, index) => <li key={index}>{entry.at} · {entry.code}</li>)}</ol></details>
      {task.lastRun?.files?.blend && <a href={task.lastRun.files.blend} download>下载 .blend 工程</a>}
      {movie?.status === 'succeeded' && movie.video && <><video controls src={movie.video} style={{ maxWidth: '100%' }}/><a href={movie.video} download>下载真实 MP4</a></>}
    </>}
    <p>仅关键帧抽样视觉复核，不等于全片独立验收；完整视频通过技术验证不代表全片视觉或音频验收。</p>
  </section>;
}
