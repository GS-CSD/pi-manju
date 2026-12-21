import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createEmptyVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { StudioWorkflowStatus } from "../videoStudio/production/StudioWorkflowStatus";
afterEach(cleanup);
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
