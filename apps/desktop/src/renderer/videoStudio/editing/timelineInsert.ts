import type { ProjectOperation, TimelineTrackKind, VideoProject } from "@jarvis/runtime/videoStudio/browser";

export function appendTimelineAsset(project: VideoProject, assetId: string, kind: TimelineTrackKind, trackId: string,
  duration: number, clipId: string, newTrackId: string): ProjectOperation[] {
  const asset = project.assetIndex[assetId];
  if (!asset?.uri || !["image", "video", "audio"].includes(asset.kind)) throw new Error("请选择可用的图片、视频或音频素材。");
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("素材时长必须是大于零的有效秒数。");
  if (asset.kind === "audio" ? !["voice", "music"].includes(kind) : kind !== "video") throw new Error("素材与轨道类型不匹配。");
  if (asset.kind !== "image" && asset.durationSeconds !== undefined && duration > asset.durationSeconds) throw new Error("片段不能超出素材总时长。");
  const track = trackId ? project.timeline.tracks.find(item => item.id === trackId) : undefined;
  if (trackId && (!track || track.kind !== kind)) throw new Error("目标轨道已变化，请重新选择。");
  if (track?.locked) throw new Error("目标轨道已锁定，请先解锁。");
  const destination = track?.id ?? newTrackId;
  const end = project.timeline.clips.filter(clip => clip.trackId === destination).reduce((value, clip) =>
    Math.max(value, clip.startSeconds + (clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
  return [
    ...(!track ? [{ type: "addTrack" as const, track: { id: destination, kind, title: kind === "video" ? "画面" : kind === "voice" ? "配音" : "音乐", exclusive: true } }] : []),
    { type: "addClip", clip: { id: clipId, trackId: destination, assetId, startSeconds: end, sourceInSeconds: 0, sourceOutSeconds: duration } }
  ];
}

export function readTimelineMediaDuration(uri: string, kind: "audio" | "video", signal: AbortSignal): Promise<number> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const media = document.createElement(kind);
    let timer: ReturnType<typeof setTimeout>;
    let done = false;
    const finish = (value?: number, error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      media.onloadedmetadata = null; media.onerror = null;
      media.removeAttribute("src"); media.load();
      if (error) reject(error); else resolve(value!);
    };
    const abort = () => finish(undefined, new DOMException("Aborted", "AbortError"));
    media.onloadedmetadata = () => Number.isFinite(media.duration) && media.duration > 0
      ? finish(media.duration) : finish(undefined, new Error("无法读取有限时长；直播流或损坏素材暂不能加入时间线。"));
    media.onerror = () => finish(undefined, new Error("无法读取素材时长，请检查地址是否过期、格式是否受支持，或重新导入文件。"));
    signal.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => finish(undefined, new Error("读取素材时长超时，请检查网络或重新导入文件。")), 10_000);
    media.preload = "metadata";
    media.src = uri;
    media.load();
  });
}
