import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, Archive, FolderOpen, LayoutGrid, List, Pencil, Plus, RefreshCw, Search, X, Trash } from "lucide-react";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { StoredStudioProject } from "../../../projectDatabase";
import { projectCard, readProjectInfo, type ProjectCard, type ProjectCatalog, type ProjectInfo } from "../../../studioProjectInfo";
import "./projectCenter.css";

type Props = { bridge?: VideoStudioBridge; ready: boolean; currentProjectId: string; error?: string; notice?: string; onRetry(): void; onExit?(): void; onOpen(record: StoredStudioProject): Promise<void>; onCreate(info: ProjectInfo): Promise<void>; onEdit(record: StoredStudioProject, info: ProjectInfo): Promise<void>; onArchive(card: ProjectCard): Promise<void>; onDelete?(card: ProjectCard): Promise<void> };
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
const emptyInfo = (): ProjectInfo => ({ title: "", prompt: "", width: 1920, height: 1080, fps: 30 });
export function ProjectCenter({ bridge, ready, currentProjectId, error: externalError, notice, onRetry, onExit, onOpen, onCreate, onEdit, onArchive, onDelete }: Props) {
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
  const [form, setForm] = useState<{ record?: StoredStudioProject }>(), [info, setInfo] = useState<ProjectInfo>(emptyInfo), [archive, setArchive] = useState<ProjectCard>();
  const [deleting, setDeleting] = useState<ProjectCard[]>();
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
    if (!ready || !bridge?.loadProjectLibrary) return;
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
    })().then(result => { if (!disposed) { setCatalog(result.catalog); setCompatibility(result.compatibility); } }, cause => { if (!disposed) { setCatalog(undefined); setCatalogError(cause instanceof Error ? cause.message : "项目目录读取失败，请重试；原始记录未修改。"); } }).finally(() => { if (!disposed) setLoading(false); });
    return () => { disposed = true; };
  }, [bridge, ready, search, offset, refresh]);
  async function perform(action: () => Promise<void>) {
    if (operation.current) return; operation.current = true; setBusy(true); setError("");
    try { await action(); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : "操作失败，未自动覆盖原项目。请刷新后核对。"); }
    finally { operation.current = false; if (alive.current) setBusy(false); }
  }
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
        setDeleteProgress(""); setDeleting(undefined); setSelectedIds([]);
        if (targets.length > 1) setDeleteResults(results);
        setOffset(0); setRefresh(value => value + 1);
      }
    });
  }
  async function edit(card: ProjectCard) {
    returnFocus.current = document.activeElement as HTMLElement | null;
    await perform(async () => {
      const record = await bridge!.getStoredProject!(card.id); if (!record) throw new Error("项目已归档或不存在，请刷新列表。");
      if (alive.current) { setInfo(readProjectInfo(record.project)); setForm({ record }); }
    });
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); await perform(async () => {
      if (form?.record) await onEdit(form.record, info); else await onCreate(info);
      if (alive.current) { setForm(undefined); setRefresh(value => value + 1); }
    });
  }
  const rows = catalog?.projects ?? [], page = Math.floor(offset / 12) + 1;
  const selectedCards = rows.filter(card=>selectedIds.includes(card.id));
  const pageError = form || archive || deleting ? "" : error || externalError || catalogError;
  return <main className="studio-project-center" data-layout={layout} aria-label="项目中心">
    <header className="project-center-header"><div>{onExit ? <button type="button" aria-label="返回启动器" disabled={busy} onClick={onExit}><ArrowLeft size={18} /></button> : null}<div className="library-title"><span className="studio-wordmark" aria-hidden="true">pi<em>/</em></span><h1>项目中心</h1></div></div><button type="button" className="project-center-primary" disabled={!ready || busy} onClick={() => { returnFocus.current = document.activeElement as HTMLElement | null; setInfo(emptyInfo()); setForm({}); setError(""); }}><Plus size={17} />新建项目</button></header>
    <div className="project-center-controls">
      <div className="library-section-title"><h2>我的作品</h2><span>{catalog ? `${catalog.total} 个项目` : "本地项目"}</span></div>
      <form onSubmit={event => { event.preventDefault(); setOffset(0); setSearch(query.trim()); }}><Search size={17} /><input type="search" disabled={!ready || busy} aria-label="搜索项目名称" placeholder="搜索项目名称…" value={query} maxLength={200} onChange={event => setQuery(event.target.value)} />{(query || search) && <button type="button" className="project-center-clear" aria-label="清除搜索" disabled={busy} onClick={()=>{setQuery("");setSearch("");setOffset(0);}}><X size={16}/></button>}<button type="submit" disabled={!ready || busy}>搜索</button></form>
      <div className="library-layout" role="group" aria-label="作品视图">
        <button type="button" title="卡片视图" aria-label="卡片视图" aria-pressed={layout==='grid'} onClick={()=>selectLayout('grid')}><LayoutGrid size={16}/></button>
        <button type="button" title="列表视图" aria-label="列表视图" aria-pressed={layout==='list'} onClick={()=>selectLayout('list')}><List size={17}/></button>
      </div>
      <button type="button" aria-label="刷新" title="刷新" disabled={loading || busy} onClick={() => { onRetry(); setRefresh(value => value + 1); }}><RefreshCw size={15} /></button></div>
    {onDelete && rows.length > 0 && <div className="project-center-selection">
      <label><input type="checkbox" aria-label="全选当前页" disabled={!ready || busy || loading}
        checked={selectedCards.length === rows.length}
        ref={element=>{if(element)element.indeterminate=selectedCards.length>0 && selectedCards.length<rows.length;}}
        onChange={event=>setSelectedIds(event.target.checked?rows.map(card=>card.id):[])}/>全选当前页</label>
      <span>已选 {selectedCards.length} 个项目</span>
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
    {pageError ? <div className="project-center-alert" role="alert">{pageError}<button type="button" disabled={busy} onClick={() => { onRetry(); setRefresh(value => value + 1); }}>重试读取</button></div> : null}
    {!bridge?.loadProjectLibrary ? <p role="status">当前环境未连接项目数据库，无法创建或修改持久化项目。</p> : !ready || loading ? <p role="status">正在读取项目目录…</p> : null}
    {compatibility ? <p className="project-center-warning">兼容模式：当前后台仅提供最近20个项目，封面编辑暂不可用。安全重启为新版后台后可启用完整目录分页与封面编辑。</p> : null}
    {catalog?.warnings.map((warning, index) => <p className="project-center-warning" key={index}>{warning}</p>)}
    {ready && !loading && !error && !externalError && !catalogError && rows.length === 0 ? <section className="project-center-empty"><FolderOpen size={38} /><h2>{search ? "没有匹配的项目" : "还没有项目"}</h2><p>{search ? "更换项目名称关键词再搜索。" : "创建一个独立项目，开始搭建你的画布与时间线。"}</p></section> : null}
    <section className="project-center-grid" aria-label="项目列表" aria-busy={loading || busy}>{rows.map((card,index) => <article className={`project-center-card${card.id === currentProjectId ? " is-current" : ""}${selectedIds.includes(card.id) ? " is-selected" : ""}`} key={card.id} data-project-id={card.id}>
      <div className="project-center-card-body">
        <div className="project-card-meta"><i aria-hidden="true">{String(offset+index+1).padStart(2,'0')}</i><span>{card.status}</span>{card.id === currentProjectId && <b>当前项目</b>}{onDelete && <label className="project-center-card-select"><input type="checkbox" aria-label={`选择项目：${card.title}`} disabled={!ready || busy || loading} checked={selectedIds.includes(card.id)} onChange={event=>setSelectedIds(ids=>event.target.checked?[...ids,card.id]:ids.filter(id=>id!==card.id))}/>选择</label>}</div>
        <h3 title={card.title}>{card.title}</h3><p>{card.prompt === "等待用户定义视频需求" ? "尚未填写创作简介" : card.prompt}</p><div className="project-center-facts"><span>{card.width} × {card.height} · {card.fps} FPS</span><span>{card.nodes} 节点 · {card.assets} 素材 · {card.clips} 片段</span></div><small><time dateTime={card.updatedAt} title={new Date(card.updatedAt).toLocaleString()}>更新于 {new Date(card.updatedAt).toLocaleString("zh-CN", {month:"short",day:"numeric",hour:"2-digit",minute:"2-digit"})}</time></small><footer><button type="button" className="project-center-primary" disabled={busy || loading || card.status === "删除待完成"} onClick={() => void perform(async () => { const record = await bridge!.getStoredProject!(card.id); if (!record) throw new Error("项目已归档或不存在。"); await onOpen(record); })}>进入工作区<ArrowUpRight size={15} /></button><button type="button" aria-label={`编辑项目：${card.title}`} disabled={busy || loading || card.status === "删除待完成"} onClick={() => void edit(card)}><Pencil size={14} />编辑</button><button type="button" aria-label={`归档项目：${card.title}`} title={card.id === currentProjectId || card.id === catalog?.activeProjectId ? "请先进入其他项目，再归档此项目" : "归档项目，保留素材和历史"} disabled={busy || loading || card.status === "删除待完成" || card.id === currentProjectId || card.id === catalog?.activeProjectId} onClick={() => { returnFocus.current = document.activeElement as HTMLElement | null; setArchive(card); setError(""); }}><Archive size={14} />归档</button><button type="button" className="project-center-danger" aria-label={`删除项目：${card.title}`} disabled={!onDelete || busy || loading || !ready} onClick={() => { returnFocus.current = document.activeElement as HTMLElement | null; setDeleting([card]); setError(""); }}><Trash size={14} />删除</button></footer></div>
    </article>)}</section>
    {catalog && catalog.total > 12 ? <nav className="project-center-pagination" aria-label="项目目录分页"><button type="button" disabled={busy || loading || offset === 0} onClick={() => setOffset(value => Math.max(0, value - 12))}>上一页</button><span>第 {page} / {Math.ceil(catalog.total / 12)} 页</span><button type="button" disabled={busy || loading || offset + 12 >= catalog.total} onClick={() => setOffset(value => value + 12)}>下一页</button></nav> : null}
    {form ? <div className="project-center-overlay"><section role="dialog" aria-modal="true" aria-label={form.record ? "编辑项目信息" : "创建独立项目"} onKeyDown={event => { if (event.key === "Escape" && !busy) setForm(undefined); }}><h2>{form.record ? "编辑项目信息" : "创建独立项目"}</h2><form onSubmit={event => void submit(event)}><label>项目名称<input autoFocus required maxLength={200} aria-label="项目名称" value={info.title} onChange={event => setInfo({ ...info, title: event.target.value })} /></label><label>创作简介<textarea aria-label="创作简介" maxLength={10000} rows={4} value={info.prompt} onChange={event => setInfo({ ...info, prompt: event.target.value })} placeholder="主题、目标受众、风格与交付要求…" /></label><label>画幅预设<select aria-label="画幅预设" value={["1920x1080", "720x1280", "1080x1080"].includes(`${info.width}x${info.height}`) ? `${info.width}x${info.height}` : "custom"} onChange={event => { if (event.target.value !== "custom") { const [width, height] = event.target.value.split("x").map(Number); setInfo({ ...info, width, height }); } }}><option value="1920x1080">横屏 16:9 · 1920×1080</option><option value="720x1280">竖屏 9:16 · 720×1280</option><option value="1080x1080">方形 1:1 · 1080×1080</option><option value="custom">自定义</option></select></label><div className="project-center-dimensions">{(["width", "height"] as const).map(field => <label key={field}>{field === "width" ? "宽度" : "高度"}<input aria-label={field === "width" ? "画幅宽度" : "画幅高度"} type="number" required min={16} max={8192} step={2} value={info[field]} onChange={event => setInfo({ ...info, [field]: Number(event.target.value) })} /></label>)}</div><label>项目封面<select aria-label="项目封面" disabled={compatibility} value={info.coverAssetId ?? ""} onChange={event => setInfo({ ...info, coverAssetId: event.target.value || undefined })}><option value="">自动选择本项目图片</option>{Object.values(form.record?.project.assetIndex ?? {}).filter(asset => asset.kind === "image").map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></label><p>封面选择本项目图片；列表仅预览可信本地图片，远端图片请先导入本地副本。画幅设置用于编辑与交付。</p>{error ? <p role="alert">{error}</p> : null}<footer><button type="button" disabled={busy} onClick={() => { setForm(undefined); setError(""); }}>取消</button><button type="submit" className="project-center-primary" disabled={busy}>{busy ? "正在保存…" : form.record ? "保存项目信息" : "创建并进入"}</button></footer></form></section></div> : null}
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
