import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, CircleAlert, Filter, RefreshCw, Search, ShieldCheck, UserRound } from "lucide-react";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { PiToolDescriptor } from "../../../agent/tools/systemTools";
import type { PiWorkspaceStatus } from "../../../agent/tools/workspaceTools";
import "./piToolsPanel.css";

type ToolFilter = "all" | "connected" | "approval" | "unavailable" | "user_only";

const availabilityMeta: Record<PiToolDescriptor["availability"], { label: string; filter: ToolFilter; icon: typeof Check }> = {
  ready: { label: "已接入 · 可查询", filter: "connected", icon: Check },
  approval_ready: { label: "已接入 · 需审批", filter: "connected", icon: ShieldCheck },
  not_connected: { label: "当前环境未接入", filter: "unavailable", icon: CircleAlert },
  approval_not_connected: { label: "待接入审批链", filter: "approval", icon: CircleAlert },
  user_only: { label: "用户控制面", filter: "user_only", icon: UserRound }
};

const filterLabels: Record<ToolFilter, string> = { all: "全部", connected: "已接入", approval: "待接入", unavailable: "未接入", user_only: "用户控制" };

function toolGroup(tool: PiToolDescriptor): string {
  return tool.name.startsWith("studio_") ? "创作与画布" : "系统与工作区";
}

function statusRank(tool: PiToolDescriptor): number {
  return tool.availability === "ready" || tool.availability === "approval_ready" ? 0 : tool.availability === "user_only" ? 1 : 2;
}

export function PiToolsPanel({ bridge }: { bridge: VideoStudioBridge }) {
  const [tools, setTools] = useState<PiToolDescriptor[]>([]);
  const [workspace, setWorkspace] = useState<PiWorkspaceStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [workspaceError, setWorkspaceError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ToolFilter>("all");
  const generation = useRef(0);

  useEffect(() => {
    setTools([]); setWorkspace(undefined); setBusy(false); setError(""); setWorkspaceError(""); setQuery(""); setFilter("all");
    return () => { generation.current++; };
  }, [bridge]);

  async function load() {
    if (!bridge.getPiSystemTools || busy) return;
    const current = ++generation.current;
    setBusy(true); setError(""); setWorkspaceError("");
    const [catalog, status] = await Promise.allSettled([Promise.resolve().then(() => bridge.getPiSystemTools!()), Promise.resolve().then(() => bridge.getPiWorkspaceStatus?.())]);
    if (generation.current !== current) return;
    if (catalog.status === "fulfilled") setTools(catalog.value);
    else setError("系统工具目录读取失败，请刷新本机服务。");
    if (status.status === "fulfilled") {
      setWorkspace(status.value);
      if (!status.value) setWorkspaceError("当前服务未提供工作区状态，请重启最新版本的后端。");
    } else { setWorkspace(undefined); setWorkspaceError("工作区状态读取失败，暂时无法确认文件能力是否可用。"); }
    setBusy(false);
  }

  const connectedCount = tools.filter(tool => ["ready", "approval_ready"].includes(tool.availability)).length;
  const approvalCount = tools.filter(tool => tool.availability === "approval_not_connected").length;
  const filteredTools = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return tools.filter(tool => {
      const matchesFilter = filter === "all" || availabilityMeta[tool.availability].filter === filter || (filter === "approval" && tool.availability === "approval_ready");
      const matchesQuery = !normalizedQuery || `${tool.label} ${tool.name}`.toLowerCase().includes(normalizedQuery);
      return matchesFilter && matchesQuery;
    }).sort((left, right) => statusRank(left) - statusRank(right) || left.label.localeCompare(right.label));
  }, [filter, query, tools]);
  const groups = ["创作与画布", "系统与工作区"].map(name => ({ name, tools: filteredTools.filter(tool => toolGroup(tool) === name) })).filter(group => group.tools.length);

  return <details className="studio-pi-tools" onToggle={event => { if (event.currentTarget.open && !tools.length) void load(); }}>
    <summary><span>系统工具能力</span>{tools.length ? <span className="studio-pi-tools-summary-count">{connectedCount} 已接入 / {tools.length} 已登记</span> : null}<ChevronDown size={13} /></summary>
    <p className="studio-pi-tools-intro">只读工具可直接查询；执行工具会在具体请求时等待你的批准。目录状态不会授予 Pi 额外权限。</p>
    <div className="studio-pi-tools-actions">
      <label className="studio-pi-tools-search"><Search size={13} /><input aria-label="搜索系统工具" placeholder="搜索工具名称或能力" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <button type="button" disabled={busy} onClick={() => void load()}><RefreshCw size={13} />{busy ? "读取中…" : "刷新工具目录"}</button>
    </div>
    {tools.length ? <div className="studio-pi-tools-filters" role="tablist" aria-label="工具能力筛选">
      {(Object.keys(filterLabels) as ToolFilter[]).map(item => <button key={item} type="button" role="tab" aria-selected={filter === item} onClick={() => setFilter(item)}><Filter size={11} />{filterLabels[item]}{item === "connected" ? ` ${connectedCount}` : item === "approval" ? ` ${approvalCount}` : ""}</button>)}
    </div> : null}
    {workspace ? <section aria-label="Pi 文件工作区状态" className="studio-pi-tools-workspace">
      <h4><span className={workspace.available ? "is-ready" : "is-muted"}>文件工作区 · {workspace.available ? "可用（逐次审批）" : workspace.configured ? "配置无效" : "未开放"}</span></h4>
      <p>{workspace.message}</p>
      {workspace.available ? <small>文件上限 {workspace.limits.fileBytes / 1024} KiB；搜索最多 {workspace.limits.searchFiles} 个文件、{workspace.limits.searchMatches} 个匹配。文件写入和任意终端命令仍未开放。</small> : null}
    </section> : null}
    {workspaceError ? <p role="alert" className="studio-pi-tools-error">{workspaceError}</p> : null}
    {error ? <p role="alert" className="studio-pi-tools-error">{error}</p> : null}
    {tools.length && !filteredTools.length ? <p className="studio-pi-tools-empty">没有匹配的工具能力，请调整搜索或筛选条件。</p> : null}
    <div className="studio-pi-tools-groups">{groups.map(group => <details key={group.name} open>
      <summary><span>{group.name}</span><small>{group.tools.length} 项</small><ChevronDown size={12} /></summary>
      <ul>{group.tools.map(tool => {
        const meta = availabilityMeta[tool.availability]; const Icon = meta.icon;
        return <li key={tool.name} className={`tool-status-${tool.availability}`}><div><strong>{tool.label}</strong><code>{tool.name}</code></div><span><Icon size={11} />{meta.label}</span></li>;
      })}</ul>
    </details>)}</div>
  </details>;
}
