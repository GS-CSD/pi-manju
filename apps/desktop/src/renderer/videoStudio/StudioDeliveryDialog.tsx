import { useEffect, useRef, useState } from "react";
import { productionDeliveryPreflight, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { exportProjectArchive, importProjectArchive } from "./projects/projectArchive";
import { describeQuality, frameReport, exportTimelineMp4, validateBrowserExport } from "./editing/exportTimelineMp4";
import { downloadStudioBlob, readStudioAssetFile } from "./studioMediaFiles";
import { checkExportMedia, type ExportMediaReport } from "./editing/checkExportMedia";
import { saveLocalAssetFiles } from "./localAssetStore";
import "./studioDelivery.css";

export function StudioDeliveryDialog({ project, close, restore, retain, onRendered }: {
  project: VideoProject; close(): void;
  restore(input: Awaited<ReturnType<typeof importProjectArchive>>, signal: AbortSignal): Promise<void>;
  retain(assetId: string, uri: string): void;
  onRendered?(blob: Blob, snapshot: VideoProject, signal: AbortSignal): Promise<void>;
}): JSX.Element {
  const [busy, setBusy] = useState(false); const [status, setStatus] = useState(""); const [error, setError] = useState(""); const [progress, setProgress] = useState(0);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof importProjectArchive>>>();
  const [mediaReport, setMediaReport] = useState<ExportMediaReport>();
  useEffect(() => { setMediaReport(undefined); }, [project]);
  const [assetId, setAssetId] = useState(""); const controller = useRef<AbortController>(); const dialog = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; controller.current?.abort(); }; }, []);
  useEffect(() => () => controller.current?.abort(), [project.id]);
  async function run(action: (signal: AbortSignal) => Promise<void>) {
    if (controller.current) return;
    const current = new AbortController(); controller.current = current; setBusy(true); setError(""); setStatus(""); setProgress(0);
    try { await action(current.signal); }
    catch (cause) { if (mounted.current) setError(current.signal.aborted ? "操作已取消，未替换项目。" : cause instanceof Error ? cause.message : String(cause)); }
    finally { controller.current = undefined; if (mounted.current) setBusy(false); }
  }
  const productionCheck = productionDeliveryPreflight(project);
  const duration = project.timeline.clips.reduce((end, clip) => Math.max(end, clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds), 0);
  let preflightError = "";
  try { validateBrowserExport(project); } catch (cause) { preflightError = cause instanceof Error ? cause.message : "时间线尚不可导出。"; }
  const remoteAssets = Object.values(project.assetIndex).filter(asset => /^https?:/.test(asset.uri));
  return <div className="studio-delivery-backdrop"><div ref={dialog} role="dialog" aria-modal="true" aria-label="导出与项目备份" className="studio-delivery-dialog" onKeyDown={event => {
    if (event.key === "Escape") { event.stopPropagation(); if (!busy) close(); }
    if (event.key === "Tab") {
      const items = [...dialog.current!.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }
  }}>
    <header><div><strong>导出与项目备份</strong><p>成片、原始素材与可迁移的项目文件</p></div><button autoFocus type="button" disabled={busy} aria-label="关闭导出与备份" onClick={close}>×</button></header>
    <section><h3>导出视频 · MP4 成片</h3><p>{project.renderSettings.width} × {project.renderSettings.height} · {project.renderSettings.fps} FPS · {duration.toFixed(2)} 秒 · {project.timeline.clips.length} 个片段</p><p>沿用项目画幅与帧率；如需修改，请在项目中心编辑信息。不会重新调用视频模型。所有参与导出的素材必须可读取，缺失/过期会停止，不生成残缺成片。</p><p>本机 FFmpeg 离线逐帧合成，最长 120 秒、1080p / 60 FPS、100 个片段，素材总计 128 MB。支持切到后台，请勿关闭或刷新本页。完成后自动检查帧数、时间戳和画面连续性。</p>
      {project.production && <div aria-label="生产交付检查"><p>视频素材覆盖率 {(productionCheck.videoCoverage * 100).toFixed(0)}%；这里不是成片视觉质量检测。</p>{!productionCheck.ok && <ul>{productionCheck.issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}</div>}
      {preflightError && <p role="status">暂不可导出：{preflightError}</p>}
      <button type="button" disabled={busy || Boolean(preflightError)} onClick={() => void run(async signal => {
        setMediaReport(undefined); const report = await checkExportMedia(project, signal, setStatus); signal.throwIfAborted(); setMediaReport(report);
        setStatus(report.issues.length ? `检查完成：${report.issues.length} 个素材存在问题，未生成视频、未修改项目。` : `本次 ${report.checked} 个素材读取与解码信息检查通过；导出时仍会重新校验。`);
      })}>检查全部导出素材</button>
      {mediaReport && <div aria-label="素材完整性检查结果"><p>{mediaReport.checked}/{mediaReport.total} 个素材 · {(mediaReport.bytes / 1024 / 1024).toFixed(2)} MB。此检查不是画面、声音质量验收，也不会自动修复或重新生成。</p>{mediaReport.issues.length > 0 && <><ul>{mediaReport.issues.map(issue => <li key={issue.assetId}><strong>{issue.name}</strong>：{issue.message}</li>)}</ul><p>请恢复对应原始素材或修正片段范围后重新检查；不要重复提交生成任务。问题素材不会被静默跳过。</p></>}</div>}
      <button type="button" disabled={busy || Boolean(preflightError) || !project.timeline.clips.length || !productionCheck.ok} onClick={() => void run(async signal => {
        const blob = await exportTimelineMp4(project, signal, (message, value) => { setStatus(message); setProgress(value); });
        signal.throwIfAborted(); await onRendered?.(blob, project, signal);
        signal.throwIfAborted(); downloadStudioBlob(blob, `${project.title}.mp4`); setStatus("MP4 已生成，已触发浏览器下载。"+describeQuality(frameReport(blob)));
      })}>导出 MP4</button>
    </section>
    <section><h3>项目 JSON 检查点</h3><p>保存节点、连线、生成结果引用与时间线，不下载媒体。不包含服务商密钥；本地路径和远程素材地址仍可能过期，仅用于当前设备续跑。</p><button type="button" disabled={busy} onClick={() => { downloadStudioBlob(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), "jarvis-project-checkpoint.json"); setStatus("项目 JSON 检查点已下载；媒体未打包。"); }}>下载项目 JSON</button></section>
    <section><h3>项目＋全部素材备份</h3><p>将项目和可读取素材打包为 ZIP（上限 128 MB / 500 个素材）。任何素材读取失败都会停止，不会生成缺文件的备份。不包含模型连接配置；项目文本仍可能含敏感内容，请妥善保管。</p>
      <button type="button" disabled={busy} onClick={() => void run(async signal => {
        const blob = await exportProjectArchive(project, signal, setStatus); signal.throwIfAborted();
        downloadStudioBlob(blob, `${project.title}.jarvis.zip`); setStatus("完整项目包已生成，已触发浏览器下载。");
      })}>下载完整项目包</button>
      <label>校验并导入项目包<input aria-label="导入项目包" type="file" accept=".zip" disabled={busy} onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; setPending(undefined);
        void run(async signal => {
          if (file.size > 133 * 1024 * 1024) throw new Error("项目包超过大小限制。"); setStatus("正在校验项目和素材校验和…");
          setPending(await importProjectArchive(new Uint8Array(await file.arrayBuffer()), signal)); setStatus("校验通过，请确认是否切换项目。");
        });
      }} /></label>
      {pending && <div className="studio-import-confirm"><strong>{pending.project.title}</strong><p>{pending.files.length} 个素材 · {pending.project.timeline.clips.length} 个片段。将以新项目 ID 替换当前工作区，请先备份当前项目；不会自动运行节点，需要重新绑定模型。</p>
        <button type="button" disabled={busy} onClick={() => void run(async signal => { await restore(pending, signal); setPending(undefined); setStatus("项目已导入，本地素材正在恢复。"); })}>确认替换当前工作区</button>
      </div>}
    </section>
    <section><h3>远程素材保存到本机</h3><p>仅在点击确认时下载选中素材。地址过期或跨域受限时会报错，不绕过供应商限制。</p>
      <select aria-label="要保存的远程素材" value={assetId} disabled={busy} onChange={event => setAssetId(event.target.value)}><option value="">选择远程素材</option>{remoteAssets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select>
      <button type="button" disabled={busy || !assetId} onClick={() => void run(async signal => {
        const asset = project.assetIndex[assetId]; if (!asset) throw new Error("素材已变化。"); setStatus("正在下载并保存素材…");
        const file = await readStudioAssetFile(project.id, asset, signal); signal.throwIfAborted();
        await saveLocalAssetFiles([{ projectId: project.id, assetId, file }]);
        signal.throwIfAborted(); retain(assetId, asset.uri); setAssetId(""); setStatus("素材已保存到本机，刷新后可恢复。");
      })}>保存选中素材</button>
    </section>
    {busy && <div><progress max={1} value={progress} aria-label="导出进度" /><button type="button" onClick={() => controller.current?.abort()}>取消操作</button></div>}
    {status && <p role="status">{status}</p>}{error && <p role="alert">{error}</p>}
    <small>浏览器本地存储不是云备份；下载项目包后仍请保留原始素材。</small>
  </div></div>;
}
