import { describe, expect, it } from 'vitest';
import { blenderProductionCommandSchema, blenderProductionTaskSchema, webModelingPlanSchema } from '../videoStudio/browser';
const blender = { engine: 'cycles', quality: 'final', device: 'cpu', worldStrength: 1, lights: [{ name: 'Key', type: 'area', color: '#ffffff', energy: 100, position: [1, 2, 3], target: [0, 0, 0], size: 2 }], ground: true };
const plan = { version: 1, blender, objects: [{ name: 'Part', shape: 'cube', surface: { metallic: .8, bevel: .1, smooth: true } }] };
describe('optional v1 Blender production contract', () => {
  it('preserves old defaults and the 32-object limit', () => {
    const old = webModelingPlanSchema.parse({ version: 1, objects: [{ name: 'old', shape: 'cube' }] });
    expect(old.blender).toBeUndefined(); expect(old.objects[0].surface).toBeUndefined();
    expect(old.objects[0].location).toEqual([0, 0, 0]);
    expect(webModelingPlanSchema.safeParse({ ...plan, objects: Array(33).fill(plan.objects[0]) }).success).toBe(false);
  });
  it('accepts strictly bounded settings and rejects code, extra keys and nonfinite values', () => {
    expect(webModelingPlanSchema.parse(plan).blender?.engine).toBe('cycles');
    for (const patch of [{ engine: 'python' }, { worldStrength: Infinity }, { worldStrength: -1 }, { script: 'print(1)' }, { lights: Array(17).fill(blender.lights[0]) }, { lights: [{ ...blender.lights[0], energy: 10001 }] }, { lights: [{ ...blender.lights[0], position: [21, 0, 0] }] }])
      expect(webModelingPlanSchema.safeParse({ ...plan, blender: { ...blender, ...patch } }).success).toBe(false);
    for (const surface of [{ metallic: 2, bevel: 0, smooth: true }, { metallic: 0, bevel: -1, smooth: false }, { metallic: 0, bevel: 0, smooth: true, code: 'x' }])
      expect(webModelingPlanSchema.safeParse({ ...plan, objects: [{ ...plan.objects[0], surface }] }).success).toBe(false);
  });
  it('bounds trusted mesh data, face indices, aggregate budgets and optional emission', () => {
    const mesh = { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] };
    const object = { ...plan.objects[0], mesh, surface: { ...plan.objects[0].surface, emission: 5 } };
    expect(webModelingPlanSchema.safeParse({ ...plan, objects: [object] }).success).toBe(true);
    for (const bad of [{ ...mesh, vertices: [[Infinity, 0, 0], [1, 0, 0], [0, 1, 0]] }, { ...mesh, vertices: [[4.01, 0, 0], [1, 0, 0], [0, 1, 0]] }, { ...mesh, faces: [[0, 1, 3]] }, { ...mesh, faces: [[0, 1]] }, { ...mesh, faces: [[0, 1, 1]] }, { ...mesh, faces: [[0, 1, 1.5]] }, { ...mesh, vertices: Array(12001).fill([0, 0, 0]) }, { ...mesh, faces: Array(12001).fill([0, 1, 2]) }, { ...mesh, assetPath: '/tmp/x' }])
      expect(webModelingPlanSchema.safeParse({ ...plan, objects: [{ ...object, mesh: bad }] }).success).toBe(false);
    for (const emission of [-1, 5.01, Infinity]) expect(webModelingPlanSchema.safeParse({ ...plan, objects: [{ ...object, surface: { ...object.surface, emission } }] }).success).toBe(false);
    for (const largeMesh of [{ ...mesh, vertices: Array(10001).fill([0, 0, 0]) }, { ...mesh, faces: Array(10001).fill([0, 1, 2]) }])
      expect(webModelingPlanSchema.safeParse({ ...plan, objects: Array(5).fill({ ...object, mesh: largeMesh }) }).success).toBe(false);
  });
  it('validates bounded light motion, ordered endpoints and nonsingular directional paths', () => {
    const a = { at: 0, position: [0, -4, 2], target: [0, 0, 1], energy: 20 };
    const b = { at: 1, position: [4, -4, 2], target: [1, 0, 1], energy: 400 };
    const check = (motion: unknown, type = 'area') => webModelingPlanSchema.safeParse({ ...plan, blender: { ...blender, lights: [{ ...blender.lights[0], type, motion }] } }).success;
    for (const easing of ['linear', 'smooth']) expect(check({ easing, keyframes: [a, b] })).toBe(true);
    for (const keyframes of [[a], [a, { ...b, at: .9 }], [{ ...a, at: .1 }, b], [a, { ...a, at: .8 }, { ...b, at: .7 }, b], [a, a, b], [a, { ...b, energy: 10001 }], [a, { ...b, position: [Infinity, 0, 0] }], [a, { ...b, target: b.position }], Array(9).fill(a)])
      expect(check({ easing: 'linear', keyframes })).toBe(false);
    expect(check({ easing: 'linear', keyframes: [a, { ...b, position: [0, 4, 0], target: [0, 0, 1] }] })).toBe(false);
    expect(check({ easing: 'linear', keyframes: [a, { ...b, target: b.position }] }, 'point')).toBe(true);
    for (const motion of [{ easing: 'eval', keyframes: [a, b] }, { easing: 'linear', keyframes: [a, b], script: 'x' }, { easing: 'linear', keyframes: [a, { ...b, expression: 'x' }] }]) expect(check(motion)).toBe(false);
  });
  it('requires explicit approval, revision and strict command keys', () => {
    const command = { projectId: 'p', nodeId: 'n', baseRevision: 'r', plan, action: 'build', approved: true };
    expect(blenderProductionCommandSchema.safeParse(command).success).toBe(true);
    for (const patch of [{ approved: false }, { approved: undefined }, { baseRevision: '' }, { projectId: '../p' }, { python: 'x' }, { action: 'exec' }])
      expect(blenderProductionCommandSchema.safeParse({ ...command, ...patch }).success).toBe(false);
  });
  it('validates persisted task lifecycle and bounded progress without prescribing host paths', () => {
    const task = { id: 't', projectId: 'p', nodeId: 'n', planKey: 'key', status: 'queued', action: 'render', progress: 0, message: '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), artifacts: { blend: 'internal.blend' } };
    expect(blenderProductionTaskSchema.safeParse(task).success).toBe(true);
    for (const patch of [{ progress: 1.1 }, { progress: NaN }, { status: 'done' }, { createdAt: 'yesterday' }, { arbitrary: true }]) expect(blenderProductionTaskSchema.safeParse({ ...task, ...patch }).success).toBe(false);
  });
});
