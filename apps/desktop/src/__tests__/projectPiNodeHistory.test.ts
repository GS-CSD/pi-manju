// @vitest-environment node
import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyVideoProject, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { createProjectDatabase } from "../projectDatabase";
let root: string; let stores: ReturnType<typeof createProjectDatabase>[];
const node = (title = "Image"): StudioNode => ({ id: "same-node", title, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, params: { prompt: "Keep" }, inputs: {}, approval: "required", status: "draft", outputAssetIds: [] });
const project = (id: string) => createEmptyVideoProject({ id, title: id, prompt: "Keep", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
function open() { const db = createProjectDatabase(path.join(root, "projects.sqlite")); stores.push(db); return db; }
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), "jarvis-project-pi-")); stores = []; });
afterEach(async () => { for (const db of stores) await db.close(); await removeTestDatabase(root); });
describe("project Pi identities and node history", () => {
  it("creates distinct stable identities and restores them after restart without copying context", async () => {
    const db = open(); await db.load({ projects: [project("a"), project("b")] });
    const a = await db.getProjectPiInstance("a"), b = await db.getProjectPiInstance("b");
    expect(a.instanceId).not.toBe(b.instanceId); expect(await db.getProjectPiInstance("a")).toEqual(a);
    await db.appendChat({ projectId: "a", messages: [{ id: "m", role: "user", text: "a only" }] });
    expect((await db.loadChat({ projectId: "b" })).messages).toEqual([]);
    await db.close(); const reopened = open(); expect(await reopened.getProjectPiInstance("a")).toEqual(a);
    await expect(reopened.getProjectPiInstance("missing")).rejects.toMatchObject({ code: "PROJECT_INVALID" });
  });
  it("records create/change/delete snapshots per project and refuses cross-project detail reads", async () => {
    const db = open(), a = project("a"), b = project("b"); a.graph.nodes = [node()]; b.graph.nodes = [node("B")];
    await db.load({ projects: [a, b] });
    const edited = structuredClone(a); edited.graph.nodes[0].title = "Updated";
    await db.save({ project: edited, expectedVersion: 1 });
    await db.save({ project: edited, expectedVersion: 2 }); // unchanged = no duplicate event
    const removed = structuredClone(edited); removed.graph.nodes = [];
    await db.save({ project: removed, expectedVersion: 2 });
    const history = await db.loadNodeHistory({ projectId: "a", nodeId: "same-node" });
    expect(history.entries.map(entry => entry.kind)).toEqual(["deleted", "updated", "created"]);
    expect(history.entries[1].changedFields).toEqual(["title"]);
    expect((await db.loadNodeHistory({ projectId: "b" })).entries).toHaveLength(1);
    const detail = await db.getNodeHistoryDetail({ projectId: "a", sequence: history.entries[0].sequence });
    expect(detail?.snapshot).toMatchObject({ node: { title: "Updated" } });
    expect(await db.getNodeHistoryDetail({ projectId: "b", sequence: history.entries[0].sequence })).toBeUndefined();
  });
  it("captures connection-only changes for both endpoint nodes", async () => {
    const db = open(), a = project("a"); a.graph.nodes = [node(), { ...node("Other"), id: "other-node" }];
    await db.save({ project: a, expectedVersion: null });
    const connected = structuredClone(a); connected.graph.edges = [{ id: "edge", sourceNodeId: "same-node", sourcePortId: "image", targetNodeId: "other-node", targetPortId: "reference" }];
    await db.save({ project: connected, expectedVersion: 1 });
    const history = await db.loadNodeHistory({ projectId: "a" });
    expect(history.entries.slice(0, 2).map(entry => entry.changedFields)).toEqual([["connections"], ["connections"]]);
  });
  it("rolls back history on conflicting saves and uses stable project-scoped pagination", async () => {
    const db = open(), a = project("a"); a.graph.nodes = [node()]; await db.save({ project: a, expectedVersion: null });
    const edited = structuredClone(a); edited.graph.nodes[0].position.x = 100;
    await db.save({ project: edited, expectedVersion: 1 });
    await expect(db.save({ project: a, expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
    const recent = await db.loadNodeHistory({ projectId: "a", limit: 1 }); expect(recent.hasMore).toBe(true);
    const older = await db.loadNodeHistory({ projectId: "a", before: recent.nextBefore, limit: 1 }); expect(older.entries[0].kind).toBe("created"); expect(older.hasMore).toBe(false);
    expect((await db.loadNodeHistory({ projectId: "a" })).entries).toHaveLength(2);
  });
  it("stores only lightweight execution evidence and deduplicates snapshots", async () => {
    const db = open(); await db.save({ project: project("a"), expectedVersion: null });
    const job = { id: "job", projectId: "a", nodeId: "same-node", revisionId: "r", status: "running", capabilityId: "image.generate", modelId: "model", attempts: 1, retryCount: 0, createdAt: "2026-09-15T00:00:00Z", updatedAt: "2026-09-15T00:00:01Z", outputs: [], requestSummary: { origin: "secret-origin" }, error: { message: "private-provider-body" } } as unknown as VideoStudioJob;
    await db.recordJobState(job); await db.recordJobState(job);
    await db.recordJobState({ ...job, status: "succeeded", updatedAt: "2026-09-15T00:00:02Z" });
    const history = await db.loadNodeHistory({ projectId: "a" }); expect(history.entries.map(entry => entry.status)).toEqual(["succeeded", "running"]);
    const detail = await db.getNodeHistoryDetail({ projectId: "a", sequence: history.entries[0].sequence });
    expect(JSON.stringify(detail)).not.toMatch(/secret-origin|private-provider-body/);
    expect((await db.get("a"))?.version).toBe(1);
  });
});
