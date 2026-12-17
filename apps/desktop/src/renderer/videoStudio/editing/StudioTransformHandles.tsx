import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import { DEFAULT_VISUAL_TRANSFORM, visualTransformGeometry, type TimelineClip, type TimelineVisualTransform, type VideoProject, type ProjectOperation } from "@jarvis/runtime/videoStudio/browser";
import { keyboardVisualTransform, pointerVisualTransform, type VisualDrag, type VisualHandle } from "./visualPointerEdit";

export function StudioTransformHandles({ project, clip, time, draft, onDraft, commit, fail }: {
  project: VideoProject; clip: TimelineClip; time: number; draft?: TimelineVisualTransform;
  onDraft(value?: TimelineVisualTransform): void; commit(operations: ProjectOperation[]): void; fail(message: string): void;
}): JSX.Element | null {
  const root = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState({ width: 0, height: 0 });
  const gesture = useRef<{ drag: VisualDrag; pointer: number; target: HTMLButtonElement; revision: string; moved: boolean;
    viewport: { width: number; height: number }; origin: { x: number; y: number } }>();
  const latest = useRef({ onDraft, commit, fail, project }); latest.current = { onDraft, commit, fail, project };
  const cancel = useCallback(() => {
    const current = gesture.current; gesture.current = undefined;
    if (current?.target.hasPointerCapture(current.pointer)) current.target.releasePointerCapture(current.pointer);
    latest.current.onDraft();
  }, []);
  useEffect(() => {
    const screen = root.current?.parentElement; if (!screen) return;
    let previous = { width: screen.clientWidth, height: screen.clientHeight };
    const measure = () => {
      if (screen.clientWidth !== previous.width || screen.clientHeight !== previous.height) cancel();
      previous = { width: screen.clientWidth, height: screen.clientHeight };
      const frame = [...screen.querySelectorAll<HTMLElement>(".studio-visual-frame")].find(el => el.dataset.visualClipId === clip.id);
      const media = frame?.querySelector("img,video");
      const size = media instanceof HTMLImageElement ? { width: media.naturalWidth, height: media.naturalHeight }
        : media instanceof HTMLVideoElement ? { width: media.videoWidth, height: media.videoHeight } : { width: 0, height: 0 };
      setSource(old => old.width === size.width && old.height === size.height ? old : size);
    };
    const observer = new ResizeObserver(measure); observer.observe(screen);
    screen.addEventListener("load", measure, true); screen.addEventListener("loadedmetadata", measure, true); measure();
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape" && gesture.current) { event.preventDefault(); cancel(); } };
    const hide = () => { if (document.hidden) cancel(); };
    window.addEventListener("keydown", escape); window.addEventListener("blur", cancel); window.addEventListener("resize", cancel); document.addEventListener("visibilitychange", hide);
    return () => {
      observer.disconnect(); screen.removeEventListener("load", measure, true); screen.removeEventListener("loadedmetadata", measure, true);
      window.removeEventListener("keydown", escape); window.removeEventListener("blur", cancel); window.removeEventListener("resize", cancel); document.removeEventListener("visibilitychange", hide); cancel();
    };
  }, [clip.id, project.assetIndex[clip.assetId]?.uri, cancel]);
  useEffect(cancel, [project.headRevision, time, cancel]);
  const transform = draft ?? clip.visualTransform ?? DEFAULT_VISUAL_TRANSFORM;
  const { width, height } = project.renderSettings;
  const geometry = source.width && source.height ? visualTransformGeometry(source.width, source.height, width, height, transform) : null;
  const start = (event: PointerEvent<HTMLButtonElement>, mode: VisualHandle) => {
    if (event.button !== 0 || !event.isPrimary || !geometry || gesture.current) return;
    event.preventDefault(); event.stopPropagation(); event.currentTarget.focus({ preventScroll: true });
    const screen = root.current!.parentElement!, bounds = screen.getBoundingClientRect();
    const d = geometry.destination;
    gesture.current = { pointer: event.pointerId, target: event.currentTarget, revision: project.headRevision, moved: false,
      viewport: { width: innerWidth, height: innerHeight }, origin: { x: bounds.left, y: bounds.top },
      drag: { mode, transform: structuredClone(clip.visualTransform ?? DEFAULT_VISUAL_TRANSFORM), start: { x: event.clientX, y: event.clientY },
        center: { x: bounds.left + screen.clientLeft + (d.x + d.width / 2) / width * screen.clientWidth,
          y: bounds.top + screen.clientTop + (d.y + d.height / 2) / height * screen.clientHeight },
        frame: { width: screen.clientWidth, height: screen.clientHeight } } };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>, finish = false) => {
    const current = gesture.current; if (!current || current.pointer !== event.pointerId) return;
    if (current.revision !== latest.current.project.headRevision) { cancel(); return; }
    const screen = root.current!.parentElement!, bounds = screen.getBoundingClientRect();
    if (current.viewport.width !== innerWidth || current.viewport.height !== innerHeight || current.drag.frame.width !== screen.clientWidth
      || current.drag.frame.height !== screen.clientHeight || Math.abs(bounds.left - current.origin.x) > .5 || Math.abs(bounds.top - current.origin.y) > .5) { cancel(); return; }
    current.moved ||= Math.hypot(event.clientX - current.drag.start.x, event.clientY - current.drag.start.y) >= 3;
    try {
      const next = current.moved ? pointerVisualTransform(current.drag, { x: event.clientX, y: event.clientY }) : undefined;
      if (finish) {
        cancel();
        if (next && JSON.stringify(next) !== JSON.stringify(current.drag.transform)) latest.current.commit([{ type: "setClipTransform", clipId: clip.id, transform: next }]);
      } else if (next) latest.current.onDraft(next);
    } catch (error) { cancel(); latest.current.fail(error instanceof Error ? error.message : String(error)); }
  };
  const d = geometry?.destination;
  return <div ref={root} className="studio-transform-overlay">
    {d && <div className="studio-transform-box" style={{ left: `${d.x / width * 100}%`, top: `${d.y / height * 100}%`, width: `${d.width / width * 100}%`, height: `${d.height / height * 100}%`, transform: `rotate(${geometry.rotationDegrees}deg)` }}>
      {([ ["move", "拖动画面位置", ""], ["scale", "拖动等比缩放", "↔"], ["rotate", "拖动画面旋转", "↻"] ] as const).map(([mode, label, symbol]) => <button
        key={mode} type="button" className={`studio-transform-handle is-${mode}`} aria-label={label}
        title={`${label}；方向键微调，Shift 加大步长，Esc 取消拖动`} onPointerDown={event => start(event, mode)} onPointerMove={event => move(event)} onPointerUp={event => move(event, true)}
        onPointerCancel={cancel} onLostPointerCapture={cancel} onKeyDown={event => {
          if (gesture.current) return;
          const next = keyboardVisualTransform(transform, mode, event.key, event.shiftKey, width, height); if (!next) return;
          event.preventDefault(); event.stopPropagation();
          if (JSON.stringify(next) === JSON.stringify(transform)) return;
          try { commit([{ type: "setClipTransform", clipId: clip.id, transform: next }]); } catch (error) { fail(error instanceof Error ? error.message : String(error)); }
        }}>{symbol}</button>)}
    </div>}
  </div>;
}
