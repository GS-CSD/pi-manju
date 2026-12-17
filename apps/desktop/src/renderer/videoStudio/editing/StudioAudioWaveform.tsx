import { useEffect, useState } from "react";
import type { StudioAsset, TimelineClip } from "@jarvis/runtime/videoStudio/browser";
import { audioWaveformCache, waveformPath, type AudioPeaks } from "./audioWaveform";

export function StudioAudioWaveform({ projectId, asset, clip, width, audible }: {
  projectId: string; asset: StudioAsset; clip: TimelineClip; width: number; audible: boolean;
}): JSX.Element {
  const [state, setState] = useState<{ peaks?: AudioPeaks; error?: string }>({});
  useEffect(() => {
    let live = true; setState({});
    const lease = audioWaveformCache.acquire(projectId, asset);
    const timer = setTimeout(() => { if (live) { live = false; lease.release(); setState({ error: "波形读取超时，关闭后可重新开启。" }); } }, 45_000);
    void lease.promise.then(peaks => { if (live) setState({ peaks }); }, cause => {
      if (live) setState({ error: cause instanceof Error ? cause.message : "无法解码音频。" });
    }).finally(() => clearTimeout(timer));
    return () => { live = false; clearTimeout(timer); lease.release(); };
  }, [projectId, asset.id, asset.uri, asset.checksum, asset.durationSeconds]);
  let path: string | undefined, error = state.error;
  if (state.peaks) try { path = waveformPath(state.peaks, clip, width); } catch (cause) { error = cause instanceof Error ? cause.message : "片段范围无效。"; }
  if (!path) return <span aria-hidden="true" data-waveform-state={error ? "error" : "loading"} className="studio-waveform-note" title={error ?? "正在读取真实音频，不会调用模型。"}>{error ? "波形不可用" : "读取波形…"}</span>;
  return <svg aria-hidden="true" data-waveform-state="ready" className={`studio-audio-waveform${audible ? "" : " is-muted"}`} viewBox={`0 0 ${width} 14`} preserveAspectRatio="none">
    <path d={path} fill="none" stroke="currentColor" strokeWidth="1" />
  </svg>;
}
