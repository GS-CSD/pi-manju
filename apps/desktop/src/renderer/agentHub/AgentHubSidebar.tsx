import { useState } from "react";
import { FolderKanban, History, Home, Menu, Plus } from "lucide-react";
import type { AgentHubView } from "./agentHubModel";

export type RecentTaskView = {
  id: string;
  title: string;
  subtitle: string;
  active: boolean;
};

type AgentHubSidebarProps = {
  view: AgentHubView;
  tasks: readonly RecentTaskView[];
  artifactCount: number;
  onHome(): void;
  onNewTask(): void;
  onTask(taskId: string): void;
  onArtifacts?(): void;
};

export function AgentHubSidebar({
  view,
  tasks,
  artifactCount,
  onHome,
  onNewTask,
  onTask,
  onArtifacts
}: AgentHubSidebarProps): JSX.Element {
  const [moreOpen, setMoreOpen] = useState(false);
  const hasTasks = tasks.length > 0;
  const hasArtifacts = artifactCount > 0;
  const canOpenArtifacts = hasArtifacts && Boolean(onArtifacts);
  const openLatestTask = (): void => {
    const latestTask = tasks[0];
    if (latestTask) {
      onTask(latestTask.id);
    }
  };
  const entries = [
    { id: "home", label: "首页", icon: Home, action: onHome, disabled: false },
    { id: "new", label: "新任务", icon: Plus, action: onNewTask, disabled: false },
    { id: "task", label: "任务记录", icon: History, action: openLatestTask, disabled: !hasTasks },
    {
      id: "artifacts",
      label: `产物库${hasArtifacts ? ` (${artifactCount})` : ""}`,
      icon: FolderKanban,
      action: onArtifacts,
      disabled: !canOpenArtifacts
    }
  ] as const;

  return (
    <aside aria-label="AgentHub sidebar" className="agenthub-sidebar">
      <span className="agenthub-sidebar-label">Workspace</span>
      <nav aria-label="Workspace Index" className="agenthub-desktop-index">
        {entries.map(entry => {
          const Icon = entry.icon;
          const active = entry.id === "home" ? view === "home" : entry.id === "task" ? view === "task" : false;
          return (
            <button
              aria-current={active ? "page" : undefined}
              disabled={entry.disabled}
              key={entry.id}
              onClick={entry.disabled ? undefined : entry.action}
              type="button"
            >
              <Icon size={15} />
              <span>{entry.label}</span>
            </button>
          );
        })}
      </nav>

      {hasTasks ? (
        <section aria-label="最近任务" className="agenthub-recent-tasks">
          <strong>最近任务</strong>
          {tasks.map(task => (
            <button aria-current={task.active ? "page" : undefined} key={task.id} onClick={() => onTask(task.id)} type="button">
              <b>{task.title}</b>
              <span>{task.subtitle}</span>
            </button>
          ))}
        </section>
      ) : null}

      <nav aria-label="Mobile workspace navigation" className="agenthub-mobile-index">
        <button aria-current={view === "home" ? "page" : undefined} onClick={onHome} type="button">
          <Home size={15} />
          <span>首页</span>
        </button>
        <button
          aria-current={view === "task" ? "page" : undefined}
          disabled={!hasTasks}
          onClick={hasTasks ? openLatestTask : undefined}
          type="button"
        >
          <History size={15} />
          <span>任务</span>
        </button>
        <button disabled={!canOpenArtifacts} onClick={canOpenArtifacts ? onArtifacts : undefined} type="button">
          <FolderKanban size={15} />
          <span>产物{hasArtifacts ? ` ${artifactCount}` : ""}</span>
        </button>
        <button aria-expanded={moreOpen} onClick={() => setMoreOpen(value => !value)} type="button">
          <Menu size={15} />
          <span>更多</span>
        </button>
      </nav>

      {moreOpen ? (
        <div className="agenthub-mobile-more">
          <button
            onClick={() => {
              setMoreOpen(false);
              onNewTask();
            }}
            type="button"
          >
            <Plus size={15} />
            新任务
          </button>
        </div>
      ) : null}
    </aside>
  );
}
