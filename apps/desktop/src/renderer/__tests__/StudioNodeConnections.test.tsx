import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioNode, type VideoProject } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodeConnections } from '../videoStudio/canvas/StudioNodeConnections';

afterEach(cleanup);
function seed(capabilityId = 'video.generate') {
  const project = createEmptyVideoProject({ id: 'io', title: '端口', prompt: '', createdAt: '2026-11-13T00:00:00Z', initialRevisionId: 'first' });
  const node: StudioNode = { id: 'node', title: '当前节点', capabilityId, capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: {}, status: 'draft', approval: 'required', outputAssetIds: [] };
  project.graph.nodes.push(node);
  return { project, node };
}
function addAsset(project: VideoProject, id: string, kind: 'image' | 'video' | 'text', name: string) {
  project.assetIndex[id] = { id, kind, name, uri: 'https://secret.invalid/private-file', text: 'private-asset-text', createdAt: project.createdAt, provenance: { source: 'upload', parentAssetIds: [] } };
}
function show(project: VideoProject, node: StudioNode, extra: Partial<React.ComponentProps<typeof StudioNodeConnections>> = {}) {
  const callbacks = { onSelect: vi.fn(), onDisconnect: vi.fn(), onContinue: vi.fn(), onShowResults: vi.fn() };
  render(<StudioNodeConnections project={project} node={node} disabled={false} {...callbacks} {...extra}/>);
  return callbacks;
}
it('shows declared input ports, requirement, types and safe direct binding records even without edges', () => {
  const { project, node } = seed('script.write');
  addAsset(project, 'brief-text', 'text', '创意说明');
  node.inputs = { brief: [{ kind: 'asset', assetId: 'brief-text' }, { kind: 'asset', assetId: 'missing-input' }, { kind: 'literal', value: { token: 'do-not-leak', prompt: 'private-prompt' } }] };
  show(project, node);
  const input = screen.getByRole('region', { name: '输入端口：需求' });
  expect(input).toHaveTextContent('文本');
  expect(input).toHaveTextContent('必需');
  expect(input).toHaveTextContent('0 条连线 · 3 项直接绑定');
  expect(input).toHaveTextContent('直接素材：创意说明 · 文本');
  expect(input).toHaveTextContent('素材记录缺失：missing-input');
  expect(input).toHaveTextContent('手填内容');
  expect(document.body.textContent).not.toMatch(/do-not-leak|private-prompt|private-asset-text|secret.invalid|token/);
  expect(document.querySelector('img, video, audio')).toBeNull();
});
it('keeps a short connection caveat visible and makes the complete input explanation available on demand',()=>{
 const {project,node}=seed();show(project,node);
 expect(screen.getByText('已连接不代表素材已生成。')).toBeVisible();
 const explanation=screen.getByText('连线传递上游输出，执行前会检查输入。已连接不代表素材已经生成。首帧、手填参数仍由内容页与原执行链路处理。');
 expect(explanation).not.toBeVisible();fireEvent.click(screen.getByText('输入说明'));expect(explanation).toBeVisible();
});
it('does not diagnose missing inputs for a manual draft without output', () => {
  const { project, node } = seed();
  node.params = { prompt: 'manual prompt', firstFrame: 'explicit frame' };
  show(project, node);
  const input = screen.getByRole('region', { name: '输入端口：图片' });
  expect(input).toHaveTextContent('可选');
  expect(input).toHaveTextContent('未连线 / 无直接绑定');
  expect(screen.getByText('暂无上游连接，可从左侧端口接入内容或素材。')).toBeVisible();
  expect(screen.getByText('暂无下游连接，可从节点的“接续”选择下一步。')).toBeVisible();
  expect(document.body.textContent).not.toMatch(/缺少输入|已就绪|文件可用|manual prompt|explicit frame/);
  expect(screen.getByRole('button', { name: '查看产物' })).toBeDisabled();
});
it('filters output records by declared kind and keeps missing and unclassified records visible', () => {
  const { project, node } = seed();
  addAsset(project, 'movie', 'video', '上一版视频');
  addAsset(project, 'picture', 'image', '额外图片');
  node.outputAssetIds = ['movie', 'picture', 'lost-output'];
  show(project, node);
  const output = screen.getByRole('region', { name: '输出端口：视频' });
  expect(output).toHaveTextContent('上一版视频 · 视频 · 素材记录');
  expect(output).not.toHaveTextContent('额外图片');
  const unclassified = screen.getByRole('region', { name: '未归类输出记录' });
  expect(unclassified).toHaveTextContent('额外图片 · 图片');
  expect(unclassified).toHaveTextContent('素材记录缺失：lost-output');
  expect(screen.getByText('当前状态：草稿 · 以下为上次输出记录')).toBeVisible();
});
it('retains legacy ports and unknown capability data, and opens or disconnects via callbacks', () => {
  const { project, node } = seed('legacy.unknown');
  const upstream: StudioNode = { ...node, id: 'up', title: '很长的上游节点名称', status: 'failed', outputAssetIds: ['old'] };
  const downstream: StudioNode = { ...node, id: 'down', title: '下游', status: 'queued' };
  project.graph.nodes.push(upstream, downstream);
  node.inputs = { oldBinding: [{ kind: 'literal', value: 'never-show' }] };
  node.outputAssetIds = ['missing'];
  project.graph.edges.push(
    { id: 'in', sourceNodeId: 'up', sourcePortId: 'oldSource', targetNodeId: 'node', targetPortId: 'oldInput' },
    { id: 'out', sourceNodeId: 'node', sourcePortId: 'oldOutput', targetNodeId: 'down', targetPortId: 'oldTarget' },
  );
  const callbacks = show(project, node);
  expect(screen.getByRole('region', { name: '输入端口：oldBinding' })).toHaveTextContent('手填内容');
  expect(screen.getByRole('region', { name: '输入端口：oldInput' })).toHaveTextContent('旧端口 · 类型未声明');
  expect(screen.getByRole('region', { name: '输出端口：oldOutput' })).toHaveTextContent('去向：下游');
  expect(screen.getByText('oldSource → oldInput · 失败')).toBeVisible();
  expect(screen.getByText('oldOutput → oldTarget · 排队中')).toBeVisible();
  expect(screen.getByText('上游保留上次输出记录')).toBeVisible();
  expect(screen.getByText('上游素材记录缺失：old')).toBeVisible();
  expect(screen.getByText('素材记录缺失：missing')).toBeVisible();
  expect(screen.queryByRole('button', { name: /接续输出/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '打开节点：很长的上游节点名称' }));
  expect(callbacks.onSelect).toHaveBeenCalledWith('up');
  fireEvent.click(screen.getByRole('button', { name: '断开连线 out' }));
  expect(callbacks.onDisconnect).toHaveBeenCalledWith('out');
  expect(project.graph.edges).toHaveLength(2);
});
it('continues and shows results only by callbacks without mutating project', () => {
  const { project, node } = seed();
  node.outputAssetIds = ['missing'];
  const before = JSON.stringify(project);
  const callbacks = show(project, node);
  fireEvent.click(screen.getByRole('button', { name: '接续输出：视频' }), { clientX: 123, clientY: 234 });
  expect(callbacks.onContinue).toHaveBeenCalledWith('video', { x: 123, y: 234 });
  fireEvent.click(screen.getByRole('button', { name: '查看产物' }));
  expect(callbacks.onShowResults).toHaveBeenCalledTimes(1);
  expect(callbacks.onShowResults).toHaveBeenCalledWith();
  expect(JSON.stringify(project)).toBe(before);
});
it('locks graph edits while keeping existing results and node navigation available', () => {
  const { project, node } = seed();
  project.graph.nodes.push({ ...node, id: 'down', title: '下游' });
  project.graph.edges.push({ id: 'locked', sourceNodeId: 'node', sourcePortId: 'video', targetNodeId: 'down', targetPortId: 'video' });
  node.outputAssetIds = ['missing'];
  const callbacks = show(project, node, { disabled: true });
  for (const name of ['断开连线 locked', '接续输出：视频']) {
    const button = screen.getByRole('button', { name });
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(callbacks.onDisconnect).not.toHaveBeenCalled();
  expect(callbacks.onContinue).not.toHaveBeenCalled();
  expect(callbacks.onShowResults).not.toHaveBeenCalled();
  expect(screen.getByRole('button',{name:'查看产物'})).not.toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'查看产物'}));expect(callbacks.onShowResults).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '打开节点：下游' }));
  expect(callbacks.onSelect).toHaveBeenCalledWith('down');
});
it('shows upstream port-matching record names without fetching media or overriding explicit-frame semantics',()=>{
 const {project,node}=seed();
 const source:StudioNode={...node,id:'source',title:'上游画面',capabilityId:'image.generate',status:'succeeded',outputAssetIds:['frame','unrelated']};
 source.outputAssetIds.push('lost-upstream');
 project.graph.nodes.push(source);addAsset(project,'frame','image','已登记画面');addAsset(project,'unrelated','video','其他类型产物');
 project.graph.edges.push({id:'source-image',sourceNodeId:'source',sourcePortId:'image',targetNodeId:node.id,targetPortId:'image'});
 node.params.firstFrameAssetId='';
 show(project,node);
 const link=screen.getByRole('button',{name:'打开节点：上游画面'});
 expect(link).toHaveTextContent('上游产物记录：已登记画面');expect(link).not.toHaveTextContent('其他类型产物');
 expect(link).toHaveTextContent('上游素材记录缺失：lost-upstream');
 expect(document.querySelector('img,video,audio')).toBeNull();expect(document.body.textContent).not.toContain('secret.invalid');
 expect(document.body.textContent).toContain('首帧、手填参数仍由内容页与原执行链路处理');expect(document.body.textContent).not.toContain('已就绪');
});

it('does not offer a hidden legacy timeline output for continuation', () => {
  const { project, node } = seed('timeline.compose');
  show(project, node);
  const downstream = screen.getByRole('region', { name: '下游节点' });
  expect(within(downstream).queryByRole('button', { name: '接续输出：剪辑' })).not.toBeInTheDocument();
});
