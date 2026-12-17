export type EndingFrame = { dataUrl: string; seconds: number; durationSeconds: number };

export function endingFrameTime(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0 || duration > 600) throw new Error("视频时长无效或超过 10 分钟，未采样。");
  return Math.max(0, duration - Math.min(1 / 60, duration / 4));
}

/** Decode in the browser, near the real end. No raw-video upload and no host filesystem access. */
export async function captureEndingFrame(uri: string, external?: AbortSignal): Promise<EndingFrame> {
  const parsed = new URL(uri, location.href);
  if (!((parsed.origin === location.origin && ["http:", "https:", "blob:"].includes(parsed.protocol)) || parsed.protocol === "https:")
    || parsed.username || parsed.password) throw new Error("请先将原视频恢复为浏览器可读取的本项目素材。");
  const controller = new AbortController(); const abort = () => controller.abort();
  external?.addEventListener("abort", abort, { once: true }); if (external?.aborted) abort();
  const timer = setTimeout(abort, 20_000);
  const video = document.createElement("video"); video.crossOrigin = "anonymous"; video.muted = true; video.preload = "auto"; video.playsInline = true;
  function wait(event: "loadedmetadata" | "seeked", action: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const clean = () => { video.removeEventListener(event, done); video.removeEventListener("error", fail); controller.signal.removeEventListener("abort", cancelled); };
      const done = () => { clean(); resolve(); };
      const fail = () => { clean(); reject(new Error("视频无法解码或不允许跨域读帧；请先导入本地视频。")); };
      const cancelled = () => { clean(); reject(new Error("结束帧采样已取消或超时，未发起模型请求。")); };
      video.addEventListener(event, done, { once: true }); video.addEventListener("error", fail, { once: true }); controller.signal.addEventListener("abort", cancelled, { once: true });
      if (controller.signal.aborted) cancelled(); else { try { action(); } catch { fail(); } }
    });
  }
  try {
    await wait("loadedmetadata", () => { video.src = uri; video.load(); });
    const seconds = endingFrameTime(video.duration);
    await wait("seeked", () => { video.currentTime = seconds; }); controller.signal.throwIfAborted();
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) throw new Error("视频未解码出结束画面。");
    const canvas = document.createElement("canvas"); const scale = Math.min(1, 640 / video.videoWidth, 640 / video.videoHeight);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale)); canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("浏览器不能采样视频画面。");
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    let dataUrl: string; try { dataUrl = canvas.toDataURL("image/jpeg", .7); } catch { throw new Error("远程视频不允许跨域读帧；请导入本地素材后重试。"); }
    if (!dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length > 420000) throw new Error("采样图片超出大小限制，未发送。");
    return { dataUrl, seconds, durationSeconds: video.duration };
  } finally { clearTimeout(timer); external?.removeEventListener("abort", abort); video.removeAttribute("src"); video.load(); }
}
