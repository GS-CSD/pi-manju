import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteLocalAssetFiles, loadLocalAssetFile, saveLocalAssetFiles } from "../videoStudio/localAssetStore";
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
describe("local file storage failures", () => {
  it("does not open storage for an empty upload", async () => {
    const open = vi.fn(); vi.stubGlobal("indexedDB", { open });
    await saveLocalAssetFiles([]); expect(open).not.toHaveBeenCalled();
  });
  it('rolls back only the exact newly created asset keys',async()=>{
    const remove=vi.fn(),transaction:any={objectStore:()=>({delete:remove})};
    const db={close:vi.fn(),transaction:()=>transaction},request:any={result:db};
    vi.stubGlobal('indexedDB',{open:()=>request});
    const pending=deleteLocalAssetFiles('project',['shot','final']);request.onsuccess();
    await Promise.resolve();
    expect(remove.mock.calls).toEqual([[['project','shot']],[['project','final']]]);
    transaction.oncomplete();await pending;expect(db.close).toHaveBeenCalled();
  });
  it("reports an unavailable database", async () => {
    vi.stubGlobal("indexedDB", undefined);
    await expect(loadLocalAssetFile("p", "a")).rejects.toThrow("不可用");
  });
  it("reports blocked open requests and closes a late connection", async () => {
    const request: any = { result: { close: vi.fn() } }; vi.stubGlobal("indexedDB", { open: () => request });
    const check = expect(loadLocalAssetFile("p", "a")).rejects.toThrow("占用");
    request.onblocked(); await check; request.onsuccess(); expect(request.result.close).toHaveBeenCalled();
  });
  it("bounds database opening time", async () => {
    vi.useFakeTimers(); const request: any = { result: { close: vi.fn() } }; vi.stubGlobal("indexedDB", { open: () => request });
    const check = expect(loadLocalAssetFile("p", "a")).rejects.toThrow("超时");
    await vi.advanceTimersByTimeAsync(8000); await check; request.onsuccess(); expect(request.result.close).toHaveBeenCalled();
  });
});
