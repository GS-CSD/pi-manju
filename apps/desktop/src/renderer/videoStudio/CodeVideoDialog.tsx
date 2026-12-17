import { readTimelineMediaDuration } from './editing/timelineInsert';
import { codeMotionDriver } from './codeMotionDriver';
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Code2, Download, LoaderCircle, Play, Sparkles, Video } from "lucide-react";
import { parseCodeVideoHtml, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import { StudioNodeDialog } from "./StudioNodeDialog";
import type {StudioNodeAgentAction} from './canvas/StudioNodeAgentPanel';
import { downloadStudioBlob } from "./studioMediaFiles";
import "./codeVideoDialog.css";

export function sandboxHtml(html: string, recorder?: { duration: number }, previewDuration = 4): string {
  const policy = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:;">`;
  const duration = recorder?.duration ?? previewDuration;
  if (!Number.isFinite(duration) || duration < 1 || duration > 8) throw Error('代码视频时长必须为 1–8 秒');
  return `<!doctype html><html><head>${policy}<style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:#111}canvas{display:block;max-width:100%;max-height:100%;object-fit:contain;margin:auto}</style></head><body>${html}${codeMotionDriver(duration, !!recorder)}</body></html>`;
}

export function recordCodeVideo(html: string, signal: AbortSignal, duration = 4, container?: HTMLElement): Promise<Blob> {
  const safe = parseCodeVideoHtml(html);
  if (signal.aborted) return Promise.reject(new Error("导出已取消"));
  if (!Number.isFinite(duration) || duration < 1 || duration > 8) return Promise.reject(new Error("代码视频时长必须为 1–8 秒"));
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = container
      ? 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#111;z-index:2;'
      : 'position:fixed;left:10%;top:10%;width:80%;height:80%;border:0;background:#111;z-index:10000;';
    let done = false;
    let timeout: number;
    const cleanup = () => { clearTimeout(timeout); window.removeEventListener("message", onMessage); signal.removeEventListener("abort", abort); frame.remove(); };
    const fail = (error: Error) => { if (done) return; done = true; cleanup(); reject(error); };
    const abort = () => fail(new Error("导出已取消，未应用视频"));
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || done || !event.data || typeof event.data !== "object") return;
      if (event.data.type === "jarvis-code-video-error") { fail(new Error(String(event.data.message || "代码视频录制失败"))); return; }
      if (event.data.type !== "jarvis-code-video-blob" || !(event.data.blob instanceof Blob)) return;
      const blob = event.data.blob as Blob;
      if (!blob.size) { fail(new Error("代码视频没有产生有效输出")); return; }
      if (blob.size > 32 * 1024 * 1024) { fail(new Error("代码视频超过 32 MB，未应用视频")); return; }
      void blob.slice(4, 8).arrayBuffer().then(async bytes => {
        if (String.fromCharCode(...new Uint8Array(bytes)) !== "ftyp") { fail(new Error("输出不是有效 MP4，未交付")); return; }
        if (done || signal.aborted) return;
        const uri = URL.createObjectURL(blob);
        try {
          const actual = await readTimelineMediaDuration(uri, 'video', signal);
          if (!Number.isFinite(actual) || Math.abs(actual - duration) > 0.25) { fail(new Error('录制时长与镜头不符，未交付视频')); return; }
        } finally { URL.revokeObjectURL(uri); }
        if (done || signal.aborted) return;
        done = true; cleanup(); resolve(new Blob([blob], { type: "video/mp4" }));
      }).catch(() => fail(new Error("无法校验代码视频输出")));
    };
    window.addEventListener("message", onMessage);
    signal.addEventListener("abort", abort, { once: true });
    (container ?? document.body).append(frame);
    frame.srcdoc = sandboxHtml(safe, { duration });
    timeout = window.setTimeout(() => { if (!done) fail(new Error("代码视频录制超时，请检查生成代码是否包含可运行的 canvas 动画")); }, (duration + 12) * 1000);
  });
}

