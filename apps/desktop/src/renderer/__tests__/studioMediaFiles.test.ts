import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStudioAssetFile, MEDIA_BYTE_LIMIT } from "../videoStudio/studioMediaFiles";
import { loadLocalAssetFile } from "../videoStudio/localAssetStore";
vi.mock("../videoStudio/localAssetStore", () => ({ loadLocalAssetFile: vi.fn() }));
const asset = { id: "a", kind: "image" as const, uri: "https://example.test/image.png", name: "图片", createdAt: "2026-09-08T00:00:00.000Z", provenance: { source: "generated" as const, parentAssetIds: [] } };
const fetchMock = vi.fn();
function response(headers: Record<string, string> = {}) {
  const reader = { read: vi.fn().mockResolvedValueOnce({ done: false, value: new Uint8Array([1, 2, 3]) }).mockResolvedValue({ done: true }), cancel: vi.fn(), releaseLock: vi.fn() };
  return { ok: true, headers: { get: (key: string) => headers[key] ?? null }, body: { getReader: () => reader }, reader };
}
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); vi.mocked(loadLocalAssetFile).mockResolvedValue(undefined); });
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
describe("bounded asset downloads", () => {
  it("enforces a smaller waveform-specific limit before reading bytes", async () => {
    const res = response({ "content-length": String(17 * 1024 * 1024) }); fetchMock.mockResolvedValue(res);
    await expect(readStudioAssetFile("p", asset, new AbortController().signal, 16 * 1024 * 1024)).rejects.toThrow("16 MB");
    expect(res.reader.read).not.toHaveBeenCalled();
    await expect(readStudioAssetFile("p", asset, new AbortController().signal, -1)).rejects.toThrow("上限");
  });
  it("uses persisted blob bytes without a network request", async () => {
    const file = new Blob(["saved"]); vi.mocked(loadLocalAssetFile).mockResolvedValue(file);
    expect(await readStudioAssetFile("p", { ...asset, uri: "blob:old" }, new AbortController().signal)).toBe(file);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("does not reuse a stale local copy for a changed remote URL", async () => {
    vi.mocked(loadLocalAssetFile).mockResolvedValue(new Blob(["old"])); const res = response({ "content-type": "image/png" }); fetchMock.mockResolvedValue(res);
    const file = await readStudioAssetFile("p", asset, new AbortController().signal);
    expect(file.size).toBe(3); expect(file.type).toBe("image/png"); expect(loadLocalAssetFile).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" }); expect(res.reader.releaseLock).toHaveBeenCalled();
  });
  it("aborts oversized responses immediately, without reading their body", async () => {
    const res = response({ "content-length": String(MEDIA_BYTE_LIMIT + 1) }); fetchMock.mockResolvedValue(res);
    await expect(readStudioAssetFile("p", asset, new AbortController().signal)).rejects.toThrow("128 MB");
    expect(res.reader.read).not.toHaveBeenCalled(); expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it("rejects HTML instead of persisting an error page as media", async () => {
    fetchMock.mockResolvedValue(response({ "content-type": "text/html" }));
    await expect(readStudioAssetFile("p", asset, new AbortController().signal)).rejects.toThrow("无法读取");
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it("honors pre-cancellation and rejects unsupported address schemes", async () => {
    const controller = new AbortController(); controller.abort();
    await expect(readStudioAssetFile("p", asset, controller.signal)).rejects.toThrow();
    await expect(readStudioAssetFile("p", { ...asset, uri: "javascript:bad" }, new AbortController().signal)).rejects.toThrow("地址");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
