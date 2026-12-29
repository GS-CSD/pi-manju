// @vitest-environment node
import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../projectDatabase";
let directory: string;
let stores: ReturnType<typeof createProjectDatabase>[];
const p = (id: string) => createEmptyVideoProject({ id, title: id, prompt: "Keep", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
const m = (id: string, text = id) => ({ id, role: "user" as const, text });
function open() { const db = createProjectDatabase(path.join(directory, "projects.sqlite")); stores.push(db); return db; }
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-chat-db-")); stores = []; });
afterEach(async () => { for (const db of stores) await db.close(); await removeTestDatabase(directory); });
describe("SQLite Studio conversations", () => {
  it("survives restart, isolates projects and does not alter project revisions", async () => {
    const db = open(); await db.load({ projects: [p("a"), p("b")], currentProjectId: "a" });
    const before = await db.get("a");
    await db.appendChat({ projectId: "a", messages: [m("one", "你好 ' SELECT * FROM projects;"), { id: "two", role: "assistant", text: "只展示，未执行" }] });
    await db.appendChat({ projectId: "b", messages: [m("one", "另一项目")] });
    expect(await db.get("a")).toEqual(before); await db.close();
    const reopened = open();
    expect((await reopened.loadChat({ projectId: "a" })).messages.map(message => message.text)).toEqual(["你好 ' SELECT * FROM projects;", "只展示，未执行"]);
    expect((await reopened.loadChat({ projectId: "b" })).messages[0].text).toBe("另一项目");
    expect((await reopened.load()).activeProjectId).toBe("a");
  });
  it("appends idempotently across connections and refuses collisions atomically", async () => {
    const db = open(); await db.save({ project: p("a"), expectedVersion: null });
    await db.appendChat({ projectId: "a", messages: [m("one")] });
    const second = open(); await second.appendChat({ projectId: "a", messages: [m("one")] });
    await expect(second.appendChat({ projectId: "a", messages: [m("two"), m("one", "overwrite")] })).rejects.toMatchObject({ code: "CHAT_CONFLICT" });
    expect((await db.loadChat({ projectId: "a" })).messages.map(message => message.id)).toEqual(["one"]);
  });
  it("pages in chronological order with a stable older-message cursor", async () => {
    const db = open(); await db.save({ project: p("a"), expectedVersion: null });
    await db.appendChat({ projectId: "a", messages: Array.from({ length: 8 }, (_, i) => m(String(i))) });
    const recent = await db.loadChat({ projectId: "a", limit: 3 });
    expect(recent.messages.map(message => message.id)).toEqual(["5", "6", "7"]); expect(recent.hasMore).toBe(true);
    await db.appendChat({ projectId: "a", messages: [m("8")] });
    const older = await db.loadChat({ projectId: "a", limit: 3, before: recent.nextBefore });
    expect(older.messages.map(message => message.id)).toEqual(["2", "3", "4"]);
    const first = await db.loadChat({ projectId: "a", limit: 3, before: older.nextBefore });
    expect(first.messages.map(message => message.id)).toEqual(["0", "1"]); expect(first.hasMore).toBe(false);
  });
  it("validates size/roles/unknown fields and refuses missing or archived projects", async () => {
    const db = open(); await db.load({ projects: [p("a"), p("b")], currentProjectId: "a" });
    await expect(db.appendChat({ projectId: "missing", messages: [m("one")] })).rejects.toMatchObject({ code: "PROJECT_INVALID" });
    await expect(Promise.resolve().then(() => db.appendChat({ projectId: "a", messages: [{ ...m("one"), role: "tool" as never }] }))).rejects.toMatchObject({ code: "PROJECT_INVALID" });
    await expect(Promise.resolve().then(() => db.appendChat({ projectId: "a", messages: [{ ...m("one"), capabilityToken: "not allowed" } as never] }))).rejects.toMatchObject({ code: "PROJECT_INVALID" });
    await expect(db.appendChat({ projectId: "a", messages: Array.from({ length: 101 }, (_, i) => m(String(i))) })).rejects.toMatchObject({ code: "PROJECT_INVALID" });
    await expect(db.loadChat({ projectId: "a", limit: 101 })).rejects.toMatchObject({ code: "PROJECT_INVALID" });
    await db.remove({ id: "b", expectedVersion: 1 });
    await expect(db.appendChat({ projectId: "b", messages: [m("one")] })).rejects.toMatchObject({ code: "PROJECT_ARCHIVED" });
  });
});

it("keeps the original thread, scopes pagination and lists new threads after restart", async () => {
  const db = open(), projectId = "a", conversationId = "chat_2";
  await db.save({project:p(projectId),expectedVersion:null});
  await db.appendChat({projectId,messages:[m("old")]});
  await db.appendChat({projectId,conversationId,messages:[m("new"),m("next")]});
  await db.appendChat({projectId,messages:[m("last")]});
  await expect(db.appendChat({projectId,conversationId,messages:[m("old")]})).rejects.toMatchObject({code:"CHAT_CONFLICT"});
  await db.close();
  const store = open();
  const page = await store.loadChat({projectId, conversationId, limit:1});
  expect(page.conversations).toEqual([{id:"",title:"old"},{id:conversationId,title:"new"}]);
  expect(page.messages.map(m=>m.id)).toEqual(["next"]);
  expect((await store.loadChat({projectId,conversationId,before:page.nextBefore})).messages.map(m=>m.id)).toEqual(["new"]);
  expect((await store.loadChat({projectId})).messages.map(m=>m.id)).toEqual(["old","last"]);
  await expect(store.loadChat({projectId,conversationId:"../bad"})).rejects.toMatchObject({code:"PROJECT_INVALID"});
});
