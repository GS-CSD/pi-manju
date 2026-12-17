export type SampledVideoFrame = { seconds: number; mimeType: "image/jpeg"; dataUrl: string };
export const MAX_VIDEO_EVIDENCE_BYTES = 128 * 1024 * 1024;

function waitFor(video: HTMLVideoElement, event: "loadedmetadata" | "seeked", signal: AbortSignal, start: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener("error", failed); signal.removeEventListener("abort", aborted); };
    const done = () => { cleanup(); resolve(); };
    const failed = () => { cleanup(); reject(new Error("无法读取本地视频帧。")); };
    const aborted = () => { cleanup(); reject(new DOMException("Aborted", "AbortError")); };
    const timer = setTimeout(failed, 15_000);
    video.addEventListener(event, done, { once: true }); video.addEventListener("error", failed, { once: true }); signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) { aborted(); return; }
    try { start(); } catch { failed(); }
  });
}

async function sampleSource(uri: string, signal: AbortSignal, requestedDuration?: number): Promise<{
  frames: SampledVideoFrame[]; durationSeconds: number; width: number; height: number;
}> {
  signal.throwIfAborted();
  const video = document.createElement("video"); video.preload = "auto"; video.muted = true; video.playsInline = true;
  try {
    await waitFor(video, "loadedmetadata", signal, () => { video.src = uri; });
    signal.throwIfAborted();
    if (!video.videoWidth || !video.videoHeight || !Number.isFinite(video.duration) || video.duration <= 0 || video.duration > 600) throw new Error("视频没有可读取的画面或时长超过 600 秒。");
    const duration = Math.min(video.duration, requestedDuration ?? video.duration);
    const times = [Math.min(0.5, duration / 4), duration / 2, duration - Math.min(0.5, duration / 4)];
    const scale = Math.min(1, 640 / video.videoWidth, 640 / video.videoHeight);
    const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("无法建立关键帧采样器。");
    const frames: SampledVideoFrame[] = [];
    for (const seconds of times) {
      signal.throwIfAborted();
      await waitFor(video, "seeked", signal, () => { video.currentTime = seconds; });
      signal.throwIfAborted();
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.65);
      if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > 420_000) throw new Error("关键帧过大或编码失败，未发送给模型。");
      frames.push({ seconds, mimeType: "image/jpeg", dataUrl });
    }
    return { frames, durationSeconds: video.duration, width: video.videoWidth, height: video.videoHeight };
  } finally { video.removeAttribute("src"); video.load(); }
}

/** Decode the supplied MP4 bytes, never a remote URL or a caller-supplied duration. */
export async function sampleVideoBlob(blob: Blob, signal: AbortSignal): Promise<{
  frames: SampledVideoFrame[]; durationSeconds: number; width: number; height: number;
}> {
  signal.throwIfAborted();
  if (!blob.size || blob.size > MAX_VIDEO_EVIDENCE_BYTES || (blob.type && blob.type !== "video/mp4")) throw new Error("仅支持不超过 128 MiB 的 MP4 视频。");
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  signal.throwIfAborted();
  if (String.fromCharCode(...header.slice(4, 8)) !== "ftyp") throw new Error("视频不是可读取的 MP4 文件。");
  const uri = URL.createObjectURL(blob);
  try { return await sampleSource(uri, signal); }
  finally { URL.revokeObjectURL(uri); }
}

export async function sampleVideoFrames(uri: string, durationSeconds: number, signal: AbortSignal): Promise<SampledVideoFrame[]> {
  if (!uri.startsWith("/api/jarvis/studio-media/") || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 600)
    throw new Error("仅支持分析本项目中的本地生成视频。 ");
  return (await sampleSource(uri, signal, durationSeconds)).frames;
}
