import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type CanvasWorkflowEvent, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { subscribeStudioWorkflowEvents } from "../videoStudio/workflowEvents";
import { watchCanvasWorkflow } from "../videoStudio/watchWorkflow";

class Socket {
  static instances: Socket[] = [];
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  onerror?: () => void;
  onclose?: () => void;
  close = vi.fn(() => this.onclose?.());
  constructor(readonly url: string) { Socket.instances.push(this); }
  send(data: unknown) { this.onmessage?.({ data: JSON.stringify(data) }); }
}
const event = (sequence: number, runId = "run"): CanvasWorkflowEvent => ({ type: "studio.workflow.changed", runId, projectId: "p", sequence });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); Socket.instances = []; });

describe("Studio workflow event subscription", () => {
  it("filters unrelated and stale events, reconnects and removes listeners on cleanup", async () => {
    vi.useFakeTimers(); vi.stubGlobal("WebSocket", Socket);
    const listener = vi.fn(), state = vi.fn();
    const dispose = subscribeStudioWorkflowEvents("run", listener, state);
    const socket = Socket.instances[0];
    socket.onopen?.();
    socket.send(event(1, "other")); socket.send(event(2)); socket.send(event(1)); socket.send(event(2));
    socket.send({ ...event(3), sequence: "3" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(state).toHaveBeenLastCalledWith("live");
    socket.onclose?.();
    expect(state).toHaveBeenLastCalledWith("reconnecting");
    await vi.advanceTimersByTimeAsync(1000);
    expect(Socket.instances).toHaveLength(2);
    Socket.instances[1].onopen?.(); Socket.instances[1].send(event(3));
    expect(listener).toHaveBeenCalledTimes(2);
    dispose();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(Socket.instances).toHaveLength(2);
  });

  it("uses heartbeats to detect a silent connection and bounds reconnect attempts", async () => {
    vi.useFakeTimers(); vi.stubGlobal("WebSocket", Socket);
    const dispose = subscribeStudioWorkflowEvents("run", vi.fn());
    const socket = Socket.instances[0]; socket.onopen?.();
    await vi.advanceTimersByTimeAsync(30_000); socket.send({ type: "studio.workflow.heartbeat" });
    await vi.advanceTimersByTimeAsync(30_000); expect(socket.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(15_000); expect(socket.close).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000); expect(Socket.instances).toHaveLength(2);
    dispose();
  });
});

function run(sequence: number, status: CanvasWorkflowRun["status"] = "running"): CanvasWorkflowRun {
  return { id: "run", projectId: "p", baseRevision: "r", sequence, status,
    project: createEmptyVideoProject({ id: "p", title: "test", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" }),
    plan: { executeNodeIds: [], reusedNodeIds: [], blockers: [] }, jobs: {}, completedNodeIds: [] };
}
function watcher() {
  const getWorkflow = vi.fn(async () => run(1));
  let onEvent!: Parameters<NonNullable<VideoStudioBridge["onWorkflowChanged"]>>[1];
  let onConnection!: NonNullable<Parameters<NonNullable<VideoStudioBridge["onWorkflowChanged"]>>[2]>;
  const unsubscribe = vi.fn();
  const subscribe: NonNullable<VideoStudioBridge["onWorkflowChanged"]> = (_id, eventListener, connectionListener) => {
    onEvent = eventListener; onConnection = connectionListener!; return unsubscribe;
  };
  const bridge = { getWorkflow, onWorkflowChanged: subscribe, startWorkflow: vi.fn(), submitNode: vi.fn() } as unknown as VideoStudioBridge;
  const callbacks = { onSnapshot: vi.fn(), onMissing: vi.fn(), onError: vi.fn(), onConnection: vi.fn() };
  const dispose = watchCanvasWorkflow(bridge, "run", "p", callbacks);
  return { getWorkflow, onEvent, onConnection, unsubscribe, bridge, callbacks, dispose };
}
describe("Studio workflow push and snapshot recovery", () => {
  it("coalesces changes during a read, ignores stale snapshots and stops on completion", async () => {
    vi.useFakeTimers();
    const data = watcher(); await vi.advanceTimersByTimeAsync(0);
    let resolve!: (value: CanvasWorkflowRun) => void;
    data.getWorkflow.mockImplementationOnce(() => new Promise(r => { resolve = r; })).mockResolvedValue(run(3));
    data.onEvent(event(2)); data.onEvent(event(3)); data.onEvent(event(4, "other"));
    expect(data.getWorkflow).toHaveBeenCalledTimes(2);
    resolve(run(2)); await vi.advanceTimersByTimeAsync(0);
    expect(data.getWorkflow).toHaveBeenCalledTimes(3);
    expect(data.callbacks.onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 3 }));
    data.getWorkflow.mockResolvedValueOnce(run(2)); data.onEvent(event(4)); await vi.advanceTimersByTimeAsync(0);
    expect(data.callbacks.onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 3 }));
    data.getWorkflow.mockResolvedValue(run(5, "succeeded")); data.onEvent(event(5)); await vi.advanceTimersByTimeAsync(0);
    expect(data.unsubscribe).toHaveBeenCalledOnce();
    const count = data.getWorkflow.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(data.getWorkflow).toHaveBeenCalledTimes(count);
    expect(data.bridge.startWorkflow).not.toHaveBeenCalled();
    expect(data.bridge.submitNode).not.toHaveBeenCalled();
  });

  it("uses low-frequency reads while live and recovers missed events after reconnect", async () => {
    vi.useFakeTimers(); const data = watcher(); await vi.advanceTimersByTimeAsync(0);
    data.onConnection("live"); await vi.advanceTimersByTimeAsync(0);
    const liveCount = data.getWorkflow.mock.calls.length;
    await vi.advanceTimersByTimeAsync(29_999); expect(data.getWorkflow).toHaveBeenCalledTimes(liveCount);
    await vi.advanceTimersByTimeAsync(1); expect(data.getWorkflow).toHaveBeenCalledTimes(liveCount + 1);
    data.onConnection("reconnecting"); await vi.advanceTimersByTimeAsync(0);
    const disconnectedCount = data.getWorkflow.mock.calls.length;
    await vi.advanceTimersByTimeAsync(5000); expect(data.getWorkflow).toHaveBeenCalledTimes(disconnectedCount + 1);
    data.getWorkflow.mockResolvedValue(run(8)); data.onConnection("live"); await vi.advanceTimersByTimeAsync(0);
    expect(data.callbacks.onSnapshot).toHaveBeenLastCalledWith(expect.objectContaining({ sequence: 8 }));
    data.dispose();
  });

  it("treats missing server state as a restart, not an instruction to submit again", async () => {
    vi.useFakeTimers(); const data = watcher(); await vi.advanceTimersByTimeAsync(0);
    data.getWorkflow.mockResolvedValue(undefined as unknown as CanvasWorkflowRun);
    data.onConnection("live"); await vi.advanceTimersByTimeAsync(0);
    expect(data.callbacks.onMissing).toHaveBeenCalledOnce();
    expect(data.unsubscribe).toHaveBeenCalledOnce();
    expect(data.bridge.startWorkflow).not.toHaveBeenCalled();
  });
});
