import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createEmptyVideoProject, webModelingPlanSchema, type BlenderProductionTask } from '@jarvis/runtime/videoStudio/browser';
import { createBlenderProductionBridge, handleBlenderProductionArtifact } from '../canvas/scene/blenderProductionBridge';
import { handleStudioPreviewRequest } from '../videoStudioPreview';
import type { VideoStudioBridge } from '../videoStudioBridge';
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
async function setup() {
  const directory = await mkdtemp(path.join(tmpdir(), 'production-bridge-')); cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const project = createEmptyVideoProject({ id: 'p', title: 'Test', prompt: 'test', initialRevisionId: 'r', createdAt: '2026-01-01T00:00:00Z' });
  const plan = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'Box', shape: 'cube' }] });
  project.graph.nodes.push({ id: 'n', title: 'Scene', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, params: { modelingPlan: plan }, status: 'draft', approval: 'required', outputAssetIds: [] });
  const task: BlenderProductionTask = { id: 't', projectId: 'p', nodeId: 'n', planKey: createHash('sha256').update(JSON.stringify(plan)).digest('hex'), status: 'queued', action: 'preview', progress: 0, message: 'secret C:/private', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' };
  const service = { start: vi.fn(async () => structuredClone(task)), get: vi.fn(async () => structuredClone(task)), cancel: vi.fn(async () => ({ ...task, status: 'cancelled' as const })) };
  const assertIdle = vi.fn(async () => {});
  const host = createBlenderProductionBridge({ directory, service, assertIdle, getProject: async id => id === 'p' ? { project } : undefined });
  return { directory, project, plan, task, service, host, assertIdle, command: { projectId: 'p', nodeId: 'n', baseRevision: 'r', plan, action: 'preview' as const, approved: true as const } };
}
it('validates saved revision, node, normalized v1 plan, approval, strict keys and host admission before dispatch', async () => {
  const s = await setup();
  for (const patch of [{ baseRevision: 'old' }, { nodeId: 'other' }, { approved: false }, { path: 'secret' }, { plan: { version: 2 } }, { plan: { ...s.plan, title: 'different' } }])
    await expect(s.host.api.startBlenderProduction({ ...s.command, ...patch } as never)).rejects.toThrow('Blender');
  s.project.graph.nodes[0].status = 'running'; await expect(s.host.api.startBlenderProduction(s.command)).rejects.toThrow();
  s.project.graph.nodes[0].status = 'draft'; s.assertIdle.mockRejectedValueOnce(Error('secret'));
  await expect(s.host.api.startBlenderProduction(s.command)).rejects.toThrow('Blender');
  expect(s.service.start).not.toHaveBeenCalled();
  const result = await s.host.api.startBlenderProduction(s.command); expect(result.message).not.toContain('secret');
  await expect(s.host.api.startBlenderProduction(s.command)).rejects.toThrow(); expect(s.service.start).toHaveBeenCalledTimes(1);
});
it('rejects unapproved production stages and simultaneous start races', async () => {
  const s = await setup();
  const results = await Promise.allSettled([s.host.api.startBlenderProduction(s.command), s.host.api.startBlenderProduction(s.command)]);
  expect(results.map(value => value.status).sort()).toEqual(['fulfilled', 'rejected']);
  const other = await setup();
  const { enableProduction } = await import('@jarvis/runtime/videoStudio/browser');
  Object.assign(other.project, enableProduction(other.project, 'product-3d'));
  await expect(other.host.api.startBlenderProduction(other.command)).rejects.toThrow(); expect(other.service.start).not.toHaveBeenCalled();
});
it('b34/safety/admission keeps the reservation during host admission and clears terminal activity', async () => {
  const s = await setup(); let release!: () => void;
  s.assertIdle.mockImplementationOnce(async () => {
    expect(s.host.isBusy()).toBe(true);
    await new Promise<void>(resolve => { release = resolve; });
  });
  const starting = s.host.api.startBlenderProduction(s.command);
  await vi.waitFor(() => expect(release).toBeTypeOf('function'));
  await expect(s.host.api.startBlenderProduction(s.command)).rejects.toThrow();
  expect(s.service.start).not.toHaveBeenCalled(); release(); await starting;
  expect(s.host.isBusy()).toBe(true);
  s.task.status = 'failed'; await s.host.api.getBlenderProduction({ projectId: 'p', id: 't' });
  expect(s.host.isBusy()).toBe(false);
});
it('b34/safety/admission does not replay or reserve restored failed intentions', async () => {
  const s = await setup(); s.task.status = 'failed'; s.task.error = 'interrupted';
  expect((await s.host.api.getBlenderProduction({ projectId: 'p', id: 't' })).status).toBe('failed');
  expect(s.host.isBusy()).toBe(false); expect(s.service.start).not.toHaveBeenCalled();
});
async function succeed(s: Awaited<ReturnType<typeof setup>>) {
  const dir = path.join(s.directory, 'p', 't'); await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'plan.json'), JSON.stringify(s.plan)); await writeFile(path.join(dir, 'project.blend'), 'BLENDER test');
  await writeFile(path.join(dir, 'preview.png'), 'PNG test'); await writeFile(path.join(dir, 'scene.mp4'), 'MP4 test');
  s.task.status = 'succeeded'; s.task.artifacts = { blend: path.join(dir, 'project.blend'), png: path.join(dir, 'preview.png'), video: path.join(dir, 'scene.mp4') }; return dir;
}
it('publishes controlled URLs and internal validated plan only; scopes references and scrubs errors', async () => {
  const s = await setup(); await succeed(s);
  const task = await s.host.api.getBlenderProduction({ projectId: 'p', id: 't' });
  expect(task.plan).toEqual(s.plan); expect(task.artifacts?.blend).toBe('/api/jarvis/blender-production/p/t/project.blend');
  await expect(s.host.api.getBlenderProduction({ projectId: 'wrong', id: 't' })).rejects.toThrow();
  await expect(s.host.api.getBlenderProduction({ projectId: 'p', id: 't', path: 'plan.json' } as never)).rejects.toThrow();
  s.task.status = 'failed'; s.task.error = '/private/api-key';
  const failed = await s.host.api.getBlenderProduction({ projectId: 'p', id: 't' }); expect(failed.artifacts).toBeUndefined(); expect(JSON.stringify(failed)).not.toContain('/private');
  s.task.status = 'succeeded'; s.task.artifacts!.blend = path.join(s.directory, 'outside.blend');
  await expect(s.host.api.getBlenderProduction({ projectId: 'p', id: 't' })).rejects.toThrow();
});
it('rejects a different but schema-valid saved plan before returning artifacts', async()=>{
 const s=await setup();const dir=await succeed(s);
 await writeFile(path.join(dir,'plan.json'),JSON.stringify({...s.plan,title:'tampered plan'}));
 await expect(s.host.api.getBlenderProduction({projectId:'p',id:'t'})).rejects.toThrow('Blender');
});
it('delivers only successful fixed artifacts through real HTTP with host/origin/method checks', async () => {
  const s = await setup(); await succeed(s);
  const server = http.createServer((req, res) => { const address = server.address() as import('node:net').AddressInfo; void handleBlenderProductionArtifact(req, res, `127.0.0.1:${address.port}`, s.directory, s.host.api.getBlenderProduction); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const port = (server.address() as import('node:net').AddressInfo).port, base = `http://127.0.0.1:${port}`, url = `${base}/api/jarvis/blender-production/p/t/project.blend`;
  expect(await (await fetch(url)).text()).toBe('BLENDER test'); expect((await fetch(url, { method: 'HEAD' })).status).toBe(200);
  const png = await fetch(url.replace('project.blend', 'preview.png')); expect(png.headers.get('content-type')).toBe('image/png'); expect(await png.text()).toBe('PNG test');
  const mp4 = await fetch(url.replace('project.blend', 'scene.mp4')); expect(mp4.headers.get('content-type')).toBe('video/mp4'); expect(await mp4.text()).toBe('MP4 test');
  for (const init of [{ method: 'POST' }, { headers: { origin: 'http://evil.invalid' } }, { headers: { 'sec-fetch-site': 'cross-site' } }] as RequestInit[]) expect((await fetch(url, init)).status).toBe(403);
  const wrongHost = await new Promise<number | undefined>((resolve, reject) => { const req = http.get(url, { headers: { host: 'evil.invalid' } }, res => { res.resume(); resolve(res.statusCode); }); req.on('error', reject); });
  expect(wrongHost).toBe(403);
  for (const suffix of ['plan.json', 'command.json', 'project.blend?path=x', '%2e%2e']) expect((await fetch(url.replace('project.blend', suffix))).status).toBe(403);
  s.task.status = 'running'; expect((await fetch(url)).status).toBe(404);
});
it('exposes all three methods on the real POST allowlist and redacts host failures', async () => {
  const s = await setup();
  const bridge = { ...s.host.api } as VideoStudioBridge;
  const server = http.createServer((req, res) => { const port = (server.address() as import('node:net').AddressInfo).port; void handleStudioPreviewRequest(req, res, `127.0.0.1:${port}`, () => bridge); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); cleanup.push(() => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }));
  const base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
  const call = (method: string, input: unknown) => fetch(`${base}/api/jarvis/video-studio`, { method: 'POST', headers: { origin: base, 'content-type': 'application/json', 'x-jarvis-studio': '1' }, body: JSON.stringify({ method, input }) });
  for (const method of ['startBlenderProduction', 'getBlenderProduction', 'cancelBlenderProduction']) {
    const response = await call(method, method === 'startBlenderProduction' ? s.command : { projectId: 'p', id: 't' }); expect(response.status).toBe(200); expect(JSON.stringify(await response.json())).not.toContain('secret');
  }
  bridge.getBlenderProduction = async () => { throw Error('C:/private/api-key'); };
  const response = await call('getBlenderProduction', { projectId: 'p', id: 't' }); expect(response.status).toBe(400); expect(JSON.stringify(await response.json())).not.toContain('private');
});
it('refuses symlink files and directories without exposing paths', async () => {
  const s = await setup(), dir = await succeed(s), file = path.join(dir, 'project.blend');
  await rm(file); const outside = path.join(s.directory, 'outside.blend'); await writeFile(outside, 'BLENDER secret');
  try { await symlink(outside, file, 'file'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EPERM') return; throw error; }
  await expect(s.host.api.getBlenderProduction({ projectId: 'p', id: 't' })).rejects.toThrow('Blender');
  await rm(dir, { recursive: true }); const elsewhere = path.join(s.directory, 'elsewhere'); await mkdir(elsewhere); await writeFile(path.join(elsewhere, 'plan.json'), JSON.stringify(s.plan)); await symlink(elsewhere, dir, 'junction');
  await expect(s.host.api.getBlenderProduction({ projectId: 'p', id: 't' })).rejects.toThrow('Blender');
});

it('returns after a disconnect during authorization and releases all drain listeners', async()=>{
 const s=await setup();await succeed(s);
 let authorize!:()=>void,entered!:()=>void,done!:()=>void;
 const gate=new Promise<void>(r=>authorize=r),arrived=new Promise<void>(r=>entered=r),returned=new Promise<void>(r=>done=r);
 let response:import('node:http').ServerResponse;
 const server=http.createServer(async(req,res)=>{
  response=res;const port=(server.address() as import('node:net').AddressInfo).port;
  await handleBlenderProductionArtifact(req,res,`127.0.0.1:${port}`,s.directory,async()=>{
   entered();await gate;return s.host.api.getBlenderProduction({projectId:'p',id:'t'});
  });done();
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
 cleanup.push(()=>new Promise<void>(r=>{server.closeAllConnections();server.close(()=>r())}));
 const req=http.get(`http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}/api/jarvis/blender-production/p/t/preview.png`);
 req.on('error',()=>{});await arrived;req.destroy();
 await vi.waitFor(()=>expect(response!.destroyed).toBe(true));authorize();await returned;
 expect(response!.listenerCount('drain')).toBe(0);expect(response!.listenerCount('error')).toBe(0);
});
