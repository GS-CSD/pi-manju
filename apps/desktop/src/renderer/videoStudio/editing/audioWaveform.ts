import type { StudioAsset, TimelineClip } from "@jarvis/runtime/videoStudio/browser";
import { readStudioAssetFile } from "../studioMediaFiles";

export type AudioPeaks = { duration: number; minima: Float32Array; maxima: Float32Array };
export const WAVEFORM_BYTE_LIMIT = 16 * 1024 * 1024;
export const WAVEFORM_DURATION_LIMIT = 300;

export function extractAudioPeaks(buffer: Pick<AudioBuffer, "duration" | "length" | "numberOfChannels" | "getChannelData">): AudioPeaks {
  if (!Number.isFinite(buffer.duration) || buffer.duration <= 0 || buffer.duration > WAVEFORM_DURATION_LIMIT
    || !buffer.length || buffer.numberOfChannels < 1 || buffer.numberOfChannels > 8) throw new Error("波形仅支持 5 分钟以内、最多 8 声道的音频。");
  const bins = Math.min(buffer.length, Math.ceil(buffer.duration * 100));
  const minima = new Float32Array(bins), maxima = new Float32Array(bins);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let bin = 0; bin < bins; bin++) for (let i = Math.floor(bin * buffer.length / bins); i < Math.floor((bin + 1) * buffer.length / bins); i++) {
      const sample = samples[i];
      if (!Number.isFinite(sample)) throw new Error("音频包含无效采样。");
      minima[bin] = Math.min(minima[bin], Math.max(-1, sample));
      maxima[bin] = Math.max(maxima[bin], Math.min(1, sample));
    }
  }
  return { duration: buffer.duration, minima, maxima };
}

export function waveformPath(peaks: AudioPeaks, clip: TimelineClip, width: number, height = 14): string {
  if (clip.sourceInSeconds < 0 || clip.sourceOutSeconds > peaks.duration + .001) throw new Error("片段范围超过实际解码时长。");
  const count = Math.min(1000, Math.max(1, Math.ceil(width / 2)));
  const duration = clip.sourceOutSeconds - clip.sourceInSeconds;
  const commands: string[] = [];
  for (let x = 0; x < count; x++) {
    const start = clip.sourceInSeconds + x / count * duration;
    const end = clip.sourceInSeconds + (x + 1) / count * duration;
    const first = Math.min(peaks.minima.length - 1, Math.floor(start / peaks.duration * peaks.minima.length));
    const last = Math.min(peaks.minima.length, Math.max(first + 1, Math.ceil(end / peaks.duration * peaks.minima.length)));
    let low = 0, high = 0;
    for (let bin = first; bin < last; bin++) { low = Math.min(low, peaks.minima[bin]); high = Math.max(high, peaks.maxima[bin]); }
    const elapsed = (x + .5) / count * duration;
    const gain = Math.max(0, Math.min(1, clip.volume ?? 1)) * Math.max(0, Math.min(1,
      clip.fadeInSeconds ? elapsed / clip.fadeInSeconds : 1, clip.fadeOutSeconds ? (duration - elapsed) / clip.fadeOutSeconds : 1));
    const px = ((x + .5) / count * width).toFixed(2);
    commands.push(`M${px},${(height / 2 - high * gain * height / 2).toFixed(2)}V${(height / 2 - low * gain * height / 2).toFixed(2)}`);
  }
  return commands.join(" ");
}

async function decodeWaveform(projectId: string, asset: StudioAsset, signal: AbortSignal): Promise<AudioPeaks> {
  if (asset.kind !== "audio") throw new Error("当前波形仅支持音频素材。");
  if (asset.durationSeconds !== undefined && asset.durationSeconds > WAVEFORM_DURATION_LIMIT) throw new Error("波形仅支持 5 分钟以内音频。");
  if (typeof OfflineAudioContext === "undefined") throw new Error("当前浏览器不支持音频解码。");
  const file = await readStudioAssetFile(projectId, asset, signal, WAVEFORM_BYTE_LIMIT);
  const bytes = await file.arrayBuffer(); signal.throwIfAborted();
  // Low-rate analysis only: never connect a source to speakers or request microphone access.
  const context = new OfflineAudioContext(1, 1, 8000);
  const buffer = await context.decodeAudioData(bytes); signal.throwIfAborted();
  return extractAudioPeaks(buffer);
}

type Loader = typeof decodeWaveform;
export function createAudioWaveformCache(loader: Loader = decodeWaveform) {
  const ready = new Map<string, AudioPeaks>();
  const pending = new Map<string, { promise: Promise<AudioPeaks>; controller: AbortController; users: number }>();
  let queue = Promise.resolve();
  return {
    acquire(projectId: string, asset: StudioAsset) {
      const key = JSON.stringify([projectId, asset.id, asset.uri, asset.checksum, asset.durationSeconds]);
      const cached = ready.get(key);
      if (cached) { ready.delete(key); ready.set(key, cached); return { promise: Promise.resolve(cached), release() {} }; }
      let entry = pending.get(key);
      if (!entry) {
        if (pending.size >= 16) return { promise: Promise.reject(new Error("波形读取队列已满，请稍后关闭再开启波形。")), release() {} };
        const controller = new AbortController();
        const promise = queue.then(async () => { controller.signal.throwIfAborted(); return loader(projectId, asset, controller.signal); });
        entry = { promise, controller, users: 0 }; pending.set(key, entry);
        queue = promise.then(() => {}, () => {});
        void promise.then(peaks => {
          if (!controller.signal.aborted) { ready.set(key, peaks); while (ready.size > 16) ready.delete(ready.keys().next().value!); }
        }, () => {}).finally(() => { pending.delete(key); });
      }
      entry.users++; const leased = entry; let released = false;
      return { promise: entry.promise, release() { if (released) return; released = true; if (--leased.users === 0) leased.controller.abort(); } };
    }
  };
}
export const audioWaveformCache = createAudioWaveformCache();
