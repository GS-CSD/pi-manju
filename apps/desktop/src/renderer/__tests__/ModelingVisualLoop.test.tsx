import React, { useEffect, useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { VideoStudio } from '../videoStudio/VideoStudio';

const reviewErrors = vi.hoisted(() => [] as string[]);
const captureControl = vi.hoisted(() => ({ oldPlan: false }));
vi.mock('@xyflow/react', () => ({
  Background: () => null, BackgroundVariant: { Dots: 'dots' }, Handle: () => null,
  MarkerType: { ArrowClosed: 'arrowclosed' }, MiniMap: () => null, Position: { Left: 'left', Right: 'right' },
  ReactFlow: ({ nodes, onNodeClick, children }: any) => <div>{nodes.map((node: any) => <button key={node.id} onClick={event => onNodeClick(event, node)}>{node.data.title}</button>)}{children}</div>
}));
// The WebGL boundary supplies a different image after each applied scene plan.
// Keep the real Studio request, patch validation, revision updates and loop state.
vi.mock('../videoStudio/modeling/ScenePlanEditor', () => ({ ScenePlanEditor: (props: any) => {
  const seen = useRef(0);
  const capture = () => `data:image/png;base64,${btoa(JSON.stringify(props.node.params.modelingPlan))}`;
  useEffect(() => {
    if (props.reviewTrigger && seen.current !== props.reviewTrigger) {
      seen.current = props.reviewTrigger;
      void props.onMultiModalReview(capture(), { capture: { camera: { position: [0, -10, 4], target: [0, 0, 0], fov: 40 }, endpoint: 'start', timeSeconds: 0, planKey: captureControl.oldPlan ? 'old-scene' : sceneReviewPlanKey(props.node.params.modelingPlan) } }).catch((error: Error) => reviewErrors.push(error.message));
    }
  }, [props.reviewTrigger]);
  return <div>{props.reviewHistory}<button onClick={() => void props.onMultiModalReview(capture(), { continuous: true, capture: { camera: { position: [0, -10, 4], target: [0, 0, 0], fov: 40 }, endpoint: 'start', timeSeconds: 0, planKey: captureControl.oldPlan ? 'old-scene' : sceneReviewPlanKey(props.node.params.modelingPlan) } }).catch((error: Error) => reviewErrors.push(error.message))}>连续截图优化</button><button onClick={props.onStopReview}>停止优化</button></div>;
} }));
afterEach(() => { cleanup(); captureControl.oldPlan = false; reviewErrors.length = 0; localStorage.clear(); vi.restoreAllMocks(); });
function setup(ask = vi.fn()) {
  const project = createEmptyVideoProject({ id: 'visual', title: 'Visual', prompt: '保留主体，优化空间比例', initialRevisionId: 'r1', createdAt: '2026-11-24T00:00:00Z' });
  project.graph.nodes = [{ id: 'scene', title: '测试场景', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: { version: 1, objects: [{ name: 'Subject', shape: 'cube', scale: [1, 1, 1] }] } }, status: 'draft', approval: 'required', outputAssetIds: [] }];
  localStorage.setItem('jarvis.videoStudio.project.v1', JSON.stringify(project));
  const model = { provider: 'deepseek', id: 'deepseek-v4-pro', name: 'DeepSeek', engine: 'dsh' };
  const bridge = { listSceneReviewEvidence: vi.fn().mockResolvedValue([]), listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), askPiStudioAgent: ask, cancelPiStudioAgent: vi.fn().mockResolvedValue(undefined), getPiStudioAgentStatus: vi.fn().mockResolvedValue({ available: true, configured: true, model, models: [model], message: 'ready' }) } as unknown as VideoStudioBridge;
  render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
  fireEvent.click(screen.getByRole('button', { name: '测试场景' }));
  return { bridge, project, stored: () => JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!) };
}
function correction(input: any, size: number) {
  const params = structuredClone(input.project.graph.nodes[0].params);
  params.modelingPlan.objects[0].scale = [size, 1, 1];
  return { configured: true, text: JSON.stringify({ baseRevision: input.project.headRevision, summary: `修正比例 ${size}`, affectedNodeIds: ['scene'], missingInputs: [], operations: [{ type: 'setBrief', sourceRequest: input.request, brief: { objective: '优化空间比例', audience: '用户', constraints: [], acceptanceCriteria: [], characterCards: [], sceneCards: [], ...input.project.brief } }, { type: 'setNodeParams', nodeId: 'scene', params }] }) };
}
it('rejects an old viewport capture before calling the model', async () => {
  const ask = vi.fn(); setup(ask);
  await screen.findByText('DSH Agent');
  captureControl.oldPlan = true;
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  await waitFor(() => expect(reviewErrors[0]).toContain('旧场景'));
  expect(ask).not.toHaveBeenCalled();
});
it('automatically requests fresh DSH screenshots across successive corrections until review completes', async () => {
  const ask = vi.fn(async (input: any) => ask.mock.calls.length < 3 ? correction(input, ask.mock.calls.length + 1) : { configured: true, text: JSON.stringify({ kind: 'clarification', message: '当前截图检查通过' }) });
  const { stored } = setup(ask);
  await screen.findByText('DSH Agent');
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  await waitFor(() => { expect(reviewErrors).toEqual([]); expect(ask).toHaveBeenCalledTimes(3); });
  const inputs = ask.mock.calls.map(([input]) => input);
  expect(new Set(inputs.map(i => i.imageDataUrls[0])).size).toBe(3);
  expect(new Set(inputs.map(i => i.project.headRevision)).size).toBe(3);
  expect(inputs.every(i => i.model.provider === 'deepseek')).toBe(true);
  expect(inputs.every(i => i.reviewCapture?.timeSeconds === 0 && i.reviewCapture?.endpoint === 'start')).toBe(true);
  expect(inputs[0].request).toContain('不是 Blender 渲染');
  expect(inputs[2].request).toContain('修正比例 2');
  await waitFor(() => expect(stored().graph.nodes[0].params.modelingPlan.objects[0].scale[0]).toBe(3));
  expect(screen.queryByRole('button', { name: '应用方案' })).toBeNull();
});

