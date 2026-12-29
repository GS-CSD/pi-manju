import {readAdmission} from '../agents/readAdmission';
import { useCallback, useEffect, useRef, useState } from "react";
import { parseVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../../videoStudioBridge";
import type { ProjectLibrary, StoredStudioProject, SaveStoredProjectInput } from "../../../projectDatabase";
import { applyProjectInfo, type ProjectInfo } from "../../../studioProjectInfo";
import { browserProjectStorage, readProjectHistorySnapshot } from "./projectHistory";
import {assertNoLocalProjectTasks, deleteProjectBrowserData} from './deleteProjectBrowserData';
import {isBrowserProjectDeleted} from './projectDeletionMarker';
import type {ProjectCard} from '../../../studioProjectInfo';
import {DraftWriter,confirmed,readDrafts,draftPrefix,DATABASE_PENDING_KEY,type Draft} from './pendingDrafts';
import {prepareHistoryProject} from './projectHistory';
export {DATABASE_PENDING_KEY};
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
  const rejectedVersions=useRef(new Map<string,{version:number|null;error:unknown}>());
  const retiredSceneRevisions=useRef(new Map<string,Set<string>>());
  const [writer]=useState(()=>new DraftWriter());
  const [drafts,setDrafts]=useState<Draft[]>([]);
  const [storageError,setStorageError]=useState('');
  const [scanError,setScanError]=useState('');
  const scan=useCallback(()=>{
    try{
      const result=readDrafts();
      setDrafts(result.drafts);
      setScanError(result.unreadable?'有草稿格式异常，原始内容已保留。':'');
      return result.drafts;
    }catch{setScanError('无法读取本机草稿，请检查浏览器存储权限。');return [];}
  },[]);
  useEffect(()=>{
    if(!enabled)return;
    const changed=(e:StorageEvent)=>{if(!e.key||e.key===DATABASE_PENDING_KEY||e.key.startsWith(draftPrefix))scan();};
    window.addEventListener('storage',changed);
    return ()=>window.removeEventListener('storage',changed);
  },[enabled,scan]);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [records, setRecords] = useState<StoredStudioProject[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(enabled ? "loading" : "ready");
  const [error, setError] = useState(""); const [warnings, setWarnings] = useState<string[]>([]);
  const [attempt, setAttempt] = useState(0);
  const accept = useCallback((library: ProjectLibrary) => {
    for (const record of library.projects) { versions.current.set(record.project.id, record.version); saved.current.set(record.project.id, JSON.stringify(record.project)); }
    if (alive.current) { setRecords(library.projects); setWarnings(library.warnings); }
  }, []);
  const pendingBackup = useCallback((input: SaveStoredProjectInput) => {
    try { const draft=writer.write(input);setStorageError('');return draft; }
    catch {setStorageError('本机草稿备份失败，请保持页面打开，检查存储空间或下载当前项目。');}
  }, [writer]);
  const clearPending = useCallback((draft?:Draft) => {
    try { if(draft)writer.acknowledge(draft); }
    catch {setStorageError('项目已保存，但本机草稿清理失败，请重新核对。');}
    if(alive.current)scan();
  }, [writer,scan]);
  useEffect(() => {
    if (!enabled) return;
    const reads=new AbortController();
    let disposed = false; alive.current = true; initialized.current = false; setStatus("loading");
    rejectedVersions.current.clear(); // A newly admitted host/library owns its CAS scope.
    retiredSceneRevisions.current.clear();
    const initial = latest.current;
    const before = JSON.stringify(initial);
    const legacy = readProjectHistorySnapshot(browserProjectStorage);
    const pending=scan();
    const candidates = [...(hasMeaningfulProject(initial) ? [initial] : []), ...legacy.projects.filter(p => p.id !== initial.id)];
    void bridge!.loadProjectLibrary!({ projects: candidates, removedIds: legacy.removedIds, ...(hasMeaningfulProject(initial) ? { currentProjectId: initial.id } : {}) }).then(async library => {
      if (disposed) return;
      // The host must not auto-select or auto-commit an emergency copy.
      accept({ ...library, warnings: [...legacy.warnings, ...library.warnings] });
      const selected = library.projects.find(p => p.project.id === library.activeProjectId) ?? (hasMeaningfulProject(initial) ? library.projects.find(p => p.project.id === initial.id) : undefined) ?? library.projects[0];
      // Resolve host task ownership before normal history recovery can rewrite its source revision.
      const getTask = bridge?.getNodeAgentTask ?? bridge?.getFullSceneAutomation;
      // The controller retries read-only discovery while holding the editor lock.
      // An unavailable task service must never be classified as database corruption.
      const task = selected && getTask
        ? await readAdmission(()=>getTask({projectId:selected.project.id}),reads.signal).catch(()=>null)
        : undefined;
      if(disposed)return;
      // A temporarily unavailable renderer must not make a healthy project library unreadable.
      // Preserve the host revision until ownership can be established.
      const motion = selected && bridge?.getCodeMotionRender
        ? await readAdmission(()=>bridge.getCodeMotionRender!({projectId:selected.project.id}),reads.signal).catch(() => ({status:'unknown'}))
        : undefined;
      if (disposed) return;
      initialized.current = true;
      if (selected && JSON.stringify(latest.current) === before) {
        const preserveHostRevision = pending.some(d=>d.project.id===selected.project.id) || task===null || (!!task&&task.projectId!==selected.project.id) || motion?.status==='unknown' || motion?.status==='running' || task?.projectId === selected.project.id && (task.status === 'running' || task.settling);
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
    return () => { disposed = true; reads.abort(); };
  }, [enabled, bridge, attempt, accept, scan]);

  const persist = useCallback((value: VideoProject, makeActive = false, scene?:{guard:()=>boolean;backup:true;commit?:(record:StoredStudioProject)=>void}): Promise<StoredStudioProject> => {
    const serialized = JSON.stringify(value);
    const next = queue.current.then(async () => {
      if (!initialized.current || !bridge?.saveStoredProject) throw new Error("数据库尚未加载完成，未写入项目。");
      try {
        if (isBrowserProjectDeleted(value.id)) throw new Error('项目已删除，旧页面不能继续保存，请返回项目中心。');
      } catch (cause) {
        if (alive.current) setStorageError('无法确认项目存储状态，已暂停写入。请先下载当前项目。');
        throw cause;
      }
      const expectedVersion = versions.current.get(value.id) ?? null;
      const input = { project: value, expectedVersion, makeActive };
      if(scene&&!scene.guard())throw Error('场景所属工作区已变化，未提交保存。');
      // A flush can have captured the old workspace while a detached scene save
      // was awaiting its response. It must never reuse the newly accepted CAS.
      if(!scene&&retiredSceneRevisions.current.get(value.id)?.has(value.headRevision))throw Error('场景已有较新保存回执，旧工作区保存请求已作废。');
      if (!makeActive && saved.current.get(value.id) === serialized) {
        return { project: value, version: expectedVersion!, savedAt: "" };
      }
      // An older queued save must not regress a newer pagehide snapshot.
      const draft=!scene?.backup&&latest.current.id===value.id && JSON.stringify(latest.current)!==serialized
        ? undefined : pendingBackup(input);
      try {
        const rejected=rejectedVersions.current.get(value.id);
        if(rejected&&rejected.version===expectedVersion)throw rejected.error;
        const record = await bridge.saveStoredProject(input);
        if(!confirmed(record,value))throw Error('保存回执与项目不一致，已保留草稿。');
        if(scene){
          if(!scene.guard())throw Error('SCENE_SAVED_SCOPE_CHANGED');
          const baseline=latest.current.id===value.id?latest.current.headRevision:undefined;
          scene.commit?.(record); // Publish within the queue, before another save can run.
          if(baseline&&baseline!==value.headRevision){
            const retired=retiredSceneRevisions.current.get(value.id)??new Set<string>();retired.add(baseline);
            while(retired.size>64)retired.delete(retired.values().next().value!);
            retiredSceneRevisions.current.set(value.id,retired);
          }
          latest.current=value;
        }
        clearPending(draft);
        if(!alive.current || (versions.current.get(value.id)??null)!==expectedVersion)return record;
        versions.current.set(value.id, record.version); saved.current.set(value.id, serialized);
        if (JSON.stringify(latest.current) === serialized) dirty.current = false;
        if (alive.current) { setRecords(old => [record, ...old.filter(p => p.project.id !== value.id)].slice(0, 20)); setError(""); }
        return record;
      } catch (cause) {
        if((cause as {code?:string})?.code==='PROJECT_CONFLICT'||cause instanceof Error&&/PROJECT_CONFLICT|数据库中已有更新的项目版本/.test(cause.message))
          rejectedVersions.current.set(value.id,{version:expectedVersion,error:cause});
        if (alive.current) scan();
        if (alive.current && latest.current.id===value.id) setError(cause instanceof Error ? cause.message : "项目数据库保存失败，编辑仍在内存中，请导出备份。");
        throw cause;
      }
    });
    queue.current = next.catch(() => undefined);
    return next;
  }, [bridge, pendingBackup, clearPending, scan]);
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
  const adoptHostRevision = useCallback((projectId: string, expectedRevision: string, desiredRevision: string, canAdopt?: () => boolean) => {
    const next = queue.current.then(async () => {
      const check = () => {
        if (canAdopt?.() === false || !initialized.current || !alive.current || isBrowserProjectDeleted(projectId) || latest.current.id !== projectId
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
      const draft=pendingBackup(input);
      const result = await bridge.saveStoredProject(input).catch(error=>{scan();throw error;});
      if(!confirmed(result,value)){scan();throw Error('项目信息回执不匹配，已保留草稿。');}
      clearPending(draft);
      if(!alive.current || (versions.current.get(value.id)??record.version)!==record.version)return result;
      versions.current.set(value.id, result.version); saved.current.set(value.id, JSON.stringify(result.project));
      if (current && latest.current.id===value.id && !dirty.current) { latest.current = result.project; dirty.current = false; update.current?.(result.project); }
      if (alive.current) { setRecords(old => [result, ...old.filter(row => row.project.id !== value.id)].slice(0, 20)); setError(""); }
      return result;
    });
    queue.current = next.catch(() => undefined); return next;
  }, [bridge, pendingBackup, clearPending, scan]);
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
      versions.current.delete(record.id); saved.current.delete(record.id);rejectedVersions.current.delete(record.id);retiredSceneRevisions.current.delete(record.id);
      await deleteProjectBrowserData(record.id);
      scan();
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
    pendingBackup({project,expectedVersion:versions.current.get(project.id)??null,makeActive:false});
    const timer = setTimeout(() => { void flush(false); }, 500);
    return () => clearTimeout(timer);
  }, [project, enabled, status, flush, options.suspended,pendingBackup]);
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
  const recover=useCallback((draft:Draft)=>{
    const next=queue.current.then(async()=>{
      const id=draft.project.id, before=latest.current;
      function check(){
        if(!alive.current||!initialized.current||isBrowserProjectDeleted(id)||localStorage.getItem(draft.key)!==draft.raw)
          throw Error('草稿已发生变化，请刷新核对。');
        if(latest.current!==before||dirty.current)throw Error('当前编辑尚未保存或已改变，请保留草稿后重试。');
      }
      check();
      if(!bridge?.getStoredProject||!bridge.saveStoredProject)throw Error('数据库尚未连接。');
      const stored=await bridge.getStoredProject(id);
      check();
      if(stored&&confirmed(stored,draft.project)){clearPending(draft);return '已确认数据库中有相同内容。';}
      if((stored?.version??null)!==draft.expectedVersion)throw Error('版本冲突，数据库未被覆盖。已保留副本，可下载核对。');
      const task=await (bridge.getNodeAgentTask??bridge.getFullSceneAutomation)?.({projectId:id});
      const motion=await bridge.getCodeMotionRender?.({projectId:id});
      check();
      if(task&&(task.projectId!==id||task.status==='running'||task.settling)||motion?.status==='running')
        throw Error('后台任务尚未结束，已保留草稿。');
      const restored=prepareHistoryProject(draft.project,new Date().toISOString());
      restored.headRevision='revision_'+crypto.randomUUID();
      const record=await bridge.saveStoredProject({project:restored,expectedVersion:draft.expectedVersion,makeActive:false});
      if(!confirmed(record,restored))throw Error('恢复回执不匹配，已保留草稿。');
      clearPending(draft);
      if(!alive.current||latest.current!==before||dirty.current)return '草稿已落库，当前编辑已改变，请重新打开项目核对。';
      versions.current.set(id,record.version);saved.current.set(id,JSON.stringify(record.project));
      if(before.id===id){latest.current=record.project;hydrate.current(record.project,{preserveHostRevision:true});}
      setRecords(old=>[record,...old.filter(p=>p.project.id!==id)]);
      setError('');
      return '已恢复「'+restored.title+'」，请重新审阅后再执行。';
    });
    queue.current=next.catch(()=>undefined);return next;
  },[bridge,clearPending]);
  return { drafts, recover, scan, current:project, backupError:storageError||scanError, enabled, status: enabled ? status : "ready" as const, error: enabled ? error : "", warnings, records, flush, persist, refresh, get, adoptHostRevision, remove, updateInfo, archive, deleteProject, retry: () => setAttempt(n => n + 1) };
}
