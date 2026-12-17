export function sceneMp4Mime() {
  return typeof MediaRecorder === 'undefined' ? undefined : ['video/mp4;codecs=avc1.42E01E', 'video/mp4'].find(type => MediaRecorder.isTypeSupported(type));
}

export function recordSceneMp4(canvas: HTMLCanvasElement, signal: AbortSignal, duration = 4, options: { beforeStop?(): void; outputSize?: { width: number; height: number } } = {}): Promise<Blob> {
  const mimeType = sceneMp4Mime();
  if (!mimeType) throw Error('当前浏览器不支持MP4录制，请使用支持H.264/MP4的浏览器');
  if (signal.aborted) throw Error('已取消');
  if (options.outputSize && (canvas.width !== options.outputSize.width || canvas.height !== options.outputSize.height)) throw Error('输出画幅尚未就绪，请稍后重试');
  if (!Number.isFinite(duration) || duration < 1 || duration > 8) throw Error('导出时长必须为 1–8 秒');
  if (document.visibilityState === 'hidden') throw Error('请保持页面可见后导出 MP4');
  return new Promise((resolve, reject) => {
    const stream = canvas.captureStream(24);
    let recorder: MediaRecorder;
    try { recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3000000 }); }
    catch { stream.getTracks().forEach(track => track.stop()); reject(Error('无法启动MP4编码')); return; }
    const chunks: Blob[] = [];
    let bytes = 0, failed = false;
    let timer: ReturnType<typeof setTimeout>, finalFrameTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      clearTimeout(timer); clearTimeout(finalFrameTimer);
      signal.removeEventListener('abort', abort); document.removeEventListener('visibilitychange', visibility);
      stream.getTracks().forEach(track => track.stop());
    };
    const fail = (error: Error) => {
      if (failed) return;
      failed = true;
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* cleanup still runs */ }
      finish(); reject(error);
    };
    const abort = () => fail(Error('导出已取消，未应用视频'));
    const visibility = () => { if (document.visibilityState === 'hidden') fail(Error('页面已切到后台，导出已取消，请保持页面可见后重试')); };
    signal.addEventListener('abort', abort, { once: true }); document.addEventListener('visibilitychange', visibility);
    recorder.ondataavailable = event => {
      bytes += event.data.size;
      if (bytes > 32 * 1024 * 1024) { fail(Error('录制视频超过 32 MB，未应用视频')); return; }
      if (event.data.size) chunks.push(event.data);
    };
    recorder.onerror = () => fail(Error('MP4编码失败'));
    recorder.onstop = async () => {
      finish(); if (failed) return;
      try {
        const blob = new Blob(chunks, { type: 'video/mp4' });
        const head = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
        if (signal.aborted) throw Error('导出已取消，未应用视频');
        if (!blob.size || String.fromCharCode(...head.slice(4, 8)) !== 'ftyp') throw Error('输出不是有效MP4，未交付');
        resolve(blob);
      } catch (error) { reject(error); }
    };
    try {
      recorder.start(250);
      timer = setTimeout(() => {
        try {
          options.beforeStop?.();
          // Give canvas capture a frame at the final camera pose before stopping.
          if (options.beforeStop) finalFrameTimer = setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, 60);
          else if (recorder.state !== 'inactive') recorder.stop();
        } catch (error) { fail(error instanceof Error ? error : Error('无法完成最后一帧')); }
      }, duration * 1000);
    } catch { fail(Error('MP4录制启动失败')); }
  });
}
