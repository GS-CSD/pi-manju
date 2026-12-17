import { useCallback, useEffect, useRef, useState } from "react";
import type { VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { PROJECT_STORAGE_KEY, rememberProject } from "./projectHistory";
import {isBrowserProjectDeleted} from './projectDeletionMarker';

/** Debounce expensive history serialization; flush explicitly before leaving or switching. */
export function useProjectPersistence(project: VideoProject, writable = true, enabled = true) {
  const latest = useRef(project); latest.current = project;
  const lastCurrent = useRef(""); const lastHistory = useRef("");
  const alive = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [projectSaveError, setProjectSaveError] = useState("");
  const [historySaveError, setHistorySaveError] = useState("");
  const saveNow = useCallback(() => {
    if (!enabled) return true;
    clearTimeout(timer.current);
    const current = latest.current;
    const serialized = JSON.stringify(current);
    let saved = true;
    try {
      if (!writable || isBrowserProjectDeleted(current.id)) throw new Error("项目已删除或损坏，已暂停保存以保护原数据。");
      if (lastCurrent.current !== serialized) localStorage.setItem(PROJECT_STORAGE_KEY, serialized);
      lastCurrent.current = serialized;
      if (alive.current) setProjectSaveError("");
    } catch {
      saved = false;
      if (alive.current) setProjectSaveError("项目保存失败或已暂停：编辑仍在内存中，请先导出备份，不要关闭页面。");
    }
    try {
      if (isBrowserProjectDeleted(current.id)) throw new Error('项目已删除，未写入历史记录。');
      if (lastHistory.current !== serialized) rememberProject(localStorage, current);
      lastHistory.current = serialized;
      if (alive.current) setHistorySaveError("");
    } catch {
      saved = false;
      if (alive.current) setHistorySaveError("历史记录保存失败：本机空间不足、记录损坏或版本不兼容，请先备份。");
    }
    return saved;
  }, [writable, enabled]);
  useEffect(() => {
    if (!enabled) return;
    timer.current = setTimeout(saveNow, 500);
    return () => clearTimeout(timer.current);
  }, [project, saveNow, enabled]);
  useEffect(() => {
    if (!enabled) return;
    alive.current = true;
    const leaving = (event: BeforeUnloadEvent) => {
      if (!saveNow()) { event.preventDefault(); event.returnValue = ""; }
    };
    const hidden = () => { if (document.hidden) saveNow(); };
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", saveNow);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      alive.current = false; saveNow();
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", saveNow);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [saveNow, enabled]);
  return { saveNow, projectSaveError, historySaveError };
}
