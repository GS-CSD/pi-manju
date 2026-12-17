import type { FormEvent } from "react";
import { Send, Terminal } from "lucide-react";
import { AGENT_HUB_DOMAINS } from "./agentHubModel";

type AgentHubHomeProps = {
  command: string;
  isRunning: boolean;
  onCommandChange(value: string): void;
  onSubmit(event: FormEvent): void;
  onCommandMode(): void;
};

export function AgentHubHome({
  command,
  isRunning,
  onCommandChange,
  onSubmit,
  onCommandMode
}: AgentHubHomeProps): JSX.Element {
  return (
    <section aria-label="AgentHub home" className="agenthub-home">
      <div className="agenthub-home-inner">
        <div className="agenthub-home-status">
          <strong>AGENTHUB ONLINE</strong>
          <span>8 个能力域 · 自动路由</span>
        </div>
        <h1>告诉 pi-漫剧 你的目标</h1>
        <p>无需选择 Agent。系统会解析目标、建立计划，并在执行前展示关键步骤。</p>
        <form aria-label="Jarvis composer" className="agenthub-home-composer" onSubmit={onSubmit}>
          <textarea
            aria-label="Command input"
            maxLength={20_000}
            onChange={event => onCommandChange(event.target.value)}
            placeholder="输入任务目标、约束条件或期望产物…"
            rows={4}
            value={command}
          />
          <footer>
            <div>
              <button onClick={onCommandMode} title="命令模式" type="button">
                <Terminal size={14} />
                CMD
              </button>
            </div>
            <button aria-label="发送目标" disabled={isRunning || !command.trim()} title="发送目标" type="submit">
              <Send size={16} />
            </button>
          </footer>
        </form>
        <div className="agenthub-domain-heading">
          <strong>当前可用能力</strong>
          <span>仅展示 · 系统自动调用</span>
        </div>
        <section aria-label="AgentHub capability domains" className="agenthub-domain-grid">
          {AGENT_HUB_DOMAINS.map(domain => (
            <article data-testid="agenthub-domain" key={domain.id}>
              <span>{domain.initials}</span>
              <strong>{domain.title}</strong>
              <p>{domain.description}</p>
            </article>
          ))}
        </section>
      </div>
    </section>
  );
}
