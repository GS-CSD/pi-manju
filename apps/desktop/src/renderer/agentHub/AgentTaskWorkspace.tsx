import type { FormEvent, ReactNode } from "react";
import { Activity, History, Send, Terminal } from "lucide-react";
import type { AgentPlan } from "../agentStrategy";

export type ProductionInspectionMode = "live" | "record";

type AgentTaskWorkspaceProps = {
  title: string;
  subtitle: string;
  isRunning: boolean;
  plan: AgentPlan;
  messages: ReactNode;
  command: string;
  artifactCount: number;
  productionActionLabel?: string;
  productionMode?: ProductionInspectionMode;
  error?: string;
  onCommandChange(value: string): void;
  onCommandMode(): void;
  onSubmit(event: FormEvent): void;
  onRetry(): void;
  onOpenSettings(): void;
  onOpenArtifacts?(): void;
  onOpenProduction(): void;
};

export function AgentTaskWorkspace(props: AgentTaskWorkspaceProps): JSX.Element {
  const taskStatus = props.error ? "error" : props.isRunning ? "running" : "connected";
  const taskStatusLabel = props.error ? "执行失败" : props.isRunning ? "执行中" : "已连接";
  const productionIcon = props.productionMode === "record" ? <History size={15} /> : <Activity size={15} />;

  return (
    <section
      aria-label="Chat workspace"
      className={`agenthub-task-workspace${props.error ? " has-error" : ""}`}
    >
      <header className="agenthub-task-header">
        <div>
          <i aria-hidden="true" />
          <span>
            <h1>{props.title}</h1>
            <small>{props.subtitle}</small>
          </span>
        </div>
        <div>
          {props.productionActionLabel ? (
            <button className="production-floor-trigger" onClick={props.onOpenProduction} type="button">
              {productionIcon}
              {props.productionActionLabel}
            </button>
          ) : null}
          {props.artifactCount > 0 && props.onOpenArtifacts ? (
            <button className="agenthub-artifact-peek" onClick={props.onOpenArtifacts} type="button">
              任务产物 / {props.artifactCount}
            </button>
          ) : null}
          <span aria-label="Task status" className={`agenthub-task-status ${taskStatus}`}>
            {taskStatusLabel}
          </span>
        </div>
      </header>

      <ol aria-label="Task plan" className="agenthub-plan-stepper">
        {props.plan.steps.map((step, index) => {
          const statusLabel = step.status === "completed" ? "已完成" : step.status === "running" ? "执行中" : "待执行";
          return (
            <li
              aria-current={step.status === "running" ? "step" : undefined}
              aria-label={`${step.title}：${statusLabel}`}
              className={`status-${step.status}`}
              key={step.id}
            >
              <span aria-hidden="true">{step.status === "completed" ? "✓" : index + 1}</span>
              <strong>{step.title}</strong>
              <small>{statusLabel}</small>
            </li>
          );
        })}
      </ol>

      {props.error ? (
        <section aria-label="Task error" className="agenthub-task-error" role="alert">
          <strong>任务执行失败</strong>
          <p>{props.error}</p>
          <div>
            <button onClick={props.onOpenSettings} type="button">
              查看配置
            </button>
            <button onClick={props.onRetry} type="button">
              重试
            </button>
          </div>
        </section>
      ) : null}

      <div aria-label="Message list" className="message-list">
        {props.messages}
      </div>

      <form aria-label="Jarvis composer" className="jarvis-composer" onSubmit={props.onSubmit}>
        <textarea
          aria-label="Command input"
          onChange={event => props.onCommandChange(event.target.value)}
          placeholder="继续描述调整，或输入新的约束…"
          rows={2}
          value={props.command}
        />
        <footer>
          <button onClick={props.onCommandMode} title="命令行模式" type="button">
            <Terminal size={14} />
            CMD
          </button>
          <button aria-label="发送" disabled={props.isRunning || !props.command.trim()} type="submit">
            <Send size={15} />
          </button>
        </footer>
      </form>
    </section>
  );
}
