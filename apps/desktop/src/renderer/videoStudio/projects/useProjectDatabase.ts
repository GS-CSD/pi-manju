import { useCallback, useEffect, useRef, useState } from "react";
import { parseVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { ProjectLibrary, StoredStudioProject, SaveStoredProjectInput } from "../../../projectDatabase";
import { applyProjectInfo, type ProjectInfo } from "../../../studioProjectInfo";
import { browserProjectStorage, readProjectHistorySnapshot } from "./projectHistory";
import {assertNoLocalProjectTasks, deleteProjectBrowserData} from './deleteProjectBrowserData';
import {isBrowserProjectDeleted} from './projectDeletionMarker';
import type {ProjectCard} from '../../../studioProjectInfo';
export const DATABASE_PENDING_KEY = "jarvis.videoStudio.pendingDatabase.v1";
export function hasMeaningfulProject(project: VideoProject) {
  return project.id !== "project_current" || Boolean(project.production) || project.timeline.tracks.length > 0 || Boolean(project.brief.durationSeconds || project.brief.aspectRatio || project.brief.style) || (project.budget.limitCents ?? 0) > 0 || project.graph.nodes.length > 0 || Object.keys(project.assetIndex).length > 0 || project.timeline.clips.length > 0 || project.title !== "未命名视频" || project.brief.prompt !== "等待用户定义视频需求";
}

/** Database is authoritative; localStorage is only legacy input and an unacknowledged-edit backup. */
import { StudioConnectionError } from "../previewBridge";
export function useProjectDatabase(project: VideoProject, bridge: VideoStudioBridge | undefined, onHydrate: (project: VideoProject, metadata?: { preserveHostRevision: true }) => void, options: { suspended?: boolean; onUpdate?: (project: VideoProject) => void } = {}) {
  const update = useRef(options.onUpdate); update.current = options.onUpdate;
  const suspended = useRef(options.suspended); suspended.current = options.suspended;
  const enabled = Boolean(bridge?.loadProjectLibrary && bridge.saveStoredProject && bridge.getStoredProject && bridge.removeStoredProject);
  const latest = useRef(project); latest.current = project;
  const hydrate = useRef(onHydrate); hydrate.current = onHydrate;
  const alive = useRef(true), initialized = useRef(false), dirty = useRef(false);
  const versions = useRef(new Map<string, number>()), saved = useRef(new Map<string, string>());
  const protectedPending = useRef<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [records, setRecords] = useState<StoredStudioProject[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(enabled ? "loading" : "ready");
  const [error, setError] = useState(""); const [warnings, setWarnings] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const accept = useCallback((library: ProjectLibrary) => {
    for (const record of library.projects) { versions.current.set(record.project.id, record.version); saved.current.set(record.project.id, JSON.stringify(record.project)); }
    if (alive.current) { setRecords(library.projects); setWarnings([...library.warnings, ...(protectedPending.current ? ["有未处理的数据库提交恢复备份，已保留原始内容，请先导出并核对。"] : [])]); }
  }, []);
  const pendingBackup = useCallback((input: SaveStoredProjectInput) => {
    try {
      if (isBrowserProjectDeleted(input.project.id)) return;
      const existing = localStorage.getItem(DATABASE_PENDING_KEY);
      if (existing && (existing === protectedPending.current || JSON.parse(existing).project?.id !== input.project.id)) return;
      localStorage.setItem(DATABASE_PENDING_KEY, JSON.stringify(input));
    } catch { /* DB failures remain visible; beforeunload still warns if unacknowledged. */ }
  }, []);
  const clearPending = useCallback((input: SaveStoredProjectInput) => {
    try {
      const raw = localStorage.getItem(DATABASE_PENDING_KEY);
      if (raw && JSON.stringify(JSON.parse(raw).project) === JSON.stringify(input.project)) { localStorage.removeItem(DATABASE_PENDING_KEY); protectedPending.current = null; }
    } catch { /* Never replace an unreadable recovery record. */ }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    let disposed = false; alive.current = true; initialized.current = false; setStatus("loading");
    const initial = latest.current;
    const before = JSON.stringify(initial);
    const legacy = readProjectHistorySnapshot(browserProjectStorage);
    let pending: SaveStoredProjectInput | undefined;
    try {
      const raw = localStorage.getItem(DATABASE_PENDING_KEY);
      if (raw) { protectedPending.current = raw; const value = JSON.parse(raw); pending = { ...value, project: parseVideoProject(value.project) }; }
    } catch { legacy.warnings.push("数据库提交前的本机恢复备份无法读取，原始内容已保留。"); }
    const candidates = [...(hasMeaningfulProject(initial) ? [initial] : []), ...legacy.projects.filter(p => p.id !== initial.id)];
    void bridge!.loadProjectLibrary!({ projects: candidates, removedIds: legacy.removedIds, ...(hasMeaningfulProject(initial) ? { currentProjectId: initial.id } : {}), ...(pending ? { pending } : {}) }).then(async library => {
      if (disposed) return;
      if (pending && library.projects.some(p => JSON.stringify(p.project) === JSON.stringify(pending!.project))) clearPending(pending);
      accept({ ...library, warnings: [...legacy.warnings, ...library.warnings] });
      const selected = library.projects.find(p => p.project.id === library.activeProjectId) ?? (hasMeaningfulProject(initial) ? library.projects.find(p => p.project.id === initial.id) : undefined) ?? library.projects[0];
      // Resolve host task ownership before normal history recovery can rewrite its source revision.
      const getTask = bridge?.getNodeAgentTask ?? bridge?.getFullSceneAutomation;
      const task = selected && getTask ? await getTask({ projectId: selected.project.id }) : undefined;
      // A temporarily unavailable renderer must not make a healthy project library unreadable.
      // Preserve the host revision until ownership can be established.
      const motion = selected && bridge?.getCodeMotionRender
        ? await bridge.getCodeMotionRender({projectId:selected.project.id}).catch(() => ({status:'unknown'}))
        : undefined;
      if (disposed) return;
      initialized.current = true;
      if (selected && JSON.stringify(latest.current) === before) {
        const preserveHostRevision = motion?.status==='unknown' || motion?.status==='running' || task?.projectId === selected.project.id && (task.status === 'running' || task.settling);
        hydrate.current(selected.project, preserveHostRevision ? { preserveHostRevision: true } : undefined);
      }
      setStatus("ready"); setError("");
    }).catch(cause => {
      if (!disposed) {
        initialized.current = false;
        setStatus("error");
        setError(cause instanceof StudioConnectionError ? cause.message :
          "本机项目数据库读取失败，请保留当前编辑，检查数据目录读写权限和磁盘空间后重试。不要删除数据库。");
      }
    });
    return () => { disposed = true; };
  }, [enabled, bridge, attempt, accept, clearPending]);

  const persist = useCallback((value: VideoProject, makeActive = false): Promise<StoredStudioProject> => {
    const serialized = JSON.stringify(value);
    const next = queue.current.then(async () => {
      if (!initialized.current || !bridge?.saveStoredProject) throw new Error("数据库尚未加载完成，未写入项目。");
      if (isBrowserProjectDeleted(value.id)) throw new Error('项目已删除，旧页面不能继续保存，请返回项目中心。');
      const expectedVersion = versions.current.get(value.id) ?? null;
      const input = { project: value, expectedVersion, makeActive };
      if (!makeActive && saved.current.get(value.id) === serialized) {
        return { project: value, version: expectedVersion!, savedAt: "" };
      }
      pendingBackup(input);
      try {
        const record = await bridge.saveStoredProject(input);
        versions.current.set(value.id, record.version); saved.current.set(value.id, serialized); clearPending(input);
        if (JSON.stringify(latest.current) === serialized) dirty.current = false;
        if (alive.current) { setRecords(old => [record, ...old.filter(p => p.project.id !== value.id)].slice(0, 20)); setError(""); }
        return record;
      } catch (cause) {
        if (alive.current) setError(cause instanceof Error ? cause.message : "项目数据库保存失败，编辑仍在内存中，请导出备份。");
        throw cause;
      }
    });
    queue.current = next.catch(() => undefined);
    return next;
  }, [bridge, pendingBackup, clearPending]);
  const flush = useCallback(async (makeActive = true) => {
    if (!hasMeaningfulProject(latest.current)) return true;
    try { await persist(latest.current, makeActive); return true; }
    catch { return false; }
  }, [persist]);
  const refresh = useCallback(async () => {
    if (!bridge?.loadProjectLibrary || !initialized.current) return;
    const library = await bridge.loadProjectLibrary();
    // Refreshing must NOT advance the current editor's concurrency token or hide a conflict.
    const currentVersion = versions.current.get(latest.current.id), currentSaved = saved.current.get(latest.current.id);
    accept(library);
    if (currentVersion !== undefined) versions.current.set(latest.current.id, currentVersion);
    if (currentSaved !== undefined) saved.current.set(latest.current.id, currentSaved);
  }, [bridge, accept]);
  const get = useCallback(async (id: string) => {
    const record = await bridge!.getStoredProject!(id);
    if (!record) throw new Error("数据库中的项目已归档或不存在，请刷新历史列表。");
    versions.current.set(id, record.version); saved.current.set(id, JSON.stringify(record.project)); return record.project;
  }, [bridge]);
  // Host writes must never advance our CAS token until the clean editor accepts that exact revision.
  const adoptHostRevision = useCallback((projectId: string, expectedRevision: string, desiredRevision: string) => {
    const next = queue.current.then(async () => {
      const check = () => {
        if (!initialized.current || !alive.current || isBrowserProjectDeleted(projectId) || latest.current.id !== projectId
          || latest.current.headRevision !== expectedRevision || saved.current.get(projectId) !== JSON.stringify(latest.current)) {
          throw new Error('本地有未保存编辑或版本已改变，已保留本地内容，请停止任务并核对。');
        }
      };
      check();
      const record = await bridge?.getStoredProject?.(projectId);
      check();
      if (!record || record.project.id !== projectId || record.project.headRevision !== desiredRevision) throw new Error('后台项目版本不符，已保留本地内容。');
      versions.current.set(projectId, record.version); saved.current.set(projectId, JSON.stringify(record.project));
      latest.current = record.project; dirty.current = false; update.current?.(record.project);
      setRecords(old => [record, ...old.filter(row => row.project.id !== projectId)].slice(0, 20));
      return record.project;
    });
    queue.current = next.catch(() => undefined); return next;
  }, [bridge]);
  const remove = useCallback(async (id: string) => {
    const expectedVersion = versions.current.get(id);
    if (!expectedVersion) throw new Error("项目版本未知，请先刷新历史列表。");
    await bridge!.removeStoredProject!({ id, expectedVersion }); await refresh();
  }, [bridge, refresh]);

  const updateInfo = useCallback((record: StoredStudioProject, info: ProjectInfo) => {
    const next = queue.current.then(async () => {
      if (!initialized.current || !bridge?.saveStoredProject) throw new Error("数据库尚未就绪。");
      const current = latest.current.id === record.project.id;
      if (current && saved.current.get(record.project.id) !== JSON.stringify(latest.current)) throw new Error("当前项目仍有未保存编辑，请返回工作区保存后再修改信息。");
      const value = applyProjectInfo(record.project, info, new Date().toISOString(), `revision_${crypto.randomUUID()}`);
      const input = { project: value, expectedVersion: record.version, makeActive: false };
      if (current) pendingBackup(input);
      const result = await bridge.saveStoredProject(input);
      versions.current.set(value.id, result.version); saved.current.set(value.id, JSON.stringify(result.project)); clearPending(input);
      if (current) { latest.current = result.project; dirty.current = false; update.current?.(result.project); }
      if (alive.current) { setRecords(old => [result, ...old.filter(row => row.project.id !== value.id)].slice(0, 20)); setError(""); }
      return result;
    });
    queue.current = next.catch(() => undefined); return next;
  }, [bridge, pendingBackup, clearPending]);
  const archive = useCallback((record: { id: string; version: number }) => {
    const next = queue.current.then(async () => {
      if (!initialized.current || !bridge?.removeStoredProject) throw new Error("数据库尚未就绪。");
      if (record.id === latest.current.id) throw new Error("当前项目不能归档，请先进入其他项目。");
      await bridge.removeStoredProject({ id: record.id, expectedVersion: record.version });
      if (alive.current) setRecords(old => old.filter(row => row.project.id !== record.id));
    });
    queue.current = next.catch(() => undefined); return next;
  }, [bridge]);

  const deleteProject = useCallback((record: ProjectCard, empty: VideoProject) => {
    const next = queue.current.then(async () => {
      if (!initialized.current || !bridge?.deleteStoredProject || !bridge.finishStoredProjectDeletion) throw new Error('请先更新后台，以启用项目删除。');
      assertNoLocalProjectTasks(record.id);
      const input = {id:record.id, expectedVersion:record.version, confirmationTitle:record.title};
      const prepared = await bridge.deleteStoredProject(input);
      if (prepared.id !== record.id || prepared.status !== 'pending_browser_cleanup') throw new Error('删除回执不匹配，请刷新后核对。');
      if (latest.current.id === record.id) {
        latest.current = empty; dirty.current = false; update.current?.(empty);
      }
      versions.current.delete(record.id); saved.current.delete(record.id);
      await deleteProjectBrowserData(record.id);
      if (protectedPending.current && localStorage.getItem(DATABASE_PENDING_KEY) === null) protectedPending.current = null;
      const completed = await bridge.finishStoredProjectDeletion(input);
      if (completed.id !== record.id || completed.status !== 'deleted') throw new Error('删除尚未完成，请重试。');
      if (alive.current) { setRecords(old => old.filter(row => row.project.id !== record.id)); setError(''); }
      return [...new Set([...prepared.warnings, ...completed.warnings])];
    });
    queue.current = next.catch(() => undefined); return next;
  }, [bridge]);

  useEffect(() => {
    if (!enabled || status !== "ready") return;
    dirty.current = hasMeaningfulProject(project) && saved.current.get(project.id) !== JSON.stringify(project);
    if (options.suspended || !dirty.current) return;
    const timer = setTimeout(() => { void flush(false); }, 500);
    return () => clearTimeout(timer);
  }, [project, enabled, status, flush, options.suspended]);
  useEffect(() => {
    if (!enabled) return;
    alive.current = true;
    const backupAndFlush = () => {
      if (!initialized.current || !dirty.current) return;
      try { if (isBrowserProjectDeleted(latest.current.id)) return; } catch { return; }
      pendingBackup({ project: latest.current, expectedVersion: versions.current.get(latest.current.id) ?? null, makeActive: true });
      // During host automation only keep recovery data; never race its source snapshot on pagehide.
      if (!suspended.current) void flush();
    };
    const leaving = (event: BeforeUnloadEvent) => { if (dirty.current) { backupAndFlush(); event.preventDefault(); event.returnValue = ""; } };
    const hidden = () => { if (document.hidden) backupAndFlush(); };
    window.addEventListener("beforeunload", leaving); window.addEventListener("pagehide", backupAndFlush); document.addEventListener("visibilitychange", hidden);
    return () => {
      alive.current = false; backupAndFlush();
      window.removeEventListener("beforeunload", leaving); window.removeEventListener("pagehide", backupAndFlush); document.removeEventListener("visibilitychange", hidden);
    };
  }, [enabled, pendingBackup, flush]);
  return { enabled, status: enabled ? status : "ready" as const, error: enabled ? error : "", warnings, records, flush, persist, refresh, get, adoptHostRevision, remove, updateInfo, archive, deleteProject, retry: () => setAttempt(n => n + 1) };
}
