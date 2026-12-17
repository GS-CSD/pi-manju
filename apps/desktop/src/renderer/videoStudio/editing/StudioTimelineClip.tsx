import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from "react";
import type { ProjectOperation, TimelineClip, VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { draftTimelinePointerEdit, type TimelineGesture, type TimelinePointerDraft } from "./timelinePointerEdit";
import { StudioAudioWaveform } from "./StudioAudioWaveform";
import { timelineTrackAudible } from "./timelineTracks";
import { dissolveLaneIndex, shotContinuityForAsset } from "@jarvis/runtime/videoStudio/browser";

export function StudioTimelineClip({ project, clip, zoom, playhead, active, selected, disabled, waveforms = false, commit, select, begin, fail }: {
  project: VideoProject; clip: TimelineClip; zoom: number; playhead: number; active: boolean; selected: boolean; disabled: boolean;
  waveforms?: boolean;
  commit(operations: ProjectOperation[]): void; select(): void; begin(): void; fail(message: string): void;
}): JSX.Element {
  const [draft, setDraft] = useState<{ value?: TimelinePointerDraft; y: number; error?: string }>();
  const gesture = useRef<{ id: number; x: number; y: number; scroll: number; mode: TimelineGesture; moved: boolean; target: HTMLElement; revision: string }>();
  const pending = useRef<typeof draft>();
  const suppressClick = useRef(false);
  const wrapper = useRef<HTMLDivElement>(null);
  const incomingDissolve = project.timeline.clips.some(item => item.dissolveTo?.nextClipId === clip.id);
  const linkedDissolve = Boolean(clip.dissolveTo || incomingDissolve);
  const locked = disabled || linkedDissolve || Boolean(project.timeline.tracks.find(track => track.id === clip.trackId)?.locked);
  const cancel = () => {
    const current = gesture.current; gesture.current = undefined;
    if (current?.target.hasPointerCapture?.(current.id)) current.target.releasePointerCapture(current.id);
    pending.current = undefined; setDraft(undefined);
  };
  useEffect(() => { cancel(); }, [project.headRevision, project.id, locked, zoom]);
  useEffect(() => () => { const current = gesture.current; if (current?.target.hasPointerCapture?.(current.id)) current.target.releasePointerCapture(current.id); }, []);
  const start = (event: PointerEvent<HTMLButtonElement>, mode: TimelineGesture) => {
    if (locked || event.button !== 0 || gesture.current) return;
    suppressClick.current = false;
    const scroll = wrapper.current?.closest(".studio-timeline-scroll") as HTMLElement | null;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, scroll: scroll?.scrollLeft ?? 0, mode, moved: false, target: event.currentTarget, revision: project.headRevision };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    if (!current.moved && Math.hypot(event.clientX - current.x, event.clientY - current.y) < 4) return;
    if (!current.moved) { begin(); current.moved = true; suppressClick.current = true; }
    const scroll = wrapper.current?.closest(".studio-timeline-scroll") as HTMLElement | null;
    const lanes = [...(scroll?.querySelectorAll<HTMLElement>("[data-timeline-track]") ?? [])];
    const viewport = scroll?.getBoundingClientRect();
    const lane = lanes.find(item => { const box = item.getBoundingClientRect(); return event.clientY >= Math.max(box.top, viewport?.top ?? box.top)
      && event.clientY <= Math.min(box.bottom, viewport?.bottom ?? box.bottom) && event.clientX >= Math.max(box.left, (viewport?.left ?? box.left - 112) + 112)
      && event.clientX <= Math.min(box.right, viewport?.right ?? box.right); });
    const origin = wrapper.current?.parentElement?.getBoundingClientRect();
    try {
      if (!lane) throw new Error("请放到时间线轨道内。");
      const value = draftTimelinePointerEdit(project, clip, current.mode,
        (event.clientX - current.x + (scroll?.scrollLeft ?? 0) - current.scroll) / zoom,
        lane.dataset.timelineTrack!, playhead, event.altKey ? 0 : 8 / zoom);
      pending.current = { value, y: current.mode === "move" ? lane.getBoundingClientRect().top - (origin?.top ?? 0) : 0 };
    } catch (cause) { pending.current = { y: 0, error: cause instanceof Error ? cause.message : String(cause) }; }
    setDraft(pending.current);
  };
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    if (current.moved) move(event);
    const result = pending.current;
    cancel();
    if (!current.moved || locked || current.revision !== project.headRevision) return;
    if (result?.error) { fail(result.error); return; }
    try { if (result?.value?.operations.length) commit(result.value.operations); }
    catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); }
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>, mode: TimelineGesture) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    if (locked || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    let trackId = clip.trackId;
    let delta = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 10 : 1) / project.timeline.fps;
    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (mode !== "move") return;
      const index = project.timeline.tracks.findIndex(track => track.id === clip.trackId);
      trackId = project.timeline.tracks[index + (event.key === "ArrowUp" ? -1 : 1)]?.id ?? ""; delta = 0;
    }
    try {
      const result = draftTimelinePointerEdit(project, clip, mode, delta, trackId, playhead, 0);
      if (result.operations.length) {
        const workspace = wrapper.current?.closest(".studio-timeline");
        begin(); commit(result.operations);
        if (trackId !== clip.trackId) requestAnimationFrame(() => {
          const item = [...(workspace?.querySelectorAll<HTMLElement>("[data-clip-id]") ?? [])].find(item => item.dataset.clipId === clip.id);
          item?.querySelector<HTMLButtonElement>(".studio-timeline-clip")?.focus();
        });
      }
    }
    catch (cause) { fail(cause instanceof Error ? cause.message : String(cause)); }
  };
  const shown = draft?.value?.clip ?? clip;
  const asset = project.assetIndex[clip.assetId];
  const showWaveform = waveforms && asset?.kind === "audio";
  const assetShot = shotContinuityForAsset(project, clip.assetId);
  const name = clip.captionText ?? project.assetIndex[clip.assetId]?.name ?? "缺失素材";
  const displayName = assetShot ? `镜头 ${assetShot.sequence} · ${name}` : name;
  const handlers = (mode: TimelineGesture) => ({ onPointerDown: (event: PointerEvent<HTMLButtonElement>) => start(event, mode), onPointerMove: move, onPointerUp: finish,
    onPointerCancel: cancel, onLostPointerCapture: cancel, onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => keyboard(event, mode) });
  return <div ref={wrapper} className={`studio-draggable-clip${dissolveLaneIndex(project.timeline.clips, clip.id) ? " is-dissolve-incoming" : ""}${draft ? " is-dragging" : ""}${draft?.error ? " is-invalid" : ""}${locked ? " is-locked" : ""}${(shown.sourceOutSeconds - shown.sourceInSeconds) * zoom < 22 ? " is-compact" : ""}`} data-clip-id={clip.id}
    style={{ left: shown.startSeconds * zoom, width: Math.max(4, (shown.sourceOutSeconds - shown.sourceInSeconds) * zoom), transform: `translateY(${draft?.y ?? 0}px)` }}>
    <button type="button" {...handlers("move")} className={`studio-timeline-clip${active ? " is-playing" : ""}${selected ? " is-selected" : ""}${showWaveform ? " has-waveform" : ""}`}
      aria-pressed={selected} title={linkedDissolve ? `${displayName} · 请先移除叠化再移动或裁剪；点击编辑` : `${displayName} · 拖拽移动；方向键逐帧调整，Shift ×10，Alt 暂停吸附`}
      onClick={() => { if (suppressClick.current) { suppressClick.current = false; return; } select(); }}><span>{displayName}</span>
      {showWaveform && <StudioAudioWaveform key={`${asset.id}:${asset.uri}`} projectId={project.id} asset={asset} clip={shown}
        width={Math.max(4, (shown.sourceOutSeconds - shown.sourceInSeconds) * zoom)} audible={timelineTrackAudible(project.timeline.tracks, shown.trackId)} />}
    </button>
    {!locked && <>
      <button type="button" {...handlers("left")} className="studio-trim-handle is-left" aria-label={`裁剪左端：${name}`} title="拖拽或方向键裁剪左端" />
      <button type="button" {...handlers("right")} className="studio-trim-handle is-right" aria-label={`裁剪右端：${name}`} title="拖拽或方向键裁剪右端" />
    </>}
    {draft && <span className="studio-drag-label" role="status">{draft.error ? "不能放置，松开还原" : `${shown.startSeconds.toFixed(2)}s · ${(shown.sourceOutSeconds - shown.sourceInSeconds).toFixed(2)}s${draft.value?.snapped !== undefined ? " · 已吸附" : ""}`}</span>}
  </div>;
}
