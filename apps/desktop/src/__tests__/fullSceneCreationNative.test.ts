// @vitest-environment node
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { createEmptyVideoProject, sceneReviewPlanKey } from '@jarvis/runtime/videoStudio/browser';
import { createProjectDatabase } from '../projectDatabase';
import { createPiStudioAgentService, locateSdk } from '../agent/pi/agentService';
import { createFullSceneService } from '../canvas/scene/fullSceneService';
import { createFullSceneAutomation } from '../canvas/scene/fullSceneAutomation';

const enabled = process.env.FULL_SCENE_AUTOMATION_SMOKE === '1' && process.platform === 'darwin' && existsSync('/Applications/Blender.app/Contents/MacOS/Blender');
// A deterministic loopback model drives the real native SDK and isolated Blender.
// This proves the execution/visual-feedback plumbing, not paid-model artistic quality.
it.skipIf(!enabled)('creates from blank, revises after real image input and exports MP4 in one native session', async () => {
  const output = resolve('.scratch/blank-scene-agent/native-smoke', `run-${Date.now()}`);
  await mkdir(output, { recursive: true }); const dir = await realpath(output);
  const db = createProjectDatabase(join(dir, 'projects.sqlite'));
  const project = createEmptyVideoProject({ id: 'native_blank_scene', title: 'Blank native canary', prompt: 'Create a blue cube, review actual frames, enlarge it and deliver a one-second video', initialRevisionId: 'r1', createdAt: '2026-12-07T00:00:00Z' });
  project.brief.durationSeconds = 1;
  project.renderSettings = { width: 1280, height: 720, fps: 24, format: 'mp4' };
  project.graph.nodes.push({ id: 'scene', title: 'Blank cube', capabilityId: 'model.generate', capabilityVersion: '1', position: { x: 0, y: 0 }, params: { sourceRequest: project.brief.prompt }, inputs: {}, status: 'draft', approval: 'required', outputAssetIds: [] });
  await db.save({ project, expectedVersion: null });
  const script = `import bpy
from mathutils import Vector
s=bpy.context.scene
s.render.engine='BLENDER_EEVEE'
s.eevee.taa_render_samples=64
s.render.resolution_x=1280
s.render.resolution_y=720
s.render.resolution_percentage=100
s.render.fps=24
s.render.fps_base=1.0
s.frame_start=1
s.frame_end=24
s.world=bpy.data.worlds.new('World')
s.world.use_nodes=True
s.world.node_tree.nodes['Background'].inputs['Strength'].default_value=0.3
bpy.ops.mesh.primitive_cube_add(size=1.0)
mat=bpy.data.materials.new('Blue')
mat.diffuse_color=(0.05,0.3,0.7,1)
bpy.context.object.data.materials.append(mat)
bpy.context.object.keyframe_insert(data_path='rotation_euler',frame=1)
bpy.context.object.rotation_euler.z=0.4
bpy.context.object.keyframe_insert(data_path='rotation_euler',frame=24)
bpy.ops.object.camera_add(location=(4,-6,3))
s.camera=bpy.context.object
s.camera.rotation_euler=(Vector((0,0,0))-s.camera.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.light_add(type='AREA',location=(2,-3,5))
bpy.context.object.data.energy=700
`;
  const plan = { version: 2, kind: 'blender-program', title: 'Blue cube', script, durationSeconds: 1, fps: 24, output: { aspectRatio: '16:9', resolution: '720p' } };
  const revised = { ...plan, script: script.replace('primitive_cube_add(size=1.0)', 'primitive_cube_add(size=2.0)') };
  const hash = (p: typeof plan) => createHash('sha256').update(sceneReviewPlanKey(p)).digest('hex');
  await writeFile(join(dir, 'initial-program.json'), JSON.stringify(plan, null, 2));
  await writeFile(join(dir, 'revised-program.json'), JSON.stringify(revised, null, 2));
  const worker = join(dir, 'worker.mjs'), spawns = join(dir, 'spawns');
  await writeFile(worker, `import {appendFile} from 'node:fs/promises';await appendFile(${JSON.stringify(spawns)},'worker\\n');await import(${JSON.stringify(pathToFileURL(resolve('apps/desktop/scripts/agent/pi/worker.mjs')).href)});`);
  let phase = 'inspect', step = 0, currentHash = '';
  const imageRounds: number[] = [], imageDigests: string[][] = [], runIds: string[] = [], errors: unknown[] = [];
  const server = createServer(async (req, res) => {
    try {
      let text = ''; for await (const chunk of req) text += chunk;
      const body = JSON.parse(text); expect(req.url).toBe('/v1/chat/completions');
      const outputs = body.messages.filter((m: any) => m.role === 'tool');
      const value = outputs.length && !['after_capture', 'accept', 'final'].includes(phase) ? JSON.parse(outputs.at(-1).content) : undefined;
      const consumeImages = () => {
        const images = body.messages.flatMap((m: any) => Array.isArray(m.content) ? m.content : []).filter((p: any) => p.type === 'image_url');
        expect(images.length).toBeGreaterThanOrEqual(3);
        const latest = images.slice(-3).map((p: any) => p.image_url.url as string);
        expect(latest.every((url: string) => url.startsWith('data:image/'))).toBe(true);
        imageRounds.push(step);
        imageDigests.push(latest.map((url: string) => createHash('sha256').update(url).digest('hex')));
      };
      let name = '', args: Record<string, string> = {};
      switch (phase) {
        case 'inspect': name = 'inspect'; phase = 'create'; break;
        case 'create':
          expect(value).toMatchObject({ creationMode: 'blank', programCreated: false, settingsMode: 'agent', creationContract: { fps: 24, durationSeconds: 1, output: { aspectRatio: '16:9', resolution: '720p' } } });
          expect(value.node.params.modelingPlan).toBeUndefined(); expect(value.planHash).toBeUndefined();
          name = 'create_program'; args = { programJson: JSON.stringify(plan) }; phase = 'configure'; break;
        case 'configure':
          expect(value.planHash).toBe(hash(plan)); currentHash = value.planHash;
          expect((await db.get(project.id))!.project.graph.nodes[0].params.modelingPlan).toEqual(plan);
          name = 'configure'; args = { renderConstraintsJson: JSON.stringify({ engine: 'BLENDER_EEVEE', samples: 64 }) }; phase = 'execute'; break;
        case 'execute': expect(value.renderConstraints).toEqual({ engine: 'BLENDER_EEVEE', samples: 64 }); name = 'execute'; phase = 'wait'; break;
        case 'wait': name = 'wait'; phase = 'after_render'; break;
        case 'after_render':
          if (value.status === 'running') { name = 'wait'; break; }
          expect(value.status).toBe('succeeded'); runIds.push(value.id); name = 'capture'; phase = 'after_capture'; break;
        case 'after_capture':
          consumeImages();
          name = 'edit_source'; args = { planHash: currentHash, editsJson: JSON.stringify([{ oldText: 'primitive_cube_add(size=1.0)', newText: 'primitive_cube_add(size=2.0)' }]) }; phase = 'execute_revised'; break;
        case 'execute_revised':
          expect(value.planHash).toBe(hash(revised)); expect(value.planHash).not.toBe(currentHash); currentHash = value.planHash;
          name = 'execute'; phase = 'wait_revised'; break;
        case 'wait_revised': name = 'wait'; phase = 'after_revised'; break;
        case 'after_revised':
          if (value.status === 'running') { name = 'wait'; break; }
          expect(value.status).toBe('succeeded'); runIds.push(value.id); name = 'capture'; phase = 'accept'; break;
        case 'accept':
          consumeImages(); expect(imageDigests[1]).not.toEqual(imageDigests[0]);
          name = 'accept'; args = { note: 'Received three actual image inputs after increasing cube size; keyframe sample only, not full-motion review.' }; phase = 'export'; break;
        case 'export': name = 'export'; phase = 'wait_movie'; break;
        case 'wait_movie': name = 'wait'; phase = 'after_movie'; break;
        case 'after_movie':
          if (value.movie.status === 'running') { name = 'wait'; break; }
          expect(value.movie.status).toBe('succeeded'); name = 'complete'; phase = 'final'; break;
        case 'final': break;
        default: throw Error('Invalid fixture phase');
      }
      const delta = name ? { role: 'assistant', tool_calls: [{ index: 0, id: 'blank_call_' + step, type: 'function', function: { name: 'studio_scene_' + name, arguments: JSON.stringify(args) } }] } : { role: 'assistant', content: 'Completed local blank-scene canary.' };
      step++; res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const choice of [{ delta, finish_reason: null }, { delta: {}, finish_reason: name ? 'tool_calls' : 'stop' }]) res.write('data: ' + JSON.stringify({ id: 'blank_reply_' + step, model: body.model, choices: [{ index: 0, ...choice }] }) + '\n\n');
      res.end('data: [DONE]\n\n');
    } catch (error) { errors.push(error); res.writeHead(500).end(); }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  const pi = createPiStudioAgentService({ directory: join(dir, 'agent'), workerPath: worker, sdkPath: await locateSdk(), nodeExecutable: process.execPath, engineMode: 'auto', getGptConnections: async () => [{ provider: 'studio-fixture', name: 'Loopback fixture', api: 'openai-completions', baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'local-fixture', models: ['gpt-5.4'] }] });
  const scenes = createFullSceneService({ directory: join(dir, 'outputs'), getProject: async id => (await db.get(id))?.project, cancelReview: id => pi.cancel(id) });
  const auto = createFullSceneAutomation({ directory: join(dir, 'outputs'), getProject: id => db.get(id), saveProject: input => db.save(input), scenes, isAgentBusy: () => pi.isBusyForDeletion() || scenes.isBusy(), runAgent: (input, scope) => pi.ask(input, scope), cancelAsk: id => pi.cancel(id) });
  let taskId = '';
  try {
    const task = await auto.start({ publishToCanvas:true, projectId: project.id, nodeId: 'scene', baseRevision: 'r1', creationMode: 'blank', settingsMode: 'agent', engine: 'codex', model: { provider: 'studio-fixture', id: 'gpt-5.4' }, confirmedExecution: true, confirmedImageInput: true, confirmedAutoApply: true, policy: { maxToolCalls: 32, maxRepairs: 2, maxDurationMs: 300000 } });
    taskId = task.id; let result = task;
    for (let i = 0; i < 285 && (result.status === 'running' || result.settling || auto.isBusy()); i++) { await new Promise(r => setTimeout(r, 1000)); result = (await auto.get({ projectId: project.id, taskId }))!; }
    await writeFile(join(dir, 'task-result.json'), JSON.stringify(result, null, 2));
    expect(errors).toEqual([]); expect(result.error).toBeUndefined();
    expect(result).toMatchObject({ status: 'completed', creationMode: 'blank', programCreated: true, settingsMode: 'agent', repairs: 1, settling: false, renderConstraints: { engine: 'BLENDER_EEVEE', samples: 64 } });
    expect(result.modelCalls).toBe(step); expect(result.modelCalls).toBeLessThanOrEqual(result.policy.maxToolCalls + 1); expect(auto.isBusy()).toBe(false);
    expect((await readFile(spawns, 'utf8')).match(/worker/g)).toHaveLength(1);
    expect(imageRounds).toHaveLength(2); expect(new Set(runIds).size).toBe(2);
    const saved = (await db.get(project.id))!; expect(saved.version).toBe(4);
    expect(result.currentRevision).toBe(saved.project.headRevision);
    expect(saved.project.assetIndex[result.outputAssetId!].uri).toBe(result.lastRun?.movie?.video);
    expect(saved.project.graph.nodes.find(n=>n.id===result.outputNodeId)?.outputAssetIds).toEqual([result.outputAssetId]);
    const reopened=createFullSceneService({directory:join(dir,'outputs'),getProject:async id=>(await db.get(id))?.project});
    expect(await reopened.getMovie({projectId:project.id,nodeId:'scene',runId:result.lastRun!.id})).toMatchObject({status:'succeeded',video:result.lastRun!.movie!.video});
     expect(saved.project.brief).toEqual(project.brief);
    expect(saved.project.graph.nodes[0].params.modelingPlan).toEqual(revised);
    const versions = await db.listModelingVersions({ projectId: project.id, nodeId: 'scene' }); expect(versions.length).toBeGreaterThanOrEqual(2);
    const movie = result.lastRun!.movie!; expect(movie.status).toBe('succeeded'); expect(movie.evidence).toMatchObject({ width: 1280, height: 720, frames: 24, fps: 24 });
    const blend = await readFile(join(dir, 'outputs', project.id, result.lastRun!.id, 'scene.blend'));
    expect(createHash('sha256').update(blend).digest('hex')).toBe(movie.evidence!.inputBlendHash);
    await writeFile(join(dir, 'verification.json'), JSON.stringify({ scope: 'real_sdk_native_codex_loopback_model_real_macos_sandbox_blank_creation', paidModelCalls: 0, singleWorker: true, programCreated: result.programCreated, sourceRepairCount: result.repairs, initialPlanHash: hash(plan), finalPlanHash: currentHash, imageInputRounds: imageRounds, imageDigests, renderRunIds: runIds, reservedModelRequests: result.modelCalls, toolCalls: result.toolCalls, modelingVersions: versions, task: result.id, video: movie.evidence, sourceBriefUnchanged: true, independentFullMotionReview: false, audioReview: false }, null, 2) + '\n');
    console.log('Blank native creation evidence:', dir);
  } finally {
    if (taskId) await auto.cancel({ projectId: project.id, nodeId: 'scene', taskId }).catch(() => {});
    pi.dispose(); server.closeAllConnections(); await new Promise<void>(r => server.close(() => r())); await db.close();
  }
}, 310000);
