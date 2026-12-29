import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { previewMediaUri } from "../previewMediaUri";
import { Clapperboard, Maximize2, Film, Pause, Play, Plus, RotateCcw, StepBack, StepForward, Undo2, Redo2, Captions, Activity, X } from "lucide-react";
import { StudioSubtitleTools } from "./StudioSubtitleTools";
import { StudioTimelineInsert } from "./StudioTimelineInsert";
import { appendEditingInputs, pendingEditingAssets } from "./editingNode";
import type { ProjectOperation, StudioAsset, TimelineClip, TimelineVisualTransform, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { activeTimelineDissolves, shotContinuityForAsset } from "@jarvis/runtime/videoStudio/browser";
import { StudioClipEditor } from "./StudioClipEditor";
import { StudioTimelineImage, StudioVisualFrame } from "./StudioVisualFrame";
import { restoreTimelineSnapshot, timelineTrackAudible } from "./timelineTracks";
import { StudioTrackControls } from "./StudioTrackControls";
import { StudioTimelineClip } from "./StudioTimelineClip";
import { StudioTransformHandles } from "./StudioTransformHandles";
import { loadTimelineHistory, saveTimelineHistory, type TimelineEditHistory } from "./timelineHistory";
import "./studioTimeline.css";

export function timelineDuration(project: VideoProject): number {
  return project.timeline.clips.reduce((end, clip) => Math.max(end,
    clip.startSeconds + Math.max(0, clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
}

export function timelineTimecode(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds * 100));
  return `${String(Math.floor(value / 360000)).padStart(2, "0")}:${String(Math.floor(value / 6000) % 60).padStart(2, "0")}:${String(Math.floor(value / 100) % 60).padStart(2, "0")}.${String(value % 100).padStart(2, "0")}`;
}

export function activeTimelineClips(project: VideoProject, time: number): TimelineClip[] {
  return project.timeline.tracks.flatMap(track => project.timeline.clips.filter(clip =>
    clip.trackId === track.id && time >= clip.startSeconds
    && time < clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds));
}

export function timelineClipVolume(clip: TimelineClip, time: number): number {
  const elapsed = time - clip.startSeconds;
  const remaining = clip.sourceOutSeconds - clip.sourceInSeconds - elapsed;
  return Math.max(0, Math.min(1, clip.volume ?? 1))
    * Math.max(0, Math.min(1, clip.fadeInSeconds ? elapsed / clip.fadeInSeconds : 1,
      clip.fadeOutSeconds ? remaining / clip.fadeOutSeconds : 1));
}

function TimelineMedia({ asset, clip, settings, time, playing, audible, weight = 1, blending = false, onFailure, onBuffer }: {
  asset: StudioAsset; clip: TimelineClip; time: number; playing: boolean; onFailure(message: string): void;
  audible: boolean;
  weight?: number; blending?: boolean;
  settings: VideoProject["renderSettings"];
  onBuffer(id: string, waiting: boolean): void;
}): JSX.Element {
  const ref = useRef<HTMLMediaElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const playPending = useRef(false);
  const latest = useRef({ time, playing });
  latest.current = { time, playing };
  const sync = () => {
    const media = ref.current;
    if (!media || media.readyState < 1) return;
    const state = latest.current;
    const target = clip.sourceInSeconds + state.time - clip.startSeconds;
    if (Math.abs(media.currentTime - target) > (state.playing ? 0.15 : 0.01)) media.currentTime = target;
    media.volume = audible ? timelineClipVolume(clip, state.time) * weight : 0;
    if (state.playing && media.readyState >= 3 && media.paused && !playPending.current) {
      playPending.current = true;
      void media.play().catch(error => {
        if (latest.current.playing && error?.name !== "AbortError") onFailure(`无法播放「${asset.name}」，请检查素材地址或浏览器播放权限。`);
      }).finally(() => { playPending.current = false; });
    } else if (!state.playing && !media.paused) media.pause();
  };
  useEffect(sync, [time, playing, asset.uri, clip, audible, weight]);
  useEffect(() => {
    const media = ref.current;
    onBuffer(clip.id, !media || media.readyState < 3);
    return () => { latest.current.playing = false; media?.pause(); onBuffer(clip.id, false); };
  }, [clip.id, onBuffer]);
  const props = {
    src: previewMediaUri(asset), preload: "auto", onLoadedMetadata: () => {
      if (ref.current instanceof HTMLVideoElement) setSize({ width: ref.current.videoWidth, height: ref.current.videoHeight });
      sync();
    },
    onCanPlay: () => { onBuffer(clip.id, false); sync(); },
    onWaiting: () => onBuffer(clip.id, true),
    onError: () => { onBuffer(clip.id, false); onFailure(`素材「${asset.name}」加载失败，请检查地址是否过期或重新导入。`); },
    "aria-label": asset.name
  };
  return asset.kind === "video"
    ? <StudioVisualFrame {...size} settings={settings} clip={clip} time={time} weight={weight} blending={blending}>{style => <video {...props} style={style} playsInline ref={element => { ref.current = element; }} />}</StudioVisualFrame>
    : <audio {...props} ref={element => { ref.current = element; }} />;
}

export function StudioTimeline({ project, hidden = false, editingDisabled = false, onEdit, docked = false, monitorTarget, inspectorTarget, monitorVisible = true, onSelectionChange, onMonitorRequested, insertRequest, batchInsertRequest, onBatchInsertSettled }: {
  project: VideoProject; hidden?: boolean; editingDisabled?: boolean;
  docked?: boolean; monitorTarget?: HTMLElement | null; inspectorTarget?: HTMLElement | null; monitorVisible?: boolean;
  onSelectionChange?(clipId: string | undefined): void;
  onMonitorRequested?(): void;
  insertRequest?: { id: string; projectId: string; assetId: string };
  batchInsertRequest?: { id: string; projectId: string; nodeId: string; assetIds: string[] };
  onBatchInsertSettled?(): void;
  onEdit?(operations: ProjectOperation[], baseRevision: string, direction?:'undo'|'redo'): string;
}): JSX.Element {
  const undoButton=useRef<HTMLButtonElement>(null),redoButton=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if(hidden||!onEdit)return;
    function shortcut(event:KeyboardEvent){
      if(event.isComposing||event.defaultPrevented||event.altKey||!(event.ctrlKey||event.metaKey))return;
      const key=event.key.toLowerCase();
      if(key!=='z'&&key!=='y')return;
      const target=event.target instanceof Element?event.target:document.activeElement;
      if(!target||target.closest('input,textarea,select,[contenteditable],[role="textbox"],dialog'))return;
      const scope=undoButton.current?.closest(docked?'.studio-editing-dialog':'.studio-timeline');
      if(!scope||!scope.contains(target)||target.closest('[role="dialog"]')&&target.closest('[role="dialog"]')!==scope)return;
      const button=key==='y'||event.shiftKey?redoButton.current:undoButton.current;
      if(!button||button.disabled)return;
      event.preventDefault();button.click();
    }
    document.addEventListener('keydown',shortcut,true);
    return ()=>document.removeEventListener('keydown',shortcut,true);
  },[hidden,docked,onEdit]);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(42);
  const [waveforms, setWaveforms] = useState(false);
  useEffect(() => { setWaveforms(false); }, [project.id]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [screening, setScreening] = useState(false);
  const [error, setError] = useState("");
  const [selectedId, setSelectedId] = useState("");
  useEffect(() => { setSelectedId(""); }, [project.id]);
  const [handles, setHandles] = useState(false);
  const [transformDraft, setTransformDraft] = useState<{ clipId: string; revision: string; transform: TimelineVisualTransform } | null>(null);
  useEffect(() => { setHandles(false); setTransformDraft(null); }, [project.id]);
  const [insertOpen, setInsertOpen] = useState(false);
  const [insertAssetId, setInsertAssetId] = useState("");
  const processedInsertRequest = useRef("");
  useEffect(() => {
    if (!insertRequest || processedInsertRequest.current === insertRequest.id) return;
    processedInsertRequest.current = insertRequest.id;
    const asset = project.assetIndex[insertRequest.assetId];
    if (insertRequest.projectId !== project.id || editingDisabled || !asset?.uri || !["image", "video", "audio"].includes(asset.kind)) return;
    setPlaying(false); setPreviewOpen(false); setSubtitlesOpen(false); setInsertAssetId(asset.id); setInsertOpen(true);
  }, [insertRequest, project.id, project.assetIndex, editingDisabled]);
  const [subtitlesOpen, setSubtitlesOpen] = useState(false);
  const [trackId, setTrackId] = useState("");
  const closeTrack = () => { setTrackId(""); requestAnimationFrame(() => document.getElementById(`track-control-${trackId}`)?.focus()); };
  useEffect(() => { if (previewOpen || insertOpen || subtitlesOpen) setTrackId(""); }, [previewOpen, insertOpen, subtitlesOpen]);
  useEffect(() => { setTrackId(""); }, [project.id]);
  const screeningButton = useRef<HTMLButtonElement>(null);
  const closeScreening = () => {
    setScreening(false);
    setPreviewOpen(false);
    screeningButton.current?.focus();
  };
  const subtitleButton = useRef<HTMLButtonElement>(null);
  const closeSubtitles = () => { setSubtitlesOpen(false); subtitleButton.current?.focus(); };
  const insertButton = useRef<HTMLButtonElement>(null);
  const closeInsert = () => { setInsertOpen(false); insertButton.current?.focus(); };
  const [history, setHistory] = useState<TimelineEditHistory>(() => loadTimelineHistory(project));
  const [historyNotice, setHistoryNotice] = useState("");
  useEffect(() => { setHistory(loadTimelineHistory(project)); }, [project.id]);
  useEffect(() => {
    if (history.projectId !== project.id) return;
    try { saveTimelineHistory(history); setHistoryNotice(""); }
    catch { setHistoryNotice("剪辑历史未能写入本地存储，本轮仍可撤销／重做，刷新后可能丢失历史。"); }
  }, [history, project.id]);
  const selected = project.timeline.clips.find(clip => clip.id === selectedId);
  useEffect(() => { onSelectionChange?.(selected?.id); }, [selected?.id, onSelectionChange]);
  const historyMatches = history.projectId === project.id && history.revision === project.headRevision;
  const canUndo = Boolean(onEdit && !editingDisabled && historyMatches && history.clips.length);
  const canRedo = Boolean(onEdit && !editingDisabled && historyMatches && history.redo.length);
  const commit = (operations: ProjectOperation[]) => {
    if (!onEdit || editingDisabled) throw new Error("当前不能编辑时间线。");
    const revision = onEdit(operations, project.headRevision);
    setPlaying(false);
    setHistory({ projectId: project.id, revision, clips: [...(historyMatches ? history.clips : []), structuredClone({ tracks: project.timeline.tracks, clips: project.timeline.clips })].slice(-20), redo: [] });
  };
  const current = useRef({ project, editingDisabled, commit, onBatchInsertSettled });
  current.current = { project, editingDisabled, commit, onBatchInsertSettled };
  useEffect(() => {
    if (!batchInsertRequest) return;
    const request = batchInsertRequest, snapshot = current.current.project, controller = new AbortController();
    setPlaying(false); setError("");
    void (async () => {
      if (request.projectId !== snapshot.id || current.current.editingDisabled) throw Error("当前不能汇入剪辑素材。");
      const operations = await appendEditingInputs(snapshot, request.nodeId, request.assetIds, controller.signal);
      controller.signal.throwIfAborted();
      const latest = current.current;
      const pending = new Map(pendingEditingAssets(latest.project, request.nodeId).map(asset => [asset.id, asset]));
      if (latest.editingDisabled || latest.project.id !== snapshot.id || latest.project.headRevision !== snapshot.headRevision
        || request.assetIds.some(id => !pending.has(id) || pending.get(id)!.uri !== snapshot.assetIndex[id]?.uri || pending.get(id)!.checksum !== snapshot.assetIndex[id]?.checksum)) {
        throw Error("项目或输入素材已变化，未汇入，请重新操作。");
      }
      if (operations.length) latest.commit(operations);
    })().catch(cause => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "汇入失败。"); })
      .finally(() => { if (!controller.signal.aborted) current.current.onBatchInsertSettled?.(); });
    return () => controller.abort();
  }, [batchInsertRequest?.id]);
  const [buffering, setBuffering] = useState<Set<string>>(new Set());
  const onBuffer = useCallback((id: string, waiting: boolean) => setBuffering(current => {
    if (current.has(id) === waiting) return current;
    const next = new Set(current);
    if (waiting) next.add(id); else next.delete(id);
    return next;
  }), []);
  const duration = timelineDuration(project);
  const width = Math.max(760, Math.max(15, duration) * zoom);
  // A clip excludes its out-point. Keep the transport at the exact end but
  // sample the last picture while stopped, without wrapping interior cuts.
  const atEnd = duration > 0 && time >= duration;
  const pictureTime = atEnd ? Math.max(0, duration - 1 / project.timeline.fps) : time;
  const active = activeTimelineClips(project, pictureTime).filter(clip => project.assetIndex[clip.assetId]?.kind !== "audio" || timelineTrackAudible(project.timeline.tracks, clip.trackId));
  const tickStep = Math.max(5, Math.ceil(Math.max(15, duration) / 100 / 5) * 5);
  const fail = (message: string) => { setPlaying(false); setError(message); };
  const seek = (value: number) => { setTime(Math.max(0, Math.min(duration, value))); setError(""); };

  useEffect(() => {
    setPlaying(false);
    setTime(current => Math.min(current, duration));
    setError("");
  }, [project.id, project.timeline, project.assetIndex, duration]);
  useEffect(() => { setPlaying(false); setPreviewOpen(false); setScreening(false); }, [docked]);
  useEffect(() => { if (hidden || (!previewOpen && !docked) || (docked && !monitorVisible && !screening)) setPlaying(false); }, [hidden, previewOpen, docked, monitorVisible, screening]);
  useEffect(() => {
    if (!playing || hidden || buffering.size || (docked && !monitorVisible && !screening)) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const delta = (now - last) / 1000;
      last = now;
      setTime(current => Math.min(duration, current + delta));
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, duration, hidden, buffering.size, docked, monitorVisible, screening]);
  useEffect(() => { if (time >= duration) setPlaying(false); }, [time, duration]);
  useEffect(() => {
    const pause = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener("visibilitychange", pause);
    return () => document.removeEventListener("visibilitychange", pause);
  }, []);

  const visual = active.some(clip => ["video", "image"].includes(project.assetIndex[clip.assetId]?.kind));
  const dissolves = activeTimelineDissolves(project.timeline.clips, pictureTime);
  const weights = new Map(dissolves.flatMap(pair => [[pair.left.id, 1 - pair.progress], [pair.right.id, pair.progress]] as [string, number][]));
  const missing = active.filter(clip => !project.assetIndex[clip.assetId]?.uri && !clip.captionText);
  const canTransform = Boolean(onEdit && selected && !selected.captionText && !selected.visualMotion && active.some(clip => clip.id === selected.id)
    && ["image", "video"].includes(project.assetIndex[selected.assetId]?.kind) && !editingDisabled && !playing
    && !project.timeline.tracks.find(track => track.id === selected.trackId)?.locked);
  const draft = canTransform && handles && transformDraft?.revision === project.headRevision && transformDraft.clipId === selectedId ? transformDraft.transform : undefined;
  const renderMonitor = (content: ReactNode) => docked && !screening ? monitorTarget ? createPortal(content, monitorTarget) : null : content;
  const renderInspector = (content: ReactNode) => docked && !screening ? inspectorTarget ? createPortal(content, inspectorTarget) : null : content;
  return <section aria-label="Studio timeline workspace" className="studio-timeline" hidden={hidden}>
    <header className="studio-timeline-toolbar">
      <div role="group" aria-label="素材与字幕">
        {onEdit && <button ref={insertButton} aria-expanded={insertOpen} aria-haspopup="dialog" type="button" className="studio-icon-button" aria-label="添加素材到时间线" title="添加素材到时间线" disabled={editingDisabled} onClick={() => { setPlaying(false); setPreviewOpen(false); setSubtitlesOpen(false); setInsertAssetId(""); setInsertOpen(value => !value); }}><Plus size={16} /></button>}
        {onEdit && <button ref={subtitleButton} aria-expanded={subtitlesOpen} aria-haspopup="dialog" type="button" className="studio-icon-button" aria-label="字幕工具" title="字幕工具" disabled={editingDisabled} onClick={() => { setPlaying(false); setPreviewOpen(false); setInsertOpen(false); setSubtitlesOpen(value => !value); }}><Captions size={16} /></button>}
      </div>
      <div role="group" aria-label="时间线播放">
        <button title={playing ? "暂停预览" : "播放预览"} aria-label={playing ? "暂停预览" : "播放预览"} className="studio-icon-button" disabled={!duration}
          onClick={() => { onMonitorRequested?.(); setError(""); setPreviewOpen(true); if (time >= duration) setTime(0); setPlaying(value => !value); }} type="button">
          {playing ? <Pause size={16} /> : <Play size={16} />}
        </button>
        <button title="回到开头" aria-label="回到开头" className="studio-icon-button" onClick={() => { setPlaying(false); seek(0); }} type="button"><RotateCcw size={14} /></button>
        <button type="button" className="studio-icon-button studio-waveform-toggle" aria-label={waveforms ? "隐藏音频波形" : "显示音频波形"} aria-pressed={waveforms}
          title="真实音频波形：单文件 16 MB / 5 分钟；首次开启需读取素材" onClick={() => setWaveforms(value => !value)}><Activity size={16} /></button>
        <strong aria-label="当前播放时间">{timelineTimecode(time)}</strong><span>/ {timelineTimecode(duration)}</span>
        {!docked && <button className="studio-icon-button" aria-label={previewOpen ? "关闭成片预览" : "打开成片预览"} aria-pressed={previewOpen}
          onClick={() => { setScreening(false); setPreviewOpen(value => !value); }} type="button"><Film size={16} /></button>}
        <button ref={screeningButton} title="大屏预览" aria-label="大屏预览" type="button" className="studio-screening-launch" disabled={!duration} onClick={() => { onMonitorRequested?.(); setScreening(true); setPreviewOpen(true); setPlaying(false); setHandles(false); setInsertOpen(false); setSubtitlesOpen(false); if (time >= duration - 1 / project.timeline.fps) seek(0); }}> {docked ? <Maximize2 size={15} /> : "大屏预览"}</button>
      </div>
      <div role="group" aria-label="剪辑历史">
        {onEdit && <button type="button" ref={undoButton} aria-label="撤销剪辑" title="撤销剪辑 · Ctrl/⌘ Z" className="studio-undo-edit" disabled={!canUndo} onClick={() => {
          if (!canUndo) return;
          try {
            const revision = onEdit(restoreTimelineSnapshot(project.timeline, history.clips[history.clips.length - 1]), project.headRevision, 'undo');
            setHistory({ projectId: project.id, revision, clips: history.clips.slice(0, -1), redo: [...history.redo, structuredClone({ tracks: project.timeline.tracks, clips: project.timeline.clips })] }); setPlaying(false); setError("");
          } catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); setPreviewOpen(true); }
        }}><Undo2 size={14} /></button>}
        {onEdit && <button type="button" ref={redoButton} aria-label="重做剪辑" title="重做剪辑 · Ctrl/⌘ Shift Z" className="studio-undo-edit" disabled={!canRedo} onClick={() => {
          if (!canRedo) return;
          try {
            const revision = onEdit(restoreTimelineSnapshot(project.timeline, history.redo[history.redo.length - 1]), project.headRevision, 'redo');
            setHistory({ projectId: project.id, revision, clips: [...history.clips, structuredClone({ tracks: project.timeline.tracks, clips: project.timeline.clips })], redo: history.redo.slice(0, -1) }); setPlaying(false); setError("");
          } catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); setPreviewOpen(true); }
        }}><Redo2 size={14} /></button>}
      </div>
      <label><span>时间线缩放</span><input aria-label="时间线缩放" max="72" min="24" type="range" value={zoom} onChange={event => setZoom(Number(event.target.value))} /></label>
    </header>
    {trackId && onEdit && !hidden && <StudioTrackControls key={`${project.id}:${trackId}`} project={project} trackId={trackId} disabled={editingDisabled} commit={commit} close={closeTrack} />}
    {insertOpen && !hidden && <StudioTimelineInsert key={`${project.id}:${project.headRevision}:${insertAssetId}`} project={project} initialAssetId={insertAssetId} disabled={editingDisabled} commit={commit} close={closeInsert} />}
    {subtitlesOpen && !hidden && <StudioSubtitleTools key={`${project.id}:${project.headRevision}`} project={project} disabled={editingDisabled} commit={commit} close={closeSubtitles} />}
    {(previewOpen || docked) && !hidden && renderMonitor(<div className={`studio-playback-preview${screening ? " is-screening" : docked ? " is-docked" : ""}`}  onKeyDown={event => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault(); event.stopPropagation(); setPlaying(false);
        if (screening) closeScreening(); else setPreviewOpen(false);
      }}>
      {screening && <header className="studio-screening-header"><strong>成片预览 · 字幕与配音</strong><button autoFocus type="button" onClick={closeScreening}>关闭大屏预览</button></header>}
      <button className="studio-preview-close" type="button" aria-label="关闭预览面板" onClick={() => setPreviewOpen(false)}><X size={14} /></button>
      <div className={`studio-playback-screen${!duration ? " is-empty" : ""}`} aria-label="成片预览画面" style={{ aspectRatio: `${project.renderSettings.width} / ${project.renderSettings.height}`, ...(docked && !screening ? { width: `max(120px, min(calc(100cqw - 32px), calc((100cqh - ${duration ? 90 : 32}px) * ${project.renderSettings.width / project.renderSettings.height})))` } : {}) }}>
        {!visual && <span className="studio-playback-placeholder">{!duration && docked && <Clapperboard size={32} strokeWidth={1.4} aria-hidden="true" />}{duration ? "当前为音频或空白片段" : "将素材编排到时间线后预览"}</span>}
        {project.timeline.tracks.filter(track => track.kind === "video").map(track => <div className="studio-visual-track" key={track.id}>
          {active.filter(clip => clip.trackId === track.id && !clip.captionText).map(original => {
            const clip = draft && original.id === selectedId ? { ...original, visualTransform: draft } : original;
            const asset = project.assetIndex[clip.assetId]; if (!asset?.uri) return null;
            if (asset.kind === "image") return <StudioTimelineImage key={`${clip.id}:${asset.uri}`} asset={asset} clip={clip} time={pictureTime} weight={weights.get(clip.id)} blending={weights.has(clip.id)} settings={project.renderSettings} onFailure={fail} onBuffer={onBuffer} />;
            if (asset.kind === "video") return <TimelineMedia key={`${clip.id}:${asset.uri}`} asset={asset} clip={clip} settings={project.renderSettings} time={pictureTime} weight={weights.get(clip.id)} blending={weights.has(clip.id)} audible={timelineTrackAudible(project.timeline.tracks, clip.trackId)} playing={!atEnd && playing && buffering.size === 0 && (!docked || monitorVisible || screening)} onFailure={fail} onBuffer={onBuffer} />;
            return null;
          })}
        </div>)}
        {active.map(clip => {
          const asset = project.assetIndex[clip.assetId];
          if (clip.captionText) return <div key={clip.id} className="studio-playback-caption">{clip.captionText}</div>;
          if (!asset?.uri) return null;
          if (!atEnd && asset.kind === "audio") return <TimelineMedia key={`${clip.id}:${asset.uri}`} asset={asset} clip={clip} settings={project.renderSettings} time={time} audible={timelineTrackAudible(project.timeline.tracks, clip.trackId)} playing={!atEnd && playing && buffering.size === 0 && (!docked || monitorVisible || screening)} onFailure={fail} onBuffer={onBuffer} />;
          return null;
        })}
        {canTransform && handles && selected && <StudioTransformHandles key={`${project.id}:${selected.id}`} project={project} clip={selected} time={time} draft={draft}
          onDraft={transform => setTransformDraft(transform ? { clipId: selected.id, revision: project.headRevision, transform } : null)} commit={commit} fail={fail} />}
      </div>
      {screening && <div className="studio-screening-controls"><button type="button" disabled={!duration} onClick={() => { setError(""); if (time >= duration) seek(0); setPlaying(value => !value); }}>{playing ? "暂停" : "播放"}</button><span>{timelineTimecode(time)} / {timelineTimecode(duration)}</span><input aria-label="大屏播放位置" type="range" min="0" max={duration || 0} step={1 / project.timeline.fps} value={time} onChange={event => seek(Number(event.target.value))} /></div>}
      {screening && <div className="studio-screening-tracks" aria-label="预览配音与字幕轨道">
        {project.timeline.tracks.filter(track => track.kind === "voice" || track.kind === "caption").map(track => <div className="studio-screening-track" key={track.id}><span>{track.kind === "voice" ? "配音" : "字幕"}</span><div className="studio-screening-lane">
          {project.timeline.clips.filter(clip => clip.trackId === track.id).map(clip => { const shot = shotContinuityForAsset(project, clip.assetId); return <button key={clip.id} type="button" title={`${shot ? `镜头 ${shot.sequence} · ` : ""}${clip.captionText || project.assetIndex[clip.assetId]?.name || track.title} · ${clip.startSeconds.toFixed(2)} 秒开始`} onClick={() => { setPlaying(false); seek(clip.startSeconds); }} style={{ left: `${clip.startSeconds / (duration || 1) * 100}%`, width: `${(clip.sourceOutSeconds - clip.sourceInSeconds) / (duration || 1) * 100}%` }}>{shot ? `镜头 ${shot.sequence}` : clip.captionText || "配音"}</button>; })}
          <i style={{ left: `${time / (duration || 1) * 100}%` }} />
        </div></div>)}
      </div>}
      {docked && !screening && <div className="studio-monitor-status">
        {error && <span role="alert">{error}</span>}
        {playing && buffering.size > 0 && <span role="status">正在缓冲，播放位置已暂停…</span>}
        {missing.length > 0 && <span role="status">当前片段缺少 {missing.length} 个素材，请重新导入。</span>}
      </div>}
      {docked && !screening && duration > 0 && <div className="studio-monitor-transport" aria-label="成片监看控制">
        <div className="studio-monitor-buttons">
        <button type="button" aria-label="上一帧" disabled={!duration} onClick={() => { setPlaying(false); seek(time - 1 / project.timeline.fps); }}><StepBack size={16} /></button>
        <button type="button" aria-label={playing ? "暂停成片" : "播放成片"} disabled={!duration} onClick={() => { setError(""); if (time >= duration) seek(0); setPlaying(value => !value); }}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
        <button type="button" aria-label="下一帧" disabled={!duration} onClick={() => { setPlaying(false); seek(time + 1 / project.timeline.fps); }}><StepForward size={16} /></button>
        </div><div className="studio-monitor-time"><output aria-label="监看时间码">{timelineTimecode(time)}</output><span>/ {timelineTimecode(duration)}</span></div>
        <input aria-label="监看播放位置" type="range" min="0" max={duration || 0} step={1 / project.timeline.fps} disabled={!duration} value={time} onChange={event => seek(Number(event.target.value))} />
      </div>}
      {renderInspector(<div className="studio-playback-notes">{selected && <strong>片段设置</strong>}
        {project.timeline.clips.some(clip => clip.transition && clip.transition.type !== "cut" && clip.transition.durationSeconds > 0) && <span role="status">项目中存在未支持的旧转场，预览按硬切显示；导出时会提示移除。</span>}
        {(!docked || screening) && playing && buffering.size > 0 && <span role="status">正在缓冲，播放位置已暂停…</span>}
        {(!docked || screening) && missing.length > 0 && <span role="status">当前片段缺少 {missing.length} 个素材，请重新导入。</span>}
        {(!docked || screening) && error && <span role="alert">{error}</span>}
        {historyNotice && <span role="status">{historyNotice}</span>}
        {!screening && onEdit && selected && <><button type="button" className="studio-handle-toggle" aria-pressed={handles} disabled={!canTransform} onClick={() => setHandles(value => !value)}>画面手柄</button>
          {handles && <small>拖动边框移动，↔ 等比缩放，↻ 旋转；松开提交，Esc 取消。方向键微调。提交会刷新未应用的参数。手柄超出画面时请用下方数值调整。</small>}</>}
        {!screening && onEdit && selected && <StudioClipEditor key={`${project.headRevision}:${selected.id}`} project={project} clip={selected} time={time} disabled={editingDisabled} commit={commit} />}
        {docked && !selected && <p className="studio-inspector-hint">选中片段后可调整画面、声音与字幕。</p>}
      </div>)}
    </div>)}
    <input className="studio-playback-seek" aria-label="播放位置" type="range" min="0" max={duration || 0} step={1 / project.timeline.fps}
      disabled={!duration} value={time} onChange={event => seek(Number(event.target.value))} />
    <div className="studio-timeline-scroll" role="region" aria-label="时间线轨道" tabIndex={0}><div className="studio-timeline-content" style={{ width: width + 112 }}>
      <div className="studio-time-ruler"><span>{docked && "时间线"}</span><div style={{ width, backgroundSize: `${zoom}px 6px` }} onClick={event => seek((event.clientX - event.currentTarget.getBoundingClientRect().left) / zoom)}>
        {Array.from({ length: Math.floor(Math.max(15, duration) / tickStep) + 1 }, (_, index) => <i key={index} style={{ left: index * tickStep * zoom }}>{index * tickStep}s</i>)}
      </div></div>
      {project.timeline.tracks.map(track => <div className={`studio-track${track.locked ? " is-locked" : ""}`} key={track.id}><strong>
        {onEdit ? <button id={`track-control-${track.id}`} type="button" className="studio-track-control" title={track.title} aria-label={`轨道设置：${track.title}`} aria-expanded={trackId === track.id} onClick={() => { setPlaying(false); setPreviewOpen(false); setInsertOpen(false); setSubtitlesOpen(false); setTrackId(track.id); }}>
          <span>{track.title}</span><small>{track.locked ? "锁定 " : ""}{track.muted ? "M " : ""}{track.solo ? "S " : ""}···</small>
        </button> : track.title}</strong>
        <div className={`studio-track-lane kind-${track.kind}${project.timeline.clips.some(clip => clip.trackId === track.id && clip.dissolveTo) ? " has-dissolve" : ""}`} data-timeline-track={track.id} style={{ width }}>
          {project.timeline.clips.filter(clip => clip.trackId === track.id).map(clip => <StudioTimelineClip key={clip.id}
            project={project} clip={clip} zoom={zoom} playhead={time} active={active.some(item => item.id === clip.id)} selected={selectedId === clip.id}
            waveforms={waveforms && !hidden}
            disabled={!onEdit || editingDisabled || hidden} commit={commit}
            begin={() => { setPlaying(false); setPreviewOpen(false); setSelectedId(clip.id); setTrackId(""); setInsertOpen(false); setSubtitlesOpen(false); }}
            fail={message => { fail(message); setPreviewOpen(true); }}
            select={() => { setPlaying(false); setSelectedId(clip.id); seek(clip.startSeconds); setPreviewOpen(true); }} />)}
          {project.timeline.clips.filter(clip => clip.trackId === track.id && clip.dissolveTo).map(clip => {
            const next = project.timeline.clips.find(item => item.id === clip.dissolveTo!.nextClipId);
            return next && <span key={`dissolve-${clip.id}`} className="studio-dissolve-region" title={`叠化 ${clip.dissolveTo!.durationSeconds} 秒`}
              style={{ left: next.startSeconds * zoom, width: clip.dissolveTo!.durationSeconds * zoom }}>↔</span>;
          })}
        </div></div>)}
      {(duration > 0 || docked) && <div className="studio-playback-head" style={{ left: 112 + time * zoom }} />}
      {!project.timeline.clips.length && <div className="studio-timeline-empty"><Film size={17} /><span>时间线还没有片段</span>{onEdit && <button type="button" disabled={editingDisabled} onClick={() => { setPlaying(false); setPreviewOpen(false); setSubtitlesOpen(false); setInsertAssetId(""); setInsertOpen(true); }}>{docked && <Plus size={16} />}添加第一个素材</button>}</div>}
    </div></div>
  </section>;
}
