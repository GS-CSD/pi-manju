import '@testing-library/jest-dom/vitest';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { WorkflowPerformance } from '@jarvis/runtime/videoStudio/browser';
import { StudioWorkflowStatus } from '../videoStudio/production/StudioWorkflowStatus';

const sample: WorkflowPerformance = {
  projectId: 'p', now: 1000, startedAt: 0, truncated: true, success: 3, failed: 1, cancelled: 1,
  attempts: 7, retries: 2, rateLimited: 1, perMinute: 1, connections: ['a', 'b'],
  queueMs: { n: 2, p50: 0, p95: 120 }, executionMs: { n: 0 },
  issues: [{ nodeId: 'old', reason: 'sk-private /home/private prompt', at: 900, connectionId: 'a' }],
  live: {
    now: 1000, paused: false,
    slots: { submitting: 1, maxSubmitting: 1, remote: 0, maxRemote: 3, polling: 0, maxPolling: 2 },
    nodes: [{ nodeId: 'n', phase: 'waiting', priority: 0, critical: false, reason: '等待上游 /home/private' }],
    connections: [{ connectionId: 'a', busy: 1, limit: 1, perMinute: 10, adaptive: false, state: 'open', cooldownUntil: 4000 }]
  }
};
function panel(getWorkflowPerformance = vi.fn().mockResolvedValue(sample), locate = vi.fn(), projectId = 'p') {
  return <StudioWorkflowStatus busy={false} connection="polling" canStop={false} onStop={vi.fn()} onClose={vi.fn()}
    performance={{ bridge: { getWorkflowPerformance }, projectId, nodes: [{ id: 'n' }], locate }} />;
}
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('opens without a run, summarizes capacity and samples, and locates without echoing raw reasons', async () => {
  const locate = vi.fn();
  render(panel(undefined, locate));
  click('性能');
  await screen.findByText('终态任务 5');
  const region = screen.getByRole('region', { name: '工作流性能' });
  for (const text of ['每分钟终态量 1.00', '提交尝试 7', '重试 2', '429 限流 1', '样本 2 · P50 0 ms · P95 120 ms',
    '样本 0 · 无样本', '等待依赖 1', '提交 1/1', '冷却剩余 3 秒', '等待上游依赖', '记录已截断']) expect(region).toHaveTextContent(text);
  expect(region).not.toHaveTextContent(/private|prompt/);
  click('定位节点 1');
  expect(locate).toHaveBeenCalledWith('n');
  expect(region).not.toBeInTheDocument();
});

it('keeps repeated historical issues separate from current blockers and explains rate and samples', async () => {
  const read = vi.fn().mockResolvedValue({
    ...sample,
    live: { ...sample.live, connections: [{ ...sample.live.connections[0], perMinute: 0 }] },
    issues: ['timeout', '429'].map((reason, at) => ({ nodeId: 'n', connectionId: 'a', reason, at }))
  });
  render(panel(read));
  click('性能');
  const history = await screen.findByRole('list', { name: '窗口内历史异常' });
  expect(history).toHaveTextContent('执行超时');
  expect(history).toHaveTextContent('429 / 限流');
  expect(history).not.toHaveTextContent('等待上游依赖');
  expect(screen.getByRole('list', { name: '当前阻塞原因' })).toHaveTextContent('等待上游依赖');
  history.focus();
  expect(history).toHaveFocus();
  expect(screen.getByLabelText('提交槽占用')).toHaveAttribute('value', '1');
  expect(screen.getByLabelText('瓶颈与冷却')).toHaveTextContent('速率 不限');
  fireEvent.click(screen.getByText(/统计口径/));
  expect(screen.getByText(/含安全重提，不含原任务查询/)).toBeVisible();
  expect(screen.getByText(/依赖就绪到派发/)).toHaveTextContent('首次派发到终态');
});

