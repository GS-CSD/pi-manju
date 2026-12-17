import { useEffect, useState } from "react";
import type { ProjectOperation, VideoProject } from "@jarvis/runtime/videoStudio/browser";

export function StudioTrackControls({ project, trackId, disabled, commit, close }: {
  project: VideoProject; trackId: string; disabled: boolean;
  commit(operations: ProjectOperation[]): void; close(): void;
}): JSX.Element | null {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const tracks = project.timeline.tracks;
  const index = tracks.findIndex(track => track.id === trackId);
  const track = tracks[index];
  useEffect(() => { setConfirmDelete(false); setError(""); }, [project.headRevision]);
  if (!track) return null;
  const run = (operations: ProjectOperation[]) => {
    if (disabled) return;
    try { commit(operations); setError(""); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const move = (offset: number) => {
    const ids = tracks.map(item => item.id);
    [ids[index], ids[index + offset]] = [ids[index + offset], ids[index]];
    run([{ type: "reorderTracks", trackIds: ids }]);
  };
  return <div role="dialog" aria-label={`轨道设置：${track.title}`} className="studio-timeline-insert studio-track-settings"
    onKeyDown={event => { if (event.key === "Escape") { event.stopPropagation(); close(); } }}>
    <header><strong>{track.title}</strong><button autoFocus type="button" aria-label="关闭轨道设置" onClick={close}>×</button></header>
    <fieldset disabled={disabled}>
      {track.kind !== "caption" && <div className="studio-track-actions">
        <button type="button" aria-pressed={Boolean(track.muted)} onClick={() => run([{ type: "setTrackState", trackId, state: { muted: !track.muted } }])}>静音</button>
        <button type="button" aria-pressed={Boolean(track.solo)} onClick={() => run([{ type: "setTrackState", trackId, state: { solo: !track.solo } }])}>独奏</button>
      </div>}
      <div className="studio-track-actions">
        <button type="button" aria-pressed={Boolean(track.locked)} onClick={() => run([{ type: "setTrackState", trackId, state: { locked: !track.locked } }])}>{track.locked ? "解锁轨道" : "锁定轨道"}</button>
        <button type="button" disabled={track.locked || index === 0 || tracks[index - 1]?.locked} onClick={() => move(-1)}>上移轨道</button>
        <button type="button" disabled={track.locked || index === tracks.length - 1 || tracks[index + 1]?.locked} onClick={() => move(1)}>下移轨道</button>
      </div>
      <button type="button" disabled={track.locked} onClick={() => setConfirmDelete(true)}>删除轨道</button>
      {confirmDelete && <div className="studio-track-delete" role="group" aria-label="确认删除轨道">
        <p>将移除「{track.title}」及其 {project.timeline.clips.filter(clip => clip.trackId === trackId).length} 个片段。素材文件保留，可撤销。</p>
        <div className="studio-track-actions"><button type="button" disabled={track.locked} onClick={() => {
          if (disabled || track.locked) return;
          try { commit([{ type: "removeTrack", trackId }]); close(); }
          catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
        }}>确认删除轨道</button><button type="button" onClick={() => setConfirmDelete(false)}>取消删除</button></div>
      </div>}
    </fieldset>
    <small>静音优先于独奏；只控制声音，不隐藏画面和字幕。锁定保护片段与轨道排序，仍可切换试听。</small>
    <small>画面轨道越靠下，叠放越靠前。字幕统一在画面上方。</small>
    {disabled && <p>工作流运行中，暂时不能修改轨道。</p>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
