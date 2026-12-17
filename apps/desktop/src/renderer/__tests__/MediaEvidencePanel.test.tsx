import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type DiscoveredModel } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { SceneReviewEvidenceSummary } from '../../canvas/scene/sceneReviewTypes';
import { MediaEvidencePanel } from '../videoStudio/production/MediaEvidencePanel';
vi.mock('../videoStudio/modeling/SceneReviewHistory', () => ({ SceneReviewHistory: ({ requestId }: { requestId: string }) => <div data-testid="history">{requestId}</div> }));
afterEach(cleanup);
const model: DiscoveredModel = { connectionId: 'c', remoteId: 'v', displayName: 'Vision', rawMetadata: {}, discoveredAt: 'now', capabilities: [{ id: 'chat.completions', verified: true, source: 'manual' }] };
const original: SceneReviewEvidenceSummary = { id: 'original', requestId: 'record', baseRevision: 'r1', sceneHash: 'a'.repeat(64), createdAt: '2026-01-01', status: 'completed', current: true, source: 'browser_final_video', acceptance: 'not_assessed', imageCount: 3, media: { kind: 'final_video', sha256: 'b'.repeat(64), bytes: 100, durationSeconds: 5, width: 100, height: 100 } };
function setup(review = vi.fn().mockResolvedValue({ summary: '<b>sample only</b>', issues: [{ seconds: 2, category: 'motion', severity: 'high', detail: 'detail', suggestion: 'suggestion' }], evidenceId: 'review' })) {
  const project = createEmptyVideoProject({ id: 'p', title: 'P', prompt: 'P', createdAt: 'now', initialRevisionId: 'r1' });
  project.graph.nodes.push({ id: 'n', title: 'Final', capabilityId: 'timeline.compose', capabilityVersion: '1', position: { x: 0, y: 0 }, params: {}, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const cancel = vi.fn().mockResolvedValue(undefined);
  const list = vi.fn().mockResolvedValue([original, { ...original, id: 'review', parentEvidenceId: 'original', createdAt: '2026-02-01' }, { ...original, id: 'stale', current: false, createdAt: '2026-03-01' }]);
  const bridge = { listSceneReviewEvidence: list, reviewMediaEvidence: review, cancelPiStudioAgent: cancel } as unknown as VideoStudioBridge;
  return { project, bridge, review, cancel, list };
}
async function start() {
  await act(async () => {});
  fireEvent.change(screen.getByLabelText('成片复核模型'), { target: { value: JSON.stringify(['c', 'v']) } });
  fireEvent.click(screen.getByRole('checkbox'));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复核最新成片抽帧' })); });
}
it('requires explicit consent, reviews original current media, and refreshes history on settle', async () => {
  const { project, bridge, review } = setup();
  render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await act(async () => {});
  expect(review).not.toHaveBeenCalled();
  expect(screen.getByRole('button').hasAttribute('disabled')).toBe(true);
  await start();
  expect(await screen.findByText('<b>sample only</b>')).toBeTruthy();
  expect(screen.getByText(/2 秒/)).toBeTruthy();
  expect(review).toHaveBeenCalledWith(expect.objectContaining({ evidenceId: 'original', connectionId: 'c', modelId: 'v', confirmedImageInput: true }));
  expect(screen.getByTestId('history').textContent).toBe('0:1');
});
it('cancels pending work when scope changes and ignores late replies', async () => {
  let resolve!: (value: unknown) => void;
  const { project, bridge, review, cancel } = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  const view = render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await start();
  const changed = structuredClone(project); changed.graph.nodes[0].title = 'Changed';
  view.rerender(<MediaEvidencePanel project={changed} nodeId="n" bridge={bridge} models={[model]}/>);
  expect(cancel).toHaveBeenCalledWith(review.mock.calls[0][0].requestId);
  await act(async () => resolve({ summary: 'late reply', issues: [] }));
  expect(screen.queryByText('late reply')).toBeNull();
});
it('hides a late reply when refresh replaces media without changing the source scope', async () => {
  let resolve!: (value: unknown) => void;
  const { project, bridge, list } = setup(vi.fn(() => new Promise(done => { resolve = done; })));
  const view = render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await start();
  const replacement: SceneReviewEvidenceSummary = { ...original, id: 'new-output', createdAt: '2026-04-01', media: { ...original.media!, sha256: 'c'.repeat(64) } };
  list.mockResolvedValue([replacement, { ...original, current: false }, { ...original, id: 'review', parentEvidenceId: original.id, current: false }]);
  view.rerender(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]} refresh={1}/>);
  await act(async () => {});
  await act(async () => resolve({ summary: 'old output reply', issues: [], evidenceId: 'review' }));
  expect(screen.queryByText('old output reply')).toBeNull();
  expect(screen.getByText('视频已变化，本轮仅保留历史记录')).toBeTruthy();
  expect(list.mock.calls.length).toBeGreaterThanOrEqual(3);
});
it('hides an already displayed result immediately on refresh', async () => {
  const { project, bridge } = setup();
  const view = render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await start();
  expect(screen.getByText('<b>sample only</b>')).toBeTruthy();
  view.rerender(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]} refresh={1}/>);
  expect(screen.queryByText('<b>sample only</b>')).toBeNull();
  await act(async () => {});
});
it('cancels the active request on unmount', async () => {
  const { project, bridge, review, cancel } = setup(vi.fn(() => new Promise(() => {})));
  const view = render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await start();
  view.unmount();
  expect(cancel).toHaveBeenCalledWith(review.mock.calls[0][0].requestId);
});
it('hides private errors and refreshes durable history after failure', async () => {
  const { project, bridge } = setup(vi.fn().mockRejectedValue(Error('/private/token')));
  render(<MediaEvidencePanel project={project} nodeId="n" bridge={bridge} models={[model]}/>);
  await start();
  expect((await screen.findByRole('alert')).textContent).not.toContain('/private');
  expect(screen.getByTestId('history').textContent).toBe('0:1');
});
