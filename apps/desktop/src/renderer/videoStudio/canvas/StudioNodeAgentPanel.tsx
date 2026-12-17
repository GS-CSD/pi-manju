import { useId, type ReactNode } from 'react';
import { ChevronDown, Sparkles } from 'lucide-react';
import './studioNodeAgentPanel.css';

export type StudioNodeAgentAction = {
  label: string;
  ariaLabel?: string;
  description?: string;
  onClick(): void;
  disabled?: boolean;
};

export type StudioNodeAgentPanelProps = {
  primaryAction: StudioNodeAgentAction;
  secondaryActions?: StudioNodeAgentAction[];
  moreAction?: StudioNodeAgentAction;
  executionAction?: StudioNodeAgentAction;
  nodeId: string;
  progress?: ReactNode;
  trace?: ReactNode;
  notice?: string;
};

function AgentAction({ action, primary = false }: { action: StudioNodeAgentAction; primary?: boolean }) {
  const descriptionId = useId();
  return <div className="studio-node-agent-panel__action">
    <button type="button" className={`studio-node-agent-panel__button${primary ? ' studio-node-agent-panel__button--primary' : ''}`}
      aria-label={action.ariaLabel} aria-describedby={action.description ? descriptionId : undefined}
      disabled={action.disabled} onClick={action.onClick}>
      {primary && <Sparkles size={15} aria-hidden="true" />}<span>{action.label}</span>
    </button>
    {action.description && <p className="studio-node-agent-panel__description" id={descriptionId}>{action.description}</p>}
  </div>;
}

export function StudioNodeAgentPanel({ primaryAction, secondaryActions = [], moreAction, executionAction, nodeId, progress, trace, notice }: StudioNodeAgentPanelProps) {
  const headingId = useId();
  return <section className="studio-node-agent-panel" aria-labelledby={headingId}>
    <header className="studio-node-agent-panel__header">
      <h3 id={headingId}>节点助手</h3><span className="studio-node-agent-panel__badge">当前画布 Agent</span>
    </header>
    <div className="studio-node-agent-panel__actions">
      <AgentAction action={primaryAction} primary />
      {secondaryActions.length > 0 && <div className="studio-node-agent-panel__secondary">
        {secondaryActions.slice(0, 2).map((action, index) => <AgentAction key={index} action={action} />)}
      </div>}
    </div>
    <p className="studio-node-agent-panel__hint">{executionAction ? '分析仅准备请求；自动处理需单次授权，之后步骤由 Agent 决定。' : '先准备请求，发送后才调用模型。修改先审阅，生成另行批准。'}</p>
    {executionAction && <div className="studio-node-agent-panel__execution"><AgentAction action={executionAction}/></div>}
    {notice && <p className="studio-node-agent-panel__notice" role="status">{notice}</p>}
    {progress != null && <details className="studio-node-agent-panel__details">
      <summary>规划进度<ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="studio-node-agent-panel__detail-body">{progress}</div>
    </details>}
    <details className="studio-node-agent-panel__details">
      <summary>更多操作与记录<ChevronDown size={14} aria-hidden="true" /></summary>
      <div className="studio-node-agent-panel__detail-body">
        {secondaryActions.slice(2).map((action, index) => <AgentAction key={index} action={action} />)}
        {moreAction && <AgentAction action={moreAction} />}
        <div className="studio-node-agent-panel__technical"><span>技术节点 ID</span><code>{nodeId}</code></div>
        {trace != null && <div className="studio-node-agent-panel__trace">{trace}</div>}
      </div>
    </details>
  </section>;
}
