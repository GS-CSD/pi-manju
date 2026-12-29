import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { webModelingPlanSchema, type BlenderProductionTask, type WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import type { VideoStudioBridge } from '../../videoStudioBridge';
import { BlenderProductionPanel, blenderProductionArtifactUrl } from '../videoStudio/modeling/BlenderProductionPanel';
import { buildBlenderStarter } from '../videoStudio/modeling/blenderStarter';

const plan: WebModelingPlan = { version: 1, objects: [] };
const artifact = (name: string) => `/api/jarvis/blender-production/p/task/${name === 'scene.blend' ? 'project.blend' : name === 'render.mp4' ? 'scene.mp4' : name}`;
const task = (patch: Partial<BlenderProductionTask> = {}): BlenderProductionTask => ({ id: 'task', projectId: 'p', nodeId: 'n', planKey: 'key', status: 'queued', action: 'render', progress: 0, message: '等待', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', ...patch });
function setup(start = task()) {
  const api = { startBlenderProduction: vi.fn().mockResolvedValue(start), getBlenderProduction: vi.fn().mockResolvedValue(start), cancelBlenderProduction: vi.fn().mockResolvedValue(task({ status: 'cancelled' })) };
  const onVideo = vi.fn().mockResolvedValue(undefined);
  const onRestore = vi.fn();
  const props = { plan, projectId: 'p', nodeId: 'n', baseRevision: 'rev', bridge: api as unknown as VideoStudioBridge, onVideo, onRestore };
  const view = render(<BlenderProductionPanel {...props} />);
  return { ...view, api, props, onVideo, onRestore };
}
async function click(name: string) { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); }
function approve() { fireEvent.click(screen.getByRole('checkbox', { name: '批准本次本机 Blender 生产' })); }
function controlledDigest() {
  let release!: (value: ArrayBuffer) => void;
  const promise = new Promise<ArrayBuffer>(resolve => { release = resolve; });
  const digest = vi.fn(() => promise);
  vi.stubGlobal('crypto', { subtle: { digest } });
  return { digest, finish() {
    const bytes = createHash('sha256').update(JSON.stringify(webModelingPlanSchema.parse(plan))).digest();
    release(Uint8Array.from(bytes).buffer);
  } };
}

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('BlenderProductionPanel', () => {
  it('requires one-shot explicit approval and passes the real command', async () => {
    const { api } = setup();
    await click('Blender 正式渲染 MP4'); expect(api.startBlenderProduction).not.toHaveBeenCalled();
    approve(); await click('Blender 正式渲染 MP4');
    expect(api.startBlenderProduction).toHaveBeenCalledWith({ projectId: 'p', nodeId: 'n', baseRevision: 'rev', plan, action: 'render', approved: true });
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    await click('Blender 正式渲染 MP4'); expect(api.startBlenderProduction).toHaveBeenCalledTimes(1);
  });
  it('polls by ID every second, stops on close/unmount and calls host cancellation', async () => {
    vi.useFakeTimers(); const { api, unmount } = setup();
    approve(); await click('Blender 正式渲染 MP4');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(api.getBlenderProduction).toHaveBeenCalledWith({ projectId: 'p', id: 'task' });
    await click('关闭生产面板');
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    await click('展开生产面板'); await click('取消本机 Blender 任务');
    expect(api.cancelBlenderProduction).toHaveBeenCalledWith({ projectId: 'p', id: 'task' });
    unmount(); await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  });
  it('shows actual PNG and only fills video on explicit click; preserves artifacts on callback error', async () => {
    const { onVideo } = setup(task({ status: 'succeeded', artifacts: { png: artifact('preview.png'), video: artifact('render.mp4') } }));
    approve(); await click('Blender 正式渲染 MP4');
    expect(screen.getByRole('img').getAttribute('src')).toContain(artifact('preview.png'));
    expect(onVideo).not.toHaveBeenCalled();
    onVideo.mockRejectedValueOnce(new Error('write failed'));
    await click('将本次真实 MP4 回填到视频节点');
    expect(screen.getByRole('alert').textContent).toContain('视频回填失败');
    expect(screen.getByRole('link', { name: '下载 MP4' })).toBeTruthy();
    await click('将本次真实 MP4 回填到视频节点'); expect(onVideo).toHaveBeenCalledTimes(2);
  });
  it('retains old outputs without allowing stale fill and requires approval again after start failure', async () => {
    const { api, rerender, props, onVideo } = setup(task({ status: 'succeeded', artifacts: { video: artifact('render.mp4') } }));
    approve(); await click('Blender 正式渲染 MP4');
    rerender(<BlenderProductionPanel {...props} baseRevision="rev2" />);
    expect(screen.queryByRole('button', { name: '将本次真实 MP4 回填到视频节点' })).toBeNull();
    expect(screen.getByRole('link', { name: '下载 MP4' })).toBeTruthy();
    api.startBlenderProduction.mockRejectedValueOnce(new Error('host failed'));
    approve(); await click('Blender 正式渲染 MP4');
    expect(screen.getByRole('alert').textContent).toContain('再次明确批准');
    await click('Blender 正式渲染 MP4'); expect(api.startBlenderProduction).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('link', { name: '下载 MP4' })).toBeTruthy(); expect(onVideo).not.toHaveBeenCalled();
  });
  it('does not start dirty plans, invalidates approval after edits and restores only returned trusted plan', async () => {
    const saved = buildBlenderStarter(plan, 'character');
    const completed = { ...task({ status: 'succeeded', action: 'build', artifacts: { blend: artifact('scene.blend') } }), plan: saved };
    const { rerender, props, onRestore } = setup(completed);
    approve(); rerender(<BlenderProductionPanel {...props} disabled />);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    rerender(<BlenderProductionPanel {...props} />);
    approve(); await click('保存可编辑 Blender 工程');
    expect(onRestore).not.toHaveBeenCalled(); await click('重开工程草稿'); expect(onRestore).toHaveBeenCalledWith(saved);
  });
  it('halts on poll failure and does not accept a different task ID', async () => {
    vi.useFakeTimers(); const { api } = setup();
    api.getBlenderProduction.mockResolvedValue(task({ id: 'other', status: 'succeeded', artifacts: { video: artifact('other.mp4') } }));
    approve(); await click('Blender 正式渲染 MP4');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert').textContent).toContain('停止轮询');
    expect(screen.queryByRole('link')).toBeNull();
  });
  it('clears an active poll on unmount and ignores an in-flight response after close', async () => {
    vi.useFakeTimers(); const { api, unmount } = setup();
    let resolve!: (value: BlenderProductionTask) => void;
    api.getBlenderProduction.mockReturnValue(new Promise<BlenderProductionTask>(done => { resolve = done; }));
    approve(); await click('Blender 正式渲染 MP4');
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await click('关闭生产面板');
    await act(async () => { resolve(task({ status: 'succeeded', artifacts: { video: artifact('render.mp4') } })); });
    await click('展开生产面板');
    expect(screen.queryByRole('link')).toBeNull();
    unmount(); await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  });
  it('requires fresh approval to retry a failed host task', async () => {
    const { api } = setup(task({ status: 'failed', error: '渲染失败' }));
    approve(); await click('Blender 正式渲染 MP4');
    expect(screen.getByRole('alert').textContent).toBe('渲染失败');
    await click('Blender 正式渲染 MP4'); expect(api.startBlenderProduction).toHaveBeenCalledTimes(1);
    approve(); await click('Blender 正式渲染 MP4'); expect(api.startBlenderProduction).toHaveBeenCalledTimes(2);
  });
  it('blocks files, private paths, foreign origins and arbitrary same-origin endpoints', () => {
    for (const value of ['file:///tmp/a.blend', 'C:\\private\\a.blend', '/private/a.png', 'https://evil.test/api/blender-production/artifacts/a.mp4', '/api/admin/a.png', 'data:image/png;base64,abc']) expect(blenderProductionArtifactUrl(value)).toBeUndefined();
    expect(blenderProductionArtifactUrl(artifact('preview.png'))).toBe(`${window.location.origin}${artifact('preview.png')}`);
  });
});

describe('task ID recovery (mocked bridge, no Blender process)', () => {
  const key = (project = 'p', node = 'n') => `blender-production-task:${JSON.stringify([project, node])}`;
  it('persists only ID and recovers running task after remount without starting/approving, then polls', async () => {
    const hash = controlledDigest();
    vi.useFakeTimers(); const first = setup();
    approve(); await click('Blender 正式渲染 MP4');
    expect(localStorage.getItem(key())).toBe('task');
    expect(localStorage.length).toBe(1);
    first.unmount();
    const second = setup();
    await act(async () => {});
    expect(second.api.getBlenderProduction).toHaveBeenCalledWith({ projectId: 'p', id: 'task' });
    expect(second.api.startBlenderProduction).not.toHaveBeenCalled();
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('status').textContent).toContain('正在从宿主恢复保存的任务');
    // Recovery includes the asynchronous plan hash check. Its completion owns
    // the start of the 1000 ms polling interval, rather than the lookup call.
    await act(async () => { hash.finish(); });
    expect(screen.queryByRole('status')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(second.api.getBlenderProduction).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(second.api.getBlenderProduction).toHaveBeenCalledTimes(2);
    await click('关闭生产面板');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(second.api.getBlenderProduction).toHaveBeenCalledTimes(2);
    expect(second.api.cancelBlenderProduction).not.toHaveBeenCalled();
  });
  it('starts its interval after a delayed hash, serializes slow polls and releases polling on close', async () => {
    vi.useFakeTimers();
    const hash = controlledDigest();
    localStorage.setItem(key(), 'task');
    const calls: number[] = [];
    const { api } = setup();
    const began = Date.now();
    await act(async () => {});
    expect(hash.digest).toHaveBeenCalledTimes(1);
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    console.log('unresolved recovery hash, ms', Date.now()-began, 'lookup count', api.getBlenderProduction.mock.calls.length);
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toContain('正在从宿主恢复保存的任务');
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); hash.finish(); });
    expect(screen.queryByRole('status')).toBeNull();
    let release!: (value: BlenderProductionTask) => void;
    api.getBlenderProduction.mockImplementationOnce(() => {
      calls.push(Date.now()-began);
      return new Promise<BlenderProductionTask>(resolve => { release = resolve; });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
    await act(async () => { release(task({status:'running'})); });
    api.getBlenderProduction.mockImplementationOnce(async () => {calls.push(Date.now()-began); return task({status:'running'});});
    await act(async () => { await vi.advanceTimersByTimeAsync(999); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);
    expect(calls).toEqual([6000, 12000]);
    console.log('poll starts relative to mount, ms', calls);
    await click('关闭生产面板');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);
    expect(api.startBlenderProduction).not.toHaveBeenCalled();
    expect(api.cancelBlenderProduction).not.toHaveBeenCalled();
  });
  it('recovers and polls with real WebCrypto and real timers without restoring approval', async () => {
    vi.stubGlobal('crypto', webcrypto);
    localStorage.setItem(key(), 'task');
    const began = Date.now();
    const {api,unmount} = setup();
    const polls:number[]=[];
    api.getBlenderProduction.mockImplementation(async()=>{polls.push(Date.now()-began);return task();});
    expect(await screen.findByText('任务 task')).toBeTruthy();
    await vi.waitFor(()=>expect(api.getBlenderProduction).toHaveBeenCalledTimes(2),{timeout:2500,interval:20});
    expect(polls).toHaveLength(1);
    console.log('real WebCrypto/real timer, first follow-up lookup ms',polls[0]);
    expect(api.startBlenderProduction).not.toHaveBeenCalled();
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    unmount();
  });
  it('discards a recovery hash that completes after closing the panel', async () => {
    vi.useFakeTimers(); const hash = controlledDigest();
    localStorage.setItem(key(), 'task');
    const {api}=setup(); await act(async()=>{});
    expect(hash.digest).toHaveBeenCalledTimes(1);
    await click('关闭生产面板');
    await act(async()=>{hash.finish(); await vi.advanceTimersByTimeAsync(5000);});
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('任务 task')).toBeNull();
    expect(api.startBlenderProduction).not.toHaveBeenCalled();
  });
  it('recovers terminal download/draft with mismatched planKey but never enables video fill', async () => {
    localStorage.setItem(key(), 'task');
    const saved = buildBlenderStarter(plan, 'character');
    const completed = { ...task({ status: 'succeeded', planKey: 'mismatch', artifacts: { blend: artifact('scene.blend'), video: artifact('render.mp4') } }), plan: saved };
    const { onRestore, onVideo, api } = setup(completed);
    await act(async () => {});
    expect(await screen.findByRole('link', { name: '下载 MP4' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '将本次真实 MP4 回填到视频节点' })).toBeNull();
    await click('重开工程草稿'); expect(onRestore).toHaveBeenCalledWith(saved);
    expect(onVideo).not.toHaveBeenCalled(); expect(api.startBlenderProduction).not.toHaveBeenCalled();
  });
  it('verifies actual host hash before enabling restored video; plan edits preserve original draft restore', async () => {
    vi.stubGlobal('crypto', webcrypto);
    localStorage.setItem(key(), 'task');
    const normalized = webModelingPlanSchema.parse(plan);
    const planKey = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    const completed = { ...task({ status: 'succeeded', planKey, artifacts: { blend: artifact('scene.blend'), video: artifact('render.mp4') } }), plan: normalized };
    const { rerender, props, onRestore } = setup(completed);
    expect(await screen.findByRole('button', { name: '将本次真实 MP4 回填到视频节点' })).toBeTruthy();
    rerender(<BlenderProductionPanel {...props} plan={{ ...plan, title: 'edited' }} />);
    expect(screen.queryByRole('button', { name: '将本次真实 MP4 回填到视频节点' })).toBeNull();
    expect(screen.getByRole('link', { name: '下载 .blend 工程' })).toBeTruthy();
    await click('重开工程草稿'); expect(onRestore).toHaveBeenCalledWith(normalized);
  });
  it('isolates project/node and rejects a forged lookup response', async () => {
    localStorage.setItem(key(), 'task');
    const { rerender, props, api } = setup(task({ nodeId: 'foreign' }));
    await act(async () => {});
    expect(screen.getByRole('alert').textContent).toContain('归属不匹配');
    expect(screen.queryByText('任务 task')).toBeNull();
    rerender(<BlenderProductionPanel {...props} projectId="other" />);
    await act(async () => {});
    expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
    expect(api.startBlenderProduction).not.toHaveBeenCalled();
  });
  it('tolerates unavailable storage for lookup and saving an explicitly approved task', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const { api } = setup();
    approve(); await click('Blender 正式渲染 MP4');
    expect(api.startBlenderProduction).toHaveBeenCalledTimes(1);
    expect(screen.getByText('任务 task')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('buildBlenderStarter', () => {
  it('builds schema-valid original character/environment within budget with surface and three lights', () => {
    for (const kind of ['character', 'environment'] as const) {
      const result = buildBlenderStarter(plan, kind);
      expect(webModelingPlanSchema.safeParse(result).success).toBe(true);
      expect(result.objects.length).toBe(kind === 'character' ? 18 : 6);
      expect(result.blender?.lights).toHaveLength(3); expect(result.camera).toBeTruthy();
      expect(result.objects.every(object => object.surface?.smooth)).toBe(true);
    }
    expect(plan.objects).toHaveLength(0);
  });
  it('appends without moving old objects, changing lighting/camera or reusing groups; refuses incomplete kits', () => {
    const first = buildBlenderStarter(plan, 'environment');
    const next = buildBlenderStarter(first, 'environment');
    expect(next.objects[0]).toBe(first.objects[0]); expect(next.camera).toBe(first.camera); expect(next.blender).toBe(first.blender);
    expect(next.objects[6].bodyGroup).not.toBe(first.objects[0].bodyGroup);
    const full = { ...first, objects: Array.from({ length: 30 }, () => first.objects[0]) };
    expect(buildBlenderStarter(full, 'character')).toBe(full);
    const old = { version: 1 as const, objects: [first.objects[0]] };
    expect(buildBlenderStarter(old, 'character').blender).toBeUndefined();
  });
});


describe('shared production reads across panel interactions',()=>{
 it.each(['reopen','refresh'])('serializes a slow poll across %s and keeps the fresh response',async mode=>{
  vi.useFakeTimers();const {api,onVideo}=setup();approve();await click('Blender 正式渲染 MP4');
  let release!:(value:BlenderProductionTask)=>void;
  api.getBlenderProduction.mockImplementationOnce(()=>new Promise(resolve=>{release=resolve}));
  api.getBlenderProduction.mockResolvedValue(task({status:'running',progress:.8,message:'new80'}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  if(mode==='reopen'){await click('关闭生产面板');await click('展开生产面板');}
  else await click('刷新任务状态');
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  await act(async()=>{release(task({status:mode==='refresh'?'succeeded':'running',progress:.3,message:'old30',...(mode==='refresh'?{artifacts:{video:artifact('render.mp4')}}:{})}))});
  if(mode==='reopen')await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
  expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.8);
  expect(screen.queryByRole('link',{name:'下载 MP4'})).toBeNull();
  expect(onVideo).not.toHaveBeenCalled();expect(api.startBlenderProduction).toHaveBeenCalledTimes(1);expect(api.cancelBlenderProduction).not.toHaveBeenCalled();
  await click('关闭生产面板');await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
 });
 it('shares a pending host read across unmount/remount without replaying submission',async()=>{
  vi.useFakeTimers();const hash=controlledDigest();
  const {api,props,unmount}=setup();approve();await click('Blender 正式渲染 MP4');
  let release!:(v:BlenderProductionTask)=>void;api.getBlenderProduction.mockImplementationOnce(()=>new Promise(r=>release=r));
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});unmount();
  const second=render(<BlenderProductionPanel {...props}/>);
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  await act(async()=>{release(task({status:'succeeded',progress:1}));hash.finish()});
  expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(1);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  await act(async()=>{await vi.advanceTimersByTimeAsync(5000)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  expect(api.startBlenderProduction).toHaveBeenCalledTimes(1);second.unmount();
 });
 it('does not issue a queued refresh after close, and can recover from a rejected slow read',async()=>{
  vi.useFakeTimers();const {api}=setup();approve();await click('Blender 正式渲染 MP4');
  let reject!:(e:Error)=>void;api.getBlenderProduction.mockImplementationOnce(()=>new Promise((_r,j)=>{reject=j}));
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  await click('刷新任务状态');await click('关闭生产面板');await act(async()=>{reject(Error('offline'));await vi.advanceTimersByTimeAsync(5000)});
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  api.getBlenderProduction.mockResolvedValue(task({status:'succeeded',progress:1}));
  await click('展开生产面板');await click('刷新任务状态');expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
  expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(1);
 });
});


describe('read-only progress survives reversible editor changes',()=>{
 it.each(['pending','timer'])('continues polling after rapid disabled changes while %s',async phase=>{
  vi.useFakeTimers();const {api,props,rerender}=setup(task({status:'running',progress:.1}));approve();await click('Blender 正式渲染 MP4');
  let release!:(v:BlenderProductionTask)=>void;
  if(phase==='pending'){
   api.getBlenderProduction.mockImplementationOnce(()=>new Promise(r=>release=r));
   await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  }else await act(async()=>{await vi.advanceTimersByTimeAsync(500)});
  for(let n=0;n<3;n++){rerender(<BlenderProductionPanel {...props} disabled/>);rerender(<BlenderProductionPanel {...props} disabled={false}/>);}
  api.getBlenderProduction.mockResolvedValue(task({status:'running',progress:.8}));
  if(phase==='pending')await act(async()=>{release(task({status:'running',progress:.3}))});
  await act(async()=>{await vi.advanceTimersByTimeAsync(2000)});
  expect(api.getBlenderProduction.mock.calls.length).toBeGreaterThanOrEqual(2);
  expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.8);
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
 });
 it('preserves an existing read-error pause across editing and only resumes after explicit refresh',async()=>{
  vi.useFakeTimers();const {api,props,rerender}=setup(task({status:'running'}));approve();await click('Blender 正式渲染 MP4');
  api.getBlenderProduction.mockRejectedValueOnce(Error('read failed'));
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  expect(screen.getByRole('alert').textContent).toContain('显式刷新');
  rerender(<BlenderProductionPanel {...props} disabled/>);rerender(<BlenderProductionPanel {...props} disabled={false}/>);
  await act(async()=>{await vi.advanceTimersByTimeAsync(3000)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('alert').textContent).toContain('显式刷新');
  api.getBlenderProduction.mockResolvedValue(task({status:'running',progress:.8}));await click('刷新任务状态');expect(api.getBlenderProduction).toHaveBeenCalledTimes(2);
 });
});

it('records a pending read failure during editing and keeps it paused on return',async()=>{
 vi.useFakeTimers();const {api,props,rerender}=setup(task({status:'running'}));approve();await click('Blender 正式渲染 MP4');
 let reject!:(e:Error)=>void;api.getBlenderProduction.mockImplementationOnce(()=>new Promise((_r,j)=>reject=j));
 await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});rerender(<BlenderProductionPanel {...props} disabled/>);
 await act(async()=>{reject(Error('offline'))});rerender(<BlenderProductionPanel {...props} disabled={false}/>);
 await act(async()=>{await vi.advanceTimersByTimeAsync(3000)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(1);
 expect(screen.getByRole('alert').textContent).toContain('显式刷新');
});

describe('manual refresh has a read-only lifecycle',()=>{
 async function paused(){
  vi.useFakeTimers();const hash=controlledDigest();localStorage.setItem('blender-production-task:["p","n"]','task');
  const view=setup(task({status:'running',progress:.1}));await act(async()=>{hash.finish()});
  view.api.getBlenderProduction.mockRejectedValueOnce(Error('poll failed'));
  await act(async()=>{await vi.advanceTimersByTimeAsync(1000)});
  expect(view.api.getBlenderProduction).toHaveBeenCalledTimes(2);expect(screen.getByRole('alert').textContent).toContain('显式刷新');return view;
 }
 it.each([false,true])('keeps success/error visible through editing before a second refresh (reject=%s)',async reject=>{
  const {api,props,rerender,onVideo,onRestore}=await paused();let release!:(t:BlenderProductionTask)=>void,fail!:(e:Error)=>void;
  api.getBlenderProduction.mockImplementationOnce(()=>new Promise((r,j)=>{release=r;fail=j}));await click('刷新任务状态');
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);rerender(<BlenderProductionPanel {...props} disabled/>);rerender(<BlenderProductionPanel {...props} disabled={false}/>);
  api.getBlenderProduction.mockResolvedValue(task({status:'running',progress:.8}));
  await act(async()=>{if(reject)fail(Error('manual failed'));else release(task({status:'running',progress:.8}))});
  if(reject){
   expect(screen.getByRole('alert').textContent).toContain('显式刷新');expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.1);
   await act(async()=>{await vi.advanceTimersByTimeAsync(3650)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);
   await click('刷新任务状态');expect(api.getBlenderProduction).toHaveBeenCalledTimes(4);
  }else{
   expect(screen.queryByRole('alert')).toBeNull();expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.8);
   await act(async()=>{await vi.advanceTimersByTimeAsync(999)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);
   await act(async()=>{await vi.advanceTimersByTimeAsync(1)});expect(api.getBlenderProduction).toHaveBeenCalledTimes(4);
  }
  expect(api.startBlenderProduction).not.toHaveBeenCalled();expect(api.cancelBlenderProduction).not.toHaveBeenCalled();expect(onVideo).not.toHaveBeenCalled();expect(onRestore).not.toHaveBeenCalled();
 });
 it.each([false,true])('keeps a visible pause after closing an in-flight refresh (reject=%s)',async reject=>{
  const {api}=await paused();let release!:(t:BlenderProductionTask)=>void,fail!:(e:Error)=>void;
  api.getBlenderProduction.mockImplementationOnce(()=>new Promise((r,j)=>{release=r;fail=j}));await click('刷新任务状态');await click('关闭生产面板');await click('展开生产面板');
  await act(async()=>{if(reject)fail(Error('manual failed'));else release(task({status:'running',progress:.8}));await vi.advanceTimersByTimeAsync(3650)});
  expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);expect(screen.getByRole('alert').textContent).toContain('显式刷新');expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.1);
  api.getBlenderProduction.mockResolvedValue(task({status:'running',progress:.8}));await click('刷新任务状态');expect((screen.getByRole('progressbar') as HTMLProgressElement).value).toBe(.8);
 });
 it('does not put an old refresh or its pause on a different node',async()=>{
  const {api,props,rerender}=await paused();let release!:(t:BlenderProductionTask)=>void;
  api.getBlenderProduction.mockImplementationOnce(()=>new Promise(r=>release=r));await click('刷新任务状态');rerender(<BlenderProductionPanel {...props} nodeId="other"/>);
  await act(async()=>{release(task({status:'running',progress:.8}));await vi.advanceTimersByTimeAsync(3000)});
  expect(screen.queryByRole('progressbar')).toBeNull();expect(screen.queryByRole('alert')).toBeNull();expect(api.getBlenderProduction).toHaveBeenCalledTimes(3);
 });
});
