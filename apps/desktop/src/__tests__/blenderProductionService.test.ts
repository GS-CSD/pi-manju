import * as modelAssets from '../canvas/scene/modelAssetService';
import {gatewayPngFixture} from './fixtures/gatewayPng';
import { afterEach, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as THREE from 'three';
import { createSceneGeometry } from '../renderer/videoStudio/modeling/sceneGeometry';
import type { spawn as nodeSpawn } from 'node:child_process';
import { blenderProductionCommandSchema, type BlenderProductionCommand } from '@jarvis/runtime/videoStudio/browser';
vi.mock('../canvas/scene/blenderProductionScript', () => ({ blenderProductionScript: (_plan: unknown, action: string) => `# trusted ${action}` }));
import { BlenderProductionNotEnqueuedError, createBlenderProductionService } from '../canvas/scene/blenderProductionService';

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); vi.restoreAllMocks(); });
const command = (extra: Partial<BlenderProductionCommand> = {}) => blenderProductionCommandSchema.parse({ projectId: 'project', nodeId: 'scene', baseRevision: 'r1', approved: true, action: 'preview', plan: { version: 1, objects: [] }, ...extra });
type FakeChild = EventEmitter & { stdout: PassThrough; stderr: PassThrough; pid?: number; kill: ReturnType<typeof vi.fn> };
async function setup(options: { hold?: boolean; timeoutMs?: number; corrupt?: boolean; tamperManifest?: boolean; mutateLight?: (light: any, samples: any) => void; mutateMaterial?:(material:any)=>void; meshMutation?: 'reverse' | 'duplicate' | 'vertex' | 'authored-index'; detect?: () => Promise<any> } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'blender-production-host-'));
  cleanups.push(() => rm(directory, { recursive: true, force: true }));
  const children: FakeChild[] = [];
  const spawn = vi.fn((_exe: string, args: string[], spawnOptions: any) => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn(() => true) });
    children.push(child);
    if (!options.hold) setImmediate(async () => {
      try {
        const output = spawnOptions.cwd;
        await writeFile(path.join(output, 'project.blend'), Buffer.from('BLENDER-v400' + 'x'.repeat(128)));
        const plan = JSON.parse(await readFile(path.join(output, 'plan.json'), 'utf8'));
        const settings = plan.blender ?? { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: 1, ground: true, lights: [{ name: 'Key', type: 'area', color: '#ffffff', energy: 1200, position: [4, -4, 8], target: [0, 0, 0], size: 6 }] };
        const linear = (color: string) => [1, 3, 5].map(index => { const v = parseInt(color.slice(index, index + 2), 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
        // Mock-only photometric fixtures: these bytes are not a Blender render.
        const light: any = { name: 'Light00_Key', type: 'LIGHT', kind: 'AREA', energy: 1200, color: [1, 1, 1], size: 6, matrix: [[1, 0, 0, 4], [0, 1, 0, -4], [0, 0, 1, 8], [0, 0, 0, 1]] };
        let lightSamples: any;
        const source = settings.lights[0];
        if (source.motion) {
          lightSamples = [Array.from({ length: 96 }, (_, frame) => {
            const at = frame / 95, keys = source.motion.keyframes;
            let right = 1; while (right < keys.length - 1 && keys[right].at < at) right++;
            const a = keys[right - 1], b = keys[right], t = (at - a.at) / (b.at - a.at);
            const u = source.motion.easing === 'smooth' ? t * t * (3 - 2 * t) : t;
            return { position: a.position.map((v: number, axis: number) => v + (b.position[axis] - v) * u), target: a.target.map((v: number, axis: number) => v + (b.target[axis] - v) * u), energy: a.energy + (b.energy - a.energy) * u };
          })];
          const poses = lightSamples[0];
          Object.assign(light, { kind: source.type.toUpperCase(), energy: poses[0].energy, size: source.size, matrix: [[1, 0, 0, poses[0].position[0]], [0, 1, 0, poses[0].position[1]], [0, 0, 1, poses[0].position[2]], [0, 0, 0, 1]],
            keys: [0, 1, 2].map(axis => ['location', axis, poses.map((pose: any, frame: number) => [[frame + 1, pose.position[axis]], 'BEZIER'])]),
            dataKeys: [['energy', 0, poses.map((pose: any, frame: number) => [[frame + 1, Number(Math.fround(pose.energy).toFixed(5))], 'BEZIER'])]] });
          options.mutateLight?.(light, lightSamples);
        }
        const objects = [{ name: 'JarvisGround', type: 'MESH' }, { name: 'JarvisCamera', type: 'CAMERA', sensor: 'VERTICAL', lens: 50, matrix: [[1, 0, 0, 0], [0, 1, 0, -10], [0, 0, 1, 4], [0, 0, 0, 1]], keys: Array(7).fill([]) }, light];
        const materials = [{ name: 'GroundMaterial', color: [...linear('#59636f'), 1], roughness: options.tamperManifest ? .1 : .8, metallic: 0 }];
        for (const [index, item] of plan.objects.entries()) {
          let vertices: number[][], faces: number[][];
          if (item.mesh) { vertices = structuredClone(item.mesh.vertices); faces = structuredClone(item.mesh.faces); }
          else {
            const geometry = createSceneGeometry(THREE, item.shape);
            const p = geometry.attributes.position, byPosition = new Map<string, number>(), mapping: number[] = [];
            vertices = []; faces = [];
            for (let i = 0; i < p.count; i++) {
              const vertex = [p.getX(i), p.getY(i), p.getZ(i)], key = vertex.map(value => value.toFixed(6)).join(',');
              if (!byPosition.has(key)) { byPosition.set(key, vertices.length); vertices.push(vertex); }
              mapping.push(byPosition.get(key)!);
            }
            for (let i = 0; i < (geometry.index?.count ?? p.count); i += 3) faces.push([0, 1, 2].map(axis => mapping[geometry.index?.getX(i + axis) ?? i + axis]));
            geometry.dispose();
            // Blender is free to reorder welded vertices and cyclically rotate faces.
            vertices.reverse(); faces = faces.reverse().map(face => [...face.slice(1), face[0]].map(vertex => vertices.length - 1 - vertex));
          }
          if (options.meshMutation === 'reverse') faces[0].reverse();
          if (options.meshMutation === 'duplicate') faces[0] = [...faces[1]];
          if (options.meshMutation === 'vertex') vertices[0][0] += .1;
          if (options.meshMutation === 'authored-index') { vertices.reverse(); faces = faces.map(face => face.map(vertex => vertices.length - 1 - vertex)); }
          const suffix = String(index).padStart(2, '0');
          (objects as any[]).push({ name: `Object${suffix}_${item.name}`, type: 'MESH', hidden: item.hidden ?? false, materials: [`Material${suffix}`], vertices, faces, matrix: [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1]] });
          const material:any={ name: `Material${suffix}`, color: [...linear(item.color), 1], roughness: item.roughness, metallic: 0,
            nodes:{properties:[['Principled BSDF',null,null],['Material Output',null,null]],nodes:[['ShaderNodeBsdfPrincipled',[['Coat Weight',item.surface?.coatWeight??0],['Coat Roughness',item.surface?.coatRoughness??.03],['Anisotropic',item.surface?.anisotropy??0],['Subsurface Weight',item.surface?.subsurface??0]]],['ShaderNodeOutputMaterial',[]]],links:[['Principled BSDF','BSDF','Material Output','Surface']]}};
          if(item.surface?.microstructure){
            const s=item.surface,m=s.microstructure;
            material.nodes={properties:[['Math','MULTIPLY_ADD',true]],nodes:[
              ['ShaderNodeBsdfPrincipled',[['Coat Weight',s.coatWeight??0],['Coat Roughness',s.coatRoughness??.03],['Anisotropic',s.anisotropy??0],['Subsurface Weight',s.subsurface??0]]],
              ['ShaderNodeOutputMaterial',[]],['ShaderNodeTexCoord',[]],['ShaderNodeTexNoise',[['Scale',Number(Math.fround(m.scale).toFixed(5))],['Detail',2]]],
              ['ShaderNodeMath',[['Value',0],['Value',2*m.roughnessVariation],['Value',item.roughness-m.roughnessVariation]]],
              ['ShaderNodeBump',[['Distance',m.height],['Strength',.35]]]
            ],links:[['Principled BSDF','BSDF','Material Output','Surface'],['Texture Coordinate','Object','Noise Texture','Vector'],['Noise Texture','Fac','Math','Value'],['Math','Value','Principled BSDF','Roughness'],['Noise Texture','Fac','Bump','Height'],['Bump','Normal','Principled BSDF','Normal']]};
          }
          options.mutateMaterial?.(material);materials.push(material);
        }
        const contract = { objects, materials, camera: 'JarvisCamera', frames: [1, 96, 24], engine: 'BLENDER_EEVEE_NEXT', world: [[...linear('#20232b'), 1], 1] };
        await writeFile(path.join(output, 'manifest.json'), JSON.stringify({ version: 1, planKey: createHash('sha256').update(JSON.stringify(plan)).digest('hex'), objects, materials, lights: [light], ...(lightSamples ? { lightSamples } : {}), cameraSamples: Array(96).fill({ position: [0, -10, 4], target: [0, 0, 0], fov: 40 }), settings, contract }));
        const png = gatewayPngFixture(8,8);
        await writeFile(path.join(output, 'preview.png'), options.corrupt ? 'invalid' : png);
        if(JSON.parse(await readFile(path.join(output,'command.json'),'utf8')).sampleFrames){await writeFile(path.join(output,'preview-0049.png'),gatewayPngFixture(9,8));await writeFile(path.join(output,'preview-0096.png'),gatewayPngFixture(10,8));}
        const mp4 = Buffer.alloc(64); mp4.write('ftyp', 4); await writeFile(path.join(output, 'scene.mp4'), mp4);
        child.stdout.write('JARVIS_PRODUCTION {"progress":0.5,"message":"secret"}\n');
        child.emit('close', 0);
      } catch (error) { child.emit('error', error); child.emit('close', 1); }
    });
    return child;
  });
  const detect = options.detect ?? vi.fn(async () => ({ available: true, executable: process.platform === 'win32' ? 'C:\\Blender\\blender.exe' : '/usr/bin/blender', version: 'Blender 4.3.0', formats: ['png', 'mp4'], message: 'available' }));
  const service = createBlenderProductionService({ directory, spawn: spawn as unknown as typeof nodeSpawn, detect, timeoutMs: options.timeoutMs });
  cleanups.push(async () => { for (const child of children) child.emit('close', 1); await service.close(); });
  return { directory, children, spawn, service, detect };
}
async function finished(service: ReturnType<typeof createBlenderProductionService>, id: string) {
  let task!: NonNullable<Awaited<ReturnType<typeof service.get>>>;
  await vi.waitFor(async () => { task = (await service.get({ projectId: 'project', id }))!; expect(['succeeded', 'failed', 'cancelled']).toContain(task.status); });
  return task;
}
it('uses checked task-local compact texture names, preserving provenance and deduplicating exact bytes before Blender admission (mock)',async()=>{
 const bytes=Buffer.from('explicit texture fixture, not actual JPEG decode'),digest=createHash('sha256').update(bytes).digest('hex');
 const cache=await mkdtemp(path.join(tmpdir(),'production-model-cache-'));cleanups.push(()=>rm(cache,{recursive:true,force:true}));
 const filenames=['very_long_original_asset_name_color_2k.jpg','very_long_original_asset_name_normal_2k.jpg'];for(const filename of filenames)await writeFile(path.join(cache,filename),bytes);
 vi.spyOn(modelAssets,'createModelAssetService').mockReturnValue({resolve:vi.fn(async()=>({directory:cache,record:{key:'phm_unit_2k',license:'CC0-1.0',files:filenames.map(filename=>({filename,sha256:digest,bytes:bytes.length,sourceUrl:'https://polyhaven.com/a/unit'}))},decoded:{primitives:[{material:{color:[1,1,1,1],roughness:1,metallic:0}}]}}))}as never);
 const s=await setup({hold:true}),task=await s.service.start(command({plan:{version:1,objects:[{name:'unit',shape:'cube',location:[0,0,0],rotation:[0,0,0],scale:[1,1,1],color:'#ffffff',roughness:1,mesh:{vertices:[[0,0,0],[1,0,0],[0,1,0]],faces:[[0,1,2]],uv:[[0,0],[1,0],[0,1]]},surface:{metallic:0,bevel:0,smooth:true,modelMaterial:{key:'phm_unit_2k',primitive:0}}}]}}));
 await vi.waitFor(()=>expect(s.spawn).toHaveBeenCalledTimes(1));const job=path.join(s.directory,'project',task.id),records=JSON.parse(await readFile(path.join(job,'model-manifest.json'),'utf8'));
 expect(records[0].files.map((f:any)=>f.filename)).toEqual(filenames);expect(records[0].files.map((f:any)=>f.productionFilename)).toEqual(['m/0.jpg','m/0.jpg']);expect(await readFile(path.join(job,'m','0.jpg'))).toEqual(bytes);
 expect(s.spawn.mock.calls[0][2]).toMatchObject({cwd:job,shell:false});s.children[0].emit('close',1);expect((await finished(s.service,task.id)).artifacts).toBeUndefined();
});
it('mock-only: persists intent before spawning and requests a separate reopen process (not real rendering)', async () => {
  const s = await setup();
  const task = await s.service.start(command());
  const result = await finished(s.service, task.id);
  expect(result.status).toBe('succeeded'); expect(result.progress).toBe(1);
  expect(s.spawn).toHaveBeenCalledTimes(2);
  const job = path.join(s.directory, 'project', task.id);
  expect(JSON.parse(await readFile(path.join(job, 'command.json'), 'utf8')).approved).toBe(true);
  const first = s.spawn.mock.calls[0], second = s.spawn.mock.calls[1];
  expect(first[1].slice(0, first[1].indexOf('--'))).not.toContain(path.join(job, 'project.blend'));
  expect(first[1].slice(0, 9)).toEqual(['--background', '--factory-startup', '--disable-autoexec', '--python-use-system-env', '--python-exit-code', '1', '--threads', '4', '--python']);
  expect(second[1].slice(0, 9)).toEqual(['--background', '--factory-startup', '--disable-autoexec', '--python-use-system-env', '--python-exit-code', '1', '--threads', '4', path.join(job, 'project.blend')]);
  expect(second[1].slice(-3)).toEqual([path.join(job, 'plan.json'), path.join(job, 'project.blend'), job]);
  expect(second[2]).toMatchObject({ shell: false, cwd: job, env: { HOME: job, PYTHONNOUSERSITE: '1', OMP_NUM_THREADS: '4' } });
  expect(JSON.stringify(second[2].env)).not.toContain('API_KEY');
  expect(JSON.parse(await readFile(path.join(job, 'execution.json'), 'utf8')).version).toBe('Blender 4.3.0');
  expect(result.artifacts?.blend).toBe(path.join(job, 'project.blend')); expect(result.artifacts?.png).toBe(path.join(job, 'preview.png'));
  expect((await s.service.get({ projectId: 'another', id: task.id }))).toBeUndefined();
});
it.each(['none','scale','height','link','operation']as const)('mock-only: verifies exact generic material graph and rejects %s tampering',async mutation=>{
 const s=await setup({mutateMaterial:m=>{if(!m.nodes)return;if(mutation==='scale')m.nodes.nodes.find((n:any)=>n[0]==='ShaderNodeTexNoise')[1][0][1]+=1;if(mutation==='height')m.nodes.nodes.find((n:any)=>n[0]==='ShaderNodeBump')[1][0][1]+=.001;if(mutation==='link')m.nodes.links.pop();if(mutation==='operation')m.nodes.properties[0][1]='ADD';}});
 const t=await s.service.start(command({plan:{version:1,objects:[{name:'material',shape:'cube',location:[0,0,0],scale:[1,1,1],rotation:[0,0,0],color:'#bd9834',roughness:.45,surface:{metallic:0,bevel:0,smooth:true,coatWeight:.2,subsurface:.1,microstructure:{scale:900,height:.0001,roughnessVariation:.05}}}]}}));
 expect((await finished(s.service,t.id)).status).toBe(mutation==='none'?'succeeded':'failed');
});
it.each([1500.2,1999.99995])('mock-only: accepts the actual float32 Scale representation of %s without widening other sockets',async scale=>{
 const s=await setup();const t=await s.service.start(command({action:'build',plan:{version:1,objects:[{name:'surface',shape:'cube',surface:{metallic:0,bevel:0,smooth:true,microstructure:{scale,height:.00008,roughnessVariation:.055}}}] } as any}));expect((await finished(s.service,t.id)).status).toBe('succeeded');
});
it.each([false,true])('mock-only: legacy/coat-only fixed two-node graph rejects wrong output socket, coat=%s',async coat=>{
 const s=await setup({mutateMaterial:m=>{m.nodes.links[0][3]='Volume';}});const t=await s.service.start(command({action:'build',plan:{version:1,objects:[{name:'legacy',shape:'cube',...(coat?{surface:{metallic:0,bevel:0,smooth:true,coatWeight:.3}}:{})}]}as any}));expect((await finished(s.service,t.id)).status).toBe('failed');
});
it('strictly validates approval, all IDs, arbitrary script/path injection, and unsupported v2 before detection', async () => {
  const s = await setup();
  for (const input of [{ ...command(), approved: false }, { ...command(), projectId: '../escape' }, { ...command(), nodeId: '..' }, { ...command(), baseRevision: '../bad' }, { ...command(), script: 'evil' }, { ...command(), plan: { version: 2, script: 'evil' } }]) await expect(s.service.start(input as any)).rejects.toThrow();
  expect(s.detect).not.toHaveBeenCalled(); expect(s.spawn).not.toHaveBeenCalled();
});
it('queues at concurrency one and rejects only identical in-flight commands', async () => {
  const s = await setup({ hold: true });
  const first = await s.service.start(command({ action: 'build' }));
  await vi.waitFor(() => expect(s.children).toHaveLength(1));
  await expect(s.service.start(command({ action: 'build' }))).rejects.toThrow('already in flight');
  const second = await s.service.start(command({ action: 'render' })); expect(second.status).toBe('queued'); expect(s.spawn).toHaveBeenCalledTimes(1);
  expect((await s.service.cancel({ projectId: 'project', id: second.id }))?.status).toBe('cancelled');
  s.children[0].emit('close', 1); expect((await finished(s.service, first.id)).status).toBe('failed');
  const retry = await s.service.start(command({ action: 'build' })); expect(retry.id).not.toBe(first.id);
});
it.each([false,true])('cancel waits for actual process close and never publishes partial files (multi=%s)', async sampleFrames => {
  const s = await setup({ hold: true }); const task = await s.service.start(command({sampleFrames}));
  await vi.waitFor(() => expect(s.children).toHaveLength(1));
  let returned = false; const cancelling = s.service.cancel({ projectId: 'project', id: task.id }).then(result => { returned = true; return result; });
  await vi.waitFor(() => expect(s.children[0].kill).toHaveBeenCalled());
  expect(returned).toBe(false); expect((await s.service.get({ projectId: 'project', id: task.id }))?.status).toBe('running');
  s.children[0].emit('close', 1); expect((await cancelling)?.status).toBe('cancelled'); expect((await cancelling)?.artifacts).toBeUndefined();
});
it('deadline terminates the owned process and waits for exit before marking timeout', async () => {
  const s = await setup({ hold: true, timeoutMs: 30 }); const task = await s.service.start(command());
  await vi.waitFor(() => expect(s.children[0]?.kill).toHaveBeenCalled());
  expect((await s.service.get({ projectId: 'project', id: task.id }))?.status).toBe('running'); s.children[0].emit('close', 1);
  expect(await finished(s.service, task.id)).toMatchObject({ status: 'failed', error: 'timeout' });
});
it('fails safely on corrupt output, preserves previous success, and uses fresh job directories', async () => {
  const s = await setup(); const first = await s.service.start(command()); const good = await finished(s.service, first.id); expect(good.status).toBe('succeeded');
  s.spawn.mockImplementationOnce((_exe, _args, _opts) => { const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() }); setImmediate(() => child.emit('close', 1)); return child; });
  const retry = await s.service.start(command()); expect((await finished(s.service, retry.id)).status).toBe('failed');
  expect((await s.service.get({ projectId: 'project', id: first.id }))?.artifacts).toEqual(good.artifacts);
  expect(await readFile(good.artifacts!.png!)).toEqual(gatewayPngFixture(8,8));
  const bad = await setup({ corrupt: true }); const task = await bad.service.start(command()); expect((await finished(bad.service, task.id)).status).toBe('failed');
});
it('recovers running and queued tasks as interrupted without detection or execution', async () => {
  const s = await setup(); const task = await s.service.start(command({ action: 'build' })); await finished(s.service, task.id); await s.service.close();
  const file = path.join(s.directory, 'project', task.id, 'task.json'); const saved = JSON.parse(await readFile(file, 'utf8')); saved.status = 'running'; await writeFile(file, JSON.stringify(saved));
  const detect = vi.fn(), spawn = vi.fn(); const restored = createBlenderProductionService({ directory: s.directory, detect, spawn: spawn as any });
  expect(await restored.get({ projectId: 'project', id: task.id })).toMatchObject({ status: 'failed', error: 'interrupted' }); expect(detect).not.toHaveBeenCalled(); expect(spawn).not.toHaveBeenCalled(); await restored.close();
  saved.status = 'queued'; await writeFile(file, JSON.stringify(saved));
  const again = createBlenderProductionService({ directory: s.directory, detect, spawn: spawn as any }); expect((await again.get({ projectId: 'project', id: task.id }))?.error).toBe('interrupted'); await again.close();
});
it('rejects linked storage roots', async () => {
  const s = await setup(); const link = `${s.directory}-link`;
  await symlink(s.directory, link, process.platform === 'win32' ? 'junction' : 'dir'); cleanups.push(() => rm(link, { force: true }));
  const unsafe = createBlenderProductionService({ directory: link, detect: s.detect, spawn: s.spawn as any });
  await expect(unsafe.start(command())).rejects.toThrow('Unsafe'); await expect(unsafe.close()).rejects.toThrow('Unsafe'); expect(s.spawn).not.toHaveBeenCalled();
});
it('rejects semantically incorrect manifest materials even when all file headers are valid', async () => {
  const s = await setup({ tamperManifest: true }); const task = await s.service.start(command());
  expect(await finished(s.service, task.id)).toMatchObject({ status: 'failed' }); expect(s.spawn).toHaveBeenCalledTimes(1);
});
it('build publishes only the blend and a fresh render publishes MP4 after two processes', async () => {
  const s = await setup(); const build = await s.service.start(command({ action: 'build' })); const built = await finished(s.service, build.id);
  expect(built.status).toBe('succeeded'); expect(Object.keys(built.artifacts!)).toEqual(['blend']); expect(s.spawn).toHaveBeenCalledTimes(1);
  const render = await s.service.start(command({ action: 'render' })); const rendered = await finished(s.service, render.id);
  expect(rendered.status).toBe('succeeded'); expect(rendered.artifacts?.video).toContain('scene.mp4'); expect(s.spawn).toHaveBeenCalledTimes(3);
});
it('accepts reordered welded primitive topology but rejects winding, face multiplicity and coordinate corruption', async () => {
  const input = command({ action: 'build', plan: { version: 1, objects: [{ name: 'cube', shape: 'cube', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#cc3333', roughness: .4 }] } });
  const valid = await setup(); const task = await valid.service.start(input); expect((await finished(valid.service, task.id)).status).toBe('succeeded');
  for (const meshMutation of ['reverse', 'duplicate', 'vertex'] as const) {
    const invalid = await setup({ meshMutation }); const bad = await invalid.service.start(input); expect((await finished(invalid.service, bad.id)).status).toBe('failed');
  }
});
it('validates authored mesh polygons and exact indices instead of substituting a primitive or triangulating', async () => {
  const input = command({ action: 'build', plan: { version: 1, objects: [{ name: 'polygon', shape: 'cube', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#cc3333', roughness: .4,
    mesh: { vertices: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], faces: [[0, 1, 2, 3]] } }] } });
  const valid = await setup(); const task = await valid.service.start(input); expect((await finished(valid.service, task.id)).status).toBe('succeeded');
  const invalid = await setup({ meshMutation: 'authored-index' }); const bad = await invalid.service.start(input); expect((await finished(invalid.service, bad.id)).status).toBe('failed');
});
it.each(['linear', 'smooth'] as const)('mock-only: accepts %s light motion first key differing from static pose and rejects coherent tampering', async easing => {
  const input = command({ action: 'build', plan: { version: 1, objects: [], blender: { engine: 'eevee', quality: 'preview', device: 'cpu', worldStrength: 1, ground: true, lights: [{ name: 'Key', type: 'point', color: '#ffffff', size: 6, energy: 1200, position: [4, -4, 8], target: [0, 0, 0], motion: { easing, keyframes: [
    { at: 0, position: [2, -3, 5], target: [0, 0, 1], energy: 300 }, { at: .4, position: [-2, -1, 7], target: [1, 0, 0], energy: 700 }, { at: 1, position: [3, 2, 6], target: [0, 1, 0], energy: 500 },
  ] } }] } } });
  const valid = await setup(); const good = await valid.service.start(input); expect((await finished(valid.service, good.id)).status).toBe('succeeded');
  const mutations: Array<(light: any, samples: any) => void> = [
    light => { light.matrix[0][3] += 1; }, light => { light.energy += 1; },
    (_light, samples) => { samples[0][23].position[0] += .1; }, (_light, samples) => { samples[0][23].energy += 1; },
    (_light, samples) => { samples[0][23].target[1] += .1; }, (_light, samples) => { samples[0].pop(); },
    (light, samples) => { samples[0] = samples[0].map((pose: any) => ({ ...pose, energy: 300 })); light.dataKeys[0][2].forEach((key: any) => { key[0][1] = 300; }); },
    light => { light.keys[0][2][23][0][1] += .1; }, light => { light.dataKeys[0][2][23][0][1] += 1; },
    light => { light.dataKeys[0][2][23][0][1] += .00001; },
    light => { light.keys[0][2][23][0][0] = 23; }, light => { light.dataKeys[0][2][23][0][0] = 23; },
    light => { light.keys.pop(); }, light => { light.dataKeys = []; }, light => { light.dataKeys[0][2].pop(); },
  ];
  for (const mutateLight of mutations) {
    const invalid = await setup({ mutateLight }); const bad = await invalid.service.start(input);
    const result = await finished(invalid.service, bad.id); expect(result.status).toBe('failed'); expect(result.artifacts).toBeUndefined(); expect(invalid.spawn).toHaveBeenCalledTimes(1);
  }
});
it('close is independently callable and prevents future starts', async () => {
  const s = await setup(); const { close } = s.service; await close(); await expect(s.service.start(command())).rejects.toThrow('closed');
});
it('rejects unsupported Blender versions without execution and can cancel a hanging detection', async () => {
  const s = await setup({ detect: async () => ({ available: true, executable: 'blender', version: 'Blender 2.93', formats: ['png'] }) }); const task = await s.service.start(command()); expect((await finished(s.service, task.id)).status).toBe('failed'); expect(s.spawn).not.toHaveBeenCalled();
  const waiting = await setup({ detect: () => new Promise(() => {}) }); const pending = await waiting.service.start(command()); await vi.waitFor(async () => expect((await waiting.service.get({ projectId: 'project', id: pending.id }))?.status).toBe('running'));
  expect((await waiting.service.cancel({ projectId: 'project', id: pending.id }))?.status).toBe('cancelled');
});

it('verifies an immutable preview against production records, normalized plan, and full PNG digest',async()=>{
 const s=await setup();const c=command();
 const task=await s.service.start(c);const done=await finished(s.service,task.id);
 const ref={projectId:'project',id:task.id};
 const proof=await s.service.verifyPreview(ref,c.plan);
 expect(proof).toMatchObject({id:task.id,nodeId:'scene',width:8,height:8});
 await expect(s.service.verifyPreview(ref,{...c.plan,title:'changed'})).rejects.toThrow();
 await writeFile(done.artifacts!.png!,gatewayPngFixture(7,7));
 await expect(s.service.verifyPreview(ref,c.plan)).rejects.toThrow('changed');
 await writeFile(done.artifacts!.png!,gatewayPngFixture(8,8));
 await expect(s.service.verifyPreview(ref,c.plan)).resolves.toMatchObject({pngDigest:proof.pngDigest});
 await expect(s.service.verifyPreview({...ref,id:'missing'},c.plan)).rejects.toThrow();
});

it('bounds an approved multi-frame preview to one job/two processes, verifies each exact PNG and rejects changed/missing frames (mock rendering)',async()=>{
 const s=await setup();await expect(s.service.start({...command(),sampleFrames:true,approved:false} as any)).rejects.toThrow();expect(s.spawn).not.toHaveBeenCalled();
 const t=await s.service.start(command({sampleFrames:true}));const done=await finished(s.service,t.id);expect(done.status).toBe('succeeded');expect(done.artifacts?.frames?.map(f=>f.frame)).toEqual([1,49,96]);expect(s.spawn).toHaveBeenCalledTimes(2);
 for(const frame of done.artifacts!.frames!){const proof=await s.service.verifyPreview({projectId:'project',id:t.id,frame:frame.frame},command().plan);expect(proof.pngDigest).toBe(frame.pngDigest);expect(proof.frame).toBe(frame.frame)}
 for(const frame of done.artifacts!.frames!){const image=await s.service.readPreviewImage({projectId:'project',id:t.id,frame:frame.frame},command().plan);expect(image.proof.pngDigest).toBe(frame.pngDigest);expect(image.dataUrl).toMatch(/^data:image\/png;base64,/);}
 await expect(s.service.verifyPreview({projectId:'project',id:t.id,frame:2},command().plan)).rejects.toThrow();
 await writeFile(done.artifacts!.frames![1].png,Buffer.from('bad PNG'));await expect(s.service.verifyPreview({projectId:'project',id:t.id,frame:49},command().plan)).rejects.toThrow();
 await expect(s.service.readPreviewImage({projectId:'project',id:t.id,frame:49},command().plan)).rejects.toThrow();
 const {createCreativeTaskAdapter}=await import('../canvas/execution/creativeTaskAdapter');
 const recovered={projectId:'project',status:'needs_attention',dossier:{sample:{id:t.id,status:'succeeded'},pixelChecks:[{frame:49,meanLuma:.999}]}}as any;
 await createCreativeTaskAdapter({production:s.service,previous:async()=>undefined}).recover(recovered);
 expect(recovered.dossier.sample.status).toBe('succeeded');expect(recovered.dossier.pixelChecks.map((r:any)=>r.frame)).toEqual([1,96]);
 expect(recovered.dossier.pixelCheckFailures).toEqual([{frame:49,code:'PREVIEW_CHECK_UNAVAILABLE'}]);
 expect((await s.service.verifyPreview({projectId:'project',id:t.id,frame:1},command().plan)).frame).toBe(1);
});

it('publishes no frames when an approved batch fails validation (mock renderer)',async()=>{const s=await setup({corrupt:true});const t=await s.service.start(command({sampleFrames:true}));const task=await finished(s.service,t.id);expect(task.status).toBe('failed');expect(task.artifacts).toBeUndefined();await expect(s.service.verifyPreview({projectId:'project',id:t.id,frame:1},command().plan)).rejects.toThrow()});

it('attests a real pre-admission storage failure and allows a later manual start in the same service',async()=>{
 const s=await setup();const blocked=path.join(s.directory,'project');await writeFile(blocked,'isolated directory collision');
 await expect(s.service.start(command())).rejects.toBeInstanceOf(BlenderProductionNotEnqueuedError);
 expect(s.spawn).not.toHaveBeenCalled();await rm(blocked);
 const task=await s.service.start(command());expect((await finished(s.service,task.id)).status).toBe('succeeded');
});
