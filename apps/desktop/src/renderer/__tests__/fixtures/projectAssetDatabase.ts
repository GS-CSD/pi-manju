import { vi } from "vitest";

type Key = [string, string];
type Record = { projectId: string; assetId: string; file?: Blob };

/** Serialized, staged IndexedDB boundary double for asset reads/writes/deletion.
 * Not a general IndexedDB emulator. Call vi.unstubAllGlobals() after each test.
 */
export function assetDatabase(keys: Key[] = [], abort = false) {
  const remaining = keys.slice();
  let files = new Map(keys.map(([projectId, assetId]) => [JSON.stringify([projectId, assetId]), { projectId, assetId } as Record]));
  let deletions = new Map<string, unknown>();
  const close = vi.fn();
  const waiting: (() => void)[] = [];
  let busy = false;
  const startNext = () => { if (!busy && waiting.length) { busy = true; waiting.shift()!(); } };
  const createTransaction = (_stores: unknown, mode: string) => {
    let stagedFiles: typeof files, stagedDeletions: typeof deletions;
    let active = false, finished = false, scheduled = false;
    const requests: (() => void)[] = [];
    const finish = (failed: boolean) => {
      if (finished) return;
      finished = true;
      if (!failed && mode === "readwrite") {
        files = stagedFiles; deletions = stagedDeletions;
        remaining.splice(0, remaining.length, ...[...files.values()].map(record => [record.projectId, record.assetId] as Key));
      }
      if (failed) transaction.onabort?.(); else transaction.oncomplete?.();
      busy = false; startNext();
    };
    const pump = () => {
      if (!active || finished || scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (finished) return;
        const operation = requests.shift();
        if (operation) { operation(); pump(); }
        else finish(abort);
      });
    };
    const enqueue = (operation: () => void) => { requests.push(operation); pump(); };
    const transaction: any = {
      abort: vi.fn(() => { queueMicrotask(() => finish(true)); }),
      objectStore: (name: string) => ({
        get: (key: string | Key) => {
          const request: any = {};
          enqueue(() => { request.result = name === "deletions" ? stagedDeletions.get(key as string) : stagedFiles.get(JSON.stringify(key)); request.onsuccess?.(); });
          return request;
        },
        put: (value: Record | boolean, key?: string) => {
          const request: any = {};
          enqueue(() => {
            if (name === "deletions") stagedDeletions.set(key!, value);
            else { const record = value as Record; stagedFiles.set(JSON.stringify([record.projectId, record.assetId]), record); }
            request.onsuccess?.();
          });
          return request;
        },
        openCursor: (range?: { lower: [string] }) => {
          const request: any = {};
          let snapshot: Record[] | undefined, index = 0;
          const next = () => enqueue(() => {
            snapshot ??= [...stagedFiles.values()].filter(record => !range || record.projectId === range.lower[0]);
            const record = snapshot[index++];
            const key = record ? [record.projectId, record.assetId] : undefined;
            request.result = record ? { key, delete: () => enqueue(() => { stagedFiles.delete(JSON.stringify(key)); }), continue: next } : null;
            request.onsuccess?.();
          });
          next(); return request;
        }
      })
    };
    waiting.push(() => { stagedFiles = new Map(files); stagedDeletions = new Map(deletions); active = true; pump(); });
    startNext();
    return transaction;
  };
  const open = vi.fn(() => {
    const request: any = { result: { transaction: createTransaction, close } };
    queueMicrotask(() => request.onsuccess()); return request;
  });
  vi.stubGlobal("indexedDB", { open });
  vi.stubGlobal("IDBKeyRange", { bound: (lower: unknown, upper: unknown) => ({ lower, upper }) });
  return { remaining, close, open };
}
