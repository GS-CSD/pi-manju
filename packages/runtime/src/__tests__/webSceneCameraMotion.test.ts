import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '../videoStudio/webModeling';
const start = { position: [0, -10, 3], target: [0, 0, 0], fov: 35 };
const end = { position: [10, 0, 4], target: [0, 0, 1], fov: 60 };
const midpoint = { position: [4, -4, 4], target: [0, 0, 1], fov: 48 };
const plan = { version: 1, objects: [], camera: start, activeCameraId: 'shot', cameras: [{ ...start, id: 'shot', name: '侧移', motion: { end, easing: 'smooth', waypoints: [{ at: .5, camera: midpoint }] } }], durationSeconds: 3 };
describe('scene camera motion contract', () => {
  it('round trips a motion while keeping the saved active camera at its starting pose', () => {
    const saved = webModelingPlanSchema.parse(plan);
    expect(saved.camera).toEqual(start);
    expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });
  it('rejects invalid endpoints, easing, and paths crossing their look-at target', () => {
    for (const motion of [
      { end, easing: 'unknown' }, { end: { ...end, fov: 130 } },
      { end: { ...end, position: [0, 0, 1] } },
      { end: { ...end, position: [0, 10, -3], target: [0, 0, 0] } },
      { end: { ...end, position: [Infinity, 0, 0] } },
    ]) expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion }] }).success).toBe(false);
  });
  it('requires sorted, unique intermediate keyframe times and caps the list', () => {
    const motion = plan.cameras[0].motion;
    expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { ...motion, waypoints: [{ at: .5, camera: midpoint }, { at: .4, camera: midpoint }] } }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { ...motion, waypoints: Array.from({ length: 5 }, (_, index) => ({ at: (index + 1) / 6, camera: midpoint })) } }] }).success).toBe(false);
    for (const at of [0, 1, NaN, Infinity]) expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { ...motion, waypoints: [{ at, camera: midpoint }] } }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { ...motion, waypoints: [{ at: .5, camera: midpoint }, { at: .5, camera: midpoint }] } }] }).success).toBe(false);
  });
  it('validates actual segments, allowing a detour and rejecting a crossing intermediate frame', () => {
    const from = { position: [0, -10, 0], target: [0, 0, 0] }, to = { position: [0, 10, 0], target: [0, 0, 0] };
    const detour = { position: [10, 0, 0], target: [0, 0, 0] };
    const motionPlan = { version: 1, objects: [], camera: from, activeCameraId: 'shot', cameras: [{ ...from, id: 'shot', name: '绕开目标', motion: { end: to, waypoints: [{ at: .5, camera: detour }] } }] };
    expect(webModelingPlanSchema.safeParse(motionPlan).success).toBe(true);
    expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { end, waypoints: [{ at: .5, camera: { position: [0, 10, -3], target: [0, 0, 0] } }] } }] }).success).toBe(false);
  });
  it('accepts a visible follow subject and rejects hidden or missing subjects', () => {
    const objects = [{ name: '苹果', shape: 'apple' as const }, { name: '墙', shape: 'cube' as const, hidden: true }];
    expect(webModelingPlanSchema.safeParse({ ...plan, objects, cameras: [{ ...plan.cameras[0], motion: { ...plan.cameras[0].motion, follow: { objectIndex: 0 } } }] }).success).toBe(true);
    expect(webModelingPlanSchema.safeParse({ ...plan, objects, cameras: [{ ...plan.cameras[0], motion: { ...plan.cameras[0].motion, follow: { objectIndex: 1 } } }] }).success).toBe(false);
    expect(webModelingPlanSchema.safeParse({ ...plan, cameras: [{ ...plan.cameras[0], motion: { ...plan.cameras[0].motion, follow: { objectIndex: 1 } } }] }).success).toBe(false);
  });
  it('rejects a curved crossing even when the straight segments stay away from the target', () => {
    const pose = (position: number, target: number) => ({ position: [position, 0, 0], target: [target, 0, 0] });
    const from = pose(0, -1.08), middle = pose(1.01, .79), to = pose(9.69, 9.41);
    const create = (easing: string) => ({ version: 1, objects: [], camera: from, activeCameraId: 'shot', cameras: [{ ...from, id: 'shot', name: 'curve', motion: { end: to, easing, waypoints: [{ at: .2, camera: middle }] } }] });
    expect(webModelingPlanSchema.safeParse(create('linear')).success).toBe(true);
    expect(webModelingPlanSchema.safeParse(create('smooth')).success).toBe(false);
  });
});
