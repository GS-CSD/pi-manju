import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { assetDatabase } from "./fixtures/projectAssetDatabase";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { deleteLocalProjectAssets, loadLocalAssetFile, saveLocalAssetFiles } from "../videoStudio/localAssetStore";
import { assertNoLocalProjectTasks, deleteProjectBrowserData } from "../videoStudio/projects/deleteProjectBrowserData";
import { CURRENT_PROJECT_RECOVERY_KEY, HISTORY_KEY, HISTORY_RECOVERY_KEY, LEGACY_HISTORY_KEY, PREVIOUS_PROJECT_KEY, PROJECT_STORAGE_KEY, loadStoredProject, readProjectHistorySnapshot } from "../videoStudio/projects/projectHistory";

import { isBrowserProjectDeleted, markBrowserProjectDeleted } from "../videoStudio/projects/projectDeletionMarker";

const pendingKey = "jarvis.videoStudio.pendingDatabase.v1";
const now = "2026-07-01T00:00:00.000Z";
const project = (id: string) => createEmptyVideoProject({ id, title: id, prompt: "test", initialRevisionId: "r", createdAt: now });
const put = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

beforeEach(() => { localStorage.clear(); assetDatabase(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("cleans project snapshots without resurrecting them on reload or losing other projects and tombstones", async () => {
  const target = project("p"), other = project("p-other");
  put(HISTORY_KEY, { version: 2, projects: [target, other], removedIds: ["already-removed"] });
  put(LEGACY_HISTORY_KEY, [target, other]);
  for (const key of [PROJECT_STORAGE_KEY, PREVIOUS_PROJECT_KEY, CURRENT_PROJECT_RECOVERY_KEY]) put(key, target);
  put(HISTORY_RECOVERY_KEY, [target, other]);
  put(pendingKey, { project: target, expectedVersion: 1 });
  for (const version of [1, 2]) {
    put(`jarvis.videoStudio.timelineHistory.v${version}:p`, { projectId: "p" });
    put(`jarvis.videoStudio.timelineHistory.v${version}:p-other`, { projectId: "p-other" });
  }
  localStorage.setItem("unrelated", "not JSON");
  await deleteProjectBrowserData("p");
  expect(readProjectHistorySnapshot(localStorage).projects.map(p => p.id)).toEqual(["p-other"]);
  expect(readProjectHistorySnapshot(localStorage).removedIds).toContain("already-removed");
  expect(loadStoredProject(localStorage, now).project?.id).toBe("p-other");
  for (const key of [PROJECT_STORAGE_KEY, PREVIOUS_PROJECT_KEY, CURRENT_PROJECT_RECOVERY_KEY, pendingKey]) expect(localStorage.getItem(key)).toBeNull();
  expect(JSON.parse(localStorage.getItem(HISTORY_RECOVERY_KEY)!)).toEqual([other]);
  for (const version of [1, 2]) {
    expect(localStorage.getItem(`jarvis.videoStudio.timelineHistory.v${version}:p`)).toBeNull();
    expect(localStorage.getItem(`jarvis.videoStudio.timelineHistory.v${version}:p-other`)).not.toBeNull();
  }
  expect(localStorage.getItem("unrelated")).toBe("not JSON");
  await expect(deleteProjectBrowserData("p")).resolves.toBeUndefined();
});

it("marks deletion synchronously and blocks late saves without affecting other projects", async () => {
  const deletion = deleteProjectBrowserData("p");
  expect(isBrowserProjectDeleted("p")).toBe(true);
  expect(isBrowserProjectDeleted("p-other")).toBe(false);
  await deletion;
  await expect(saveLocalAssetFiles([{ projectId: "p", assetId: "late", file: new Blob() }])).rejects.toThrow("已删除");
  await saveLocalAssetFiles([{ projectId: "p-other", assetId: "a", file: new Blob(["other"]) }]);
  expect(await loadLocalAssetFile("p-other", "a")).toBeInstanceOf(Blob);
});

it("serializes in-flight asset writes with durable deletion and rejects cross-tab late writes", async () => {
  const db = assetDatabase();
  const file = new Blob(["asset"]);
  const saving = saveLocalAssetFiles([{ projectId: "p", assetId: "early", file }]);
  const deleting = deleteLocalProjectAssets("p");
  await Promise.all([saving, deleting]);
  expect(db.remaining).toEqual([]);
  // Direct asset deletion has no localStorage marker: IDB must enforce this itself.
  expect(isBrowserProjectDeleted("p")).toBe(false);
  await expect(saveLocalAssetFiles([{ projectId: "p", assetId: "late", file }])).rejects.toThrow("已删除");
  expect(await loadLocalAssetFile("p", "early")).toBeUndefined();
  markBrowserProjectDeleted("p.child");
  expect(isBrowserProjectDeleted("p")).toBe(false);
});

it("rejects an already in-flight save queued behind deletion and rolls back mixed-project writes", async () => {
  const db = assetDatabase();
  const file = new Blob(["asset"]);
  const deleting = deleteLocalProjectAssets("p");
  const saving = saveLocalAssetFiles([
    { projectId: "other", assetId: "a", file },
    { projectId: "p", assetId: "late", file }
  ]);
  const outcomes = await Promise.allSettled([deleting, saving]);
  expect(outcomes[0].status).toBe("fulfilled");
  expect(outcomes[1]).toMatchObject({ status: "rejected", reason: expect.objectContaining({ message: "项目已删除，不能写入本地素材" }) });
  expect(db.remaining).toEqual([]);
  await saveLocalAssetFiles([{ projectId: "other", assetId: "a", file }]);
  expect(await loadLocalAssetFile("other", "a")).toBe(file);
});

it("scrubs only exact project tuples from shared shot-quality preferences", async () => {
  const key = "jarvis.videoStudio.shotQuality.v1";
  put(key, {
    '["p","node"]': { enabled: true },
    '["p-other","node"]': { enabled: true },
    '["other","p"]': { unknown: "preserve" }
  });
  await deleteProjectBrowserData("p");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
    '["p-other","node"]': { enabled: true },
    '["other","p"]': { unknown: "preserve" }
  });
});

it.each(['{broken', '{"unknown-key":true}'])("preserves unattributable shot-quality data: %s", async raw => {
  const key = "jarvis.videoStudio.shotQuality.v1";
  localStorage.setItem(key, raw);
  put(PROJECT_STORAGE_KEY, project("p"));
  await expect(deleteProjectBrowserData("p")).rejects.toThrow("无法确认");
  expect(localStorage.getItem(key)).toBe(raw);
  expect(localStorage.getItem(PROJECT_STORAGE_KEY)).not.toBeNull();
});

it("deletes assets by exact compound project key and closes the transaction connection", async () => {
  const db = assetDatabase([["p", "a"], ["p-other", "a"], ["p.child", "a"], ["p", "b"], ["other", "p"]]);
  await deleteLocalProjectAssets("p");
  expect(db.remaining).toEqual([["p-other", "a"], ["p.child", "a"], ["other", "p"]]);
  expect(db.close).toHaveBeenCalledOnce();
});

it("does not report success or scrub snapshots if the asset transaction aborts", async () => {
  const db = assetDatabase([["p", "a"], ["other", "a"]], true);
  const raw = JSON.stringify(project("p"));
  localStorage.setItem(PROJECT_STORAGE_KEY, raw);
  await expect(deleteProjectBrowserData("p")).rejects.toThrow("本地素材失败");
  expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBe(raw);
  expect(db.remaining).toEqual([["p", "a"], ["other", "a"]]);
  expect(db.close).toHaveBeenCalledOnce();
});

it.each([HISTORY_KEY, HISTORY_RECOVERY_KEY, CURRENT_PROJECT_RECOVERY_KEY, pendingKey])("preserves malformed %s and reports cleanup failure", async key => {
  localStorage.setItem(key, "{broken");
  put(PREVIOUS_PROJECT_KEY, project("p"));
  await expect(deleteProjectBrowserData("p")).rejects.toThrow("无法确认");
  expect(localStorage.getItem(key)).toBe("{broken");
  expect(localStorage.getItem(PREVIOUS_PROJECT_KEY)).not.toBeNull();
});

it("fails rather than removing an unattributable recovery entry", async () => {
  const raw = JSON.stringify([project("p"), { unknown: "keep this" }]);
  localStorage.setItem(HISTORY_RECOVERY_KEY, raw);
  await expect(deleteProjectBrowserData("p")).rejects.toThrow("项目归属");
  expect(localStorage.getItem(HISTORY_RECOVERY_KEY)).toBe(raw);
});

it("preserves other-project snapshots byte for byte, including damaged but attributable data", async () => {
  for (const key of [PROJECT_STORAGE_KEY, CURRENT_PROJECT_RECOVERY_KEY, PREVIOUS_PROJECT_KEY]) localStorage.setItem(key, '{ "id": "other", "unknown": true }');
  const pending = '{ "project": {"id":"other"}, "unknown": true }';
  localStorage.setItem(pendingKey, pending);
  await deleteProjectBrowserData("p");
  for (const key of [PROJECT_STORAGE_KEY, CURRENT_PROJECT_RECOVERY_KEY, PREVIOUS_PROJECT_KEY]) expect(localStorage.getItem(key)).toBe('{ "id": "other", "unknown": true }');
  expect(localStorage.getItem(pendingKey)).toBe(pending);
});

it("blocks unresolved local tasks synchronously before cleanup, without discarding markers", async () => {
  const db = assetDatabase();
  localStorage.setItem("jarvis.blender-job.p-other.node", "pending");
  expect(() => assertNoLocalProjectTasks("p")).not.toThrow();
  localStorage.setItem("jarvis.blender-job.p.orphan-node", "");
  expect(() => assertNoLocalProjectTasks("p")).toThrow("未核对任务");
  await expect(deleteProjectBrowserData("p")).rejects.toThrow("未核对任务");
  expect(db.open).not.toHaveBeenCalled();
  expect(localStorage.getItem("jarvis.blender-job.p.orphan-node")).toBe("");
});
