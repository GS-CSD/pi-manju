// @vitest-environment node
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error Server transport is intentionally plain ESM for Node startup.
import { createProgressChannels } from "../../scripts/server/progress.mjs";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });

function harness() {
  const channels = createProgressChannels();
  return {
    upgrade: channels.handleAgentProgressUpgrade,
    publish: channels.sendStudioWorkflowEvent,
    publishAgent: channels.sendAgentProgress,
    subscribeAgent: channels.handleAgentProgress,
    clearInterval: vi.spyOn(globalThis, "clearInterval")
  };
}
class Socket extends EventEmitter {
  writableLength = 0;
  destroyed = false;
  write = vi.fn((_data: string | Buffer) => true);
  end = vi.fn(() => { this.emit("close"); });
  destroy = vi.fn(() => { this.destroyed = true; this.emit("close"); });
}
const host = "127.0.0.1:62840";
const runId = "workflow_01234567-0123-0123-0123-0123456789ab";
const request = () => ({ method: "GET", url: `/api/jarvis/video-studio-workflow-ws?runId=${runId}`,
  headers: { host, origin: `http://${host}`, upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } });

describe("Studio workflow WebSocket boundary", () => {
  it("keeps subscribers isolated between server instances", () => {
    const first = harness(), second = harness(), socket = new Socket();
    first.upgrade(request(), socket, host);
    second.publish({ runId });
    expect(socket.write).toHaveBeenCalledTimes(1);
    first.publish({ runId });
    expect(socket.write).toHaveBeenCalledTimes(2);
  });
  it("leaves unrelated upgrades to the HTTP server", () => {
    const h = harness(), socket = new Socket();
    expect(h.upgrade({ ...request(), url: "/vite-hmr" }, socket, host)).toBe(false);
    expect(socket.write).not.toHaveBeenCalled();
    expect(socket.destroy).not.toHaveBeenCalled();
  });
  it("delivers SSE progress until the request closes and rejects other methods", () => {
    const h = harness(), req = Object.assign(new EventEmitter(), { method: "GET" });
    const response = { writeHead: vi.fn(), write: vi.fn(), end: vi.fn() };
    h.subscribeAgent(req, response);
    h.publishAgent({ delta: "你好" });
    expect(response.write).toHaveBeenLastCalledWith('data: {"delta":"你好"}\n\n');
    req.emit("close");
    h.publishAgent({ delta: "later" });
    expect(response.write).toHaveBeenCalledTimes(2);
    const rejected = { writeHead: vi.fn(), end: vi.fn() };
    h.subscribeAgent({ method: "POST" }, rejected);
    expect(rejected.writeHead).toHaveBeenCalledWith(405, expect.any(Object));
    expect(JSON.parse(rejected.end.mock.calls[0][0])).toEqual({ error: "method_not_allowed" });
  });
  it.each([200, 70_000])("frames large UTF-8 events by byte length (%i characters)", size => {
    const h = harness(), socket = new Socket();
    h.upgrade(request(), socket, host);
    const notice = { runId, delta: "你".repeat(size) };
    h.publish(notice);
    const frame = socket.write.mock.calls[1][0] as Buffer;
    const offset = frame[1] === 126 ? 4 : 10;
    const length = offset === 4 ? frame.readUInt16BE(2) : Number(frame.readBigUInt64BE(2));
    expect(length).toBe(Buffer.byteLength(JSON.stringify(notice)));
    expect(JSON.parse(frame.subarray(offset).toString())).toEqual(notice);
  });
  it("delivers text deltas to Agent sockets without leaking them into workflow subscriptions", () => {
    const h = harness(), agent = new Socket(), workflow = new Socket();
    h.upgrade({ ...request(), url: "/api/jarvis/agent-progress-ws" }, agent, host);
    h.upgrade(request(), workflow, host);
    const delta = { requestId: "chat_1", kind: "model.delta", stepId: "ask_model", delta: "你好" };
    h.publishAgent(delta);
    const frame = agent.write.mock.calls[1][0] as Buffer;
    expect(frame[0]).toBe(0x81);
    expect(JSON.parse(frame.subarray(frame[1] === 126 ? 4 : 2).toString())).toEqual(delta);
    expect(workflow.write).toHaveBeenCalledTimes(1);
    agent.emit("close"); h.publishAgent(delta);
    expect(agent.write).toHaveBeenCalledTimes(2);
  });
  it("removes slow and broken Agent readers while continuing to deliver to healthy readers", () => {
    const h = harness(), slow = new Socket(), broken = new Socket(), healthy = new Socket();
    for (const socket of [slow, broken, healthy]) h.upgrade({ ...request(), url: "/api/jarvis/agent-progress-ws" }, socket, host);
    slow.writableLength = 300_000;
    broken.write.mockImplementation(() => { throw new Error("socket closed"); });
    h.publishAgent({ requestId: "chat_1", kind: "model.delta", delta: "text" });
    expect(slow.destroy).toHaveBeenCalledOnce(); expect(broken.destroy).toHaveBeenCalledOnce();
    expect(healthy.write).toHaveBeenCalledTimes(2);
  });
  it("accepts same-origin subscriptions, scopes notices to a run and cleans up sockets", () => {
    const h = harness(), socket = new Socket();
    expect(h.upgrade(request(), socket, host)).toBe(true);
    expect(socket.write).toHaveBeenCalledWith(expect.stringContaining("Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
    const notice = { type: "studio.workflow.changed", runId, projectId: "p", sequence: 1 };
    h.publish({ ...notice, runId: "other" }); expect(socket.write).toHaveBeenCalledTimes(1);
    h.publish(notice);
    const frame = socket.write.mock.calls[1][0] as unknown as Buffer;
    expect(frame[0]).toBe(0x81);
    const offset = frame[1] === 126 ? 4 : 2;
    expect(JSON.parse(frame.subarray(offset).toString())).toEqual(notice);
    vi.advanceTimersByTime(20_000); expect(socket.write).toHaveBeenCalledTimes(3);
    socket.emit("close"); h.publish(notice);
    expect(socket.write).toHaveBeenCalledTimes(3);
    expect(h.clearInterval).toHaveBeenCalled();
  });
  it("rejects cross-origin, missing-origin, spoofed-host and malformed upgrades", () => {
    for (const changes of [{ origin: "https://evil.example" }, { origin: undefined }, { host: "evil.example" },
      { "sec-websocket-key": "invalid" }, { "sec-websocket-version": "12" }, { "sec-fetch-site": "cross-site" }]) {
      const h = harness(), socket = new Socket(), req = request();
      req.headers = { ...req.headers, ...changes } as typeof req.headers;
      expect(h.upgrade(req, socket, host)).toBe(true);
      expect(socket.destroy).toHaveBeenCalledOnce();
      expect(socket.write).not.toHaveBeenCalled();
    }
    const h = harness(), socket = new Socket();
    h.upgrade({ ...request(), url: "/api/jarvis/video-studio-workflow-ws?runId=../../secrets" }, socket, host);
    expect(socket.destroy).toHaveBeenCalledOnce();
  });
  it("disconnects slow readers instead of buffering an unbounded event stream", () => {
    const h = harness(), socket = new Socket();
    h.upgrade(request(), socket, host);
    socket.writableLength = 300_000;
    h.publish({ runId });
    expect(socket.destroy).toHaveBeenCalledOnce();
    expect(socket.write).toHaveBeenCalledTimes(1);
  });
  it("caps live subscribers before accepting another upgrade", () => {
    const h = harness();
    for (let i = 0; i < 32; i++) h.upgrade(request(), new Socket(), host);
    const extra = new Socket(); h.upgrade(request(), extra, host);
    expect(extra.destroy).toHaveBeenCalledOnce();
    expect(extra.write).not.toHaveBeenCalled();
  });
});
