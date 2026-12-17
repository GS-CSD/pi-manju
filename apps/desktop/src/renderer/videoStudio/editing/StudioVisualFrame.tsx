import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { visualTransformGeometry, timelineVisualTransformAt, timelineVisualOpacity, type StudioAsset, type TimelineClip, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

export function StudioVisualFrame({ width, height, settings, clip, time, weight = 1, blending = false, children }: {
  width: number; height: number; settings: VideoProject["renderSettings"]; clip: TimelineClip;
  children(style: CSSProperties): ReactNode;
  time: number;
  weight?: number; blending?: boolean;
}): JSX.Element {
  const ready = width > 0 && height > 0;
  const { source: s, destination: d, rotationDegrees } = visualTransformGeometry(width || settings.width, height || settings.height,
    settings.width, settings.height, timelineVisualTransformAt(clip, time));
  return <div className="studio-visual-frame" data-visual-clip-id={clip.id} style={{ visibility: ready ? "visible" : "hidden", opacity: timelineVisualOpacity(clip, time) * weight,
    mixBlendMode: blending ? "plus-lighter" : "normal",
    transform: `rotate(${rotationDegrees}deg)`, transformOrigin: "50% 50%",
    left: `${d.x / settings.width * 100}%`, top: `${d.y / settings.height * 100}%`,
    width: `${d.width / settings.width * 100}%`, height: `${d.height / settings.height * 100}%` }}>
    {children({ position: "absolute", objectFit: "fill", maxWidth: "none", maxHeight: "none",
      left: `${-s.x / s.width * 100}%`, top: `${-s.y / s.height * 100}%`,
      width: `${(width || settings.width) / s.width * 100}%`, height: `${(height || settings.height) / s.height * 100}%` })}
  </div>;
}

export function StudioTimelineImage({ asset, clip, settings, time, weight, blending, onBuffer, onFailure }: {
  asset: StudioAsset; clip: TimelineClip; settings: VideoProject["renderSettings"]; onFailure(message: string): void;
  time: number;
  weight?: number; blending?: boolean;
  onBuffer?(id: string, waiting: boolean): void;
}): JSX.Element {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!blending || !onBuffer) return;
    onBuffer(clip.id, !size.width);
    return () => onBuffer(clip.id, false);
  }, [blending, onBuffer, clip.id, size.width]);
  return <StudioVisualFrame {...size} settings={settings} clip={clip} time={time} weight={weight} blending={blending}>{style =>
    <img src={asset.uri} alt={asset.name} style={style}
      onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
      onError={() => { onBuffer?.(clip.id, false); onFailure(`图片「${asset.name}」加载失败。`); }} />
  }</StudioVisualFrame>;
}
