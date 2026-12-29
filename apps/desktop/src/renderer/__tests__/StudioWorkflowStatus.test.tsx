import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createEmptyVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { StudioWorkflowStatus } from "../videoStudio/production/StudioWorkflowStatus";
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('工作流队列', () => {
  const props = { busy: true, canStop: true, connection: 'live' as const, onClose: vi.fn(), onStop: vi.fn() };
  const version = { runId: 'run', sequence: 7, projectId: 'p', baseRevision: 'r' };
  function queued(): CanvasWorkflowRun {
    const run = fixture();
    run.plan.executeNodeIds.push('c');
    run.sequence = 7;
    run.queue = {
      paused: false, now: 1000,
      slots: { submitting: 0, remote: 1, polling: 0, maxSubmitting: 2, maxRemote: 3, maxPolling: 4 },
      nodes: [
        { nodeId: 'a', phase: 'remote', priority: 1, critical: false },
        { nodeId: 'b', phase: 'unresolved', priority: 0, critical: false },
        { nodeId: 'c', phase: 'ready', priority: 0, critical: true, reason: '等待连接空位' }
      ],
      connections: [{ connectionId: '平台甲', perMinute: 20, adaptive: false, state: 'open', limit: 2, busy: 1, cooldownUntil: 5000 }]
    };
    return run;
  }
  function open() { fireEvent.click(screen.getByRole('button', { name: /查看队列/ })); }
  it('无流程显示说明，Escape 收起并还原焦点', () => {
    render(<StudioWorkflowStatus {...props} busy={false} />);
    open();
    fireEvent.keyDown(screen.getByText(/当前没有工作流/), { key: 'Escape' });
    expect(screen.getByRole('button', { name: '查看队列' })).toHaveFocus();
    expect(screen.queryByText(/恢复流程状态/)).toBeNull();
  });
  it('显示真实槽位和倒计时，缺失 ETA 和宿主能力时不虚构', () => {
    vi.useFakeTimers();
    render(<StudioWorkflowStatus {...props} run={queued()} />);
    open();
    const queue = screen.getByLabelText('工作流队列');
    expect(queue).toHaveTextContent('远端 1/3');
    expect(queue).toHaveTextContent('关键链');
    expect(queue).toHaveTextContent('等待连接空位');
    expect(queue).not.toHaveTextContent('预计剩余');
    expect(queue).toHaveTextContent('冷却剩余 4 秒');
    act(() => { vi.advanceTimersByTime(2000); });
    expect(queue).toHaveTextContent('冷却剩余 2 秒');
    expect(screen.getByLabelText('平台甲 每分钟速率')).toBeDisabled();
  });
  it('只调整未派发任务，暂停恢复和核对使用最新版本', async () => {
    const run = queued();
    const onControl = vi.fn(async () => {});
    const panel = () => <StudioWorkflowStatus {...props} run={run} onControl={onControl} />;
    const view = render(panel());
    open();
    expect(screen.getAllByRole('combobox')).toHaveLength(1);
    expect(screen.getAllByRole('option')).toHaveLength(11);
    await act(async () => { fireEvent.change(screen.getByLabelText('c 优先级'), { target: { value: '-5' } }); });
    expect(onControl).toHaveBeenCalledWith({ ...version, type: 'priority', nodeId: 'c', priority: -5 });
    await act(async () => { fireEvent.click(screen.getByText('暂停派发')); });
    expect(onControl).toHaveBeenCalledWith({ ...version, type: 'pause' });
    run.sequence = 8;
    run.queue!.paused = true;
    run.queue!.etaMs = 12000;
    view.rerender(panel());
    expect(screen.getByText('预计剩余 12 秒')).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByText('恢复派发')); });
    expect(onControl).toHaveBeenCalledWith({ ...version, sequence: 8, type: 'resume' });
    await act(async () => { fireEvent.click(screen.getByText(/核对未决（只读）/)); });
    expect(onControl).toHaveBeenCalledWith({ ...version, sequence: 8, type: 'reconcile' });
    run.baseRevision = 'other';
    view.rerender(panel());
    expect(screen.queryByLabelText('工作流队列')).toBeNull();
  });
  it('速率限定整数 0–600，连同自适应设置一起提交', async () => {
    const onControl = vi.fn(async () => {});
    render(<StudioWorkflowStatus {...props} run={queued()} onControl={onControl} />);
    open();
    const rate = screen.getByLabelText('平台甲 每分钟速率');
    const apply = screen.getByLabelText('应用 平台甲 连接策略');
    for (const value of ['', '-1', '601', '0.5']) {
      fireEvent.change(rate, { target: { value } });
      expect(apply).toBeDisabled();
    }
    fireEvent.click(screen.getByLabelText('平台甲 自适应'));
    for (const perMinute of [0, 600]) {
      fireEvent.change(rate, { target: { value: String(perMinute) } });
      await act(async () => { fireEvent.click(apply); });
      expect(onControl).toHaveBeenLastCalledWith({ ...version, type: 'policy', connectionId: '平台甲', adaptive: true, perMinute });
    }
  });
});
function fixture(): CanvasWorkflowRun {
  const project = createEmptyVideoProject({ id: "p", title: "Parallel", prompt: "test", createdAt: "2026-09-09T00:00:00.000Z", initialRevisionId: "r" });
  project.graph.nodes = ["a", "b"].map(id => ({ id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, params: {}, inputs: {}, outputAssetIds: [], status: "running", approval: "approved" }));
  return { id: "run", projectId: "p", baseRevision: "r", status: "running", project, plan: { executeNodeIds: ["a", "b"], reusedNodeIds: [], blockers: [] },
    completedNodeIds: [], activeNodeId: "a", activeNodeIds: ["a", "b"], scheduling: { maxActiveNodes: 4, maxPerWorkflow: 2, maxPerConnection: 1 },
    jobs: { a: { id: "ja", status: "running", progress: .25 } as VideoStudioJob, b: { id: "jb", status: "queued", progress: .6 } as VideoStudioJob } };
}
it("renders independent progress and server-reported limits, without inventing aggregate progress", () => {
  const onStop = vi.fn(); render(<StudioWorkflowStatus run={fixture()} busy connection="live" canStop onStop={onStop} onClose={vi.fn()} />);
  expect(screen.getByRole("progressbar", { name: "Agent a 进度" })).toHaveAttribute("value", "0.25");
  expect(screen.getByRole("progressbar", { name: "Agent b 进度" })).toHaveAttribute("value", "0.6");
  expect(screen.getByLabelText("Agent 流程状态")).toHaveTextContent("本流程 2 · 每连接 1 · 服务共 4");
  fireEvent.click(screen.getByRole("button", { name: "停止后续调度" })); expect(onStop).toHaveBeenCalledOnce();
});
it("supports legacy singular activity without claiming the new scheduler is active", () => {
  const run = fixture(); delete run.activeNodeIds; delete run.scheduling;
  render(<StudioWorkflowStatus run={run} busy connection="polling" canStop onStop={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByRole("progressbar", { name: "当前 Agent 进度" })).toBeInTheDocument();
  expect(screen.queryByText(/并发上限/)).not.toBeInTheDocument();
});
it("distinguishes ready nodes waiting for capacity from nodes waiting for upstream outputs", () => {
  const run = fixture(); run.plan.executeNodeIds.push("c", "d");
  run.project.graph.edges = [{ id: "a-d", sourceNodeId: "a", sourcePortId: "image", targetNodeId: "d", targetPortId: "reference" }];
  render(<StudioWorkflowStatus run={run} busy connection="live" canStop onStop={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getByText("就绪等待 1 · 依赖等待 1")).toBeInTheDocument();
  expect(screen.queryByRole('list',{name:'等待队列'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:/查看队列/}));
  expect(screen.getByText('等待上游 a')).toBeVisible();
  expect(screen.getByText('本流程并发已满')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:/收起队列/}));
  expect(screen.queryByRole('list',{name:'等待队列'})).toBeNull();
});
it("shows unresolved siblings after stopping and does not call them cancelled", () => {
  const run = fixture(); run.status = "paused"; run.jobs = {}; run.error = "请核对原任务";
  render(<StudioWorkflowStatus run={run} busy={false} connection="polling" canStop={false} onStop={vi.fn()} onClose={vi.fn()} />);
  expect(screen.getAllByText(/提交结果未知/)).toHaveLength(2);
  expect(screen.getByRole("alert")).toHaveTextContent("请核对原任务");
  expect(screen.getByText(/平台任务可能仍在运行/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "停止后续调度" })).not.toBeInTheDocument();
});

