// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { insertVideoCandidate, videoCandidates, VideoResultDialog } from '../videoStudio/editing/VideoResultDialog';
import * as timeline from '../videoStudio/editing/timelineInsert';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function fixture() {
  const project = createEmptyVideoProject({ id: 'p', title: '剪辑', prompt: '镜头', createdAt: '2026-01-01T00:00:00Z', initialRevisionId: 'r' });
  project.graph.nodes.push({ id: 'shot', title: '视频', capabilityId: 'video.generate', capabilityVersion: '1', position: { x: 0, y: 0 },
    inputs: {}, params: {}, status: 'succeeded', approval: 'approved', outputAssetIds: ['latest'] });
  for (const id of ['old', 'latest', 'remote']) project.assetIndex[id] = {
    id, kind: 'video', name: id, uri: `https://example.org/${id}.mp4`, createdAt: project.createdAt,
    provenance: { source: 'generated', nodeId: 'shot', parentAssetIds: [] }
  };
  project.assetIndex.old.localVideoUri = `/api/jarvis/studio-media/p/playback/${'a'.repeat(64)}.mp4`;
  project.assetIndex.latest.uri = 'blob:latest';
  return { project, nodeId: 'shot', onInsert: vi.fn(), onTail: vi.fn(), onClose: vi.fn(), locked: false, error: '' };
}

it('combines historical and current local versions once and supports imported blobs', () => {
  const { project } = fixture();
  expect(videoCandidates(project, 'shot').map(a => a.id)).toEqual(['latest', 'old']);
  project.graph.nodes.push({ ...project.graph.nodes[0], id: 'import', capabilityId: 'asset.import', params: { assetIds: ['latest'] } });
  expect(videoCandidates(project, 'import')).toEqual([project.assetIndex.latest]);
  expect(videoCandidates(project, 'missing')).toEqual([]);
});

it('appends the chosen version atomically and rejects duplicate, locked and foreign selections', async () => {
  const { project } = fixture();
  const read = vi.spyOn(timeline, 'readTimelineMediaDuration').mockResolvedValue(3);
  const first = await insertVideoCandidate(project, 'shot', 'old');
  expect(read).toHaveBeenCalledWith(project.assetIndex.old.localVideoUri, 'video', expect.anything());
  expect(first.timeline.clips[0]).toMatchObject({ assetId: 'old', sourceOutSeconds: 3 });
  expect(first.headRevision).not.toBe(project.headRevision);
  expect(project.timeline.clips).toHaveLength(0);
  await expect(insertVideoCandidate(first, 'shot', 'old')).rejects.toThrow(/已加入/);
  await expect(insertVideoCandidate(first, 'shot', 'remote')).rejects.toThrow(/本地/);
  const second = await insertVideoCandidate(first, 'shot', 'latest');
  expect(second.timeline.clips[1]).toMatchObject({ assetId: 'latest', startSeconds: 3 });
  first.timeline.tracks.forEach(track => { track.locked = true; });
  await expect(insertVideoCandidate(first, 'shot', 'latest')).rejects.toThrow(/锁定/);
});

it('invalidates the editing export without replacing the current shot output', async () => {
  const { project } = fixture();
  project.graph.nodes.push({ ...project.graph.nodes[0], id: 'edit', capabilityId: 'timeline.compose', outputAssetIds: [] });
  vi.spyOn(timeline, 'readTimelineMediaDuration').mockResolvedValue(2);
  const next = await insertVideoCandidate(project, 'shot', 'old');
  expect(next.graph.nodes.find(node => node.id === 'edit')?.status).not.toBe('succeeded');
  expect(next.graph.nodes.find(node => node.id === 'shot')?.outputAssetIds).toEqual(['latest']);
});

it('blocks undecodable media and dispatches both actions only for the decoded selection', () => {
  const props = fixture();
  const { rerender } = render(<VideoResultDialog {...props} />);
  expect(screen.getByText('加入剪辑')).toBeDisabled();
  fireEvent.error(screen.getByLabelText('预览 latest'));
  expect(screen.getByRole('alert')).toHaveTextContent('无法解码');
  expect(screen.getByText('尾帧接下一镜')).toBeDisabled();
  fireEvent.click(screen.getByText('old'));
  const video = screen.getByLabelText('预览 old');
  expect(video).toHaveAttribute('src', props.project.assetIndex.old.localVideoUri);
  Object.defineProperties(video, { duration: { value: 3 }, videoWidth: { value: 640 } });
  fireEvent.loadedData(video);
  fireEvent.click(screen.getByText('加入剪辑'));
  fireEvent.click(screen.getByText('尾帧接下一镜'));
  expect(props.onInsert).toHaveBeenCalledWith('old');
  expect(props.onTail).toHaveBeenCalledWith('old');
  rerender(<VideoResultDialog {...props} locked error="正在处理" />);
  expect(screen.getByText('加入剪辑')).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('正在处理');
  fireEvent.keyDown(video, { key: 'Escape' });
  expect(props.onClose).toHaveBeenCalledOnce();
  expect(screen.getByText('加入剪辑')).toBeDisabled();
  expect(screen.getByText('尾帧接下一镜')).toBeDisabled();
  props.onClose.mockClear();
  rerender(<VideoResultDialog {...props} />);
  fireEvent.keyDown(video, { key: 'Escape' });
  expect(props.onClose).toHaveBeenCalledOnce();
});