it('rejects a reply when the goal changes during review even if revision is unchanged', async () => {
  const ask = vi.fn(async (input: any) => {
    const reply = correction(input, 2);
    input.project.brief.prompt = 'Changed goal without revision bump';
    return reply;
  });
  const { stored } = setup(ask);
  await screen.findByText('DSH Agent');
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  await waitFor(() => expect(reviewErrors[0]).toContain('旧截图'));
  expect(ask).toHaveBeenCalledOnce();
  expect(stored().graph.nodes[0].params.modelingPlan.objects[0].scale[0]).toBe(1);
});
it('cancels an in-flight review and ignores its late correction', async () => {
  let finish!: (value: unknown) => void;
  const ask = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const { bridge, stored, project } = setup(ask);
  await screen.findByText('DSH Agent');
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  await waitFor(() => expect(ask).toHaveBeenCalledOnce());
  const input = vi.mocked(bridge.askPiStudioAgent!).mock.calls[0][0];
  fireEvent.click(screen.getByRole('button', { name: '停止优化' }));
  expect(bridge.cancelPiStudioAgent).toHaveBeenCalledWith(input.requestId);
  await act(async () => {});
  const beforeSettled = vi.mocked(bridge.listSceneReviewEvidence!).mock.calls.length;
  await act(async () => { finish(correction(input, 2)); });
  await waitFor(() => expect(vi.mocked(bridge.listSceneReviewEvidence!).mock.calls.length).toBeGreaterThan(beforeSettled));
  await waitFor(() => expect(stored().headRevision).toBe(project.headRevision));
  expect(ask).toHaveBeenCalledOnce();
});
it.each(['unchanged', 'other-node', 'other-params', 'empty'])('stops invalid %s corrections without applying or retrying them', async mode => {
  const ask = vi.fn(async (input: any) => {
    const response = correction(input, mode === 'unchanged' ? 1 : 2);
    const patch = JSON.parse(response.text);
    if (mode === 'other-node') patch.operations.push({ type: 'removeNode', nodeId: 'scene' });
    if (mode === 'other-params') patch.operations[1].params.externalCommand = 'not-allowed';
    if (mode === 'empty') patch.operations[1].params.modelingPlan.objects = [];
    return { ...response, text: JSON.stringify(patch) };
  });
  const { stored, project } = setup(ask);
  await screen.findByText('DSH Agent');
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  await waitFor(() => expect(reviewErrors).toHaveLength(1));
  expect(ask).toHaveBeenCalledOnce(); expect(stored().headRevision).toBe(project.headRevision);
});
it('closing the modeling page cancels the review and does not apply a late response', async () => {
  let finish!: (value: unknown) => void;
  const ask = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const { bridge, project, stored } = setup(ask);
  await screen.findByText('DSH Agent');
  fireEvent.click(screen.getByRole('button', { name: '连续截图优化' }));
  const input = vi.mocked(bridge.askPiStudioAgent!).mock.calls[0][0];
  fireEvent.click(screen.getByRole('button', { name: '关闭建模页面' }));
  await waitFor(() => expect(bridge.cancelPiStudioAgent).toHaveBeenCalledWith(input.requestId));
  await act(async () => { finish(correction(input, 2)); });
  await waitFor(() => expect(stored().headRevision).toBe(project.headRevision));
});
