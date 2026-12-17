import { motionProgramSchema, cloneVideoProject, type VideoProject, type StudioAsset } from '@jarvis/runtime/videoStudio/browser';
import { recordCodeVideo } from './CodeVideoDialog';
import { readTimelineMediaDuration } from './editing/timelineInsert';
import { exportTimelineMp4 } from './editing/exportTimelineMp4';

export {motionSequence, type MotionBatch} from '@jarvis/runtime/videoStudio/browser';
import type {MotionBatch} from '@jarvis/runtime/videoStudio/browser';
export type MotionBatchResult = { shots: Array<{ nodeId: string; blob: Blob; asset: StudioAsset; sourceSha256: string }>; blob: Blob; durationSeconds: number; width: number; height: number; sha256: string };
export async function blobSha256(blob: Blob): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('');
}
const defaultDependencies = { record: recordCodeVideo, duration: readTimelineMediaDuration, compose: exportTimelineMp4, hash: blobSha256 };
/** Temporary media is private to this run; no project mutation until complete. */
export async function renderMotionBatch(project: VideoProject, batch: MotionBatch, container: HTMLElement, signal: AbortSignal,
  progress: (message: string, fraction: number) => void, dependencies = defaultDependencies): Promise<MotionBatchResult> {
  const scratch = cloneVideoProject(project);
  scratch.timeline = { fps: 24, tracks: [{ id: 'motion_batch', kind: 'video', title: batch.title, exclusive: true }], clips: [] };
  scratch.renderSettings = { ...scratch.renderSettings, fps: 24 };
  const urls: string[] = [], shots: MotionBatchResult['shots'] = [];
  let start = 0, bytes = 0;
  try {
    for (let index = 0; index < batch.shots.length; index++) {
      signal.throwIfAborted(); const shot = batch.shots[index];
      progress(`录制镜头 ${index + 1}/${batch.shots.length} · ${shot.program.title}`, index / (batch.shots.length + 1));
      const blob = await dependencies.record(shot.program.html, signal, shot.program.durationSeconds, container);
      signal.throwIfAborted(); bytes += blob.size;
      if (bytes > 128 * 1024 * 1024) throw Error('批量素材超过128MiB，未合成');
      const uri = URL.createObjectURL(blob); urls.push(uri);
      const duration = await dependencies.duration(uri, 'video', signal);
      if (!Number.isFinite(duration) || Math.abs(duration - shot.program.durationSeconds) > .25) throw Error(`镜头 ${index + 1} 时长异常`);
      const asset: StudioAsset = { id: crypto.randomUUID(), kind: 'video', name: `${index + 1}. ${shot.program.title}`, uri,
        durationSeconds: duration, mimeType: 'video/mp4', createdAt: new Date().toISOString(),
        checksum: await dependencies.hash(blob), provenance: { source: 'generated', nodeId: shot.nodeId, parentAssetIds: [] } };
      const sourceSha256 = await dependencies.hash(new Blob([JSON.stringify(shot.program)]));
      shots.push({nodeId:shot.nodeId, blob, asset, sourceSha256}); scratch.assetIndex[asset.id] = asset;
      scratch.timeline.clips.push({id:crypto.randomUUID(),trackId:'motion_batch',assetId:asset.id,startSeconds:start,sourceInSeconds:0,sourceOutSeconds:duration});
      start += duration;
    }
    signal.throwIfAborted();
    if (Math.abs(start - batch.durationSeconds) > .25) throw Error('各镜头录制时长累计偏差过大，请重新导出');
    const blob = await dependencies.compose(scratch, signal, (message, fraction) => progress(`合成成片 · ${message}`, (batch.shots.length + fraction) / (batch.shots.length + 1)));
    signal.throwIfAborted();
    if (blob.size > 128 * 1024 * 1024) throw Error('合成成片超过128MiB，未回填');
    const finalUri = URL.createObjectURL(blob); urls.push(finalUri);
    const actualDuration = await dependencies.duration(finalUri, 'video', signal);
    if (!Number.isFinite(actualDuration) || Math.abs(actualDuration - start) > .25) throw Error('合成成片时长异常，未回填');
    signal.throwIfAborted();
    return { shots, blob, durationSeconds:actualDuration, width:scratch.renderSettings.width,height:scratch.renderSettings.height,sha256:await dependencies.hash(blob) };
  } finally { urls.forEach(url => URL.revokeObjectURL(url)); }
}
