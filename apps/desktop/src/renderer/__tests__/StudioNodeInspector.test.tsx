import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { StudioNodeInspector } from '../videoStudio/canvas/StudioNodeInspector';

afterEach(cleanup);
const node: StudioNode = { id: 'script', title: '需要完整保留的剧本名称', capabilityId: 'script.write', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: {}, status: 'draft', approval: 'required', outputAssetIds: [] };
function props() {
  return { node, children: <p>高级参数内容</p>, connections: <p>连线内容</p>, agent: <p>助手内容</p>, results: <p>结果内容</p>,
    controls: <p>常用参数</p>, references: <p>参考素材</p>, prompt: <textarea aria-label="测试正文" defaultValue="原始内容" />,
    model: <button type="button">选择模型</button>, execution: <button type="button">批准执行</button>,
    onClose: vi.fn(), onDelete: vi.fn(), onExpandedChange:vi.fn(), deleteDisabled: false };
}

it('uses visible short navigation labels with the original accessible names and keyboard selection', () => {
  const onTabChange = vi.fn();
  render(<StudioNodeInspector {...props()} onTabChange={onTabChange} />);
  expect(screen.getByRole('navigation', { name: '节点创作功能' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Agent' })).toHaveTextContent('助手');
  for (const name of ['内容', '连线', '结果']) expect(screen.getByRole('tab', { name })).toHaveTextContent(name);
  const tablist = screen.getByRole('tablist');
  fireEvent.keyDown(tablist, { key: 'ArrowDown' });
  expect(screen.getByRole('tab', { name: '连线', selected: true })).toHaveFocus();
  expect(screen.getByText('连线内容')).toBeVisible();
  fireEvent.keyDown(tablist, { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: 'Agent', selected: true })).toHaveFocus();
  expect(screen.getByText('助手内容')).toBeVisible();
  fireEvent.keyDown(tablist, { key: 'End' });
  expect(screen.getByRole('tab', { name: '结果', selected: true })).toHaveFocus();
  expect(screen.getByText('结果内容')).toBeVisible();
  fireEvent.keyDown(tablist, { key: 'Home' });
  expect(screen.getByRole('tab', { name: '内容', selected: true })).toHaveFocus();
  expect(screen.getByLabelText('测试正文')).toHaveValue('原始内容');
  expect(onTabChange.mock.calls.map(([tab]) => tab)).toEqual(['connections', 'agent', 'results', 'content']);
});

it('preserves every content slot and header action, including delete locking', () => {
  const supplied = props();
  const view = render(<StudioNodeInspector {...supplied} deleteDisabled error="真实错误" />);
  expect(screen.getByTitle(node.title)).toHaveTextContent(node.title);
  for (const text of ['常用参数', '参考素材', '选择模型', '批准执行']) expect(screen.getByText(text)).toBeVisible();
  expect(screen.getByRole('alert')).toHaveTextContent('真实错误');
  const settings = screen.getByRole('button', { name: '更多节点参数' });
  expect(settings).toHaveAttribute('aria-expanded', 'false');
  fireEvent.click(settings);
  expect(settings).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('高级参数内容').closest('details')).toHaveAttribute('open');
  fireEvent.click(screen.getByRole('button', { name: '展开创作面板' }));
  expect(screen.getByRole('complementary')).toHaveClass('is-expanded');
  fireEvent.click(screen.getByRole('button', { name: '收起创作面板' }));
  expect(screen.getByRole('complementary')).not.toHaveClass('is-expanded');
  expect(supplied.onExpandedChange.mock.calls.map(([value])=>value)).toEqual([true,false]);
  const remove = screen.getByRole('button', { name: '删除节点（Delete / Backspace）' });
  expect(remove).toBeDisabled(); fireEvent.click(remove); expect(supplied.onDelete).not.toHaveBeenCalled();
  view.rerender(<StudioNodeInspector {...supplied} />);
  fireEvent.click(screen.getByRole('button', { name: '删除节点（Delete / Backspace）' }));
  expect(supplied.onDelete).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '关闭节点详情' }));
  expect(supplied.onClose).toHaveBeenCalledOnce();
});

it('keeps controlled tabs and routes reference/results shortcuts without losing content', () => {
  const supplied = props(), onTabChange = vi.fn();
  const view = render(<StudioNodeInspector {...supplied} tab="content" onTabChange={onTabChange} />);
  fireEvent.click(screen.getByRole('button', { name: '画布参考' }));
  expect(onTabChange).toHaveBeenLastCalledWith('connections');
  expect(screen.getByRole('tab', { name: '内容' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('button', { name: '查看结果' }));
  expect(onTabChange).toHaveBeenLastCalledWith('results');
  view.rerender(<StudioNodeInspector {...supplied} tab="results" onTabChange={onTabChange} />);
  expect(screen.getByText('结果内容')).toBeVisible();
  view.rerender(<StudioNodeInspector {...supplied} results={undefined} tab="results" />);
  expect(screen.getByRole('tab', { name: '内容', selected: true })).toBeInTheDocument();
  expect(screen.queryByRole('tab', { name: '结果' })).not.toBeInTheDocument();
});

it('opens parameters in place and returns to the same draft via Escape or tab navigation',()=>{
  const supplied=props();
  render(<StudioNodeInspector {...supplied}/>);
  const draft=screen.getByLabelText('测试正文');
  fireEvent.change(draft,{target:{value:'未提交的剧本'}});
  const settings=screen.getByRole('button',{name:'更多节点参数'});
  fireEvent.click(settings);
  expect(screen.getByText('高级参数内容')).toBeVisible();
  expect(draft).not.toBeVisible();
  fireEvent.keyDown(screen.getByRole('button',{name:'返回内容'}),{key:'Escape'});
  expect(settings).toHaveFocus();
  expect(draft).toBeVisible();
  expect(draft).toHaveValue('未提交的剧本');
  expect(supplied.onClose).not.toHaveBeenCalled();
  fireEvent.click(settings);
  fireEvent.click(screen.getByRole('tab',{name:'连线'}));
  fireEvent.click(screen.getByRole('tab',{name:'内容'}));
  expect(screen.getByRole('button',{name:'更多节点参数'})).toHaveAttribute('aria-expanded','false');
  expect(draft).toHaveValue('未提交的剧本');
});
