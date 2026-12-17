import { useEffect, useMemo, useRef, useState } from "react";
import { Clock3, Film, FolderOpen, Image as ImageIcon, Search, Trash2, X } from "lucide-react";
import type { CanvasWorkflowRun, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import { historyWithCurrent, historyHasPendingTasks, projectDisplayStatus, projectHistoryThumbnail } from "./projectHistory";
import { previewImageUri } from "../previewImageUri";
import { StudioExecutionLogs } from "../StudioExecutionLogs";
import { StudioNodeHistoryView } from "../StudioNodeHistoryView";
import { StudioChatHistoryView } from "../agents/StudioChatHistoryView";
import "./projectHistory.css";

export type HistoryTab = "projects" | "tasks" | "chat" | "nodes";
export function ProjectHistoryDialog({ project, entries, initialTab, disabled, loading, error, warnings, bridge, run, localError, onClose, onOpen, onRemove, onRefresh, onImportExample, onGenerated }: {
  project: VideoProject; entries: VideoProject[]; initialTab: HistoryTab; disabled: boolean; loading: boolean; error: string; warnings: string[];
  bridge?: VideoStudioBridge; run?: CanvasWorkflowRun; localError: string;
  onClose(): void; onOpen(project: VideoProject): void; onRemove(id: string): void; onRefresh(): void;
  onImportExample(): void; onGenerated(): void;
}) {
  const [tab, setTab] = useState(initialTab);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("updated");
  const [removing, setRemoving] = useState("");
  const dialog = useRef<HTMLElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    return () => { if (previousFocus.current?.isConnected) previousFocus.current.focus(); };
  }, []);
  const projects = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    const candidates = historyWithCurrent(project, entries).filter(item => (!search || `${item.title} ${item.brief.prompt}`.toLocaleLowerCase().includes(search))
      && (filter === "all" || (filter === "pending" ? historyHasPendingTasks(item) : filter === "edited" ? item.timeline.clips.length > 0 : !item.timeline.clips.length && !Object.keys(item.assetIndex).length)));
    return candidates.sort((a, b) => a.id === project.id ? -1 : b.id === project.id ? 1 : sort === "title" ? a.title.localeCompare(b.title, "zh-CN") : Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  }, [project, entries, query, filter, sort]);
  const counts = historyWithCurrent(project, entries);
  const label = { projects: "项目历史", tasks: "执行记录", chat: "Agent 对话", nodes: "节点历史" };
  return <div className="studio-history-backdrop" onClick={onClose}>
    <section ref={dialog} className="studio-project-history" role="dialog" aria-modal="true" aria-label="历史记录" onClick={event => event.stopPropagation()} onKeyDown={event => {
      if (event.key === "Escape") { event.stopPropagation(); onClose(); }
      if (event.key === "Tab") {
        const focusable = [...dialog.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')];
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
      <header className="project-history-header"><button type="button" aria-label="关闭历史记录" onClick={onClose}><X size={20} /></button></header>
      <nav className="project-history-tabs" aria-label="历史分类" role="tablist" onKeyDown={event => {
        const tabs: HistoryTab[] = ["projects", "tasks", "chat", "nodes"];
        const next = event.key === "ArrowRight" ? tabs[(tabs.indexOf(tab) + 1) % tabs.length] : event.key === "ArrowLeft" ? tabs[(tabs.indexOf(tab) + tabs.length - 1) % tabs.length] : event.key === "Home" ? "projects" : event.key === "End" ? "nodes" : undefined;
        if (next) { event.preventDefault(); setTab(next); document.getElementById(`history-tab-${next}`)?.focus(); }
      }}>{(["projects", "tasks", "chat", "nodes"] as const).map(value => <button type="button" key={value} role="tab" id={`history-tab-${value}`} aria-controls={`history-panel-${value}`} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)}>{label[value]}</button>)}</nav>
      <div role="tabpanel" id={`history-panel-${tab}`} aria-labelledby={`history-tab-${tab}`}>
        {tab === "projects" ? <>
          <div className="history-summary"><span><FolderOpen size={16} /> {counts.length} 个本机项目</span><span><Clock3 size={16} /> {counts.filter(historyHasPendingTasks).length} 个项目任务待核对</span></div>
          <p className="history-hint">{bridge?.loadProjectLibrary ? "数据来源：本机 SQLite。" : ""}保留最近 20 个项目的最新状态，不是逐步撤销或云备份。打开项目保留任务 ID，不会自动重新提交模型。</p>
          <div className="history-controls"><label className="history-search"><Search size={17} /><input aria-label="搜索历史项目" value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索标题或创作需求" /></label>
            <select aria-label="筛选历史项目" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">全部项目</option><option value="pending">任务待核对</option><option value="edited">已有剪辑</option><option value="draft">草稿</option></select>
            <select aria-label="历史项目排序" value={sort} onChange={event => setSort(event.target.value)}><option value="updated">最近更新</option><option value="title">项目名称</option></select>
            <button type="button" disabled={loading} onClick={onRefresh}>刷新列表</button>
          </div>
          {warnings.map(warning => <p className="history-notice" role="status" key={warning}>{warning}</p>)}
          {error && <p className="history-error" role="alert">{error}</p>}
          {disabled && <p className="history-notice">当前有任务或素材操作尚未结束，可以查看记录，暂不能切换或移除项目。</p>}
          <div className="project-history-grid">{projects.map(item => {
            const uri = projectHistoryThumbnail(item);
            const preview = uri && previewImageUri(uri);
            const usablePreview = preview && (preview.startsWith("/") || (typeof location !== "undefined" && location.protocol === "file:"));
            const current = item.id === project.id;
            return <article key={item.id} className={`project-history-card${current ? " is-current" : ""}`}>
              <div className="history-project-cover">{usablePreview ? <img loading="lazy" src={preview} alt={`${item.title}缩略图`} onError={event => { event.currentTarget.style.display = "none"; }} /> : <Film size={30} />}<span>{projectDisplayStatus(item)}</span>{current && <b>当前项目</b>}</div>
              <div className="history-card-content"><strong title={item.title}>{item.title}</strong><p>{item.brief.prompt}</p><small>{new Date(item.updatedAt).toLocaleString()}</small><div className="history-project-stats"><span>{item.graph.nodes.length} 节点</span><span><ImageIcon size={13} /> {Object.keys(item.assetIndex).length} 素材</span><span>{item.timeline.clips.length} 片段</span></div>
                <div className="history-card-actions"><button type="button" aria-label={`打开项目 ${item.title}`} disabled={current || disabled || loading} onClick={() => onOpen(item)}>{current ? "正在编辑" : "打开项目"}</button>
                  {!current && <button className="history-remove" type="button" aria-label={`移除历史 ${item.title}`} disabled={disabled || loading} onClick={() => setRemoving(removing === item.id ? "" : item.id)}><Trash2 size={15} /></button>}</div>
                {removing === item.id && <div className="history-remove-confirm"><p>只移除列表记录，不删除素材、后台任务或原始文件。</p><button type="button" disabled={disabled || loading} onClick={() => { onRemove(item.id); setRemoving(""); }}>确认移除 {item.title}</button><button type="button" onClick={() => setRemoving("")}>取消移除</button></div>}
              </div>
            </article>;
          })}</div>
          {!projects.length && <div className="history-empty"><Search size={28} /><strong>没有匹配的项目</strong><p>试试其他关键词，或重置筛选。</p><button type="button" onClick={() => { setQuery(""); setFilter("all"); }}>重置搜索和筛选</button></div>}
          <footer className="history-footer"><button type="button" disabled={loading || disabled} onClick={onImportExample}>{loading ? "正在导入示例…" : "导入《异兽迷城》示例"}</button><button type="button" onClick={onGenerated}>查看当前项目生成素材</button><small>示例只在点击时读取；媒体仍依赖本机素材存储或有效地址。</small></footer>
        </> : tab === "tasks" ? <StudioExecutionLogs embedded project={project} bridge={bridge} run={run} localError={localError} onClose={onClose} /> : tab === "nodes" ? <StudioNodeHistoryView project={project} projects={counts} bridge={bridge} /> : <StudioChatHistoryView project={project} projects={counts} bridge={bridge} />}
      </div>
    </section>
  </div>;
}
