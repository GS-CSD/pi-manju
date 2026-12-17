import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StudioNodeAgentPanel } from '../videoStudio/canvas/StudioNodeAgentPanel';

afterEach(cleanup);

function openDetails(label: string) {
  const summary = screen.getByText(label);
  const details = summary.closest('details');
  expect(details).not.toHaveAttribute('open');
  fireEvent.click(summary);
  expect(details).toHaveAttribute('open');
}

describe('StudioNodeAgentPanel', () => {
  it('only invokes the injected callback for the clicked action, preserving accessible names', () => {
    const primary = vi.fn(), secondary = vi.fn(), more = vi.fn();
    render(<StudioNodeAgentPanel nodeId="fixture-script"
      primaryAction={{ label: '检查节点', ariaLabel: '检查输入与原任务', description: '准备检查请求', onClick: primary }}
      secondaryActions={[{ label: '规划工作流', onClick: secondary }]}
      moreAction={{ label: '调整配置', onClick: more }} />);
    const button = screen.getByRole('button', { name: '检查输入与原任务' });
    expect(button).toHaveTextContent('检查节点');
    expect(button).toHaveAccessibleDescription('准备检查请求');
    expect(screen.getByRole('heading', { name: '节点助手' })).toBeInTheDocument();
    expect(screen.getByText('当前画布 Agent')).toBeInTheDocument();
    expect(screen.getByText('先准备请求，发送后才调用模型。修改先审阅，生成另行批准。')).toBeVisible();
    expect(primary).not.toHaveBeenCalled();
    expect(secondary).not.toHaveBeenCalled();
    expect(more).not.toHaveBeenCalled();
    fireEvent.click(button);
    expect(primary).toHaveBeenCalledOnce();
    expect(secondary).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '规划工作流' }));
    expect(secondary).toHaveBeenCalledOnce();
    openDetails('更多操作与记录');
    expect(more).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '调整配置' }));
    expect(more).toHaveBeenCalledOnce();
  });

  it('keeps automatic execution as an optional scoped authorization entry, never executing on display',()=>{
    const analyze=vi.fn(),delegate=vi.fn();const view=render(<StudioNodeAgentPanel nodeId="selected" primaryAction={{label:'分析',onClick:analyze}}/>);
    expect(screen.queryByRole('button',{name:'交给 Agent 自动处理'})).toBeNull();
    view.rerender(<StudioNodeAgentPanel nodeId="selected" primaryAction={{label:'分析',onClick:analyze}} executionAction={{label:'交给 Agent 自动处理',description:'步骤、修复和检查由 Agent 决定；可能计费。',onClick:delegate}}/>);
    expect(delegate).not.toHaveBeenCalled();expect(screen.getByText(/分析仅准备请求；自动处理需单次授权/)).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:'分析'}));expect(delegate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'交给 Agent 自动处理'}));expect(delegate).toHaveBeenCalledOnce();
  });

  it('honors disabled on every action without invoking callbacks', () => {
    const onClick = vi.fn();
    render(<StudioNodeAgentPanel nodeId="fixture-script"
      primaryAction={{ label: '检查节点', onClick, disabled: true }}
      secondaryActions={[{ label: '规划工作流', onClick, disabled: true }]}
      moreAction={{ label: '调整配置', onClick, disabled: true }} executionAction={{label:'交给 Agent 自动处理',onClick,disabled:true}} />);
    openDetails('更多操作与记录');
    for (const button of screen.getAllByRole('button')) {
      expect(button).toBeDisabled();
      fireEvent.click(button);
    }
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps technical ID, trace and extra actions in a default-closed disclosure', () => {
    const onClick = vi.fn();
    render(<StudioNodeAgentPanel nodeId="fixture-script" primaryAction={{ label: '检查节点', onClick }}
      secondaryActions={['规划', '完善', '其他请求'].map(label => ({ label, onClick }))}
      moreAction={{ label: '调整配置', onClick }} trace={<p>真实执行记录</p>} />);
    expect(screen.getByText('fixture-script')).not.toBeVisible();
    expect(screen.getByText('真实执行记录')).not.toBeVisible();
    expect(screen.getByText('调整配置')).not.toBeVisible();
    expect(screen.getByText('其他请求')).not.toBeVisible();
    openDetails('更多操作与记录');
    expect(screen.getByText('fixture-script')).toBeVisible();
    expect(screen.getByText('真实执行记录')).toBeVisible();
    expect(screen.getByRole('button', { name: '其他请求' })).toBeVisible();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('keeps supplied progress separately collapsed and shows only supplied status', () => {
    const onClick = vi.fn();
    const view = render(<StudioNodeAgentPanel nodeId="fixture-script" primaryAction={{ label: '检查节点', onClick }} />);
    expect(screen.queryByText('规划进度')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    view.rerender(<StudioNodeAgentPanel nodeId="fixture-script" primaryAction={{ label: '检查节点', onClick }}
      progress={<p>已应用 2 批</p>} notice="请求已准备，请审阅后发送。" />);
    expect(screen.getByRole('status')).toHaveTextContent('请求已准备，请审阅后发送。');
    expect(screen.getByText('已应用 2 批')).not.toBeVisible();
    openDetails('规划进度');
    expect(screen.getByText('已应用 2 批')).toBeVisible();
    expect(screen.getByText('fixture-script')).not.toBeVisible();
    expect(onClick).not.toHaveBeenCalled();
  });
});
