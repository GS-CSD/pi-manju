import {useEffect, useRef, useState} from 'react';
import type {VideoProject} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioBridge} from '../../videoStudioBridge';
import type {MotionRenderTask} from '../../canvas/motion/types';

type Input = {
  project: VideoProject;
  bridge?: Pick<VideoStudioBridge, 'getCodeMotionRender'|'startCodeMotionRender'|'cancelCodeMotionRender'>;
  ready: boolean;
  flush(): Promise<boolean>;
  adopt(projectId: string, expected: string, desired: string): Promise<VideoProject>;
  onBusy(value: boolean): void;
};
const readError = '后台进度暂时无法读取，任务不会因此取消。';
const cancelError = '取消状态未知，请重新读取任务状态，不要重复启动。';

export function useCodeMotionTask(input: Input) {
  const live = useRef(input);
  live.current = input;
  const [task, setTask] = useState<MotionRenderTask>();
  const [error, setError] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [starting, setStarting] = useState(false);
  const generation = useRef(0);
  const mutation = useRef(false);
  const latest = useRef<MotionRenderTask>();
  const handled = useRef<string>();
  const wake = useRef<() => void>();

  async function receive(value: MotionRenderTask | undefined, token: number) {
    const current = live.current;
    if (generation.current !== token || (value && value.projectId !== current.project.id)) return;
    if (value?.status === 'succeeded' && value.resultRevision && value.outputAssetId &&
        !current.project.assetIndex[value.outputAssetId] && handled.current !== value.id) {
      current.onBusy(true);
      handled.current = value.id;
      try { await current.adopt(current.project.id, current.project.headRevision, value.resultRevision); }
      catch {
        if (generation.current === token) setError('成片已在后台保存，当前编辑版本不同，请重新进入项目查看。');
      }
    }
    if (generation.current !== token) return;
    setError(previous => previous === readError || previous === cancelError ? '' : previous);
    const before = latest.current;
    if (before?.id !== value?.id || before?.status !== value?.status || before?.progress !== value?.progress ||
        before?.message !== value?.message || before?.updatedAt !== value?.updatedAt) {
      latest.current = value;
      setTask(value);
    }
    current.onBusy(value?.status === 'running');
  }

  useEffect(() => {
    let gone = false, polling = false, timer: ReturnType<typeof setTimeout>;
    generation.current++;
    mutation.current = false;
    latest.current = handled.current = undefined;
    setTask(undefined); setError(''); setStarting(false); setCancelling(false);
    input.onBusy(false);
    const get = input.bridge?.getCodeMotionRender;
    const projectId = input.project.id;
    function schedule() {
      clearTimeout(timer);
      if (!gone && input.ready && get && !document.hidden) {
        timer = setTimeout(poll, latest.current?.status === 'running' ? 1000 : 15000);
      }
    }
    async function poll() {
      if (gone || !input.ready || !get || polling) return;
      if (mutation.current) { schedule(); return; }
      const token = generation.current;
      polling = true;
      try {
        const active = latest.current;
        const value = await get(active?.status === 'running' ? {projectId, taskId: active.id} : {projectId});
        if (!gone && token === generation.current) await receive(value, token);
      } catch {
        if (!gone && token === generation.current) setError(readError);
      } finally { polling = false; schedule(); }
    }
    function resume() {
      clearTimeout(timer);
      if (!document.hidden) void poll();
    }
    wake.current = schedule;
    document.addEventListener('visibilitychange', resume);
    window.addEventListener('focus', resume);
    void poll();
    return () => {
      gone = true; generation.current++; clearTimeout(timer);
      document.removeEventListener('visibilitychange', resume);
      window.removeEventListener('focus', resume);
      wake.current = undefined;
    };
  }, [input.project.id, input.bridge, input.ready]);

  async function start(nodeId: string) {
    const current = live.current;
    if (mutation.current || latest.current?.status === 'running') return;
    if (!current.ready || !current.bridge?.startCodeMotionRender) { setError('后台渲染服务尚未就绪'); return; }
    const token = ++generation.current;
    mutation.current = true; setStarting(true); current.onBusy(true); setError('');
    try {
      if (!await current.flush()) throw Error('请先保存当前项目');
      if (generation.current !== token) return;
      const project = live.current.project;
      if (project.id !== current.project.id || project.headRevision !== current.project.headRevision) throw Error('项目已变化，请重新导出。');
      const result = await current.bridge.startCodeMotionRender({
        projectId: project.id, nodeId, baseRevision: project.headRevision, requestId: crypto.randomUUID()
      });
      await receive(result, token);
    } catch (cause) {
      if (generation.current === token) {
        setError(cause instanceof Error ? cause.message : '后台渲染未启动');
        current.onBusy(false);
      }
    } finally {
      if (generation.current === token) { mutation.current = false; setStarting(false); wake.current?.(); }
    }
  }

  async function cancel() {
    const active = latest.current;
    if (mutation.current || active?.status !== 'running' || active.projectId !== live.current.project.id) return;
    const cancelTask = live.current.bridge?.cancelCodeMotionRender;
    if (!cancelTask) { setError('当前服务不支持取消，请更新本地服务'); return; }
    const token = ++generation.current;
    mutation.current = true; setCancelling(true); setError('');
    try {
      const result = await cancelTask({projectId: active.projectId, taskId: active.id});
      if (!result || result.id !== active.id || result.projectId !== active.projectId) throw Error(cancelError);
      await receive(result, token);
    } catch { if (generation.current === token) setError(cancelError); }
    finally {
      if (generation.current === token) { mutation.current = false; setCancelling(false); wake.current?.(); }
    }
  }
  return {task: starting || task?.projectId !== input.project.id ? undefined : task, error, cancelling, start, cancel};
}
