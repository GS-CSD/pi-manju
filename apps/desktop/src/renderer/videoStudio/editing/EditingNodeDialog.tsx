import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft, AudioLines, Film, Download, Image, Link2, ListVideo, MonitorPlay, PanelsTopLeft, Sparkles } from "lucide-react";
import { readShotContinuity, shotContinuityForAsset, validateShotContinuity, type ProjectOperation, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioNodeDialog } from "../StudioNodeDialog";
import type {StudioNodeAgentAction} from '../canvas/StudioNodeAgentPanel';
import { StudioTimeline, timelineDuration } from "./StudioTimeline";
import { StudioSourceMonitor } from "./StudioSourceMonitor";
import { StudioPanelResize } from "../StudioPanelResize";
import { connectMediaToEditing, editingInputs, pendingEditingAssets } from "./editingNode";
import { describeQuality, frameReport, exportTimelineMp4, validateBrowserExport } from "./exportTimelineMp4";
import { previewImageUri } from "../previewImageUri";
import "./editingNode.css";

// Listing assets must not fetch remote URLs or open arbitrary local files.
function inputThumbnail(uri: string) {
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(uri)) return uri;
  if (/^(?:file:\/\/\/[^?#]+\/(?:video-studio|\.jarvis-video-studio-preview)\/outputs|\/api\/jarvis\/studio-image)\/[\w-]+\/[\w-]+\/[\w-]+\.(?:png|jpe?g|webp)$/i.test(uri)) return previewImageUri(uri);
  return undefined;
}

export function EditingNodeDialog({ autoExport, project, node, disabled, initialSourceAssetId, timelineHeight, onTimelineHeightChange, onClose, onConnect, onEdit, onExport, evidencePanel, agentAction }: {
  autoExport?: { revision: string; consume():void };
  project: VideoProject; node: StudioNode; disabled: boolean; initialSourceAssetId?: string;
  timelineHeight: number; onTimelineHeightChange(value: number): void; onClose(): void;
  onConnect(operations: ProjectOperation[]): void;
  onEdit(operations: ProjectOperation[], baseRevision: string, direction?:'undo'|'redo'): string;
  onExport(blob: Blob, snapshot: VideoProject, signal: AbortSignal): Promise<void>;
  evidencePanel?: ReactNode; agentAction?:StudioNodeAgentAction;
}) {
  const [monitorTarget, setMonitorTarget] = useState<HTMLDivElement | null>(null);
  const [inspectorTarget, setInspectorTarget] = useState<HTMLElement | null>(null);
  const [sourceId, setSourceId] = useState(initialSourceAssetId ?? "");
  const [tab, setTab] = useState<"program" | "source">(initialSourceAssetId ? "source" : "program");
  useEffect(() => { if (initialSourceAssetId) { setSourceId(initialSourceAssetId); setTab("source"); } }, [initialSourceAssetId]);
  const [insertRequest, setInsertRequest] = useState<{ id: string; projectId: string; assetId: string }>();
  const [batchRequest, setBatchRequest] = useState<{ id: string; projectId: string; nodeId: string; assetIds: string[] }>();
  const [exporting, setExporting] = useState(false), [status, setStatus] = useState(""), [error, setError] = useState("");
  const abort = useRef<AbortController>();
  useEffect(() => () => abort.current?.abort(), []);
  const locked = disabled || exporting || Boolean(batchRequest);
  const inputs = editingInputs(project, node.id), pending = pendingEditingAssets(project, node.id);
  const exported = node.status==='succeeded' ? node.outputAssetIds.map(id=>project.assetIndex[id]).find(asset=>asset?.kind==='video') : undefined;
  const available = inputs.flatMap(input => input.assets), extraConnections = connectMediaToEditing(project, node.id);
  const continuityNodes = project.graph.nodes
    .filter(item => item.capabilityId === "video.generate")
    .map(item => ({ node: item, shot: readShotContinuity(item) }))
    .filter(item => item.shot)
    .sort((left, right) => left.shot!.sequence - right.shot!.sequence || left.node.id.localeCompare(right.node.id));
  const continuityErrors = validateShotContinuity(project);
  const canExport = (() => { try { validateBrowserExport(project); return true; } catch { return false; } })();
  async function runExport() {
    if (abort.current || locked || !canExport) return;
    const controller = new AbortController(); abort.current = controller; setExporting(true); setError(""); setStatus("");
    try {
      const blob = await exportTimelineMp4(project, controller.signal, message => setStatus(message));
      controller.signal.throwIfAborted(); await onExport(blob, project, controller.signal);
      if (!controller.signal.aborted) setStatus("成片已回填剪辑节点，并开始下载 MP4。"+describeQuality(frameReport(blob)));
    } catch (cause) { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "导出失败。"); }
    finally { abort.current = undefined; if (!controller.signal.aborted) setExporting(false); }
  }
  useEffect(()=>{
    if(!autoExport)return;
    const start=window.setTimeout(()=>{
      autoExport.consume();
      if(autoExport.revision!==project.headRevision || locked || !canExport){
        try{validateBrowserExport(project);setError("项目版本或任务状态已变化，未启动导出。");}
        catch(cause){setError(cause instanceof Error?cause.message:"请检查时间线。");}
        return;
      }
      void runExport();
    },0);
    return ()=>window.clearTimeout(start);
  },[autoExport,project,locked,canExport]);
  return <StudioNodeDialog label="节点剪辑工作台" closeLabel="关闭剪辑页面" className="studio-editing-dialog filmcraft-editor" closeDisabled={exporting}
    onClose={onClose}>
    <header className="editing-node-heading"><div><strong><Film size={20} /><span title={node.title}>{node.title || "剪辑"}</span></strong><span>{inputs.length} 个输入节点 · {project.timeline.clips.length} 个片段 · {timelineDuration(project).toFixed(2)} 秒</span></div>
      <div>{agentAction && <button type="button" disabled={exporting||Boolean(batchRequest)||agentAction.disabled} aria-label={agentAction.ariaLabel??agentAction.label} title={agentAction.description} onClick={agentAction.onClick}><Sparkles size={16} aria-hidden="true"/></button>}
        <button type="button" disabled={locked || !pending.length} onClick={() => {
          setTab("program"); setBatchRequest({ id: crypto.randomUUID(), projectId: project.id, nodeId: node.id, assetIds: pending.map(asset => asset.id) });
        }}><ListVideo size={15} />{batchRequest ? "读取素材时长…" : `一键编排${pending.length ? ` ${pending.length} 个素材` : ""}`}</button>
        <button className="editing-export-action" type="button" disabled={locked || !canExport} onClick={runExport}><Download size={15} />导出成片 MP4</button>
        {exporting && <button type="button" onClick={() => { abort.current?.abort(); setExporting(false); setStatus("已取消导出。"); }}>取消导出</button>}
      </div>
    </header>
    <div className="editing-reference-bar">
    <details className="editing-node-notice editing-node-help"><summary>编排说明</summary><p>图片和视频进入画面轨道，配音和音乐使用独立轨道。一键编排按分镜时间裁切视频，跳过分镜首帧；同一张表的所有视频就绪后，才会一起追加到已有画面之后。</p></details>
    {evidencePanel && <details className="editing-node-notice"><summary>成片抽帧与复核记录</summary>{evidencePanel}</details>}
    </div>
    {continuityNodes.length ? <section className="editing-continuity-overview" aria-label="镜头连续性总览"><header><div><strong>镜头连续性总览</strong><small>{continuityNodes.length} 个镜头 · 按生成顺序排列</small></div><span className={continuityErrors.length ? "is-warning" : "is-ready"}>{continuityErrors.length ? `${continuityErrors.length} 个关系待修复` : "链路完整"}</span></header><div className="editing-continuity-chain">{continuityNodes.map(({ node: shotNode, shot }, index) => { const previous = index ? continuityNodes[index - 1].shot : undefined; const asset = shotNode.outputAssetIds.map(id => project.assetIndex[id]).find(item => item?.kind === "video"); const hasPreviousEdge = index === 0 || project.graph.edges.some(edge => edge.sourceNodeId === continuityNodes[index - 1].node.id && edge.targetNodeId === shotNode.id && edge.sourcePortId === "video" && edge.targetPortId === "video"); return <article key={shot!.shotId} className={`editing-continuity-shot${hasPreviousEdge ? "" : " is-missing"}`}><b>镜头 {shot!.sequence}</b><strong>{shotNode.title}</strong><small>{shot!.relation === "continuation" ? "接续上一镜" : shot!.relation === "match" ? "匹配剪辑" : shot!.relation === "cut" ? "直接切换" : "开场"}</small><span>{previous ? `← ${previous.shotId}` : "起始镜头"} · {asset ? "视频已就绪" : "等待视频"}</span><span>{shot!.previousShotOutFrame ? "尾帧已登记" : "尾帧待补"} · {shot!.currentShotFirstFrame ? "首帧已登记" : "首帧待补"}</span>{!hasPreviousEdge && <em>缺少上一镜视频连线</em>}</article>; })}</div></section> : null}
    {status && <p className="editing-node-notice" role="status">{status}</p>}{error && <p className="editing-node-notice" role="alert">{error}</p>}
    <div className="editing-node-layout" style={{ "--editing-timeline-height": `${timelineHeight}px` } as CSSProperties}>
      <aside className="editing-node-inputs" aria-label="剪辑输入素材" onKeyDown={event => {
        if (!(event.target instanceof HTMLButtonElement) || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button[aria-pressed]:enabled"));
        const index = items.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : index + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1);
        items[next]?.focus();
      }}><header><strong><Link2 size={16} aria-hidden="true" />已连接素材</strong><small>{available.length} 个就绪</small></header>
        {!inputs.length && <div className="editing-input-empty">
          <PanelsTopLeft size={28} strokeWidth={1.5} aria-hidden="true" />
          <strong>暂无素材</strong>
          <p>{extraConnections.length ? "汇入画布上的图片、视频或音频节点。" : "在画布上将图片、视频或音频连到剪辑节点。"}</p>
          {!extraConnections.length && <button type="button" disabled={exporting} onClick={onClose}><ArrowLeft size={15} />返回画布连接素材</button>}
        </div>}
        <button className="editing-connect" type="button" disabled={locked || !extraConnections.length} onClick={() => onConnect(extraConnections)}><Link2 size={15} />汇入全部产物节点</button>
        <div className="editing-input-strip">
        {exported && <section>
          <strong>已导出成片</strong>
          <button type="button" aria-pressed={tab==='source' && sourceId===exported.id}
            onClick={()=>{setSourceId(exported.id);setTab('source');}}>预览成片 MP4</button>
        </section>}
        {inputs.map((input, index) => <section key={`${input.node.id}:${index}`}><strong title={input.node.title}>{String(index + 1).padStart(2, "0")} · {input.node.title}</strong>
          {!input.assets.length && <small>{input.node.status === "failed" ? "上游生成失败" : input.node.status === "cancelled" ? "上游已取消" : input.node.status === "stale" ? "上游已修改，等待新结果" : "等待可用生成结果"}</small>}
          {input.assets.map(asset => {
            const shot = shotContinuityForAsset(project, asset.id);
            const thumbnail = asset.kind === "image" ? inputThumbnail(asset.uri) : undefined;
            const Icon = asset.kind === "video" ? Film : asset.kind === "audio" ? AudioLines : Image;
            return <button type="button" className="editing-input-asset" key={asset.id} title={asset.name} aria-label={`预览素材：${asset.name}`} aria-pressed={sourceId === asset.id && tab === "source"}
              onClick={() => { setSourceId(asset.id); setTab("source"); }}>
              <span className="editing-input-thumbnail" aria-hidden="true">
                <Icon size={17} />
                {thumbnail && <img key={thumbnail} src={thumbnail} alt="" loading="lazy" decoding="async" onError={event => { event.currentTarget.hidden = true; }} />}
              </span>
              <span>{shot ? `镜头 ${shot.sequence} · ` : ""}{asset.name}</span><small>{asset.kind === "video" ? "视频" : asset.kind === "audio" ? input.node.capabilityId === "audio.music" ? "音乐" : input.node.capabilityId === "audio.tts" ? "配音" : "音频" : "图片"} · {shot ? (shot.relation === "continuation" ? "接续上一镜 · " : "连续性已登记 · ") : ""}{project.timeline.clips.some(clip => clip.assetId === asset.id) ? "已编排" : "待编排"}</small>
            </button>;
          })}
        </section>)}
        </div>
      </aside>
      <section className="studio-editing-stage" aria-label="剪辑监看工作区"><header className="studio-monitor-tabs"><div role="tablist" aria-label="监看视图" onKeyDown={event => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault(); const next = event.key === "Home" ? "program" : event.key === "End" ? "source" : tab === "program" ? "source" : "program";
        setTab(next); document.getElementById(`editing-${next}-tab`)?.focus();
      }}>
        <button type="button" role="tab" tabIndex={tab === "program" ? 0 : -1} id="editing-program-tab" aria-controls="editing-program-monitor" aria-selected={tab === "program"} onClick={() => setTab("program")}><MonitorPlay size={15} aria-hidden="true" />成片</button>
        <button type="button" role="tab" tabIndex={tab === "source" ? 0 : -1} id="editing-source-tab" aria-controls="editing-source-monitor" aria-selected={tab === "source"} onClick={() => setTab("source")}><Film size={15} aria-hidden="true" />源素材</button>
      </div><strong className="editing-monitor-title">{tab === "program" ? "成片监看" : project.assetIndex[sourceId]?.name || "素材监看"}</strong><span>{project.renderSettings.width} × {project.renderSettings.height} · {project.timeline.fps} FPS</span></header>
        <div ref={setMonitorTarget} className="studio-monitor-host" role="tabpanel" id="editing-program-monitor" aria-labelledby="editing-program-tab" hidden={tab !== "program"} />
        <div className="studio-source-host" role="tabpanel" id="editing-source-monitor" aria-labelledby="editing-source-tab" hidden={tab !== "source"}>
          <StudioSourceMonitor key={sourceId} asset={project.assetIndex[sourceId]} active={tab === "source"} disabled={locked} onInsert={sourceId===exported?.id ? undefined : () => {
            setTab("program"); setInsertRequest({ id: crypto.randomUUID(), projectId: project.id, assetId: sourceId });
          }} />
        </div>
      </section>
      <aside ref={setInspectorTarget} className="studio-clip-inspector-host editing-node-inspector" aria-label="剪辑片段参数" />
      <StudioPanelResize label="调整时间线高度" className="editing-node-resize" orientation="horizontal" reverse value={timelineHeight} min={160} max={480} onChange={onTimelineHeightChange} />
      <StudioTimeline project={project} editingDisabled={disabled || exporting} docked monitorTarget={monitorTarget} inspectorTarget={inspectorTarget} monitorVisible={tab === "program"}
        onMonitorRequested={() => setTab("program")} insertRequest={insertRequest} batchInsertRequest={batchRequest} onBatchInsertSettled={() => setBatchRequest(undefined)} onEdit={onEdit} />
    </div>
  </StudioNodeDialog>;
}
