import { useEffect, useRef, useState } from "react";
import { StudioConnectionError } from "../previewBridge";
import { ProjectInfoDialog } from "./ProjectInfoDialog";
import { ProjectLibraryCard } from "./ProjectLibraryCard";
import { ArrowLeft, FolderOpen, LayoutGrid, List, Plus, RefreshCw, Search, X, PanelsTopLeft, Monitor, Smartphone, Square, HardDrive } from "lucide-react";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { StoredStudioProject } from "../../../projectDatabase";
import { projectCard, type ProjectCard, type ProjectCatalog, type ProjectInfo } from "../../../studioProjectInfo";
import { isFrontendDev } from "../previewBridge";
import "./projectCenter.css";

type Props = { initialCreationBrief?: string; initialContinueId?: string; onEntryHandled?(): void; bridge?: VideoStudioBridge; ready: boolean; currentProjectId: string; error?: string; notice?: string; onRetry(): void; onExit?(): void; onOpen(record: StoredStudioProject): Promise<void>; onCreate(info: ProjectInfo): Promise<void>; onEdit(record: StoredStudioProject, info: ProjectInfo): Promise<void>; onArchive(card: ProjectCard): Promise<void>; onDelete?(card: ProjectCard): Promise<void> };
function deletionMessage(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : "";
  const safeMessages = [
    "仍有操作或任务进行中，请等待结束并核对任务后再删除项目。",
    "仍有操作进行中，请先结束后删除项目。",
    "项目名称或版本已变化，未删除；请刷新后重新确认。",
    "项目仍有工作流正在执行或等待核对，暂时无法删除。",
    "Blender 尚有未核对任务，请先核对任务后再删除项目。"
  ];
  if (safeMessages.includes(message) || /^项目仍有 \d+ 条未结束或结果未知的任务，暂时无法删除。请先处理任务记录。$/.test(message)) return message;
  return "删除未完成，未自动重试。请取消后刷新核对项目状态；如有运行中的任务，请先停止后再操作。";
}
export function ProjectCenter({ initialCreationBrief, initialContinueId, onEntryHandled, bridge, ready, currentProjectId, error: externalError, notice, onRetry, onExit, onOpen, onCreate, onEdit, onArchive, onDelete }: Props) {
  const [layout, setLayout] = useState<'grid'|'list'>(() => {
    try { return localStorage.getItem('jarvis.studio.libraryLayout') === 'list' ? 'list' : 'grid'; }
    catch { return 'grid'; }
  });
  function selectLayout(next: 'grid'|'list') {
    setLayout(next);
    try { localStorage.setItem('jarvis.studio.libraryLayout', next); } catch { /* In-memory preference. */ }
  }
  const [catalog, setCatalog] = useState<ProjectCatalog>();
  const [query, setQuery] = useState(""), [search, setSearch] = useState(""), [offset, setOffset] = useState(0), [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(""), [catalogError, setCatalogError] = useState(""), [compatibility, setCompatibility] = useState(false);
  const [form, setForm] = useState<{ record?: StoredStudioProject; brief?: string; size?: [number, number] }>(), [archive, setArchive] = useState<ProjectCard>();
  const searchInput = useRef<HTMLInputElement>(null);
  const connected = Boolean(bridge?.loadProjectLibrary);
  const available = connected && ready;
  function clearSearch() {
    setQuery("");
    setSearch("");
    setOffset(0);
    searchInput.current?.focus();
  }
  function retryRead() {
    setError("");
    onRetry();
    setRefresh(value => value + 1);
  }
  function startProject(size?: [number, number], brief?: string) {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setForm({ size, brief });
    setError("");
  }
  const [deleting, setDeleting] = useState<ProjectCard[]>();
  const [managing, setManaging] = useState(false);
  const [selectedIds,setSelectedIds] = useState<string[]>([]);
  const [deleteResults,setDeleteResults] = useState<Array<{id:string;title:string;error?:string}>>();
  const [deleteProgress,setDeleteProgress] = useState("");
  useEffect(()=>{setSelectedIds([]);},[search,offset,refresh]);
  const returnFocus = useRef<HTMLElement | null>(null);
  const locked = useRef(busy); locked.current = busy;
  useEffect(() => {
    if (!form && !archive && !deleting) return;
    const previous = returnFocus.current;
    const dialog = document.querySelector<HTMLElement>(".project-center-overlay [role=dialog]");
    const focusables = () => Array.from(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)') ?? []);
    (dialog?.querySelector<HTMLElement>("[data-safe-focus]") ?? focusables()[0])?.focus();
    const keyboard = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Escape" && !locked.current) { event.preventDefault(); setForm(undefined); setArchive(undefined); setDeleting(undefined); setError(""); }
      if (event.key !== "Tab") return;
      const all = focusables(), first = all[0], last = all.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (!dialog?.contains(document.activeElement) || event.shiftKey && document.activeElement === first) { event.preventDefault(); (event.shiftKey ? last : first)?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", keyboard);
    return () => { document.removeEventListener("keydown", keyboard); if (previous?.isConnected) previous.focus(); };
  }, [form, archive, deleting]);
  const operation = useRef(false);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    // A confirmation belongs to the catalog the user inspected, not a reloaded one.
    if (!operation.current) { setDeleting(undefined); }
    if (!ready || !bridge?.loadProjectLibrary) {
      setLoading(false);
      setCatalogError("");
      return;
    }
    let disposed = false; setLoading(true); setCatalogError("");
    void (async () => {
      if (bridge.loadProjectCatalog) {
        try { return { catalog: await bridge.loadProjectCatalog({ query: search, offset, limit: 12 }), compatibility: false }; }
        catch (cause) { if (!(cause instanceof Error) || !cause.message.includes("未知的 Studio 操作")) throw cause; }
      }
      // Only explicitly unsupported older gateways use the recent-project fallback.
      // A database/read error must never be converted into an empty library.
      const library = await bridge.loadProjectLibrary!();
      const all = library.projects.map(row => projectCard(row.project, row.version)).filter(row => row.title.toLocaleLowerCase().includes(search.toLocaleLowerCase()));
      return { catalog: { projects: all.slice(offset, offset + 12), total: all.length, offset, limit: 12, activeProjectId: library.activeProjectId, warnings: library.warnings }, compatibility: true };
    })().then(result => {
      if (!disposed) { setCatalog(result.catalog); setCompatibility(result.compatibility); }
    }, cause => {
      if (disposed) return;
      setCatalog(undefined);
      setCompatibility(false);
      setCatalogError(cause instanceof StudioConnectionError ? cause.message :
        "项目目录的数据库读取失败，请检查本机数据目录权限和磁盘空间后重试。");
    }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [bridge, ready, search, offset, refresh]);
  async function perform(action: () => Promise<void>) {
    if (operation.current) return; operation.current = true; setBusy(true); setError("");
    try { await action(); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "操作失败，未自动覆盖原项目。请刷新后核对。"); }
    finally { operation.current = false; if (alive.current) setBusy(false); }
  }
  function enterProject(id: string) {
    return perform(async () => {
      const record = await bridge?.getStoredProject?.(id);
      if (!record) throw new Error("项目已归档或不存在。");
      if (alive.current) await onOpen(record);
    });
  }
  const consumed = useRef(false);
  useEffect(() => {
    if (consumed.current || !available || !catalog || loading || busy || externalError) return;
    if (initialCreationBrief === undefined && !initialContinueId) return;
    consumed.current = true;
    onEntryHandled?.();
    if (initialCreationBrief !== undefined) startProject(undefined, initialCreationBrief);
    else if (initialContinueId) {
      const card = catalog.projects.find(item => item.id === initialContinueId);
      if (!card || card.status === '删除待完成') setError('该项目已不在最近作品中，请刷新后重新选择。');
      else void enterProject(initialContinueId);
    }
  }, [available, catalog, loading, busy, externalError, initialCreationBrief, initialContinueId, onEntryHandled]);
  async function confirmDelete() {
    if (!deleting?.length || !onDelete || !ready || loading || busy) return;
    const targets = [...deleting];
    await perform(async () => {
      const results: Array<{id:string;title:string;error?:string}> = [];
      setDeleteResults(undefined);
      for (const card of targets) {
        if (!alive.current) break;
        setDeleteProgress(`正在删除 ${results.length + 1}/${targets.length} · ${card.title}`);
        try {
          await onDelete(card);
          results.push({id:card.id,title:card.title});
        } catch (cause) {
          const message = deletionMessage(cause);
          if (targets.length === 1) { setDeleteProgress(""); throw new Error(message); }
          results.push({id:card.id,title:card.title,error:message});
        }
      }
      if (alive.current) {
        setDeleteProgress(""); setDeleting(undefined); setSelectedIds([]); setManaging(false);
        if (targets.length > 1) setDeleteResults(results);
        setOffset(0); setRefresh(value => value + 1);
      }
    });
  }
  async function edit(card: ProjectCard) {
    returnFocus.current = document.activeElement as HTMLElement | null;
    await perform(async () => {
      const record = await bridge!.getStoredProject!(card.id); if (!record) throw new Error("项目已归档或不存在，请刷新列表。");
      if (alive.current) setForm({ record });
    });
  }
  async function submit(info: ProjectInfo) {
    await perform(async () => {
      if (form?.record) await onEdit(form.record, info); else await onCreate(info);
      if (alive.current) { setForm(undefined); setRefresh(value => value + 1); }
    });
  }
  const rows = connected ? catalog?.projects ?? [] : [], page = Math.floor(offset / 12) + 1;
  const reading = connected && (!ready || loading);
  const actionsDisabled = !available || busy || loading;
  const selectedCards = rows.filter(card=>selectedIds.includes(card.id));
  const pageError = !connected || form || archive || deleting ? "" : error || externalError || catalogError;
  const featured = layout === 'grid' && !search && catalog?.total === 1;
  return <main className="studio-project-center" data-layout={layout} aria-label="项目中心">
    <nav className="project-rail" aria-label="工作室导航">
      <span className="project-logo">pi<em>/</em></span>
      {onExit && <button type="button" aria-label="返回启动器" title="返回创作首页" disabled={busy} onClick={onExit}><PanelsTopLeft size={18} />创作</button>}
      <span aria-current="page"><FolderOpen size={18}/>项目</span>
      <small><HardDrive size={15}/>{connected ? '本地工作室' : '项目库未连接'}</small>
    </nav>
    <div className="library-workspace">
    <header className="project-center-header">
      <div>{onExit && <button type="button" className="library-back" aria-label="返回创作首页" disabled={busy} onClick={onExit}><ArrowLeft size={17}/></button>}<h1>项目中心</h1></div>
      <button type="button" className="project-center-primary" disabled={!available || busy} onClick={() => startProject()}><Plus size={17} />新建项目</button>
    </header>
    {available && !search && !managing && offset === 0 && <section className="project-starters" aria-label="按画幅开始创作">
      {([
        [Monitor, '横屏影片', '16:9', 1920, 1080],
        [Smartphone, '竖屏短片', '9:16', 720, 1280],
        [Square, '方形视频', '1:1', 1080, 1080]
      ] as const).map(([Icon, label, ratio, width, height]) => <button key={ratio} type="button" disabled={busy}
        onClick={() => startProject([width, height])} aria-label={`新建${label}`}>
        <Icon size={20} aria-hidden="true"/><span>{label}<small>{ratio} <span>{width} × {height}</span></small></span><Plus size={16} aria-hidden="true"/>
      </button>)}
    </section>}
    <div className="project-center-controls">
      <div className="library-section-title"><h2>我的作品</h2><span aria-live="polite">{connected && catalog && !reading ? `${search ? "找到 " : ""}${catalog.total} 个项目` : "本地项目"}</span></div>
      <form role="search" aria-label="搜索项目" onSubmit={event => { event.preventDefault(); setOffset(0); setSearch(query.trim()); }}>
        <Search size={17} aria-hidden="true" />
        <input ref={searchInput} type="search" disabled={!available || busy} aria-label="搜索项目名称" placeholder="搜索项目名称…"
          value={query} maxLength={200} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape" && !event.nativeEvent.isComposing && (query || search)) {
              event.preventDefault();
              clearSearch();
            }
          }} />
        {(query || search) && <button type="button" className="project-center-clear" aria-label="清除搜索" disabled={!available || busy} onClick={clearSearch}><X size={16}/></button>}
        <button type="submit" disabled={!available || busy}>搜索</button>
      </form>
      <div className="library-layout" role="group" aria-label="作品视图">
        <button type="button" title="卡片视图" aria-label="卡片视图" aria-pressed={layout==='grid'} onClick={()=>selectLayout('grid')}><LayoutGrid size={16}/></button>
        <button type="button" title="列表视图" aria-label="列表视图" aria-pressed={layout==='list'} onClick={()=>selectLayout('list')}><List size={17}/></button>
      </div>
      <button type="button" aria-label="刷新" title="刷新" disabled={!connected || loading || busy} onClick={retryRead}><RefreshCw size={15} /></button>
      {onDelete && rows.length > 0 && <button type="button" className="library-manage" disabled={actionsDisabled} aria-pressed={managing}
        onClick={() => { setManaging(!managing); setSelectedIds([]); }}>{managing ? "完成" : "管理"}</button>}
    </div>
    {managing && onDelete && rows.length > 0 && <div className="project-center-selection">
      <label><input type="checkbox" aria-label="全选当前页" disabled={!ready || busy || loading}
        checked={selectedCards.length === rows.length}
        ref={element=>{if(element)element.indeterminate=selectedCards.length>0 && selectedCards.length<rows.length;}}
        onChange={event=>setSelectedIds(event.target.checked?rows.map(card=>card.id):[])}/>全选当前页</label>
      <span aria-live="polite">已选 {selectedCards.length} 个项目</span>
      {selectedCards.length>0 && <button type="button" disabled={busy || loading} onClick={()=>setSelectedIds([])}>取消选择</button>}
      <button type="button" className="project-center-danger" disabled={!ready || busy || loading || !selectedCards.length}
        onClick={()=>{returnFocus.current=document.activeElement as HTMLElement;setDeleting(selectedCards);setError("");}}>删除所选项目{selectedCards.length>0?`（${selectedCards.length}）`:""}</button>
    </div>}
    {deleteResults && <section className="project-center-delete-results" aria-label="批量删除结果">
      <p role="status">已删除 {deleteResults.filter(result=>!result.error).length} 个，未删除 {deleteResults.filter(result=>result.error).length} 个。</p>
      <ul>{deleteResults.map(result=><li key={result.id}><strong>{result.title}</strong><span>{result.error ?? "已删除"}</span></li>)}</ul>
      <button type="button" onClick={()=>setDeleteResults(undefined)}>收起结果</button>
    </section>}
    {notice && !deleteResults ? <p className="project-center-warning" role="status">{notice}</p> : null}
    {pageError ? <div className="project-center-alert" role="alert">
      <span>{pageError}</span><button type="button" disabled={busy || loading} onClick={retryRead}>重试读取</button>
    </div> : null}
    {!connected ? <p className="project-center-feedback" role="status">{!bridge && isFrontendDev()
      ? "当前为纯前端开发模式。请在仓库根目录运行 corepack pnpm start，打开启动日志中的地址使用项目中心。"
      : "当前环境未连接项目数据库，无法创建或修改持久化项目。"}</p> :
      reading && !pageError ? <p className="project-center-feedback" role="status"><RefreshCw size={16} aria-hidden="true" />正在读取项目目录…</p> : null}
    {connected && compatibility ? <p className="project-center-warning">兼容模式：当前后台仅提供最近20个项目，封面编辑暂不可用。安全重启为新版后台后可启用完整目录分页与封面编辑。</p> : null}
    {connected && catalog?.warnings.map((warning, index) => <p className="project-center-warning" key={index}>{warning}</p>)}
    {available && catalog && !loading && !error && !externalError && !catalogError && rows.length === 0 && <section className="project-center-empty">
      {search ? <Search size={32} aria-hidden="true" /> : <span className="library-slate" aria-hidden="true" />}
      <h2>{search ? "没有匹配的项目" : "还没有项目"}</h2>
      <p>{search ? `未找到与「${search}」匹配的项目，试试其他关键词。` : "创建一个独立项目，开始搭建你的画布与时间线。"}</p>
      {search ? <button type="button" disabled={busy} onClick={clearSearch}>查看全部项目</button> :
        <button type="button" className="project-center-primary" disabled={busy} onClick={() => startProject()}><Plus size={16} />创建第一个项目</button>}
    </section>}
    <section className="project-center-grid" aria-label="项目列表" aria-busy={reading || busy}>
      {rows.map(card => <ProjectLibraryCard key={card.id} card={card} featured={featured}
        current={card.id === currentProjectId} active={card.id === catalog?.activeProjectId}
        disabled={actionsDisabled} selected={selectedIds.includes(card.id)}
        onSelect={managing && onDelete ? checked => setSelectedIds(ids => checked ? [...ids, card.id] : ids.filter(id => id !== card.id)) : undefined}
        onOpen={() => void enterProject(card.id)}
        onEdit={() => void edit(card)}
        onArchive={() => { returnFocus.current = document.activeElement as HTMLElement | null; setArchive(card); setError(""); }}
        onDelete={onDelete ? () => { returnFocus.current = document.activeElement as HTMLElement | null; setDeleting([card]); setError(""); } : undefined}
      />)}
    </section>
    {connected && catalog && catalog.total > 12 ? <nav className="project-center-pagination" aria-label="项目目录分页">
      <button type="button" disabled={actionsDisabled || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 12))}>上一页</button>
      <span aria-live="polite">第 {page} / {Math.ceil(catalog.total / 12)} 页</span>
      <button type="button" disabled={actionsDisabled || offset + 12 >= catalog.total} onClick={() => setOffset(value => value + 12)}>下一页</button>
    </nav> : null}
    </div>
    {form && <ProjectInfoDialog record={form.record} initialSize={form.size} initialBrief={form.brief} compatibility={compatibility} busy={busy} error={error}
      onCancel={() => { setForm(undefined); setError(""); }} onSave={submit} />}
    {archive ? <div className="project-center-overlay"><section role="dialog" aria-modal="true" aria-label="确认归档项目"><h2>归档「{archive.title}」？</h2><p>从项目列表隐藏，保留数据库记录、素材文件、聊天和节点历史。不会取消或重新运行任务。</p>{error ? <p role="alert">{error}</p> : null}<footer><button type="button" disabled={busy} onClick={() => { setArchive(undefined); setError(""); }}>取消</button><button type="button" disabled={busy} onClick={() => void perform(async () => { await onArchive(archive); if (alive.current) { setArchive(undefined); setOffset(0); setRefresh(value => value + 1); } })}>确认归档</button></footer></section></div> : null}
    {deleting ? <div className="project-center-overlay"><section role="dialog" aria-modal="true" aria-label="确认删除项目" aria-describedby="project-delete-warning">
      <h2>{deleting.length === 1 ? `删除「${deleting[0].title}」？` : `删除这 ${deleting.length} 个项目？`}</h2>
      {deleting.length>1 && <ul className="project-center-delete-list">{deleting.map(card=><li key={card.id}>{card.title}</li>)}</ul>}
      <div id="project-delete-warning">{deleting.some(card=>card.status === "删除待完成") ? <p>此项目的删除已部分完成，无法进入、编辑或归档。确认后将重试剩余的删除清理，不会恢复已删除的数据。</p> : null}<p>永久删除，无法撤销：移除项目记录、聊天和节点历史，以及本项目独占的本地媒体和浏览器副本。</p><p>保留原始文件、已下载文件、其他项目的素材、共享素材和云端文件。存在运行中的任务或结果未核对的任务时将阻止删除，请先结束并核对任务。</p></div>
      {deleteProgress && <p role="status">{deleteProgress}</p>}
      {error ? <p role="alert">{error}</p> : null}
      <footer><button type="button" data-safe-focus disabled={busy} onClick={() => { setDeleting(undefined); setError(""); }}>取消</button><button type="button" className="project-center-danger" disabled={!onDelete || busy || loading || !ready} onClick={() => void confirmDelete()}>{busy ? "正在删除…" : "确认删除"}</button></footer>
    </section></div> : null}
  </main>;
}
