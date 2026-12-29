import {alignDialogue,localVoiceClips} from './dialogue';
import {audioWaveformCache} from './audioWaveform';
import { useEffect, useRef, useState } from "react";
import type { ProjectOperation, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { importSubtitleOperations, parseSubtitles, serializeSubtitles, subtitleTrackCues, SUBTITLE_BYTE_LIMIT, type SubtitleCue } from "./subtitles";
import { saveLocalAssetFiles } from "../localAssetStore";
import { downloadStudioBlob } from "../studioMediaFiles";

export function StudioSubtitleTools({ project, disabled, commit, close }: {
  project: VideoProject; disabled: boolean; commit(operations: ProjectOperation[]): void; close(): void;
}): JSX.Element {
  const [pending, setPending] = useState<{ name: string; cues: SubtitleCue[] }>();
  const voices=localVoiceClips(project);
  const [voiceId,setVoiceId]=useState(voices[0]?.id??'');
  const [lines,setLines]=useState(''),[pause,setPause]=useState(.35);
  const lease=useRef<ReturnType<typeof audioWaveformCache.acquire>>();
  function discard(){setError('');setStatus('');setPending(undefined);}
  const [trackId, setTrackId] = useState(""); const [error, setError] = useState(""); const [status, setStatus] = useState(""); const [busy, setBusy] = useState(false);
  const mounted = useRef(true); const working = useRef(false);
  const latest = useRef({ disabled, commit }); latest.current = { disabled, commit };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false;lease.current?.release(); }; }, []);
  async function run(action: () => Promise<void>) {
    if (disabled || working.current) return;
    working.current = true; setBusy(true); setError(""); setStatus("");
    try { await action(); } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  }
  const tracks = project.timeline.tracks.filter(track => track.kind === "caption");
  return <div className="studio-timeline-insert" role="dialog" aria-label="字幕工具" onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) close(); } }}>
    <header><strong>字幕工具</strong><button autoFocus type="button" disabled={busy} aria-label="关闭字幕工具" onClick={close}>×</button></header>
    <p>导入 UTF-8 纯文本 SRT / VTT，保留时间与换行。暂不支持重叠字幕、样式和区域定位；不会调用转写模型。</p>
    <fieldset disabled={busy || disabled}>
      <label>读取字幕文件<input aria-label="导入字幕文件" type="file" accept=".srt,.vtt" onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; setPending(undefined);
        void run(async () => {
          if (file.size > SUBTITLE_BYTE_LIMIT) throw new Error("字幕文件超过 2 MB。");
          const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
          const cues = parseSubtitles(text); if (mounted.current) { setPending({ name: file.name, cues }); setStatus(`已读取 ${cues.length} 条字幕，确认后才会写入时间线。`); }
        });
      }} /></label>
      <details className="dialogue-tools">
        <summary>按配音停顿对齐对白</summary>
        {!voices.length?<small>请先在时间线上加入本地配音片段。</small>:<>
          <small>适合干净人声，每行对应一段声音。仅分析原始波形，背景声会影响结果。最多 16 MB、5 分钟。</small>
          <label>配音片段<select value={voiceId} onChange={e=>{discard();setVoiceId(e.target.value);}}>
            {voices.map(c=><option key={c.id} value={c.id}>{project.assetIndex[c.assetId].name} · {c.startSeconds.toFixed(2)} 秒起</option>)}
          </select></label>
          <label>分句停顿<select value={pause} onChange={e=>{discard();setPause(Number(e.target.value));}}>
            {[.2,.35,.6].map(value=><option key={value} value={value}>{value} 秒</option>)}
          </select></label>
          <label>逐行对白<textarea rows={3} maxLength={20000} value={lines} onChange={e=>{discard();setLines(e.target.value);}}/></label>
          <button type="button" disabled={!lines.trim()} onClick={()=>void run(async()=>{
            discard();
            const clip=voices.find(c=>c.id===voiceId);
            if(!clip)throw Error('配音已变化，请重新选择。');
            const handle=audioWaveformCache.acquire(project.id,project.assetIndex[clip.assetId]);
            lease.current=handle;
            try{
              const cues=alignDialogue(await handle.promise,clip,lines,pause);
              if(mounted.current)setPending({name:'对白对齐',cues});
            }finally{handle.release();lease.current=undefined;}
          })}>预览对白时间</button>
        </>}
      </details>
      <label>字幕轨道<select aria-label="字幕轨道" value={trackId} onChange={event => setTrackId(event.target.value)}><option value="">新建字幕轨道</option>{tracks.map(track => <option key={track.id} value={track.id}>{track.title}{track.locked ? "（已锁定，仅导出）" : ""}</option>)}</select></label>
      {pending && <><p>{pending.name} · {pending.cues.length} 条 · 结束于 {pending.cues[pending.cues.length - 1].end.toFixed(3)} 秒</p>
        {pending.name==='对白对齐'&&<ol className="dialogue-cues">{pending.cues.map(c=><li key={c.start}>{c.start.toFixed(2)}–{c.end.toFixed(2)} 秒 · {c.text}</li>)}</ol>}
        <button type="button" onClick={() => void run(async () => {
          const assetId = `subtitle_${crypto.randomUUID()}`;
          const operations = importSubtitleOperations(project, pending.cues, pending.name, assetId, trackId, `track_${crypto.randomUUID()}`);
          await saveLocalAssetFiles([{ projectId: project.id, assetId, file: new Blob([serializeSubtitles(pending.cues, "vtt")], { type: "text/vtt" }) }]);
          if (!mounted.current) return;
          if (latest.current.disabled) throw new Error("流程已开始运行，未将字幕加入时间线。请等待结束后重试。");
          latest.current.commit(operations); close();
        })}>确认加入字幕轨</button></>}
      <div className="studio-clip-actions">{(["srt", "vtt"] as const).map(format => <button key={format} type="button" disabled={!trackId} onClick={() => void run(async () => {
        const content = serializeSubtitles(subtitleTrackCues(project, trackId), format);
        downloadStudioBlob(new Blob([content], { type: format === "vtt" ? "text/vtt;charset=utf-8" : "application/x-subrip;charset=utf-8" }), `${project.title}.${format}`);
        setStatus(`${format.toUpperCase()} 已生成，已触发浏览器下载。`);
      })}>导出 {format.toUpperCase()}</button>)}</div>
    </fieldset>
    <small>导入可撤销／重做，撤销后原始字幕素材和空轨道保留。点击字幕片段可修改文字和时间。</small>
    {busy && <p role="status">正在处理字幕…</p>}{status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
  </div>;
}
