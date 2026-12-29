import { isConversationId } from "./studioConversation";
import type { PiToolAudit } from "./agent/tools/systemTools";
import { mkdir, chmod } from "node:fs/promises";
import { buildScriptWorkflow } from "./scriptWorkflow";
import { scriptSource, validateScriptAnalysis } from "./scriptAnalysis";
import { applyProjectPatch, createVideoStudioCapabilityRegistry } from "@jarvis/runtime/videoStudio/browser";
import { scriptPlanningRepository } from "./scriptPlanningLedger";
import { imageBlasterJobRepository } from "./imageBlasterJobs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash, randomUUID } from "node:crypto";
import { createClient } from "@libsql/client/sqlite3";
import type { Client, Transaction } from "@libsql/client";
import { parseVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import { projectCard, type ProjectCatalogInput, type ProjectCatalog } from "./studioProjectInfo";
import { captureNodeChanges, captureJobState, type ProjectPiInstance, type LoadNodeHistoryInput, type NodeHistoryEntry, type NodeHistoryPage, type NodeHistoryDetail } from "./canvas/history/studioNodeHistory";

/** v2 counts are unknown until execution; version listings use 0, not source-derived claims. */
export type ModelingVersion = { sequence:number; version:number; createdAt:string; parentVersion?:number; request?:string; objects:number; cameras:number };
export type StoredStudioProject = { project: VideoProject; version: number; savedAt: string };
export type ProjectLibrary = { projects: StoredStudioProject[]; activeProjectId?: string; warnings: string[] };
export type LoadProjectLibraryInput = { projects?: VideoProject[]; removedIds?: string[]; currentProjectId?: string; pending?: SaveStoredProjectInput };
export type SaveStoredProjectInput = { project: VideoProject; expectedVersion: number | null; makeActive?: boolean };
export type RemoveStoredProjectInput = { id: string; expectedVersion: number };
export type DeleteStoredProjectInput = RemoveStoredProjectInput & { confirmationTitle: string };
export type StudioChatMessage = { id: string; role: "user" | "assistant" | "system"; text: string; localCommand?: boolean };
export type StoredStudioChatMessage = StudioChatMessage & { sequence: number; createdAt: string };
export type StudioConversation = { id: string; title: string };
export type StudioChatPage = { conversations?: StudioConversation[]; messages: StoredStudioChatMessage[]; hasMore: boolean; nextBefore?: number };
export type LoadStudioChatInput = { conversationId?: string; projectId: string; before?: number; limit?: number };
export type AppendStudioChatInput = { conversationId?: string; projectId: string; messages: StudioChatMessage[] };
export class ProjectDatabaseError extends Error {
  constructor(public readonly code: "PROJECT_CONFLICT" | "PROJECT_ARCHIVED" | "PROJECT_INVALID" | "PROJECT_ACTIVE" | "PROJECT_DATABASE_VERSION" | "CHAT_CONFLICT", message: string) { super(message); }
}

const PROJECT_DATABASE_INIT_MESSAGES = {
  permission: "无法访问本机项目数据库，请检查数据目录权限。",
  locked: "本机项目数据库正被其他进程占用，请关闭冲突进程后重试。",
  version: "项目数据库版本较新，已禁止覆盖，请使用匹配版本的客户端。",
  corrupt: "本机项目数据库已损坏或格式无效，请先备份数据库后再处理。",
  path: "本机项目数据库路径与现有文件或目录冲突，请检查数据目录。",
  space: "本机磁盘空间不足，无法初始化项目数据库，请释放空间后重试。",
  unknown: "本机项目数据库初始化失败，请检查数据目录、权限和磁盘状态。"
} as const;

export function projectDatabaseInitMessage(error: unknown): string {
  if (error instanceof ProjectDatabaseError && error.code === "PROJECT_DATABASE_VERSION") return PROJECT_DATABASE_INIT_MESSAGES.version;
  const value = error && typeof error === "object" ? error as { code?: unknown; message?: unknown } : undefined;
  const code = typeof value?.code === "string" ? value.code.toUpperCase() : "";
  const message = typeof value?.message === "string" ? value.message.toLowerCase() : String(error ?? "").toLowerCase();
  if (["ENOSPC", "SQLITE_FULL"].includes(code) || /database or disk is full|disk full|no space left/.test(message)) return PROJECT_DATABASE_INIT_MESSAGES.space;
  if (["EACCES", "EPERM", "SQLITE_PERM", "SQLITE_READONLY", "SQLITE_AUTH"].includes(code) || /permission denied|access denied|readonly|read-only/.test(message)) return PROJECT_DATABASE_INIT_MESSAGES.permission;
  if (["SQLITE_BUSY", "SQLITE_LOCKED", "EBUSY"].includes(code) || /database is locked|database table is locked|resource busy/.test(message)) return PROJECT_DATABASE_INIT_MESSAGES.locked;
  if (["EEXIST", "ENOTDIR", "EISDIR"].includes(code) || /not a directory|is a directory|path.*conflict/.test(message)) return PROJECT_DATABASE_INIT_MESSAGES.path;
  if (["SQLITE_CORRUPT", "SQLITE_NOTADB"].includes(code) || /database disk image is malformed|file is not a database|malformed database/.test(message)) return PROJECT_DATABASE_INIT_MESSAGES.corrupt;
  return PROJECT_DATABASE_INIT_MESSAGES.unknown;
}
const invalid = () => new ProjectDatabaseError("PROJECT_INVALID", "项目存储请求无效，原数据未修改。");
function identifier(value: unknown): string { if (typeof value !== "string" || !value || value.length > 200) throw invalid(); return value; }
function version(value: unknown): number | null { if (value === null) return null; if (!Number.isSafeInteger(value) || (value as number) < 1) throw invalid(); return value as number; }
function snapshot(value: unknown) {
  let project: VideoProject;
  try { project = parseVideoProject(value); } catch { throw invalid(); }
  const json = JSON.stringify(project);
  if (Buffer.byteLength(json) > 2 * 1024 * 1024) throw invalid();
  return { project, json, digest: createHash("sha256").update(json).digest("hex") };
}

// Retry only initialization and acquisition. A transaction body or a commit may
// already have taken effect and must never be replayed after a failed response.
export async function acquireProjectDatabase<T>(open:()=>Promise<T>):Promise<T>{
  const started=Date.now();
  for(let attempt=0;;attempt++){
    try{return await open();}
    catch(error){
      if(attempt>=3||Date.now()-started>=1000||projectDatabaseInitMessage(error)!==PROJECT_DATABASE_INIT_MESSAGES.locked)throw error;
      await new Promise(resolve=>setTimeout(resolve,50*(2**attempt)));
    }
  }
}

/** Local SQLite, parameterized statements, durable transactions and optimistic concurrency. */
export function createProjectDatabase(filename: string) {
  let client: Client | undefined;
  let ready: Promise<Client> | undefined;
  let writes: Promise<unknown> = Promise.resolve();
  const initialize = () => ready ??= acquireProjectDatabase(async () => {
    await mkdir(path.dirname(filename), { recursive: true, mode: 0o700 });
    const db = createClient({ url: pathToFileURL(filename).href }); client = db;
    try {
      await chmod(filename, 0o600);
      await db.execute("PRAGMA busy_timeout=5000");
      const v = Number((await db.execute("PRAGMA user_version")).rows[0].user_version);
      if (v > 1) throw new ProjectDatabaseError("PROJECT_DATABASE_VERSION", "项目数据库版本较新，已禁止覆盖，请使用匹配版本的客户端。");
      await db.execute("PRAGMA journal_mode=WAL");
      await db.execute("PRAGMA synchronous=FULL");
      await db.batch([
        "CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, title TEXT NOT NULL, snapshot TEXT, digest TEXT, version INTEGER NOT NULL, updated_at TEXT NOT NULL, saved_at TEXT NOT NULL, archived_at TEXT)",
        "CREATE TABLE IF NOT EXISTS project_revisions (project_id TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL, saved_at TEXT NOT NULL, PRIMARY KEY(project_id, version))",
        "CREATE TABLE IF NOT EXISTS project_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)",
        "INSERT OR IGNORE INTO project_meta(key,value) VALUES('schema_version','1')",
        "CREATE INDEX IF NOT EXISTS projects_recent ON projects(archived_at, updated_at DESC)",
        "CREATE TABLE IF NOT EXISTS studio_chat_messages (sequence INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, id TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, local_command INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(project_id,id))",
        "CREATE TABLE IF NOT EXISTS studio_tool_history (sequence INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, request_id TEXT NOT NULL, record TEXT NOT NULL)",
        "CREATE INDEX IF NOT EXISTS studio_tool_history_by_request ON studio_tool_history(project_id,request_id,sequence DESC)",
        "CREATE INDEX IF NOT EXISTS studio_chat_recent ON studio_chat_messages(project_id,sequence DESC)",
        "CREATE TABLE IF NOT EXISTS project_agents (project_id TEXT PRIMARY KEY, instance_id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS studio_node_history (sequence INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, node_id TEXT NOT NULL, event_key TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, project_version INTEGER, created_at TEXT NOT NULL, changed_fields TEXT NOT NULL, status TEXT, job_id TEXT, snapshot TEXT NOT NULL, UNIQUE(project_id,event_key))",
        "CREATE INDEX IF NOT EXISTS studio_node_history_recent ON studio_node_history(project_id,node_id,sequence DESC)",
        "CREATE TABLE IF NOT EXISTS image_blaster_drafts (project_id TEXT PRIMARY KEY, version INTEGER NOT NULL, snapshot TEXT NOT NULL)",
        "CREATE TABLE IF NOT EXISTS image_blaster_jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, work_key TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL, UNIQUE(project_id,work_key))",
        "CREATE TABLE IF NOT EXISTS script_planning_ledgers (project_id TEXT NOT NULL, source_node_id TEXT NOT NULL, source_hash TEXT NOT NULL, snapshot TEXT NOT NULL, PRIMARY KEY(project_id,source_node_id,source_hash))",
        "PRAGMA user_version=1"
      ], "write");
      // Old messages retain the original project conversation and sequence numbers.
      const migration = await db.transaction("write");
      try {
        const columns = await migration.execute("PRAGMA table_info(studio_chat_messages)");
        if (!columns.rows.some(row => row.name === "conversation_id")) {
          await migration.execute("ALTER TABLE studio_chat_messages ADD COLUMN conversation_id TEXT NOT NULL DEFAULT ''");
        }
        await migration.execute("CREATE INDEX IF NOT EXISTS studio_chat_threads ON studio_chat_messages(project_id,conversation_id,sequence DESC)");
        await migration.commit();
      } finally { migration.close(); }
      return db;
    } catch (error) { db.close(); client = undefined; throw error; }
  }).catch(error=>{ready=undefined;throw error;});
  function transaction<T>(operation: (tx: Transaction) => Promise<T>): Promise<T> {
    const pending = writes.then(async () => {
      const db=await initialize();
      const tx=await acquireProjectDatabase(()=>db.transaction("write"));
      try { const result = await operation(tx); await tx.commit(); return result; }
      catch (error) { if (!tx.closed) await tx.rollback(); throw error; }
      finally { tx.close(); }
    });
    writes = pending.catch(() => undefined);
    return pending;
  }
  async function deletionState(db: Client | Transaction, id: string) {
    return (await db.execute({ sql: "SELECT value FROM project_meta WHERE key=?", args: [`deletion:${id}`] })).rows[0]?.value;
  }
  async function ensureNodeHistory(tx: Transaction, id: string) {
    if (await deletionState(tx, id)) return;
    if ((await tx.execute({ sql: "SELECT value FROM project_meta WHERE key=?", args: [`node-history:${id}`] })).rows.length) return;
    const row = (await tx.execute({ sql: "SELECT snapshot,version,saved_at FROM projects WHERE id=? AND snapshot IS NOT NULL", args: [id] })).rows[0];
    if (!row) return;
    const revisions = (await tx.execute({ sql: "SELECT snapshot,version,saved_at FROM project_revisions WHERE project_id=? ORDER BY version ASC", args: [id] })).rows;
    let previous: VideoProject | undefined;
    for (const revision of revisions.length ? revisions : [row]) {
      const next = parseVideoProject(JSON.parse(String(revision.snapshot)));
      await captureNodeChanges(tx, previous, next, Number(revision.version), String(revision.saved_at), !previous);
      previous = next;
    }
    await tx.execute({ sql: "INSERT INTO project_meta(key,value) VALUES(?,?)", args: [`node-history:${id}`, new Date().toISOString()] });
  }
  async function instance(tx: Transaction, id: string): Promise<ProjectPiInstance> {
    const project = (await tx.execute({ sql: "SELECT id FROM projects WHERE id=? AND archived_at IS NULL", args: [id] })).rows[0];
    if (!project) throw invalid();
    await tx.execute({ sql: "INSERT OR IGNORE INTO project_agents(project_id,instance_id,created_at) VALUES(?,?,?)", args: [id, `pi_${randomUUID()}`, new Date().toISOString()] });
    const row = (await tx.execute({ sql: "SELECT * FROM project_agents WHERE project_id=?", args: [id] })).rows[0];
    return { projectId: id, instanceId: String(row.instance_id), createdAt: String(row.created_at) };
  }
  function historyEntry(row: Record<string, unknown>): NodeHistoryEntry {
    return { sequence: Number(row.sequence), projectId: String(row.project_id), nodeId: String(row.node_id), title: String(row.title), kind: String(row.kind) as NodeHistoryEntry["kind"], ...(row.project_version !== null ? { projectVersion: Number(row.project_version) } : {}), createdAt: String(row.created_at), changedFields: JSON.parse(String(row.changed_fields)), ...(row.status ? { status: String(row.status) } : {}), ...(row.job_id ? { jobId: String(row.job_id) } : {}) };
  }
  async function store(tx: Transaction, input: SaveStoredProjectInput): Promise<StoredStudioProject> {
    if (!input || typeof input !== "object") throw invalid();
    const data = snapshot(input.project); identifier(data.project.id); const expected = version(input.expectedVersion);
    const existing = (await tx.execute({ sql: "SELECT snapshot, digest, version, archived_at FROM projects WHERE id=?", args: [data.project.id] })).rows[0];
    if (existing?.archived_at) throw new ProjectDatabaseError("PROJECT_ARCHIVED", "项目已从数据库列表归档，不能由旧页面自动复活。");
    if (existing && existing.digest !== data.digest && Number(existing.version) !== expected || !existing && expected !== null) {
      throw new ProjectDatabaseError("PROJECT_CONFLICT", "数据库中已有更新的项目版本，未覆盖。请先导出当前编辑，再重新打开数据库版本。");
    }
    const savedAt = new Date().toISOString();
    const next = existing ? Number(existing.version) + (existing.digest === data.digest ? 0 : 1) : 1;
    if (!existing || existing.digest !== data.digest) {
      if (existing) await ensureNodeHistory(tx, data.project.id);
      await captureNodeChanges(tx, existing?.snapshot ? parseVideoProject(JSON.parse(String(existing.snapshot))) : undefined, data.project, next, savedAt);
      if (!existing) await tx.execute({ sql: "INSERT OR IGNORE INTO project_meta(key,value) VALUES(?,?)", args: [`node-history:${data.project.id}`, savedAt] });
      await tx.execute({ sql: "INSERT INTO projects(id,title,snapshot,digest,version,updated_at,saved_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,snapshot=excluded.snapshot,digest=excluded.digest,version=excluded.version,updated_at=excluded.updated_at,saved_at=excluded.saved_at", args: [data.project.id, data.project.title, data.json, data.digest, next, data.project.updatedAt, savedAt] });
      await tx.execute({ sql: "INSERT INTO project_revisions(project_id,version,snapshot,saved_at) VALUES(?,?,?,?)", args: [data.project.id, next, data.json, savedAt] });
      await tx.execute({ sql: "DELETE FROM project_revisions WHERE project_id=? AND version NOT IN (SELECT version FROM project_revisions WHERE project_id=? ORDER BY version DESC LIMIT 20)", args: [data.project.id, data.project.id] });
    }
    await instance(tx, data.project.id);
    if (input.makeActive) await tx.execute({ sql: "INSERT INTO project_meta(key,value) VALUES('active',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", args: [data.project.id] });
    const row = (await tx.execute({ sql: "SELECT saved_at FROM projects WHERE id=?", args: [data.project.id] })).rows[0];
    return { project: data.project, version: next, savedAt: String(row.saved_at) };
  }
  async function library(warnings: string[] = []): Promise<ProjectLibrary> {
    const db = await initialize();
    const active = (await db.execute("SELECT value FROM project_meta WHERE key='active'")).rows[0]?.value;
    const rows = (await db.execute({ sql: "SELECT snapshot, version, saved_at FROM projects WHERE archived_at IS NULL AND snapshot IS NOT NULL ORDER BY CASE WHEN id=? THEN 0 ELSE 1 END, updated_at DESC, saved_at DESC, id ASC LIMIT 20", args: [active ?? ""] })).rows;
    const projects: StoredStudioProject[] = [];
    for (const row of rows) {
      try { projects.push({ project: parseVideoProject(JSON.parse(String(row.snapshot))), version: Number(row.version), savedAt: String(row.saved_at) }); }
      catch { warnings.push("有数据库项目无法读取，原始记录未覆盖，请备份数据库。"); }
    }
    return { projects, ...(typeof active === "string" && projects.some(p => p.project.id === active) ? { activeProjectId: active } : {}), warnings };
  }
  return {
    initialize,
    async load(input: LoadProjectLibraryInput = {}): Promise<ProjectLibrary> {
      if (!input || typeof input !== "object" || input.projects && (!Array.isArray(input.projects) || input.projects.length > 25) || input.removedIds && (!Array.isArray(input.removedIds) || input.removedIds.length > 5000)) throw invalid();
      const projects = (input.projects ?? []).map(snapshot);
      const removed = (input.removedIds ?? []).map(identifier);
      const warnings: string[] = [];
      await transaction(async tx => {
        const at = new Date().toISOString();
        for (const id of removed) await tx.execute({ sql: "INSERT OR IGNORE INTO projects(id,title,version,updated_at,saved_at,archived_at) VALUES(?,?,1,?,?,?)", args: [id, "已移除项目", at, at, at] });
        for (const data of projects) {
          if (removed.includes(data.project.id)) continue;
          const exists = (await tx.execute({ sql: "SELECT id FROM projects WHERE id=?", args: [data.project.id] })).rows.length;
          if (!exists) await store(tx, { project: data.project, expectedVersion: null });
        }
        if (input.pending) {
          // Conflicts leave the client-side emergency backup intact; never overwrite newer DB data.
          try { await store(tx, input.pending); }
          catch (error) { if (error instanceof ProjectDatabaseError && ["PROJECT_CONFLICT", "PROJECT_ARCHIVED"].includes(error.code)) warnings.push("有未提交的本机编辑与数据库版本冲突，恢复备份已保留，请先导出备份后核对。"); else throw error; }
        }
        if (input.currentProjectId && !(await tx.execute("SELECT value FROM project_meta WHERE key='active'")).rows.length) {
          const id = identifier(input.currentProjectId);
          if ((await tx.execute({ sql: "SELECT id FROM projects WHERE id=? AND archived_at IS NULL", args: [id] })).rows.length) await tx.execute({ sql: "INSERT INTO project_meta(key,value) VALUES('active',?)", args: [id] });
        }
      });
      return library(warnings);
    },
    async catalog(input: ProjectCatalogInput = {}): Promise<ProjectCatalog> {
      if (!input || Object.keys(input).some(key => !["offset", "limit", "query"].includes(key))) throw invalid();
      const offset = input.offset ?? 0, limit = input.limit ?? 12, query = input.query ?? "";
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50 || typeof query !== "string" || query.length > 200) throw invalid();
      const db = await initialize(), args = [query.trim().replace(/[\\%_]/g, value => `\\${value}`)];
      const where = "(archived_at IS NULL OR EXISTS (SELECT 1 FROM project_meta WHERE key='deletion:' || projects.id AND value='pending')) AND snapshot IS NOT NULL AND title LIKE '%' || ? || '%' ESCAPE '\\'";
      const total = Number((await db.execute({ sql: `SELECT COUNT(*) AS total FROM projects WHERE ${where}`, args })).rows[0].total);
      const rows = (await db.execute({ sql: `SELECT snapshot,version,archived_at FROM projects WHERE ${where} ORDER BY updated_at DESC,id ASC LIMIT ? OFFSET ?`, args: [...args, limit, offset] })).rows;
      const active = (await db.execute("SELECT value FROM project_meta WHERE key='active'")).rows[0]?.value;
      const projects: ProjectCatalog["projects"] = [], warnings: string[] = [];
      for (const row of rows) {
        try { projects.push({ ...projectCard(parseVideoProject(JSON.parse(String(row.snapshot))), Number(row.version)), ...(row.archived_at ? { status: "删除待完成" } : {}) }); }
        catch { warnings.push("有项目记录无法读取，原始记录未覆盖；请备份数据库后核对。"); }
      }
      return { projects, total, offset, limit, ...(typeof active === "string" ? { activeProjectId: active } : {}), warnings };
    },
    ...imageBlasterJobRepository(transaction),
    ...scriptPlanningRepository(transaction),
    applyScriptPlanningBatch(input: {projectId:string;sourceNodeId:string;plan:unknown;sourceRequest:string;expectedVersion:number;baseRevision:string}) {
      return transaction(async tx=>{
        const row=(await tx.execute({sql:"SELECT snapshot,version,archived_at FROM projects WHERE id=?",args:[identifier(input.projectId)]})).rows[0];
        if(!row||row.archived_at)throw invalid();
        if(Number(row.version)!==input.expectedVersion)throw new ProjectDatabaseError("PROJECT_CONFLICT","项目版本已变化，未应用规划批次。");
        const current=parseVideoProject(JSON.parse(String(row.snapshot)));
        if(current.headRevision!==input.baseRevision)throw new ProjectDatabaseError("PROJECT_CONFLICT","画布版本已变化，未应用规划批次。");
        const proposal=buildScriptWorkflow(current,input.sourceNodeId,input.sourceNodeId,input.plan,input.sourceRequest);
        const source=scriptSource(current,input.sourceNodeId,input.sourceNodeId);
        const report=validateScriptAnalysis(current,input.sourceNodeId,input.sourceNodeId,(input.plan as {analysis:unknown}).analysis).report;
        const key={projectId:current.id,sourceNodeId:input.sourceNodeId,sourceHash:source.hash,totalLines:source.lines.length};
        const repository=scriptPlanningRepository(async operation=>operation(tx));
        const ledger=await repository.startScriptPlanning(key);
        const batchId=createHash('sha256').update(JSON.stringify(proposal)).digest('hex');
        const progress=report.characters.length?ledger:await repository.recordScriptPlanningBatch({...key,batchId,lineStart:report.coveredLineStart,lineEnd:report.coveredLineEnd,shotCount:(input.plan as {shots:unknown[]}).shots.length,expectedVersion:ledger.version});
        const next=applyProjectPatch(current,proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{revisionId:`planning_${randomUUID()}`,now:new Date().toISOString()}).project;
        const stored=await store(tx,{project:next,expectedVersion:input.expectedVersion});
        return {project:stored,ledger:progress};
      });
    },
    save(input: SaveStoredProjectInput) { return transaction(tx => store(tx, input)); },
    async workflowConnectionIds(id: string): Promise<string[]> {
      const result = await (await initialize()).execute({
        sql: `SELECT DISTINCT json_extract(n.value,'$.providerBinding.connectionId') AS connection
              FROM projects p, json_each(p.snapshot,'$.graph.nodes') n
              WHERE p.id=? AND p.archived_at IS NULL AND p.snapshot IS NOT NULL
                AND json_type(n.value,'$.providerBinding.connectionId')='text' LIMIT 128`,
        args: [identifier(id)]
      });
      return result.rows.map(row => String(row.connection));
    },
    async hasActiveProject(id: string): Promise<boolean> {
      const result = await (await initialize()).execute({
        sql: "SELECT 1 FROM projects WHERE id=? AND archived_at IS NULL AND snapshot IS NOT NULL", args: [identifier(id)]
      });
      return result.rows.length > 0;
    },
    async get(id: string): Promise<StoredStudioProject | undefined> {
      const row = (await (await initialize()).execute({ sql: "SELECT snapshot, version, saved_at FROM projects WHERE id=? AND archived_at IS NULL", args: [identifier(id)] })).rows[0];
      return row ? { project: parseVideoProject(JSON.parse(String(row.snapshot))), version: Number(row.version), savedAt: String(row.saved_at) } : undefined;
    },
    async beginDelete(input: DeleteStoredProjectInput): Promise<void> {
      if (!input || typeof input !== "object" || typeof input.confirmationTitle !== "string") throw invalid();
      const id = identifier(input.id), expected = version(input.expectedVersion);
      if (expected === null) throw invalid();
      await transaction(async tx => {
        const row = (await tx.execute({ sql: "SELECT snapshot,title,version FROM projects WHERE id=?", args: [id] })).rows[0];
        if (!row?.snapshot || Number(row.version) !== expected || row.title !== input.confirmationTitle) {
          throw new ProjectDatabaseError("PROJECT_CONFLICT", "项目版本或确认名称已变化，未删除。请刷新列表。");
        }
        if (await deletionState(tx, id) === "pending") return;
        const project = snapshot(JSON.parse(String(row.snapshot))).project;
        // Allow only known settled states; new or indeterminate execution states fail closed.
        const settled = new Set(["draft", "blocked", "succeeded", "failed", "cancelled", "stale", "cached"]);
        if (project.graph.nodes.some(node => !settled.has(node.status))) {
          throw new ProjectDatabaseError("PROJECT_ACTIVE", "项目仍有未结束任务，请先核对任务状态。");
        }
        const jobs = (await tx.execute({ sql: "SELECT snapshot FROM image_blaster_jobs WHERE project_id=?", args: [id] })).rows;
        for (const job of jobs) {
          let status: unknown;
          try { status = JSON.parse(String(job.snapshot)).status; } catch { throw invalid(); }
          if (!["succeeded", "failed", "rejected"].includes(String(status))) {
            throw new ProjectDatabaseError("PROJECT_ACTIVE", "项目仍有未结束的图片任务，请先核对任务状态。");
          }
        }
        await tx.execute({ sql: "UPDATE projects SET archived_at=? WHERE id=?", args: [new Date().toISOString(), id] });
        await tx.execute({ sql: "INSERT INTO project_meta(key,value) VALUES(?,'pending')", args: [`deletion:${id}`] });
        await tx.execute({ sql: "DELETE FROM project_meta WHERE key='active' AND value=?", args: [id] });
      });
    },
    async isDeleted(id: string): Promise<boolean> {
      return Boolean(await deletionState(await initialize(), identifier(id)));
    },
    async deletionSnapshot(id: string): Promise<StoredStudioProject | undefined> {
      const row = (await (await initialize()).execute({ sql: "SELECT snapshot,version,saved_at FROM projects WHERE id=? AND snapshot IS NOT NULL", args: [identifier(id)] })).rows[0];
      return row ? { project: snapshot(JSON.parse(String(row.snapshot))).project, version: Number(row.version), savedAt: String(row.saved_at) } : undefined;
    },
    async deletionAssetIds(id: string): Promise<string[]> {
      identifier(id);
      return transaction(async tx => {
        const sql = "SELECT snapshot FROM projects WHERE id=? AND snapshot IS NOT NULL UNION ALL SELECT snapshot FROM project_revisions WHERE project_id=?";
        const args = [id, id];
        const bounds = (await tx.execute({ sql: `SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(snapshot AS BLOB))),0) AS bytes FROM (${sql})`, args })).rows[0];
        if (Number(bounds.count) > 10000 || Number(bounds.bytes) > 64 * 1024 * 1024) throw invalid();
        const ids = new Set<string>();
        for (const row of (await tx.execute({ sql, args })).rows) {
          try { for (const assetId of Object.keys(snapshot(JSON.parse(String(row.snapshot))).project.assetIndex)) ids.add(assetId); }
          catch { throw invalid(); }
        }
        return [...ids];
      });
    },
    async otherProjectReferences(id: string): Promise<string[]> {
      identifier(id);
      return transaction(async tx => {
        const sources = [
          ["projects", "id", "snapshot"], ["project_revisions", "project_id", "snapshot"],
          ["studio_node_history", "project_id", "snapshot"], ["image_blaster_jobs", "project_id", "snapshot"],
          ["image_blaster_drafts", "project_id", "snapshot"], ["studio_tool_history", "project_id", "record"],
          ["studio_chat_messages", "project_id", "text"], ["script_planning_ledgers", "project_id", "snapshot"]
        ];
        const sql = sources.map(([table, key, column]) => `SELECT ${column} AS reference FROM ${table} WHERE ${key}<>? AND ${column} IS NOT NULL`).join(" UNION ALL ");
        const args = sources.map(() => id);
        const bounds = (await tx.execute({ sql: `SELECT COUNT(*) AS count, COALESCE(SUM(length(CAST(reference AS BLOB))),0) AS bytes FROM (${sql})`, args })).rows[0];
        if (Number(bounds.count) > 10000 || Number(bounds.bytes) > 64 * 1024 * 1024) throw invalid();
        return (await tx.execute({ sql, args })).rows.map(row => {
          if (typeof row.reference !== "string") throw invalid();
          return row.reference;
        });
      });
    },
    async otherProjectSnapshots(id: string): Promise<VideoProject[]> {
      identifier(id);
      return transaction(async tx => {
        // Bound both rows and aggregate bytes, and never silently omit malformed references.
        const rows = (await tx.execute({ sql: "SELECT snapshot FROM projects WHERE id<>? AND snapshot IS NOT NULL UNION ALL SELECT snapshot FROM project_revisions WHERE project_id<>? LIMIT 10001", args: [id, id] })).rows;
        if (rows.length > 10000) throw invalid();
        let bytes = 0;
        return rows.map(row => {
          const json = String(row.snapshot);
          bytes += Buffer.byteLength(json);
          if (bytes > 64 * 1024 * 1024) throw invalid();
          try { return snapshot(JSON.parse(json)).project; } catch { throw invalid(); }
        });
      });
    },
    async finishDelete(id: string): Promise<void> {
      identifier(id);
      await transaction(async tx => {
        const state = await deletionState(tx, id);
        if (state === "complete") return;
        if (state !== "pending") throw invalid();
        for (const table of ["project_revisions", "studio_chat_messages", "studio_tool_history", "studio_node_history", "project_agents", "image_blaster_drafts", "image_blaster_jobs", "script_planning_ledgers"]) {
          await tx.execute({ sql: `DELETE FROM ${table} WHERE project_id=?`, args: [id] });
        }
        await tx.execute({ sql: "DELETE FROM project_meta WHERE key=? OR (key='active' AND value=?)", args: [`node-history:${id}`, id] });
        await tx.execute({ sql: "UPDATE projects SET title='',snapshot=NULL,digest=NULL,version=1,updated_at='',saved_at='' WHERE id=?", args: [id] });
        await tx.execute({ sql: "UPDATE project_meta SET value='complete' WHERE key=?", args: [`deletion:${id}`] });
      });
    },
    async remove(input: RemoveStoredProjectInput): Promise<void> {
      if (!input || typeof input !== "object") throw invalid(); const id = identifier(input.id); const expected = version(input.expectedVersion);
      await transaction(async tx => {
        if ((await tx.execute("SELECT value FROM project_meta WHERE key='active'")).rows[0]?.value === id) throw new ProjectDatabaseError("PROJECT_ACTIVE", "当前项目不能从数据库历史中移除。");
        const row = (await tx.execute({ sql: "SELECT version FROM projects WHERE id=? AND archived_at IS NULL", args: [id] })).rows[0];
        if (!row || Number(row.version) !== expected) throw new ProjectDatabaseError("PROJECT_CONFLICT", "项目版本已变化，未移除。请刷新列表。");
        await tx.execute({ sql: "UPDATE projects SET archived_at=?,version=version+1 WHERE id=?", args: [new Date().toISOString(), id] });
      });
    },
    getProjectPiInstance(id: string) { return transaction(tx => instance(tx, identifier(id))); },
    async listModelingVersions(input: {projectId:string;nodeId:string;before?:number}):Promise<ModelingVersion[]> {
      const projectId=identifier(input?.projectId), nodeId=identifier(input?.nodeId);
      if(input.before!==undefined && (!Number.isSafeInteger(input.before)||input.before<1))throw invalid();
      await transaction(tx=>ensureNodeHistory(tx,projectId));
      // Node snapshots outlive the rotating project backups. Layout, status and job
      // updates must not create modeling versions or inherit a stale branch label.
      const result=await (await initialize()).execute({sql:`
        WITH snapshots AS (
          SELECT sequence,created_at,json_extract(snapshot,'$.node.params.modelingPlan') AS plan,
            json_extract(snapshot,'$.node.params.modelingIteration') AS iteration
          FROM studio_node_history WHERE project_id=? AND node_id=?
            AND kind IN ('baseline','created','updated')
            AND json_extract(snapshot,'$.node.capabilityId')='model.generate'
            AND json_type(snapshot,'$.node.params.modelingPlan')='object'
        ), changes AS (
          SELECT *,lag(plan) OVER (ORDER BY sequence) AS previous_plan,
            lag(iteration) OVER (ORDER BY sequence) AS previous_iteration FROM snapshots
        ), versions AS (
          SELECT *,row_number() OVER (ORDER BY sequence) AS version FROM changes WHERE plan IS NOT previous_plan
        )
        SELECT v.sequence,v.created_at,v.version,
          CASE WHEN json_extract(v.plan,'$.version')=1 THEN json_array_length(v.plan,'$.objects') ELSE 0 END AS objects,
          CASE WHEN json_extract(v.plan,'$.version')=1 THEN json_array_length(v.plan,'$.cameras') ELSE 0 END AS cameras,
          CASE WHEN parent.version IS NOT NULL THEN parent.version ELSE v.version-1 END AS parent_version,
          CASE WHEN parent.version IS NOT NULL THEN json_extract(v.iteration,'$.request') END AS request
        FROM versions v LEFT JOIN versions parent ON v.iteration IS NOT v.previous_iteration
          AND parent.sequence=json_extract(v.iteration,'$.baseSequence') AND parent.sequence<v.sequence
        WHERE (? IS NULL OR v.sequence<?) ORDER BY v.sequence DESC LIMIT 50`,
        args:[projectId,nodeId,input.before??null,input.before??null]});
      return result.rows.map(r=>({sequence:Number(r.sequence),version:Number(r.version),createdAt:String(r.created_at),
        objects:Number(r.objects??0),cameras:Number(r.cameras??0),...(Number(r.parent_version)>0?{parentVersion:Number(r.parent_version)}:{}),
        ...(typeof r.request==='string'?{request:r.request}:{})}));
    },
    async loadNodeHistory(input: LoadNodeHistoryInput): Promise<NodeHistoryPage> {
      if (!input || Object.keys(input).some(key => !["projectId", "nodeId", "before", "limit"].includes(key))) throw invalid();
      const id = identifier(input.projectId), nodeId = input.nodeId === undefined ? undefined : identifier(input.nodeId), limit = input.limit ?? 50;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || input.before !== undefined && (!Number.isSafeInteger(input.before) || input.before < 1)) throw invalid();
      await transaction(tx => ensureNodeHistory(tx, id));
      const args: Array<string | number> = [id]; let where = "project_id=?";
      if (nodeId) { where += " AND node_id=?"; args.push(nodeId); }
      if (input.before !== undefined) { where += " AND sequence<?"; args.push(input.before); }
      args.push(limit + 1);
      const rows = (await (await initialize()).execute({ sql: `SELECT sequence,project_id,node_id,title,kind,project_version,created_at,changed_fields,status,job_id FROM studio_node_history WHERE ${where} ORDER BY sequence DESC LIMIT ?`, args })).rows;
      const entries = rows.slice(0, limit).map(row => historyEntry(row));
      return { entries, hasMore: rows.length > limit, ...(entries.length ? { nextBefore: entries.at(-1)!.sequence } : {}) };
    },
    async getNodeHistoryDetail(input: { projectId: string; sequence: number }): Promise<NodeHistoryDetail | undefined> {
      if (!input || Object.keys(input).some(key => !["projectId", "sequence"].includes(key)) || !Number.isSafeInteger(input.sequence) || input.sequence < 1) throw invalid();
      const row = (await (await initialize()).execute({ sql: "SELECT * FROM studio_node_history WHERE project_id=? AND sequence=?", args: [identifier(input.projectId), input.sequence] })).rows[0];
      return row ? { ...historyEntry(row), snapshot: JSON.parse(String(row.snapshot)) } : undefined;
    },
    recordJobState(job: VideoStudioJob) {
      identifier(job.projectId); identifier(job.nodeId); identifier(job.id);
      return transaction(async tx => { if (!await deletionState(tx, job.projectId)) await captureJobState(tx, job); });
    },
    archiveToolCall(projectId:string,row:PiToolAudit):Promise<void> {
      const {id,requestId,tool,label,status,timestamp,startedAt,durationMs,failureCode,failureIssues,inputSummary,outputSummary}=row;
      const record=JSON.stringify({id,requestId,tool,label,status,timestamp,startedAt,durationMs,failureCode,failureIssues,inputSummary,outputSummary});
      return transaction(async tx=>{
        if (await deletionState(tx, identifier(projectId))) return;
        await tx.execute({sql:"INSERT INTO studio_tool_history(project_id,request_id,record) VALUES(?,?,?)",
          args:[identifier(projectId),identifier(requestId),record]});
      });
    },
    async loadToolHistory(input:{projectId:string;requestId:string}):Promise<PiToolAudit[]> {
      const db=await initialize();
      const rows=await db.execute({sql:"SELECT record FROM studio_tool_history WHERE project_id=? AND request_id=? ORDER BY sequence DESC",args:[identifier(input?.projectId),identifier(input?.requestId)]});
      return rows.rows.map(row=>JSON.parse(String(row.record)) as PiToolAudit);
    },
    async loadChat(input: LoadStudioChatInput): Promise<StudioChatPage> {
      if (!input || (input.conversationId !== undefined && !isConversationId(input.conversationId)) || Object.keys(input).some(key => !["projectId", "conversationId", "before", "limit"].includes(key))) throw invalid();
      const id = identifier(input.projectId), limit = input.limit ?? 50;
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || input.before !== undefined && (!Number.isSafeInteger(input.before) || input.before < 1)) throw invalid();
      const db = await initialize();
      const args = [id, input.conversationId ?? "", ...(input.before === undefined ? [] : [input.before]), limit + 1];
      const conversations = input.before === undefined ? (await db.execute({ sql: `SELECT c.conversation_id, substr(m.text,1,42) AS title
        FROM (SELECT conversation_id, min(CASE WHEN role='user' THEN sequence END) AS first_user, max(sequence) AS last_message
          FROM studio_chat_messages WHERE project_id=? GROUP BY conversation_id) c
        LEFT JOIN studio_chat_messages m ON m.sequence=c.first_user ORDER BY c.last_message DESC`, args: [id] })).rows
        .map(row => ({ id: String(row.conversation_id), title: String(row.title ?? "").replace(/\s+/g, " ").trim() })) : undefined;
      const rows = (await db.execute({ sql: `SELECT * FROM studio_chat_messages WHERE project_id=? AND conversation_id=?${input.before === undefined ? "" : " AND sequence<?"} ORDER BY sequence DESC LIMIT ?`, args })).rows;
      const messages = rows.slice(0, limit).reverse().map(row => ({ id: String(row.id), role: String(row.role) as StudioChatMessage["role"], text: String(row.text), ...(Number(row.local_command) ? { localCommand: true } : {}), sequence: Number(row.sequence), createdAt: String(row.created_at) }));
      return { ...(conversations?.length && { conversations }), messages, hasMore: rows.length > limit, ...(messages.length ? { nextBefore: messages[0].sequence } : {}) };
    },
    appendChat(input: AppendStudioChatInput): Promise<void> {
      if (!input || (input.conversationId !== undefined && !isConversationId(input.conversationId)) || Object.keys(input).some(key => !["projectId", "conversationId", "messages"].includes(key)) || !Array.isArray(input.messages) || !input.messages.length || input.messages.length > 100) return Promise.reject(invalid());
      const projectId = identifier(input.projectId), conversationId = input.conversationId ?? "";
      const messages = input.messages.map(message => {
        if (!message || Object.keys(message).some(key => !["id", "role", "text", "localCommand"].includes(key)) || !["user", "assistant", "system"].includes(message.role) || typeof message.text !== "string" || !message.text.trim() || message.text.length > 64_000 || message.localCommand !== undefined && typeof message.localCommand !== "boolean") throw invalid();
        return { id: identifier(message.id), role: message.role, text: message.text, localCommand: Boolean(message.localCommand) };
      });
      if (Buffer.byteLength(JSON.stringify(messages)) > 256 * 1024) return Promise.reject(invalid());
      return transaction(async tx => {
        const project = (await tx.execute({ sql: "SELECT archived_at FROM projects WHERE id=?", args: [projectId] })).rows[0];
        if (!project) throw invalid();
        if (project.archived_at) throw new ProjectDatabaseError("PROJECT_ARCHIVED", "项目已归档，未追加聊天消息。");
        for (const message of messages) {
          const previous = (await tx.execute({ sql: "SELECT role,text,local_command,conversation_id FROM studio_chat_messages WHERE project_id=? AND id=?", args: [projectId, message.id] })).rows[0];
          if (previous) {
            if (previous.conversation_id !== conversationId || previous.role !== message.role || previous.text !== message.text || Number(previous.local_command) !== Number(message.localCommand)) throw new ProjectDatabaseError("CHAT_CONFLICT", "聊天记录 ID 冲突，原记录未覆盖，请备份当前消息。");
            continue;
          }
          await tx.execute({ sql: "INSERT INTO studio_chat_messages(project_id,id,role,text,local_command,created_at,conversation_id) VALUES(?,?,?,?,?,?,?)", args: [projectId, message.id, message.role, message.text, Number(message.localCommand), new Date().toISOString(), conversationId] });
        }
      });
    },
    async close() { await writes; try { await ready; } catch { /* Preserve initialization failure. */ } client?.close(); client = undefined; }
  };
}
