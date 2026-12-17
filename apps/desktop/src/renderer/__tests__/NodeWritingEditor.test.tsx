import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodePromptEditor } from '../videoStudio/canvas/StudioNodePresentation';
const node = (capabilityId = 'script.write', prompt = '保留原剧本'): StudioNode => ({ id: 'script', capabilityId, capabilityVersion: '1', title: '剧本', position: { x: 0, y: 0 }, inputs: {}, params: { prompt }, status: 'draft', approval: 'required', outputAssetIds: [] });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
it('appends a writing structure without replacing the original or invoking a model', () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node()} onChange={onChange}/>);
  fireEvent.click(screen.getByRole('button', { name: '追加场次结构' }));
  expect(onChange).toHaveBeenLastCalledWith(expect.stringMatching(/^保留原剧本\n\n场次/));
  expect(screen.getByLabelText('节点内容')).toHaveValue(onChange.mock.calls[0][0]);
});
it('imports UTF-8 text through the file input and appends to existing content', async () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node()} onChange={onChange}/>);
  fireEvent.change(screen.getByLabelText('导入节点文本'), { target: { files: [new File(['新场景\n对白'], 'script.txt', { type: 'text/plain' })] } });
  await waitFor(() => expect(onChange).toHaveBeenCalledWith('保留原剧本\n\n新场景\n对白'));
});
it('rejects invalid or empty files while retaining the original draft', async () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node()} onChange={onChange}/>);
  fireEvent.change(screen.getByLabelText('导入节点文本'), { target: { files: [new File(['binary'], 'script.pdf')] } });
  expect(await screen.findByRole('alert')).toHaveTextContent('TXT');
  expect(onChange).not.toHaveBeenCalled(); expect(screen.getByLabelText('节点内容')).toHaveValue('保留原剧本');
});
it('does not apply an asynchronous import over content updated elsewhere', async () => {
  const readers: FileReader[] = [];
  vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) { readers.push(this); });
  const onChange = vi.fn(), view = render(<StudioNodePromptEditor node={node()} onChange={onChange}/>);
  fireEvent.change(screen.getByLabelText('导入节点文本'), { target: { files: [new File(['new'], 'script.txt')] } });
  view.rerender(<StudioNodePromptEditor node={node('script.write', '其他地方修改的剧本')} onChange={onChange}/>);
  Object.defineProperty(readers[0], 'result', { value: '导入的文字' }); readers[0].onload?.({} as ProgressEvent<FileReader>);
  expect(await screen.findByRole('alert')).toHaveTextContent('内容已变化');
  expect(onChange).not.toHaveBeenCalled(); expect(screen.getByLabelText('节点内容')).toHaveValue('其他地方修改的剧本');
});
it('disables templates, imports and writing during execution', () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node()} disabled onChange={onChange}/>);
  expect(screen.getByLabelText('节点内容')).toBeDisabled(); expect(screen.getByLabelText('导入节点文本')).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '追加场次结构' })); expect(onChange).not.toHaveBeenCalled();
});
it('adds music vocabulary to the real prompt and avoids duplicate vocabulary', () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node('audio.music', '')} onChange={onChange}/>);
  fireEvent.click(screen.getByRole('button', { name: '钢琴' }));
  expect(onChange).toHaveBeenCalledWith('钢琴'); expect(screen.getByRole('button', { name: '钢琴' })).toBeDisabled();
});
it('reorders and duplicates shots with the existing newline prompt format', () => {
  const onChange = vi.fn(); render(<StudioNodePromptEditor node={node('storyboard.plan', '远景\n近景')} onChange={onChange}/>);
  expect(screen.getByRole('button', { name: '上移镜头 1' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: '下移镜头 1' })); expect(onChange).toHaveBeenLastCalledWith('近景\n远景');
  fireEvent.click(screen.getByRole('button', { name: '复制镜头 2' })); expect(onChange).toHaveBeenLastCalledWith('近景\n远景\n远景');
  fireEvent.click(screen.getByRole('button', { name: '删除镜头 1' })); expect(onChange).toHaveBeenLastCalledWith('远景\n远景');
});
