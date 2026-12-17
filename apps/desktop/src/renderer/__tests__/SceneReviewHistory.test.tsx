import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject } from '@jarvis/runtime/videoStudio/browser';
import { SceneReviewHistory } from '../videoStudio/modeling/SceneReviewHistory';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import type { SceneReviewEvidenceSummary } from '../../canvas/scene/sceneReviewTypes';

afterEach(cleanup);
const project = () => createEmptyVideoProject({ id: 'p', title: 'Test', prompt: 'Test', createdAt: '2026-12-01T00:00:00Z', initialRevisionId: 'r1' });
const record: SceneReviewEvidenceSummary = { id: 'evidence', requestId: 'request', baseRevision: 'r1', sceneHash: 'a'.repeat(64), createdAt: '2026-12-01T00:00:00Z', status: 'completed', current: true, source: 'browser_webgl', acceptance: 'not_assessed', imageCount: 1, summary: '模型声称画面通过', model: 'vision' };
function bridge(list: ReturnType<typeof vi.fn>) { return { listSceneReviewEvidence: list } as unknown as VideoStudioBridge; }

it('shows persisted model review without promoting it to acceptance', async () => {
  render(<SceneReviewHistory project={project()} nodeId="n" bridge={bridge(vi.fn().mockResolvedValue([record]))}/>);
  expect(await screen.findByText('当前已保存版本')).toBeTruthy();
  expect(screen.getByText(/未进行独立视觉验收/)).toBeTruthy();
  expect(screen.getByText('模型声称画面通过')).toBeTruthy();
  expect(screen.getByText(/不是 Blender 成片/)).toBeTruthy();
});
it('hides current labels immediately when version changes and ignores a late old list', async () => {
  let finish!: (records: SceneReviewEvidenceSummary[]) => void;
  const list = vi.fn().mockResolvedValueOnce([record]).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue([{ ...record, current: false }]);
  const api = bridge(list), p = project();
  const view = render(<SceneReviewHistory project={p} nodeId="n" bridge={api}/>);
  await screen.findByText('当前已保存版本');
  fireEvent.click(screen.getByRole('button', { name: '刷新复核记录' }));
  await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  view.rerender(<SceneReviewHistory project={{ ...p, headRevision: 'r2' }} nodeId="n" bridge={api}/>);
  expect(screen.queryByText('当前已保存版本')).toBeNull();
  await screen.findByText('已过期 · 场景或目标已变化');
  await act(async () => finish([record]));
  expect(screen.queryByText('当前已保存版本')).toBeNull();
});
it('retrieves a screenshot only on an explicit click and does not label historical pixels as current', async () => {
  const get = vi.fn().mockResolvedValue({ record: { ...record, current: false }, images: ['data:image/png;base64,iVBORw0KGgo='] });
  const api = { ...bridge(vi.fn().mockResolvedValue([{ ...record, current: false }])), getSceneReviewEvidence: get };
  render(<SceneReviewHistory project={project()} nodeId="n" bridge={api}/>);
  await screen.findByText('已过期 · 场景或目标已变化');
  expect(get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查看留存截图' }));
  expect(await screen.findByAltText('场景复核留存截图 1')).toBeTruthy();
  expect(screen.getByText('历史截图 · 不适用于当前版本')).toBeTruthy();
  expect(get).toHaveBeenCalledWith(expect.objectContaining({ nodeId: 'n', id: record.id }));
});
it('invalidates visible labels for node goal changes without a revision bump', async () => {
  const p = project();
  p.graph.nodes.push({ id: 'n', title: 'scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { modelingPlan: { version: 1, objects: [] } }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  const list = vi.fn().mockResolvedValueOnce([record]).mockResolvedValue([{ ...record, current: false }]);
  const api = bridge(list);
  const view = render(<SceneReviewHistory project={p} nodeId="n" bridge={api}/>);
  await screen.findByText('当前已保存版本');
  const changed = structuredClone(p); changed.graph.nodes[0].title = 'new target';
  view.rerender(<SceneReviewHistory project={changed} nodeId="n" bridge={api}/>);
  expect(screen.queryByText('当前已保存版本')).toBeNull();
  await screen.findByText('已过期 · 场景或目标已变化');
  expect(list).toHaveBeenCalledTimes(2);
});
it('reports absent persistence and errors without silently asserting an empty history', async () => {
  const view = render(<SceneReviewHistory project={project()} nodeId="n"/>);
  expect(screen.getByText(/不会持久保存/)).toBeTruthy();
  view.rerender(<SceneReviewHistory project={project()} nodeId="n" bridge={bridge(vi.fn().mockRejectedValue(Error('private path')))}/>);
  expect((await screen.findByRole('alert')).textContent).toContain('读取失败');
  expect(screen.queryByText(/private path/)).toBeNull();
});
