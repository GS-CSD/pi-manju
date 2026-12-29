import {CutAdvice} from './CutAdvice';
import { useState } from "react";
import { linkedDissolveTail, timelineClipEnd, type ProjectOperation, type TimelineClip, type VideoProject } from "@jarvis/runtime/videoStudio/browser";

export function StudioDissolveEditor({ project, clip, disabled, commit }: {
  project: VideoProject; clip: TimelineClip; disabled: boolean; commit(operations: ProjectOperation[]): void;
}): JSX.Element {
  const [duration, setDuration] = useState(String(clip.dissolveTo?.durationSeconds ?? .5));
  const [error, setError] = useState("");
  const [moveLinkedTail, setMoveLinkedTail] = useState(false);
  const incoming = project.timeline.clips.find(item => item.dissolveTo?.nextClipId === clip.id);
  const ordered = project.timeline.clips.filter(item => item.trackId === clip.trackId).sort((a, b) => a.startSeconds - b.startSeconds || a.id.localeCompare(b.id));
  const next = ordered[ordered.findIndex(item => item.id === clip.id) + 1];
  const touching = next && Math.abs(next.startSeconds - timelineClipEnd(clip)) < 1e-7;
  const tailCount = next ? linkedDissolveTail(project.timeline.clips, next.id).length : 0;
  const usable = Boolean(next && (clip.dissolveTo || touching)
    && project.timeline.tracks.find(track => track.id === clip.trackId)?.exclusive);
  const apply = (seconds: number) => {
    if (disabled) return;
    try {
      if (!Number.isFinite(seconds) || seconds < 0 || (seconds > 0 && !duration.trim())) throw new Error("请输入有效的叠化秒数。");
      commit([{ type: "setClipDissolve", clipId: clip.id, nextClipId: next?.id, durationSeconds: seconds, ...(moveLinkedTail ? { moveLinkedTail: true } : {}) }]); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  return <details className="studio-visual-controls studio-dissolve-controls">
    <summary>镜头叠化{clip.dissolveTo || incoming ? " · 已连接" : ""}</summary>
    {incoming && <small>叠化来自「{project.assetIndex[incoming.assetId]?.name ?? incoming.id}」，请选中前一片段调整或移除入场叠化。当前片段也可继续设置出场叠化。</small>}
    {(!incoming || next) && <>
      <small>{next ? `下一片段：${project.assetIndex[next.assetId]?.name ?? next.id}` : "需要同轨道的下一个片段。"}</small>
      {usable&&next&&!clip.dissolveTo&&<CutAdvice project={project} clip={clip} next={next} disabled={disabled} choose={setDuration}/>}
      <label>叠化（秒）<input aria-label="镜头叠化时长" type="number" min="0" step="any" value={duration} onChange={event => setDuration(event.target.value)} /></label>
      <small>下一片段移到 {(timelineClipEnd(clip) - (Number(duration) || 0)).toFixed(2)} 秒开始，素材范围和未连接片段不变。视频自带声音线性交叉混合。前后转场之间至少保留一帧独立画面。</small>
      {tailCount > 1 && <label className="studio-dissolve-consent"><input type="checkbox" checked={moveLinkedTail} onChange={event => setMoveLinkedTail(event.target.checked)} />移动后续关联片段（含下一片段共 {tailCount} 个）</label>}
      {!usable && !clip.dissolveTo && <small>请先将同一独占画面轨道的两个片段首尾相接。连续设置时可从最后两个镜头开始向前操作，空隙不会自动关闭。</small>}
      <div className="studio-clip-actions">
        <button type="button" disabled={disabled || !usable || !duration.trim() || Number(duration) <= 0} onClick={() => apply(Number(duration))}>单独应用叠化</button>
        {clip.dissolveTo && <button type="button" disabled={disabled} onClick={() => apply(0)}>移除叠化并恢复首尾相接</button>}
      </div>
      <small>此操作单独提交，会刷新其他尚未应用的输入。移除时恢复首尾相接；有后续叠化链时，需要确认整条关联尾链同步移动，发生冲突则全部不修改。</small>
    </>}
    {error && <span role="alert">{error}</span>}
  </details>;
}