it('shows implicit dependencies as waiting and ignores replaced image wires',()=>{
  const run=fixture();
  run.activeNodeIds=['a'];delete run.jobs.b;
  run.project.graph.nodes.forEach((node,index)=>{
    node.params.timedShot={boardId:'board',sequence:index+1};
  });
  const view=render(<StudioWorkflowStatus run={run} busy connection="live" canStop onStop={vi.fn()} onClose={vi.fn()}/>);
  expect(screen.getByText('就绪等待 0 · 依赖等待 1')).toBeVisible();
  run.project.graph.nodes[1].capabilityId='video.generate';
  run.project.graph.nodes[1].params={firstFrameAssetId:'local'};
  run.project.graph.edges=[{id:'edge',sourceNodeId:'a',sourcePortId:'image',targetNodeId:'b',targetPortId:'image'}];
  view.rerender(<StudioWorkflowStatus run={run} busy connection="live" canStop onStop={vi.fn()} onClose={vi.fn()}/>);
  expect(screen.getByText('就绪等待 1 · 依赖等待 0')).toBeVisible();
});

it('explains serialized LibTV jobs and rate limits without leaking provider errors',()=>{
  const run=fixture();
  run.activeNodeIds=['a'];
  delete run.jobs.b;
  for(const node of run.project.graph.nodes)node.providerBinding={connectionId:'libtv-cli-'+'0'.repeat(24),modelId:'image',operationId:'libtv.image'};
  const panel=()=> <StudioWorkflowStatus run={run} busy connection="live" canStop onStop={vi.fn()} onClose={vi.fn()}/>;
  const view=render(panel());
  fireEvent.click(screen.getByRole('button',{name:/查看队列/}));
  expect(screen.getByText('等待同一 LibTV 画布')).toBeVisible();
  run.jobs.a={...run.jobs.a,status:'retrying',nextPollAt:'2026-12-21T12:10:40Z',retryCount:2,diagnostics:{httpStatus:429},
    error:{code:'provider_unavailable',message:'private details',retryable:true}};
  view.rerender(panel());
  expect(screen.getByText('连接限流')).toBeVisible();
  expect(screen.getByText(/第 2 次重试 · 最早/)).toBeVisible();
  expect(screen.queryByText(/private details/)).toBeNull();
});
