import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createEmptyVideoProject, type StudioAsset, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodeResults } from '../videoStudio/StudioNodeResults';
import { StudioNodeInspector } from '../videoStudio/canvas/StudioNodeInspector';
import { StudioNodeContent } from '../videoStudio/canvas/StudioNodePresentation';
import { downloadStudioBlob, readStudioAssetFile } from '../videoStudio/studioMediaFiles';
vi.mock('../videoStudio/studioMediaFiles', () => ({ downloadStudioBlob: vi.fn(), readStudioAssetFile: vi.fn() }));
const node: StudioNode = { id: 'script', capabilityId: 'script.write', capabilityVersion: '1', title: '剧本', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: '创作需求' }, status: 'succeeded', approval: 'required', outputAssetIds: ['result'] };
const asset: StudioAsset = { id: 'result', kind: 'text', name: '完整剧本', text: '真正生成的正文\n对白：你好', uri: 'studio-text://script-result', createdAt: '2026-11-16T00:00:00Z', provenance: { source: 'generated', parentAssetIds: [] } };
function project(output = asset) { const p = createEmptyVideoProject({ id: 'project', title: 'test', prompt: '', createdAt: asset.createdAt, initialRevisionId: 'r' }); p.graph.nodes = [node]; p.assetIndex[output.id] = output; return p; }
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
it('copies and downloads actual text without changing the source prompt', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined); Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<StudioNodeResults project={project()} node={node}/>);
  expect(screen.getByLabelText('文本生成结果')).toHaveTextContent('真正生成的正文');
  fireEvent.click(screen.getByRole('button', { name: '复制 完整剧本' })); await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('已复制文本'));
  expect(writeText).toHaveBeenCalledWith(asset.text);
  fireEvent.click(screen.getByRole('button', { name: '下载 完整剧本' }));
  await waitFor(() => expect(downloadStudioBlob).toHaveBeenCalledWith(expect.any(Blob), '完整剧本.txt'));
  expect(readStudioAssetFile).not.toHaveBeenCalled(); expect(node.params.prompt).toBe('创作需求');
});
it('shows the previous result as stale and warns when an asset record is missing', () => {
  render(<StudioNodeResults project={project()} node={{ ...node, status: 'stale', outputAssetIds: ['result', 'missing'] }}/>);
  expect(screen.getByRole('status')).toHaveTextContent('上次结果'); expect(screen.getByRole('alert')).toHaveTextContent('已缺失');
});
it('uses real media and metadata and reports a download failure', async () => {
  const video: StudioAsset = { ...asset, text: undefined, kind: 'video', name: '视频', uri: 'https://cdn.example/output.mp4', width: 1280, height: 720, durationSeconds: 5, mimeType: 'video/mp4' };
  vi.mocked(readStudioAssetFile).mockRejectedValueOnce(Error('链接已过期'));
  render(<StudioNodeResults project={project(video)} node={node}/>);
  expect(screen.getByLabelText('视频')).toHaveAttribute('controls'); expect(screen.getByText('1280 × 720')).toBeVisible();
  expect(screen.queryByRole('button', { name: '复制 视频' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '下载 视频' })); expect(await screen.findByRole('alert')).toHaveTextContent('链接已过期'); expect(downloadStudioBlob).not.toHaveBeenCalled();
});
it('aborts reading a media file when the result panel is closed', async () => {
  let signal: AbortSignal | undefined;
  vi.mocked(readStudioAssetFile).mockImplementation((_id, _asset, current) => { signal = current; return new Promise(() => {}); });
  const view = render(<StudioNodeResults project={project({ ...asset, text: undefined, kind: 'video', uri: 'https://cdn.example/a.mp4' })} node={node}/>);
  fireEvent.click(screen.getByRole('button', { name: '下载 完整剧本' })); expect(signal?.aborted).toBe(false);
  view.unmount(); expect(signal?.aborted).toBe(true); expect(downloadStudioBlob).not.toHaveBeenCalled();
});
it('mounts the independent results only on selection and supports keyboard navigation', () => {
  const props = { node, onClose: vi.fn(), onDelete: vi.fn(), deleteDisabled: false, children: <p>高级内容</p>, connections: <p>连线内容</p>, agent: <p>Agent 内容</p> };
  const view = render(<StudioNodeInspector {...props} results={<p>完整产物</p>}/>);
  expect(screen.queryByText('完整产物')).toBeNull(); fireEvent.click(screen.getByRole('button', { name: '查看结果' }));
  expect(screen.getByRole('tab', { name: '结果', selected: true })).toBeVisible(); expect(screen.getByText('完整产物')).toBeVisible();
  fireEvent.keyDown(screen.getByRole('tablist'), { key: 'Home' }); expect(screen.getByRole('tab', { name: '内容', selected: true })).toHaveFocus(); expect(screen.queryByText('完整产物')).toBeNull();
  view.rerender(<StudioNodeInspector {...props} tab="results"/>); expect(screen.getByRole('tab', { name: '内容', selected: true })).toBeVisible();
});
it('previews actual generated text without exposing an editor that rewrites the request', () => {
  render(<StudioNodeContent node={{ ...node, capabilityId: 'brief.input', status: 'stale' }} preview={asset} selected onPromptChange={vi.fn()}/>);
  expect(screen.getByText(/真正生成的正文/)).toBeVisible(); expect(screen.getByText('上次结果 · 待更新')).toBeVisible(); expect(screen.queryByLabelText('画布文本内容')).toBeNull();
});
