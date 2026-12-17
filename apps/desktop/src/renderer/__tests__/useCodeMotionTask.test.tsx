import {renderHook,act,waitFor,cleanup} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {createEmptyVideoProject} from '@jarvis/runtime/videoStudio/browser';
import {useCodeMotionTask} from '../videoStudio/useCodeMotionTask';
import type {MotionRenderTask} from '../../canvas/motion/types';
afterEach(cleanup);
const p=()=>createEmptyVideoProject({id:'p',title:'P',prompt:'test',initialRevisionId:'r1',createdAt:'2026-12-11T00:00:00Z'});
const task:MotionRenderTask={id:'motion_task',projectId:'p',nodeId:'node',sourceRevision:'r1',sourceHash:'a'.repeat(64),status:'running',progress:.5,message:'render',createdAt:'2026-12-11T00:00:00Z',updatedAt:'2026-12-11T00:00:00Z'};
it('flushes before starting and does not cancel a host task when the page unmounts',async()=>{
  const order:string[]=[],cancel=vi.fn(),project=p();
  const bridge={getCodeMotionRender:vi.fn(async()=>undefined),startCodeMotionRender:vi.fn(async()=>{order.push('start');return task;}),cancelCodeMotionRender:cancel};
  const {result,unmount}=renderHook(()=>useCodeMotionTask({project,bridge,ready:true,flush:async()=>{order.push('flush');return true;},adopt:vi.fn(),onBusy:vi.fn()}));
  await act(async()=>{await result.current.start('node');});expect(order).toEqual(['flush','start']);expect(result.current.task?.status).toBe('running');
  unmount();expect(cancel).not.toHaveBeenCalled();
});
it('restores an already running host task after a refresh',async()=>{
  const onBusy=vi.fn(),bridge={getCodeMotionRender:vi.fn(async()=>task)};
  const {result}=renderHook(()=>useCodeMotionTask({project:p(),bridge,ready:true,flush:async()=>true,adopt:vi.fn(),onBusy}));
  await waitFor(()=>expect(result.current.task?.id).toBe(task.id));expect(onBusy).toHaveBeenLastCalledWith(true);
});
it('adopts completed host results only through the existing clean-editor CAS path',async()=>{
  const done={...task,status:'succeeded' as const,resultRevision:'r2',outputAssetId:'movie'},adopt=vi.fn(async()=>p());
  const bridge={getCodeMotionRender:vi.fn(async()=>done)};
  renderHook(()=>useCodeMotionTask({project:p(),bridge,ready:true,flush:async()=>true,adopt,onBusy:vi.fn()}));
  await waitFor(()=>expect(adopt).toHaveBeenCalledWith('p','r1','r2'));
});
it('sends cancellation once and waits for the host receipt before marking cancelled',async()=>{
  let finish!:(value:MotionRenderTask)=>void;const cancel=vi.fn(()=>new Promise<MotionRenderTask>(resolve=>{finish=resolve;}));
  const bridge={getCodeMotionRender:vi.fn(async()=>task),cancelCodeMotionRender:cancel};
  const {result}=renderHook(()=>useCodeMotionTask({project:p(),bridge,ready:true,flush:async()=>true,adopt:vi.fn(),onBusy:vi.fn()}));
  await waitFor(()=>expect(result.current.task?.status).toBe('running'));
  let pending!:Promise<void>;
  act(()=>{pending=result.current.cancel();void result.current.cancel();});
  expect(cancel).toHaveBeenCalledTimes(1);expect(result.current.cancelling).toBe(true);expect(result.current.task?.status).toBe('running');
  await act(async()=>{finish({...task,status:'cancelled',message:'后台导出已取消'});await pending;});
  expect(result.current.cancelling).toBe(false);expect(result.current.task?.status).toBe('cancelled');
});
it('ignores a running poll that arrives after the cancellation receipt',async()=>{
  vi.useFakeTimers();
  try{
    let resolvePoll!:(value:MotionRenderTask)=>void;
    const get=vi.fn().mockResolvedValueOnce(task).mockImplementation(()=>new Promise<MotionRenderTask>(resolve=>{resolvePoll=resolve;}));
    const bridge={getCodeMotionRender:get,cancelCodeMotionRender:vi.fn(async()=>({...task,status:'cancelled' as const}))};
    const {result,unmount}=renderHook(()=>useCodeMotionTask({project:p(),bridge,ready:true,flush:async()=>true,adopt:vi.fn(),onBusy:vi.fn()}));
    await act(async()=>{});await act(async()=>{await vi.advanceTimersByTimeAsync(1000);});
    await act(async()=>{await result.current.cancel();});expect(result.current.task?.status).toBe('cancelled');
    await act(async()=>{resolvePoll(task);});expect(result.current.task?.status).toBe('cancelled');unmount();
  }finally{vi.useRealTimers();}
});

it('backs off while idle, refreshes on focus and polls a running task by its ID', async () => {
  vi.useFakeTimers();
  try {
    const get = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue(task);
    const bridge = {getCodeMotionRender:get};
    const hook = renderHook(() => useCodeMotionTask({project:p(),bridge,ready:true,flush:async()=>true,adopt:vi.fn(),onBusy:vi.fn()}));
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(hook.result.current.task?.id).toBe(task.id);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(get).toHaveBeenLastCalledWith({projectId:'p',taskId:task.id});
    hook.unmount();
  } finally { vi.useRealTimers(); }
});

it('never submits the previous node against a different project after a delayed save', async () => {
  let finish!: (value:boolean)=>void;
  const flush=()=>new Promise<boolean>(resolve=>{finish=resolve;});
  const bridge={getCodeMotionRender:vi.fn(async()=>undefined),startCodeMotionRender:vi.fn()};
  const hook=renderHook(({id})=>useCodeMotionTask({project:{...p(),id},bridge,ready:true,flush,adopt:vi.fn(),onBusy:vi.fn()}),{initialProps:{id:'p'}});
  let pending!:Promise<void>;
  act(()=>{pending=hook.result.current.start('scene');});
  hook.rerender({id:'next'});
  await act(async()=>{finish(true);await pending;});
  expect(bridge.startCodeMotionRender).not.toHaveBeenCalled();
});
