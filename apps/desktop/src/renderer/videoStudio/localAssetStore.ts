import { isBrowserProjectDeleted } from "./projects/projectDeletionMarker";

const DELETIONS = "deletions";
const DATABASE = "jarvis.studio.local-assets.v1";
const STORE = "files";
export type LocalAssetFile = { projectId: string; assetId: string; file: Blob };

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") { reject(new Error("本地素材存储不可用")); return; }
    const request = indexedDB.open(DATABASE, 2);
    let settled = false;
    const timeout = setTimeout(() => { settled = true; reject(new Error("打开本地素材存储超时")); }, 8000);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: ["projectId", "assetId"] });
      if (!request.result.objectStoreNames.contains(DELETIONS)) request.result.createObjectStore(DELETIONS);
    };
    request.onerror = () => { clearTimeout(timeout); settled = true; reject(request.error ?? new Error("无法打开本地素材存储")); };
    request.onblocked = () => { clearTimeout(timeout); settled = true; reject(new Error("本地存储升级被其他页面占用，请关闭旧页面后重试")); };
    request.onsuccess = () => {
      clearTimeout(timeout);
      if (settled) { request.result.close(); return; }
      settled = true;
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

export async function saveLocalAssetFiles(files: LocalAssetFile[]): Promise<void> {
  if (!files.length) return;
  if (files.some(file => isBrowserProjectDeleted(file.projectId))) throw new Error("项目已删除，不能写入本地素材");
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([STORE, DELETIONS], "readwrite");
      let failure: Error | undefined;
      const timeout = setTimeout(() => { transaction.abort(); reject(new Error("本地素材写入超时")); }, 15_000);
      transaction.oncomplete = () => { clearTimeout(timeout); resolve(); };
      transaction.onabort = transaction.onerror = () => { clearTimeout(timeout); reject(failure ?? transaction.error ?? new Error("本地素材写入失败")); };
      const store = transaction.objectStore(STORE);
      for (const projectId of new Set(files.map(file => file.projectId))) {
        const request = transaction.objectStore(DELETIONS).get(projectId);
        request.onsuccess = () => {
          if (failure) return;
          if (request.result !== undefined) {
            failure = new Error("项目已删除，不能写入本地素材");
            transaction.abort();
            return;
          }
          for (const record of files) if (record.projectId === projectId) store.put(record);
        };
      }
    });
  } finally { db.close(); }
}

/** Deletes only records whose compound primary key belongs to this project. */
export async function deleteLocalProjectAssets(projectId: string): Promise<void> {
  if (!projectId) throw new Error("删除本地素材失败：项目 ID 不能为空");
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction([STORE, DELETIONS], "readwrite");
      const timeout = setTimeout(() => { transaction.abort(); reject(new Error("删除本地素材超时")); }, 15_000);
      transaction.oncomplete = () => { clearTimeout(timeout); resolve(); };
      transaction.onabort = transaction.onerror = () => { clearTimeout(timeout); reject(transaction.error ?? new Error("删除本地素材失败")); };
      transaction.objectStore(DELETIONS).put(true, projectId);
      // All asset IDs are strings; an array sorts after every string key.
      const range = IDBKeyRange.bound([projectId], [projectId, []], false, true);
      const request = transaction.objectStore(STORE).openCursor(range);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        // Compare the compound key, not an asset's contents or a string prefix.
        if (Array.isArray(cursor.key) && cursor.key.length === 2 && cursor.key[0] === projectId) cursor.delete();
        cursor.continue();
      };
    });
  } finally { db.close(); }
}

export async function loadLocalAssetFile(projectId: string, assetId: string): Promise<Blob | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise<Blob | undefined>((resolve, reject) => {
      const transaction = db.transaction(STORE, "readonly");
      const request = transaction.objectStore(STORE).get([projectId, assetId]);
      const timeout = setTimeout(() => { transaction.abort(); reject(new Error("读取本地素材超时")); }, 15_000);
      transaction.oncomplete = () => { clearTimeout(timeout); resolve(request.result?.file instanceof Blob ? request.result.file : undefined); };
      transaction.onabort = transaction.onerror = () => { clearTimeout(timeout); reject(transaction.error ?? new Error("读取本地素材失败")); };
    });
  } finally { db.close(); }
}

/** Roll back only new files from a failed batch, never a whole project. */
export async function deleteLocalAssetFiles(projectId: string, assetIds: string[]): Promise<void> {
  if (!assetIds.length) return;
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE, 'readwrite');
      const timer = setTimeout(() => { transaction.abort(); reject(Error('批次素材清理超时')); }, 15000);
      transaction.oncomplete = () => { clearTimeout(timer); resolve(); };
      transaction.onabort = transaction.onerror = () => { clearTimeout(timer); reject(transaction.error ?? Error('批次素材清理失败')); };
      for (const id of assetIds) transaction.objectStore(STORE).delete([projectId,id]);
    });
  } finally { db.close(); }
}
