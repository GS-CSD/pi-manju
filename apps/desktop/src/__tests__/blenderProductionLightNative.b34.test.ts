import { expect, it } from 'vitest';
import { spawn as nodeSpawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { blenderProductionCommandSchema } from '@jarvis/runtime/videoStudio/browser';
import { detectBlender } from '../blenderSceneRenderService';
import { createBlenderProductionService } from '../canvas/scene/blenderProductionService';

// Explicit opt-in: this test launches actual CPU Cycles, never mocks a render.
it.skipIf(process.env.RUN_B34_LIGHT_NATIVE !== '1')('native CPU Cycles motion lights build + fresh-process preview contract', async () => {
  const directory = path.resolve(process.env.B34_LIGHT_EVIDENCE ?? `../pi-manju-blender-production/b34/service/light-native-${Date.now()}`);
  await mkdir(path.dirname(directory), { recursive: true });
  await mkdir(directory); // Preserve any prior evidence rather than overwriting it.
  const capability = await detectBlender();
  await writeFile(path.join(directory, 'detected.json'), JSON.stringify(capability, null, 2));
  expect(capability.available).toBe(true);
  expect(capability.version).toMatch(/^Blender 4\.5\.18/);
  const processes: Array<{ pid?: number; args: string[]; stdout: string; stderr: string; code?: number | null }> = [];
  const spawn: typeof nodeSpawn = ((executable: string, args: string[], options: any) => {
    const child = nodeSpawn(executable, args, options);
    const record = { pid: child.pid, args, stdout: '', stderr: '', code: undefined as number | null | undefined };
    processes.push(record);
    child.stdout?.on('data', chunk => { record.stdout += String(chunk); });
    child.stderr?.on('data', chunk => { record.stderr += String(chunk); });
    child.on('close', code => { record.code = code; });
    return child;
  }) as typeof nodeSpawn;
  // No detector override and no environment changes: exercise actual portable discovery.
  const service = createBlenderProductionService({ directory, spawn });
  try {
    const lights = (['area', 'point', 'sun'] as const).map((type, index) => ({ name: `Motion${index}`, type, color: '#ffffff', size: type === 'sun' ? 1 : 3, energy: type === 'sun' ? 2 : 800,
      position: [4, -4, 8], target: [0, 0, 0], motion: { easing: index === 1 ? 'linear' : 'smooth', keyframes: [
        { at: 0, position: [2 + index, -3, 5], target: [0, 0, 0], energy: type === 'sun' ? 1 : 300 },
        { at: .4, position: [-2, -1, 7], target: [1, 0, 0], energy: type === 'sun' ? 3 : 700 },
        { at: 1, position: [3, 2, 6], target: [0, 1, 0], energy: type === 'sun' ? 2 : 500 },
      ] } }));
    const command = blenderProductionCommandSchema.parse({ projectId: 'native', nodeId: 'motion-light', baseRevision: 'b34', approved: true, action: 'preview', plan: { version: 1, durationSeconds: 1,
      objects: [{ name: 'Cube', shape: 'cube', location: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#cc7733', roughness: .4 }],
      blender: { engine: 'cycles', device: 'cpu', quality: 'preview', worldStrength: .3, ground: true, lights } } });
    const started = await service.start(command);
    let task = started;
    const deadline = Date.now() + 180_000;
    while (['queued', 'running'].includes(task.status) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 200));
      task = (await service.get({ projectId: 'native', id: started.id }))!;
    }
    await writeFile(path.join(directory, 'result.json'), JSON.stringify({ task, processes }, null, 2));
    expect(task.status).toBe('succeeded');
    expect(processes).toHaveLength(2);
    expect(processes[0].pid).not.toBe(processes[1].pid);
    expect(processes.every(process => process.code === 0)).toBe(true);
    expect(processes[1].args).toContain(task.artifacts!.blend);
    const manifest = JSON.parse(await readFile(path.join(path.dirname(task.artifacts!.blend!), 'manifest.json'), 'utf8'));
    expect(manifest.contract.engine).toBe('CYCLES');
    expect(manifest.settings.device).toBe('cpu');
    expect(manifest.lightSamples.map((samples: any[]) => samples.length)).toEqual([24, 24, 24]);
    const png = await readFile(task.artifacts!.png!);
    expect(png.readUInt32BE(16)).toBe(640); expect(png.readUInt32BE(20)).toBe(360);
    expect(png.length).toBeGreaterThan(1000);
  } finally { await service.close(); }
}, 200_000);
