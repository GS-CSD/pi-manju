import { productionDeliveryPreflight, parseVideoProject, validateStudioTimeline, visualTransformGeometry, timelineVisualTransformAt, timelineVisualOpacity, activeTimelineDissolves, type TimelineClip, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { MEDIA_BYTE_LIMIT, readStudioAssetFile } from "../studioMediaFiles";
import { timelineTrackAudible } from "./timelineTracks";

export function validateBrowserExport(project: VideoProject): number {
  parseVideoProject(project);
  const production = productionDeliveryPreflight(project);
  if (!production.ok) throw new Error(`生产交付检查未通过：${production.issues.join(" ")}`);
  const result = validateStudioTimeline(project); if (!result.ok) throw new Error(`时间线无效：${result.errors.join(" ")}`);
  const duration = project.timeline.clips.reduce((end, clip) => Math.max(end, clip.startSeconds + (clip.sourceOutSeconds - clip.sourceInSeconds)), 0);
  const { width, height, fps } = project.renderSettings;
  if (!duration || duration > 120 || project.timeline.clips.length > 100) throw new Error("浏览器导出支持 1–100 个片段、最长 120 秒。");
  if (width * height > 1920 * 1080 || Math.max(width, height) > 1920 || fps > 60) throw new Error("浏览器导出上限为 1080p / 60 FPS。");
  if (project.timeline.clips.some(clip => clip.transition && clip.transition.type !== "cut" && clip.transition.durationSeconds > 0)) throw new Error("浏览器导出暂不支持转场，请先移除转场或等待离线渲染器。");
  for (const clip of project.timeline.clips) {
    const kind = project.assetIndex[clip.assetId].kind;
    if (!["image", "video", "audio"].includes(kind) && !clip.captionText) throw new Error("字幕片段必须包含字幕文本，暂不直接解析字幕文件。");
  }
  return duration;
}

export function validateRecordedTimelineVideo(video: { videoWidth: number; videoHeight: number; duration: number },
  settings: VideoProject["renderSettings"], expectedDuration: number): void {
  if (video.videoWidth !== settings.width || video.videoHeight !== settings.height || !Number.isFinite(video.duration) || video.duration <= 0) {
    throw new Error("编码结果缺少有效视频画面，未交付文件。请保持页面可见后重试。");
  }
  if (Math.abs(video.duration - expectedDuration) > Math.max(.25, 2 / settings.fps)) {
    throw new Error(`编码时长异常：预期 ${expectedDuration.toFixed(2)} 秒，实际 ${video.duration.toFixed(2)} 秒，未交付截断或超长文件。`);
  }
}

// MP3 decoder priming/padding may differ from provider duration by a few ms.
// Preserve the timeline; only bounded MP3 tail padding becomes silence.
export function validateTimelineMediaRange(clip: TimelineClip, duration: number, mp3 = false): void {
  if (!Number.isFinite(duration) || duration <= 0 || clip.sourceInSeconds >= duration || clip.sourceOutSeconds > duration + (mp3 ? .1 : .03) + 1e-9) throw new Error("片段范围超过真实素材时长。");
}

function ready(element: HTMLMediaElement | HTMLImageElement, signal: AbortSignal, event: string, action: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const done = (error?: Error) => { clearTimeout(timer); element.removeEventListener(event, loaded); element.removeEventListener("error", failed); signal.removeEventListener("abort", aborted); error ? reject(error) : resolve(); };
    const loaded = () => done(); const failed = () => done(new Error("素材解码失败，无法导出。"));
    const aborted = () => done(new DOMException("已取消导出", "AbortError"));
    const timer = setTimeout(() => done(new Error("素材准备超时，无法导出。")), 15_000);
    element.addEventListener(event, loaded, { once: true }); element.addEventListener("error", failed, { once: true }); signal.addEventListener("abort", aborted, { once: true });
    try { action(); } catch { failed(); }
  });
}

