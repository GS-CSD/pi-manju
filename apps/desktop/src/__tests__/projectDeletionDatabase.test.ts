import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../projectDatabase";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";

let directory: string;
let stores: ReturnType<typeof createProjectDatabase>[];
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "project-delete-")); stores = []; });
afterEach(async () => { for (const store of stores) await store.close(); await removeTestDatabase(directory); });
function open() { const db = createProjectDatabase(path.join(directory, "projects.sqlite")); stores.push(db); return db; }
const project = (id = "p", title = "Private title") => createEmptyVideoProject({ id, title, prompt: "Private prompt", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
const confirmation = { id: "p", expectedVersion: 1, confirmationTitle: "Private title" };

it("refuses stale versions, mismatched titles and unsettled graph work without hiding the project", async () => {
  const db = open(), p = project();
  await db.save({ project: p, expectedVersion: null });
  await expect(db.beginDelete({ ...confirmation, expectedVersion: 2 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
  await expect(db.beginDelete({ ...confirmation, confirmationTitle: "wrong" })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
  expect(await db.isDeleted("p")).toBe(false);
  p.graph.nodes.push({ id: "n", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", inputs: {}, params: {}, position: { x: 0, y: 0 }, approval: "approved", status: "paused", outputAssetIds: [] });
  await db.save({ project: p, expectedVersion: 1 });
  await expect(db.beginDelete({ ...confirmation, expectedVersion: 2 })).rejects.toMatchObject({ code: "PROJECT_ACTIVE" });
  expect(await db.get("p")).toBeDefined();
});

it("collects historical asset bindings before scrubbing revisions", async () => {
  const db = open(), p = project();
  p.assetIndex.old = { id: "old", kind: "image", name: "Old image", uri: "file:///old.png", provenance: { source: "upload", parentAssetIds: [] }, createdAt: "2026-09-15T00:00:00Z" };
  await db.save({ project: p, expectedVersion: null });
  await db.save({ project: project(), expectedVersion: 1 });
  await db.beginDelete({ ...confirmation, expectedVersion: 2 });
  expect(await db.deletionAssetIds("p")).toEqual(["old"]);
  await db.finishDelete("p");
  expect(await db.deletionAssetIds("p")).toEqual([]);
});

it("blocks unresolved image jobs even when the graph is idle", async () => {
  const db = open();
  await db.save({ project: project(), expectedVersion: null });
  await db.createImageBlasterJob({ id: "blast_abc", projectId: "p", sourceAssetId: "a", sourceRevision: "r", workKey: "a".repeat(64), step: { id: "s", kind: "world", provider: "worldlabs", model: "m", prompt: "world", dependsOn: [], params: {} }, status: "submitting", artifacts: [], createdAt: "now", updatedAt: "now", version: 1 });
  await expect(db.beginDelete(confirmation)).rejects.toMatchObject({ code: "PROJECT_ACTIVE" });
  expect(await db.isDeleted("p")).toBe(false);
});

it("preserves other archived projects and their historical references", async () => {
  const db = open();
  await db.save({ project: project(), expectedVersion: null });
  await db.save({ project: project("other", "Historical title"), expectedVersion: null });
  await db.save({ project: project("other", "Current title"), expectedVersion: 1 });
  await db.appendChat({ projectId: "other", messages: [{ id: "m", role: "user", text: "file:///shared.png" }] });
  await db.remove({ id: "other", expectedVersion: 2 });
  await db.beginDelete(confirmation);
  await expect(db.beginDelete({ ...confirmation, confirmationTitle: "wrong" })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
  expect((await db.otherProjectSnapshots("p")).map(p => p.title)).toContain("Historical title");
  expect((await db.otherProjectReferences("p")).join(" ")).toContain("file:///shared.png");
  await db.finishDelete("p");
  expect((await db.deletionSnapshot("other"))?.project.title).toBe("Current title");
  expect((await db.loadChat({ projectId: "other" })).messages).toHaveLength(1);
});

it("durably stages active deletion, exposes retry in catalog, and permanently prevents resurrection", async () => {
  const db = open(), p = project();
  p.graph.nodes.push({ id: "n", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", inputs: {}, params: {}, position: { x: 0, y: 0 }, approval: "approved", status: "draft", outputAssetIds: [] });
  await db.save({ project: p, expectedVersion: null, makeActive: true });
  const tool = { id: "t", requestId: "r", tool: "studio_node_get", status: "completed", timestamp: "now", startedAt: "now" };
  const job: VideoStudioJob = { schemaVersion: "jarvis.video-studio-job.v1", id: "j", projectId: "p", nodeId: "n", revisionId: "r", capabilityId: "image.generate", connectionId: "c", manifestId: "m", manifestVersion: 1, connectionFingerprint: "c", manifestFingerprint: "m", operationId: "op", status: "succeeded", inputHash: "h", idempotencyKey: "k", requestSummary: { operationId: "op", method: "POST", origin: "local", path: "/", bodyFields: [] }, attempts: 1, retryCount: 0, outputs: [], createdAt: "now", updatedAt: "now" };
  await db.archiveToolCall("p", tool);
  await db.recordJobState(job);
  expect((await db.loadNodeHistory({ projectId: "p" })).entries.length).toBeGreaterThan(0);
  expect(await db.loadToolHistory({ projectId: "p", requestId: "r" })).toHaveLength(1);
  await db.appendChat({ projectId: p.id, messages: [{ id: "m", role: "user", text: "secret" }] });
  await db.beginDelete(confirmation);
  const historyBefore = await db.loadNodeHistory({ projectId: "p" });
  await db.recordJobState({ ...job, id: "late" });
  await db.archiveToolCall("p", { ...tool, id: "late" });
  expect(await db.loadNodeHistory({ projectId: "p" })).toEqual(historyBefore);
  expect(await db.loadToolHistory({ projectId: "p", requestId: "r" })).toHaveLength(1);
  expect(await db.isDeleted("p")).toBe(true);
  expect(await db.get("p")).toBeUndefined();
  expect((await db.load()).projects).toEqual([]);
  expect((await db.catalog()).projects[0]).toMatchObject({ id: "p", version: 1, status: "删除待完成" });
  expect((await db.deletionSnapshot("p"))?.project).toEqual(p);
  await db.close();
  const reopened = open();
  await reopened.beginDelete(confirmation);
  await reopened.finishDelete("p");
  await reopened.finishDelete("p");
  await reopened.archiveToolCall("p", tool);
  await reopened.recordJobState(job);
  expect(await reopened.deletionSnapshot("p")).toBeUndefined();
  expect(await reopened.deletionAssetIds("p")).toEqual([]);
  expect((await reopened.catalog()).projects).toEqual([]);
  expect((await reopened.loadChat({ projectId: "p" })).messages).toEqual([]);
  expect((await reopened.loadNodeHistory({ projectId: "p" })).entries).toEqual([]);
  expect(await reopened.loadToolHistory({ projectId: "p", requestId: "r" })).toEqual([]);
  await expect(reopened.save({ project: p, expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_ARCHIVED" });
  expect((await reopened.load({ projects: [p], pending: { project: p, expectedVersion: 1 }, currentProjectId: "p" })).projects).toEqual([]);
  await expect(reopened.appendChat({ projectId: "p", messages: [{ id: "late", role: "user", text: "late" }] })).rejects.toMatchObject({ code: "PROJECT_ARCHIVED" });
});
