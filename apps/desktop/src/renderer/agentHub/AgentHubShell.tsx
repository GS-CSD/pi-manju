import type { ReactNode } from "react";
import { ArrowLeft, Settings2 } from "lucide-react";

type AgentHubShellProps = {
  sidebar: ReactNode;
  children: ReactNode;
  contextPanel?: ReactNode;
  title: string;
  onOpenSettings(): void;
  onReturnToLauncher(): void;
};

export function AgentHubShell({
  sidebar,
  children,
  contextPanel,
  title,
  onOpenSettings,
  onReturnToLauncher
}: AgentHubShellProps): JSX.Element {
  return (
    <main
      aria-label="Jarvis AgentHub workspace"
      className={`jarvis-agenthub-workspace${contextPanel ? " has-context-panel" : ""}`}
    >
      <header className="agenthub-topbar">
        <div className="agenthub-product">
          <span aria-hidden="true">J</span>
          <strong>pi-漫剧</strong>
        </div>
        <span className="agenthub-workspace-title">{title}</span>
        <div className="agenthub-topbar-actions">
          <button aria-label="切换工作区" onClick={onReturnToLauncher} title="切换工作区" type="button">
            <ArrowLeft size={16} />
          </button>
          <button aria-label="设置" onClick={onOpenSettings} title="设置" type="button">
            <Settings2 size={16} />
          </button>
        </div>
      </header>
      {sidebar}
      <section className="agenthub-main-region">{children}</section>
      {contextPanel}
    </main>
  );
}
