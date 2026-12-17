// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
const mocks = vi.hoisted(() => ({ resolve4: vi.fn(), request: vi.fn() }));
vi.mock("node:dns/promises", () => ({ resolve4: mocks.resolve4 }));
vi.mock("node:https", () => ({ request: mocks.request }));
import { downloadBlasterBytes } from "../imageBlasterArtifacts";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve4.mockResolvedValue(["8.8.8.8"]);
  mocks.request.mockImplementation((_url, _options, callback) => {
    const req = new EventEmitter() as EventEmitter & { end(): void; destroy(error: Error): void };
    req.destroy = error => { queueMicrotask(() => req.emit("error", error)); };
    req.end = () => {
      const response = new EventEmitter() as EventEmitter & { statusCode: number; headers: Record<string, string>; destroy(): void };
      response.statusCode = 200; response.headers = {}; response.destroy = () => undefined;
      callback(response);
      queueMicrotask(() => { response.emit("data", Buffer.from("bytes")); response.emit("end"); });
    };
    return req;
  });
});

describe("Image Blaster pinned HTTPS transport", () => {
  it("pins the validated public IPv4 and never sends credentials", async () => {
    expect(await downloadBlasterBytes(new URL("https://cdn.example/file?signature=x"))).toEqual(Buffer.from("bytes"));
    const options = mocks.request.mock.calls[0][1];
    expect(options.family).toBe(4); expect(options.agent).toBe(false);
    const callback = vi.fn(); options.lookup("cdn.example", {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
    expect(options.headers).not.toHaveProperty("Authorization");
    expect(options.headers).not.toHaveProperty("Cookie");
  });
  it("rejects private, loopback, link-local, multicast and mixed DNS answers", async () => {
    for (const address of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "198.18.0.1"]) {
      mocks.resolve4.mockResolvedValueOnce(["8.8.8.8", address]);
      await expect(downloadBlasterBytes(new URL("https://cdn.example/a"))).rejects.toThrow("non-public");
    }
    expect(mocks.request).not.toHaveBeenCalled();
  });
  it("rejects redirects rather than following them", async () => {
    mocks.request.mockImplementationOnce((_url, _options, callback) => {
      const req = new EventEmitter() as EventEmitter & { end(): void; destroy(error: Error): void };
      req.destroy = error => { queueMicrotask(() => req.emit("error", error)); };
      req.end = () => callback({ statusCode: 302, headers: { location: "https://127.0.0.1/private" }, destroy: vi.fn() });
      return req;
    });
    await expect(downloadBlasterBytes(new URL("https://cdn.example/a"))).rejects.toThrow("download failed");
    expect(mocks.request).toHaveBeenCalledTimes(1);
  });
  it("rejects pre-aborted requests without DNS or HTTP", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(downloadBlasterBytes(new URL("https://cdn.example/a"), controller.signal)).rejects.toThrow("cancelled");
    expect(mocks.resolve4).not.toHaveBeenCalled(); expect(mocks.request).not.toHaveBeenCalled();
  });
});
