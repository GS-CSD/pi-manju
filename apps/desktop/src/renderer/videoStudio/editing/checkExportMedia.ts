import type { StudioAsset, TimelineClip, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { validateBrowserExport, validateTimelineMediaRange } from "./exportTimelineMp4";
import { MEDIA_BYTE_LIMIT, readStudioAssetFile } from "../studioMediaFiles";
import { timelineTrackAudible } from "./timelineTracks";
export type ExportMediaIssue = { assetId: string; name: string; message: string };
export type ExportMediaReport = { checked: number; total: number; bytes: number; issues: ExportMediaIssue[] };
export async function probeExportMedia(asset: StudioAsset, file: Blob, signal: AbortSignal): Promise<number | undefined> {
  signal.throwIfAborted(); const url = URL.createObjectURL(file);
  const element = asset.kind === "image" ? new Image() : document.createElement(asset.kind === "video" ? "video" : "audio");
  try {
    await new Promise<void>((resolve, reject) => {
      const event = asset.kind === "image" ? "load" : "loadedmetadata";
      const finish = (error?: Error) => { clearTimeout(timer); element.removeEventListener(event, loaded); element.removeEventListener("error", failed); signal.removeEventListener("abort", abort); error ? reject(error) : resolve(); };
      const loaded = () => finish(); const failed = () => finish(new Error("素材无法解码，请恢复原始文件。")); const abort = () => finish(new DOMException("已取消", "AbortError"));
      const timer = setTimeout(() => finish(new Error("素材解码超时。")), 15_000);
      element.addEventListener(event, loaded, { once: true }); element.addEventListener("error", failed, { once: true }); signal.addEventListener("abort", abort, { once: true });
      element.src = url; if (element instanceof HTMLMediaElement) { element.preload = "metadata"; element.load(); }
    });
    signal.throwIfAborted();
    if (element instanceof HTMLImageElement) { if (!element.naturalWidth || !element.naturalHeight) throw Error("图片没有有效画面。"); return undefined; }
    if (asset.kind === "video" && (!(element instanceof HTMLVideoElement) || !element.videoWidth || !element.videoHeight)) throw Error("视频没有有效画面。");
    if (!Number.isFinite(element.duration) || element.duration <= 0) throw Error("媒体时长无效。"); return element.duration;
  } finally { if (element instanceof HTMLMediaElement) element.pause(); element.removeAttribute("src"); if (element instanceof HTMLMediaElement) element.load(); URL.revokeObjectURL(url); }
}
export async function checkExportMedia(project: VideoProject, signal: AbortSignal, progress: (message: string) => void,
  deps = { read: readStudioAssetFile, probe: probeExportMedia }): Promise<ExportMediaReport> {
  validateBrowserExport(project); signal.throwIfAborted();
  const groups = new Map<string, TimelineClip[]>();
  for (const clip of project.timeline.clips) {
    const asset = project.assetIndex[clip.assetId];
    if (!["image", "video", "audio"].includes(asset.kind) || asset.kind === "audio" && !timelineTrackAudible(project.timeline.tracks, clip.trackId)) continue;
    groups.set(asset.id, [...(groups.get(asset.id) ?? []), clip]);
  }
  const report: ExportMediaReport = { checked: 0, total: groups.size, bytes: 0, issues: [] };
  for (const [id, clips] of groups) {
    signal.throwIfAborted(); const asset = project.assetIndex[id]; progress(`检查素材 ${report.checked + 1}/${report.total}：${asset.name}`);
    try {
      const remaining = MEDIA_BYTE_LIMIT - report.bytes;
      if (remaining <= 0) throw Error("累计素材已达到128 MB上限，未继续读取；请减少导出范围。");
      const file = await deps.read(project.id, asset, signal, remaining); signal.throwIfAborted(); report.bytes += file.size;
      const duration = await deps.probe(asset, file, signal); signal.throwIfAborted();
      if (asset.kind !== "image") {
        const mp3 = asset.kind === "audio" && (asset.mimeType === "audio/mpeg" || /\.mp3(?:$|\?)/i.test(asset.uri));
        for (const clip of clips) validateTimelineMediaRange(clip, duration!, mp3);
      }
    } catch (cause) {
      signal.throwIfAborted();
      report.issues.push({ assetId: id, name: asset.name, message: cause instanceof Error ? cause.message : "素材检查失败。" });
    }
    report.checked++;
  }
  return report;
}