export function CodeVideoDialog({ node, code, onClose, onEdit, onVideo, onSaveCode, onBatch, evidencePanel, agentAction }: { agentAction?:StudioNodeAgentAction; node: StudioNode; code: string; onSaveCode?(html: string, duration: number): void; onBatch?(): void; onClose(): void; onEdit(): void; onVideo(blob: Blob, duration: number, signal: AbortSignal): Promise<void>; evidencePanel?: ReactNode }): JSX.Element {
  const safeCode = useMemo(() => { try { return parseCodeVideoHtml(code); } catch { return ""; } }, [code]);
  const [sourceDraft, setSourceDraft] = useState(code);
  useEffect(() => { setSourceDraft(code); setDuration(Number(node.params.durationSeconds ?? 4)); }, [code, node.id, node.params.durationSeconds]);
  const [duration, setDuration] = useState(Number(node.params.durationSeconds ?? 4));
  const previewRef = useRef<HTMLIFrameElement>(null);
  const [playback, setPlayback] = useState({ seconds: 0, playing: true, deterministic: false });
  const previewDocument = useMemo(() => safeCode ? sandboxHtml(safeCode, undefined, Math.min(8, Math.max(1, duration || 4))) : '', [safeCode, duration]);
  useEffect(() => {
    setPlayback({seconds:0,playing:true,deterministic:false}); setError('');
    const receive = (event: MessageEvent) => {
      if (event.source !== previewRef.current?.contentWindow) return;
      if (event.data?.type === 'jarvis-code-video-error') setError(String(event.data.message).slice(0,500));
      if (event.data?.type === 'jarvis-code-video-time' && Number.isFinite(event.data.seconds))
        setPlayback({seconds:Math.min(duration,Math.max(0,event.data.seconds)),playing:event.data.playing===true,deterministic:event.data.deterministic===true});
    };
    window.addEventListener('message',receive); return () => window.removeEventListener('message',receive);
  }, [previewDocument, duration]);
  const control = (seconds: number, playing: boolean) => previewRef.current?.contentWindow?.postMessage({type:'jarvis-code-video-control',seconds,playing}, '*');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => abortRef.current?.abort(), [code, node.id]);
  const render = async () => {
    if (!safeCode || busy) return;
    const controller = new AbortController(); abortRef.current = controller; setBusy(true); setError("");
    try { const blob = await recordCodeVideo(safeCode, controller.signal, duration, previewRef.current?.parentElement ?? undefined); controller.signal.throwIfAborted(); await onVideo(blob, duration, controller.signal); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { abortRef.current = undefined; setBusy(false); }
  };
  return <StudioNodeDialog className="studio-code-video-dialog" label="代码视频工作台" closeLabel="关闭代码视频页面" onClose={() => { abortRef.current?.abort(); if (!busy) onClose(); }}>
    <header className="studio-modeling-header"><div><span><Code2 size={16}/> 代码视频</span><strong>{node.title}</strong></div><small>代码动画 · Canvas → 预览 → MP4</small>{agentAction && <button className="studio-secondary-button" type="button" disabled={busy||agentAction.disabled} aria-label={agentAction.ariaLabel??agentAction.label} title={agentAction.description} onClick={agentAction.onClick}><Sparkles size={16} aria-hidden="true"/></button>}</header>
    {!safeCode ? <p role="alert">当前节点没有可运行的自包含 HTML，请重新生成代码。</p> : <>
      <div className="studio-code-video-preview"><iframe ref={previewRef} title="代码视频沙箱预览" sandbox="allow-scripts" srcDoc={previewDocument} /></div>
      {playback.deterministic && <div className="studio-code-video-transport">
        <button type="button" disabled={busy} onClick={() => control(playback.seconds >= duration ? 0 : playback.seconds, !playback.playing)}>{playback.playing ? '暂停' : '播放'}</button>
        <button type="button" disabled={busy} onClick={() => control(0, false)}>回到开头</button>
        <input type="range" aria-label="动画进度" min={0} max={duration} step={0.01} value={playback.seconds} disabled={busy} onChange={event => control(Number(event.target.value), false)} />
        <output>{playback.seconds.toFixed(2)} / {duration.toFixed(2)} 秒</output>
      </div>}
      <div className="studio-code-video-actions">{onBatch && <button className="studio-primary-button" disabled={busy || sourceDraft !== code || duration !== Number(node.params.durationSeconds ?? 4)} onClick={onBatch}>后台导出并合成</button>}<label>录制时长 <input aria-label="代码视频时长" type="number" min={1} max={8} step={0.001} value={duration} disabled={busy} onChange={event => setDuration(Number(event.target.value))}/> 秒</label>{!onBatch && <button type="button" className="studio-primary-button" disabled={busy || sourceDraft !== code || (Boolean(onSaveCode) && duration !== Number(node.params.durationSeconds ?? 4)) || !Number.isFinite(duration) || duration < 1 || duration > 8} onClick={() => void render()}>{busy ? <LoaderCircle size={15} className="is-spinning"/> : <Video size={15}/>} {busy ? "正在渲染 MP4…" : "渲染并保存 MP4"}</button>}<button type="button" className="studio-secondary-button" disabled={busy} onClick={onEdit}>编辑提示词与参考图</button><button type="button" className="studio-secondary-button" disabled={busy} onClick={() => downloadStudioBlob(new Blob([safeCode], { type: "text/html" }), `${node.title}.html`)}><Download size={14}/> 下载 HTML</button></div>
      {busy && <button type="button" onClick={() => abortRef.current?.abort()}>取消录制与证据采集</button>}
      {error && <p role="alert" className="studio-code-video-error">{error}</p>}
      {evidencePanel && <details className="studio-code-video-evidence"><summary>抽帧复核与记录</summary>{evidencePanel}</details>}
      <details className="studio-code-video-source"><summary><Play size={14}/> 查看与修改动画代码</summary>{onSaveCode ? <><textarea aria-label="动画 HTML 源码" spellCheck={false} value={sourceDraft} disabled={busy} onChange={event => setSourceDraft(event.target.value)}/><button type="button" disabled={busy} onClick={() => { try { const html = parseCodeVideoHtml(sourceDraft); if (!Number.isFinite(duration) || duration < 1 || duration > 8) throw Error('时长需为 1–8 秒'); onSaveCode(html, duration); setError(''); } catch (cause) { setError(cause instanceof Error ? cause.message : '源码无效'); } }}>保存代码与时长</button></> : <pre>{safeCode}</pre>}</details>
    </>}
  </StudioNodeDialog>;
}