export async function exportTimelineMp4(project: VideoProject, signal: AbortSignal, progress: (message: string, value: number) => void): Promise<Blob> {
  const duration = validateBrowserExport(project);
  if (typeof MediaRecorder === "undefined" || typeof AudioContext === "undefined") throw new Error("当前浏览器不支持 MP4 导出，请使用支持该功能的 Chrome/Edge。");
  const mime = ["video/mp4", "video/mp4;codecs=avc1.42001f,mp4a.40.2"].find(type => MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error("当前浏览器没有 MP4 编码器，不会用其他格式冒充 MP4。");
  const audioContext = new AudioContext();
  let output = audioContext.createMediaStreamDestination();
  const canvas = document.createElement("canvas"); canvas.width = project.renderSettings.width; canvas.height = project.renderSettings.height;
  const context = canvas.getContext("2d"); if (!context) { await audioContext.close(); throw new Error("Canvas 不可用。"); }
  const urls: string[] = []; const media: HTMLMediaElement[] = [];
  const items: { clip: TimelineClip; image?: HTMLImageElement; video?: HTMLVideoElement; media?: HTMLMediaElement; gain?: GainNode }[] = [];
  let stream: MediaStream | undefined; let recorder: MediaRecorder | undefined; let frame = 0;
  try {
    await audioContext.resume(); signal.throwIfAborted();
    let bytes = 0; const sources = new Map<string, string>();
    const clips = project.timeline.tracks.flatMap(track => project.timeline.clips.filter(clip => clip.trackId === track.id));
    for (let i = 0; i < clips.length; i++) {
      signal.throwIfAborted(); progress(`准备素材 ${i + 1}/${clips.length}`, 0);
      const clip = clips[i]; const asset = project.assetIndex[clip.assetId];
      if (asset.kind === "audio" && !timelineTrackAudible(project.timeline.tracks, clip.trackId)) continue;
      if (!["image", "audio", "video"].includes(asset.kind)) { items.push({ clip }); continue; }
      let url = sources.get(asset.id);
      if (!url) {
        const file = await readStudioAssetFile(project.id, asset, signal); bytes += file.size;
        if (bytes > MEDIA_BYTE_LIMIT) throw new Error("浏览器导出素材总大小上限 128 MB。");
        url = URL.createObjectURL(file); sources.set(asset.id, url); urls.push(url);
      }
      if (asset.kind === "image") {
        const image = new Image(); await ready(image, signal, "load", () => { image.src = url!; }); items.push({ clip, image });
      } else {
        const element = document.createElement(asset.kind === "video" ? "video" : "audio"); element.preload = "auto";
        if (element instanceof HTMLVideoElement) element.playsInline = true;
        media.push(element); await ready(element, signal, "canplay", () => { element.src = url!; element.load(); });
        const mp3 = asset.kind === "audio" && (asset.mimeType === "audio/mpeg" || /\.mp3(?:$|\?)/i.test(asset.uri));
        try { validateTimelineMediaRange(clip, element.duration, mp3); } catch { throw new Error(`「${asset.name}」的片段范围超过真实素材时长。`); }
        if (clip.sourceInSeconds > 0) await ready(element, signal, "seeked", () => { element.currentTime = clip.sourceInSeconds; });
        const gain = audioContext.createGain(); gain.gain.value = 0;
        audioContext.createMediaElementSource(element).connect(gain).connect(output);
        items.push({ clip, media: element, video: element instanceof HTMLVideoElement ? element : undefined, gain });
      }
    }
    signal.throwIfAborted();
    const blendCanvas = document.createElement("canvas"); blendCanvas.width = canvas.width; blendCanvas.height = canvas.height;
    const blendContext = blendCanvas.getContext("2d"); if (!blendContext) throw new Error("叠化画布不可用。");
    const byClip = new Map(items.map(item => [item.clip.id, item]));
    const paint = (target: CanvasRenderingContext2D, item: typeof items[number], time: number, weight = 1, composite: GlobalCompositeOperation = "source-over") => {
      const visual = item.image ?? item.video; if (!visual) return;
      const width = item.image?.naturalWidth ?? item.video!.videoWidth; const height = item.image?.naturalHeight ?? item.video!.videoHeight;
      const { source: s, destination: d, rotationDegrees } = visualTransformGeometry(width, height, canvas.width, canvas.height, timelineVisualTransformAt(item.clip, time));
      target.save(); target.globalAlpha = timelineVisualOpacity(item.clip, time) * weight; target.globalCompositeOperation = composite;
      target.translate(d.x + d.width / 2, d.y + d.height / 2);
      target.rotate(rotationDegrees * Math.PI / 180);
      target.drawImage(visual, s.x, s.y, s.width, s.height, -d.width / 2, -d.height / 2, d.width, d.height); target.restore();
    };
    const draw = (time: number) => {
      const pairs = activeTimelineDissolves(project.timeline.clips, time);
      const weights = new Map(pairs.flatMap(pair => [[pair.left.id, 1 - pair.progress], [pair.right.id, pair.progress]] as [string, number][]));
      context.fillStyle = "black"; context.fillRect(0, 0, canvas.width, canvas.height);
      for (const item of items) {
        const elapsed = time - item.clip.startSeconds; const length = item.clip.sourceOutSeconds - item.clip.sourceInSeconds;
        const active = elapsed >= 0 && elapsed < length;
        if (!active) { item.media?.pause(); if (item.gain) item.gain.gain.value = 0; continue; }
        if (item.media) {
          if (!item.video && (item.media.ended || item.clip.sourceInSeconds + elapsed >= item.media.duration)) { item.media.pause(); item.gain!.gain.value = 0; continue; }
          if (item.media.readyState < 2) throw new Error("素材播放中断，已停止导出，请重新导入后重试。");
          if (item.media.paused) void item.media.play().catch(() => { failedPlayback = true; });
          if (Math.abs(item.media.currentTime - (item.clip.sourceInSeconds + elapsed)) > 0.35) item.media.currentTime = item.clip.sourceInSeconds + elapsed;
          item.gain!.gain.value = (weights.get(item.clip.id) ?? 1) * Number(timelineTrackAudible(project.timeline.tracks, item.clip.trackId)) * Math.min(1, item.clip.volume ?? 1) * Math.max(0, Math.min(1,
            item.clip.fadeInSeconds ? elapsed / item.clip.fadeInSeconds : 1,
            item.clip.fadeOutSeconds ? (length - elapsed) / item.clip.fadeOutSeconds : 1));
        }
      }
      const painted = new Set<string>();
      for (const item of items) {
        if (painted.has(item.clip.id) || time < item.clip.startSeconds || time >= item.clip.startSeconds + item.clip.sourceOutSeconds - item.clip.sourceInSeconds) continue;
        const pair = pairs.find(pair => pair.left.id === item.clip.id || pair.right.id === item.clip.id);
        if (pair) {
          blendContext.clearRect(0, 0, canvas.width, canvas.height);
          paint(blendContext, byClip.get(pair.left.id)!, time, 1 - pair.progress);
          paint(blendContext, byClip.get(pair.right.id)!, time, pair.progress, "lighter");
          context.drawImage(blendCanvas, 0, 0); painted.add(pair.left.id); painted.add(pair.right.id);
        } else paint(context, item, time);
      }
      context.font = `${Math.round(canvas.height * 0.04)}px sans-serif`; context.textAlign = "center"; context.textBaseline = "bottom";
      context.lineWidth = Math.max(2, canvas.height / 250); context.strokeStyle = "black"; context.fillStyle = "white";
      let lineIndex = 0;
      for (const { clip } of items) if (clip.captionText && time >= clip.startSeconds && time < clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds) {
        for (const line of clip.captionText.split("\n").reverse()) {
          const y = canvas.height * 0.92 - lineIndex++ * canvas.height * 0.05;
          context.strokeText(line, canvas.width / 2, y, canvas.width * 0.9); context.fillText(line, canvas.width / 2, y, canvas.width * 0.9);
        }
      }
    };
    let failedPlayback = false;
    draw(0);
    stream = canvas.captureStream(0);
    // An unconnected WebAudio destination may never produce audio frames, delaying
    // the MP4 recorder's start until stop. Image-only projects need no audio track.
    if (items.some(item => item.gain)) for (const track of output.stream.getAudioTracks()) stream.addTrack(track);
    let canvasTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    if (!canvasTrack?.requestFrame) throw new Error("当前浏览器不支持手动画帧捕获，无法可靠导出。");
    // Wait for a real canvas frame before the MP4 muxer sees the audio stream.
    const frameProbe = document.createElement("video"); frameProbe.muted = true; frameProbe.autoplay = true; frameProbe.playsInline = true; media.push(frameProbe);
    await ready(frameProbe, signal, "loadeddata", () => {
      frameProbe.srcObject = new MediaStream([canvasTrack]);
      draw(0); canvasTrack.requestFrame?.();
    });
    frameProbe.srcObject = null;
    progress("正在检查视频编码器…", 0);
    for (const element of media) element.pause();
    const warmup = new MediaRecorder(new MediaStream([canvasTrack]), { mimeType: mime, videoBitsPerSecond: 6_000_000 });
    const warmupResult = await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = []; let done = false;
      const cleanup = () => { clearTimeout(timeout); clearInterval(paint); signal.removeEventListener("abort", aborted); };
      const fail = (cause: Error) => { if (done) return; done = true; cleanup(); if (warmup.state !== "inactive") warmup.stop(); reject(cause); };
      const aborted = () => fail(new DOMException("已取消导出", "AbortError"));
      const timeout = setTimeout(() => fail(new Error("视频编码器未能输出画帧，请稍后重试或更换浏览器。")), 12_000);
      const paint = setInterval(() => { context.drawImage(canvas, 0, 0); canvasTrack.requestFrame(); }, 1000 / project.renderSettings.fps);
      signal.addEventListener("abort", aborted, { once: true });
      warmup.onerror = () => fail(new Error("视频编码器初始化失败。"));
      warmup.ondataavailable = event => { if (event.data.size) { chunks.push(event.data); if (warmup.state !== "inactive") warmup.stop(); } };
      warmup.onstop = () => { if (done) return; done = true; cleanup(); resolve(new Blob(chunks, { type: "video/mp4" })); };
      try { signal.throwIfAborted(); warmup.start(100); canvasTrack.requestFrame(); } catch (cause) { fail(cause instanceof Error ? cause : new Error("视频编码器初始化失败。")); }
    });
    const warmupUrl = URL.createObjectURL(warmupResult); urls.push(warmupUrl);
    await ready(frameProbe, signal, "loadedmetadata", () => { frameProbe.src = warmupUrl; frameProbe.load(); });
    if (frameProbe.videoWidth !== canvas.width || frameProbe.videoHeight !== canvas.height) throw new Error("视频编码器检查失败，未开始导出。");
    frameProbe.pause(); frameProbe.removeAttribute("src"); frameProbe.load();
    // Warm-up samples must not become the audio/video timestamp origin of the
    // delivered MP4. Give the final recorder fresh tracks after the probe.
    for (const track of stream.getTracks()) track.stop();
    output = audioContext.createMediaStreamDestination();
    for (const item of items) {
      if (item.gain) { item.gain.disconnect(); item.gain.connect(output); item.gain.gain.value = 0; }
      if (item.media) {
        item.media.pause();
        if (Math.abs(item.media.currentTime - item.clip.sourceInSeconds) > .001) {
          await ready(item.media, signal, "seeked", () => { item.media!.currentTime = item.clip.sourceInSeconds; });
        }
      }
    }
    stream = canvas.captureStream(0);
    if (items.some(item => item.gain)) for (const track of output.stream.getAudioTracks()) stream.addTrack(track);
    canvasTrack = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
    if (!canvasTrack?.requestFrame) throw new Error("当前浏览器不支持手动画帧捕获，无法可靠导出。");
    signal.throwIfAborted();
    if (document.hidden) throw new Error("请保持导出页面可见后重试。");
    recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 128_000 });
    const result = await new Promise<Blob>((resolve, reject) => {
      const chunks: Blob[] = []; let size = 0; let terminal = false;
      const fail = (error: Error) => { if (terminal) return; terminal = true; cleanup(); if (recorder!.state !== "inactive") recorder!.stop(); reject(error); };
      const aborted = () => fail(new DOMException("已取消导出", "AbortError"));
      const hidden = () => { if (document.hidden) fail(new Error("页面进入后台，已取消实时导出。请保持导出页面可见。")); };
      const timer = setTimeout(() => fail(new Error("导出超时")), (duration + 30) * 1000);
      const cleanup = () => { clearTimeout(timer); cancelAnimationFrame(frame); signal.removeEventListener("abort", aborted); document.removeEventListener("visibilitychange", hidden); };
      signal.addEventListener("abort", aborted, { once: true }); document.addEventListener("visibilitychange", hidden);
      recorder!.onerror = () => fail(new Error("MP4 编码失败，未生成成片。"));
      recorder!.onstart = () => { try { draw(0); canvasTrack.requestFrame?.(); } catch (cause) { fail(cause instanceof Error ? cause : new Error("首帧捕获失败")); } };
      recorder!.ondataavailable = event => { size += event.data.size; if (size > MEDIA_BYTE_LIMIT) fail(new Error("导出文件超过 128 MB。")); else chunks.push(event.data); };
      recorder!.onstop = () => { if (terminal) return; terminal = true; cleanup(); size ? resolve(new Blob(chunks, { type: "video/mp4" })) : reject(new Error("编码器返回空文件。")); };
      try { recorder!.start(250); } catch { fail(new Error("无法启动 MP4 编码器。")); return; }
      const start = performance.now();
      let lastFrame = -1;
      const tick = () => {
        if (terminal) return;
        try {
          if (signal.aborted) { aborted(); return; } if (failedPlayback) throw new Error("音视频无法播放，已取消导出。");
          const elapsed = (performance.now() - start) / 1000;
          if (elapsed >= duration) { recorder!.stop(); return; }
          const frameIndex = Math.floor(elapsed * project.renderSettings.fps);
          if (frameIndex !== lastFrame) { draw(elapsed); canvasTrack.requestFrame(); lastFrame = frameIndex; }
          progress(`正在导出 ${elapsed.toFixed(1)} / ${duration.toFixed(1)} 秒`, elapsed / duration);
          frame = requestAnimationFrame(tick);
        } catch (error) { fail(error instanceof Error ? error : new Error("导出失败")); }
      };
      frame = requestAnimationFrame(tick);
    });
    const signature = new TextDecoder().decode(await result.slice(4, 8).arrayBuffer());
    if (signature !== "ftyp") throw new Error("编码结果不是有效 MP4 容器。");
    const probe = document.createElement("video"); probe.muted = true; media.push(probe);
    const probeUrl = URL.createObjectURL(result); urls.push(probeUrl);
    await ready(probe, signal, "loadedmetadata", () => { probe.src = probeUrl; probe.load(); });
    validateRecordedTimelineVideo(probe, project.renderSettings, duration);
    progress("MP4 已生成", 1); return result;
  } finally {
    cancelAnimationFrame(frame); if (recorder && recorder.state !== "inactive") recorder.stop();
    for (const element of media) { element.pause(); element.srcObject = null; element.removeAttribute("src"); element.load(); }
    for (const track of stream?.getTracks() ?? []) track.stop();
    for (const url of urls) URL.revokeObjectURL(url); await audioContext.close();
  }
}