it('scopes filters to the project and drops late responses', async () => {
  const read = vi.fn().mockResolvedValue(sample);
  const view = render(panel(read));
  expect(read).not.toHaveBeenCalled();
  click('性能');
  await screen.findByText('终态任务 5');
  expect(read).toHaveBeenCalledWith({ projectId: 'p', minutes: 5 });
  expect(screen.getAllByRole('option').slice(0, 4).map(o => o.textContent)).toEqual(['1 分钟', '5 分钟', '15 分钟', '60 分钟']);
  fireEvent.change(screen.getByLabelText('时间窗口'), { target: { value: '15' } });
  await screen.findByText('终态任务 5');
  let resolve!: (result: WorkflowPerformance) => void;
  read.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  fireEvent.change(screen.getByLabelText('连接筛选'), { target: { value: 'b' } });
  expect(read).toHaveBeenLastCalledWith({ projectId: 'p', minutes: 15, connectionId: 'b' });
  view.rerender(panel(read, undefined, 'other'));
  await screen.findByRole('alert');
  expect(read).toHaveBeenLastCalledWith({ projectId: 'other', minutes: 5 });
  await act(async () => resolve(sample));
  expect(screen.queryByText('终态任务 5')).toBeNull();
});

it('switches the project filter without targeting same-ID nodes on the open canvas', async () => {
  const read = vi.fn(async ({ projectId }) => ({ ...sample, projectId, success: projectId === 'other' ? 6 : 3 }));
  const locate = vi.fn();
  render(<StudioWorkflowStatus busy={false} connection="live" canStop={false} onStop={vi.fn()} onClose={vi.fn()}
    performance={{ bridge: { getWorkflowPerformance: read }, projectId: 'p', nodes: [{ id: 'n' }], locate,
      projects: [{ id: 'other', title: '另一个项目', nodes: [{ id: 'n' }] }] }} />);
  click('性能');
  await screen.findByText('终态任务 5');
  fireEvent.change(screen.getByLabelText('连接筛选'), { target: { value: 'a' } });
  await screen.findByText('终态任务 5');
  fireEvent.change(screen.getByLabelText('项目筛选'), { target: { value: 'other' } });
  await screen.findByText('终态任务 8');
  expect(read).toHaveBeenLastCalledWith({ projectId: 'other', minutes: 5 });
  expect(screen.queryByRole('button', { name: '定位节点 1' })).toBeNull();
  fireEvent.change(screen.getByLabelText('项目筛选'), { target: { value: 'p' } });
  await screen.findByText('终态任务 5');
  click('定位节点 1');
  expect(locate).toHaveBeenCalledWith('n');
});

it('refreshes only while expanded and releases the timer on Escape', async () => {
  vi.useFakeTimers();
  const read = vi.fn().mockResolvedValue(sample);
  render(panel(read));
  await act(async () => { click('性能'); });
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(read).toHaveBeenCalledTimes(2);
  fireEvent.keyDown(screen.getByLabelText('时间窗口'), { key: 'Escape' });
  await act(async () => { await vi.advanceTimersByTimeAsync(15000); });
  expect(read).toHaveBeenCalledTimes(2);
});

it('distinguishes aggregate occupancy and shared cooldown from local task samples', async () => {
  const read = vi.fn().mockResolvedValue({ ...sample, shared: [
    { connectionId: 'relay', querying: 1, queryLimit: 1, waiting: 3, perMinute: 60, retryAt: 4000, nextAt: 1500 }
  ] });
  render(panel(read));
  click('性能');
  const shared = await screen.findByRole('list', { name: '共享连接' });
  for (const text of ['查询 1/1', '等待查询 3', 'HTTP 429 · 冷却 3 秒', '提交限速 · 1 秒后补充额度']) expect(shared).toHaveTextContent(text);
  fireEvent.change(screen.getByLabelText('连接筛选'), { target: { value: 'relay' } });
  await screen.findByRole('list', { name: '共享连接' });
  expect(read).toHaveBeenLastCalledWith({ projectId: 'p', minutes: 5, connectionId: 'relay' });
});
