import { useEffect, useRef, type ReactNode } from 'react';
import { fullBlenderSceneSchema, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import type { AutomationModel, FullSceneAutomationController } from '../modeling/useFullSceneAutomation';
import { FullSceneAutomationControls } from '../modeling/FullSceneAutomationControls';
import { NodeAgentTaskControls } from './NodeAgentTaskControls';
import './nodeAgentTask.css';

export function NodeAgentTaskDialog({ project, nodeId, controller, model, modelControls, disabled, onClose, onSelect, onHistory }: {
  project: VideoProject; nodeId: string; controller: FullSceneAutomationController; model?: AutomationModel; modelControls: ReactNode;
  disabled?: boolean; onClose(): void; onSelect(id: string): void; onHistory(): void;
}) {
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => { if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) return null;
  const task = controller.task?.nodeId === nodeId ? controller.task : undefined;
  const scope = JSON.stringify(project);
  const running = Boolean(task && (task.status === 'running' || task.settling));
  const blankScene = node.capabilityId === 'model.generate' && node.params.modelingPlan === undefined;
  const existingScene = node.capabilityId === 'model.generate' && fullBlenderSceneSchema.safeParse(node.params.modelingPlan).success;
  return <div className="studio-dialog-backdrop studio-node-task-backdrop"><section ref={panel} role="dialog" aria-modal="true" aria-label="节点 Agent 任务" className="studio-node-task-dialog"  onKeyDown={e => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab') {
        const controls = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, a[href]')].filter(element => element.getClientRects().length > 0);
        const first = controls[0], last = controls.at(-1);
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    }}>
    <header className="studio-node-task-header"><div><span>Agent 自动处理</span><h2>{node.title}</h2></div><button type="button" onClick={onClose}>关闭任务窗口</button></header>
    <div className="studio-node-task-body">
    <p>Agent 根据当前目标和所选模型安排执行、修复与检查。关闭窗口后，任务继续运行。</p>
    {task && task.status !== 'running' && !task.settling && task.currentRevision !== project.headRevision && <p role="status">显示的是旧版本任务记录，不代表当前版本已经完成或验收。</p>}
    {controller.busy && controller.task && controller.task.nodeId !== nodeId && <p role="status">另一个节点的任务正在运行：{project.graph.nodes.find(item=>item.id===controller.task?.nodeId)?.title ?? '其他节点'}，请先查询或停止原任务。</p>}
    <details><summary>查看其他节点与历史任务</summary><label>任务节点<select aria-label="任务节点" value={nodeId} onChange={e => onSelect(e.target.value)}>{project.graph.nodes.map(n => <option key={n.id} value={n.id}>{n.title} · {n.capabilityId}</option>)}</select></label></details>
    <div className="studio-node-task-layout">
      <aside aria-label="固定任务路由" className="studio-node-task-model">
        <h3>{task && controller.busy ? '执行模型' : '本次使用的模型'}</h3>
        {task?.route && controller.busy
          ? <p>{task.route.engine === 'codex' ? 'Codex' : 'Pi'} · {task.route.modelId}</p>
          : modelControls}
        <details><summary>连接与生成设置</summary>
          <p>任务模型：{running && task?.route ? `${task.route.engine} · ${task.route.provider}/${task.route.modelId} · ${task.route.thinkingLevel ?? '默认'}` : model ? `${model.engine} · ${model.model.provider}/${model.model.id} · ${model.thinkingLevel ?? '默认'}` : '请先选择模型'}</p>
          {task?.route && !running && <p>上次任务模型：{task.route.engine} · {task.route.modelId}</p>}
          <p>生成模型：{node.providerBinding ? `${node.providerBinding.connectionId} / ${node.providerBinding.modelId} / ${node.providerBinding.operationId}` : '未绑定生成模型；手写文本沿原链路使用，其余本地步骤按提示交接。'}</p>
        </details>
      </aside>
      <div className="studio-node-task-content">{blankScene || existingScene
        ? <FullSceneAutomationControls controller={controller} nodeId={nodeId} scope={scope} model={model} disabled={disabled} creationMode={blankScene ? 'blank' : 'existing'}/>
        : <NodeAgentTaskControls controller={controller} nodeId={nodeId} scope={scope} model={model} disabled={disabled}/>}</div>
    </div>
    <details className="studio-node-task-history"><summary>历史任务管理</summary><button type="button" onClick={onHistory}>旧自主任务记录与停止</button></details>
    </div>
  </section></div>;
}
