import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { removeTestDatabase } from "./removeTestDatabase";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createClient } from "@libsql/client/sqlite3";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { acquireProjectDatabase,createProjectDatabase } from "../projectDatabase";
const NOW = "2026-09-15T00:00:00Z";
it('recovers transient Windows open errors, bounds retries and does not retry permission failures',async()=>{
  let count=0;
  const busy=Object.assign(Error('busy'),{code:'EBUSY'});
  const value=await acquireProjectDatabase(async()=>{if(++count<3)throw busy;return 'ready';});
  expect(value).toBe('ready');expect(count).toBe(3);
  count=0;
  await expect(acquireProjectDatabase(async()=>{count++;throw busy;})).rejects.toBe(busy);
  expect(count).toBe(4);
  count=0;
  await expect(acquireProjectDatabase(async()=>{count++;throw Object.assign(Error('permission denied'),{code:'EPERM'});})).rejects.toThrow('permission denied');
  expect(count).toBe(1);
});
it('allows reinitialization on the same handle after an early path failure',async()=>{
  const parent=path.join(directory,'nested');
  const fs=await import('node:fs/promises');
  await fs.writeFile(parent,'collision');
  const db=createProjectDatabase(path.join(parent,'projects.sqlite'));stores.push(db);
  await expect(db.initialize()).rejects.toBeDefined();
  await fs.unlink(parent);
  await db.initialize();
  expect((await db.save({project:project(),expectedVersion:null})).version).toBe(1);
});
const project = (id = "p", title = "Video") => createEmptyVideoProject({ id, title, prompt: "Product ad", createdAt: NOW, initialRevisionId: "r" });
let directory: string;
let stores: ReturnType<typeof createProjectDatabase>[];
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-project-db-")); stores = []; });
afterEach(async () => {
  for (const store of stores) await store.close();
  await removeTestDatabase(directory);
});
function open(filename = path.join(directory, "projects.sqlite")) { const store = createProjectDatabase(filename); stores.push(store); return store; }
describe("local SQLite project library", () => {
  it("creates a missing data directory with the versioned schema before saving, then reopens the same library", async () => {
    const filename = path.join(directory, "漫剧 #100%", "data", "projects.sqlite");
    const db = open(filename);
    expect(await db.load()).toEqual({ projects: [], warnings: [] });
    expect((await stat(filename)).isFile()).toBe(true);
    const inspect = createClient({ url: pathToFileURL(filename).href });
    try {
      const tables = (await inspect.execute("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name")).rows.map(row => String(row.name));
      expect(tables).toEqual(expect.arrayContaining(["projects", "project_revisions", "project_meta", "studio_chat_messages"]));
      expect((await inspect.execute("SELECT value FROM project_meta WHERE key='schema_version'")).rows[0]?.value).toBe("1");
    } finally { inspect.close(); }
    const saved = await db.save({ project: project(), expectedVersion: null, makeActive: true });
    await db.close();
    expect(await open(filename).load()).toEqual({ activeProjectId: "p", projects: [saved], warnings: [] });
  });
  it("persists a complete project and reopens it without browser storage", async () => {
    const p = project(); p.graph.viewport = { x: 123, y: 456, zoom: 0.8 };
    p.graph.nodes.push({ id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", inputs: {}, params: { prompt: "Product" }, position: { x: 0, y: 0 }, approval: "approved", status: "running", jobId: "original-job", outputAssetIds: [] });
    const db = open(); await db.save({ project: p, expectedVersion: null, makeActive: true }); await db.close();
    const reopened = open(); const library = await reopened.load();
    expect(library.activeProjectId).toBe("p"); expect(library.projects[0].project).toEqual(p); expect(library.projects[0].version).toBe(1);
    expect((await readFile(path.join(directory, "projects.sqlite"))).subarray(0, 16).toString()).toBe("SQLite format 3\0");
    if (process.platform !== "win32") expect((await stat(path.join(directory, "projects.sqlite"))).mode & 0o777).toBe(0o600);
  });
  it("is idempotent for identical saves and rejects stale overwrites", async () => {
    const db = open(); const initial = await db.save({ project: project(), expectedVersion: null });
    expect((await db.save({ project: project(), expectedVersion: initial.version })).version).toBe(1);
    const changed = project("p", "Newer"); expect((await db.save({ project: changed, expectedVersion: 1 })).version).toBe(2);
    await expect(db.save({ project: project("p", "Stale"), expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
    expect((await db.get("p"))?.project.title).toBe("Newer");
  });
  it("serializes simultaneous writes and rejects the second stale edit", async () => {
    const db = open(); await db.save({ project: project(), expectedVersion: null });
    const results = await Promise.allSettled([
      db.save({ project: project("p", "First edit"), expectedVersion: 1 }),
      db.save({ project: project("p", "Second edit"), expectedVersion: 1 })
    ]);
    expect(results.filter(r => r.status === "fulfilled")).toHaveLength(1);
    expect((results[1] as PromiseRejectedResult).reason.code).toBe("PROJECT_CONFLICT");
    expect((await db.get("p"))?.project.title).toBe("First edit");
  });
  it("finishes queued commits before closing the database", async () => {
    const db = open(); const saving = db.save({ project: project(), expectedVersion: null });
    await db.close(); await saving;
    expect((await open().get("p"))?.project.title).toBe("Video");
  });
  it("protects changes made by another SQLite connection", async () => {
    const first = open(); await first.save({ project: project(), expectedVersion: null });
    const second = open(); expect((await second.get("p"))?.version).toBe(1);
    await first.save({ project: project("p", "Window A"), expectedVersion: 1 });
    await expect(second.save({ project: project("p", "Window B"), expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
    expect((await second.get("p"))?.project.title).toBe("Window A");
  });
  it("migrates a legacy chat table without losing its existing messages", async () => {
    const filename = path.join(directory, "projects.sqlite");
    const legacy = createClient({ url: pathToFileURL(filename).href });
    try {
      await legacy.execute("CREATE TABLE studio_chat_messages (sequence INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, local_command INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(project_id,id))");
      await legacy.execute({ sql: "INSERT INTO studio_chat_messages(project_id,id,role,text,local_command,created_at) VALUES(?,?,?,?,?,?)", args: ["legacy", "m1", "user", "旧消息仍在", 0, NOW] });
      await legacy.execute("PRAGMA user_version=1");
    } finally { legacy.close(); }
    const db = open(filename);
    const page = await db.loadChat({ projectId: "legacy" });
    expect(page.messages).toEqual([{ id: "m1", role: "user", text: "旧消息仍在", sequence: 1, createdAt: NOW }]);
    const inspect = createClient({ url: pathToFileURL(filename).href });
    try {
      const columns = (await inspect.execute("PRAGMA table_info(studio_chat_messages)")).rows.map(row => String(row.name));
      expect(columns).toContain("conversation_id");
      expect((await inspect.execute("SELECT conversation_id FROM studio_chat_messages WHERE id='m1'")).rows[0]?.conversation_id).toBe("");
    } finally { inspect.close(); }
  });
  it("migrates legacy snapshots once without overwriting an existing newer database row", async () => {
    const db = open(); await db.load({ projects: [project()], currentProjectId: "p" });
    await db.save({ project: project("p", "Database newer"), expectedVersion: 1 });
    const library = await db.load({ projects: [project("p", "Old browser cache")] });
    expect(library.projects[0].project.title).toBe("Database newer"); expect(library.activeProjectId).toBe("p");
  });
  it("archives history without deleting its snapshot and prevents legacy resurrection", async () => {
    const db = open(); await db.load({ projects: [project("current"), project("old")], currentProjectId: "current" });
    expect(await db.hasActiveProject("old")).toBe(true);
    expect(await db.hasActiveProject("missing")).toBe(false);
    await db.remove({ id: "old", expectedVersion: 1 });
    expect(await db.hasActiveProject("old")).toBe(false);
    const library = await db.load({ projects: [project("old")] });
    expect(library.projects.map(p => p.project.id)).toEqual(["current"]);
    await expect(db.save({ project: project("old"), expectedVersion: 2 })).rejects.toMatchObject({ code: "PROJECT_ARCHIVED" });
  });
  it("migrates removal tombstones but does not archive an already stored database project", async () => {
    const db = open(); await db.save({ project: project("existing"), expectedVersion: null });
    const library = await db.load({ projects: [project("old")], removedIds: ["old", "existing"] });
    expect(library.projects.map(p => p.project.id)).toEqual(["existing"]);
  });
  it("never removes the active project or a changed version", async () => {
    const db = open(); await db.load({ projects: [project("current"), project("old")], currentProjectId: "current" });
    await expect(db.remove({ id: "current", expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_ACTIVE" });
    await db.save({ project: project("old", "edited"), expectedVersion: 1 });
    await expect(db.remove({ id: "old", expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
  });
  it("replays an acknowledged-version emergency backup but keeps a conflicting one out of the database", async () => {
    const db = open(); await db.save({ project: project(), expectedVersion: null });
    const replay = await db.load({ pending: { project: project("p", "Recovered edits"), expectedVersion: 1 } });
    expect(replay.projects[0].project.title).toBe("Recovered edits");
    const conflict = await db.load({ pending: { project: project("p", "Stale recovery"), expectedVersion: 1 } });
    expect(conflict.warnings).toHaveLength(1); expect(conflict.projects[0].project.title).toBe("Recovered edits");
  });
  it("keeps the latest twenty revision snapshots while retaining all projects", async () => {
    const db = open(); let version: number | null = null;
    for (let i = 0; i < 24; i++) version = (await db.save({ project: project("p", `Revision ${i}`), expectedVersion: version })).version;
    const inspect = createClient({ url: pathToFileURL(path.join(directory, "projects.sqlite")).href });
    try { expect(Number((await inspect.execute("SELECT COUNT(*) AS count FROM project_revisions WHERE project_id='p'")).rows[0].count)).toBe(20); }
    finally { inspect.close(); }
  });
  it("parameterizes strings and validates invalid snapshots before writes", async () => {
    const db = open(); const title = "O'Reilly'); DROP TABLE projects; --";
    await db.save({ project: project("p", title), expectedVersion: null });
    expect((await db.get("p"))?.project.title).toBe(title);
    await expect(db.save({ project: {} as never, expectedVersion: 1 })).rejects.toThrow();
    await expect(db.load({ projects: [project("new"), {} as never] })).rejects.toThrow();
    expect(await db.get("new")).toBeUndefined();
  });
  it("does not overwrite databases from future versions", async () => {
    const filename = path.join(directory, "projects.sqlite");
    const db = open(filename); await db.save({ project: project(), expectedVersion: null }); await db.close();
    const inspect = createClient({ url: pathToFileURL(filename).href }); await inspect.execute("PRAGMA user_version=99"); inspect.close();
    await expect(open(filename).load()).rejects.toMatchObject({ code: "PROJECT_DATABASE_VERSION" });
    const verify = createClient({ url: pathToFileURL(filename).href });
    try { expect(Number((await verify.execute("PRAGMA user_version")).rows[0].user_version)).toBe(99); }
    finally { verify.close(); }
  });
});
