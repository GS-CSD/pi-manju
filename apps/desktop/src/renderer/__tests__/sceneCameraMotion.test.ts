import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { readSceneCameraRig, sceneCameraFields, selectSceneCamera, addSceneCamera } from '../videoStudio/modeling/sceneCameras';
import { activeCameraMotion, addCameraWaypoint, cameraEndpointView, enableCameraMotion, removeCameraWaypoint, removeCameraFollowSubject, sampleSceneCameraMotion, setCameraFollowSubject, setCameraWaypointTime, updateCameraEndpoint } from '../videoStudio/modeling/sceneCameraMotion';
const start = { position: [0, -10, 2] as [number, number, number], target: [0, 0, 0] as [number, number, number], fov: 30 };
const end = { position: [10, 0, 4] as [number, number, number], target: [0, 0, 2] as [number, number, number], fov: 70 };
describe('camera motion sampling and endpoint edits', () => {
  it('preserves the start while editing the end, survives switching shots, and reopens saved motion', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    const first = rig.activeCameraId!;
    rig = updateCameraEndpoint(rig, end, 'end');
    expect(rig.camera).toEqual(start);
    expect(cameraEndpointView(rig, 'end')).toEqual(end);
    rig = addSceneCamera(rig, 'other');
    expect(activeCameraMotion(rig)).toBeUndefined();
    rig = selectSceneCamera(rig, first);
    const saved = webModelingPlanSchema.parse({ version: 1, objects: [], ...sceneCameraFields(rig) });
    expect(activeCameraMotion(readSceneCameraRig(saved))?.end).toEqual(end);
    expect(activeCameraMotion(enableCameraMotion(rig, false))).toBeUndefined();
  });
  it('interpolates position, target and FOV with exact endpoints and clamped time', () => {
    const motion = { end, easing: 'linear' as const };
    expect(sampleSceneCameraMotion(start, motion, -1, 4)).toEqual(start);
    expect(sampleSceneCameraMotion(start, motion, 2, 4)).toEqual({ position: [5, -5, 3], target: [0, 0, 1], fov: 50 });
    expect(sampleSceneCameraMotion(start, motion, 5, 4)).toEqual(end);
    expect(sampleSceneCameraMotion(start, { end, easing: 'smooth' }, 1, 4).position[0]).toBeCloseTo(1.5625);
    expect(sampleSceneCameraMotion(start, { end, easing: 'linear', waypoints: [{ at: .5, camera: { position: [4, -4, 4], target: [0, 0, 1], fov: 48 } }] }, 2, 4)).toEqual({ position: [4, -4, 4], target: [0, 0, 1], fov: 48 });
    expect(() => sampleSceneCameraMotion(start, motion, NaN, 4)).toThrow();
  });
  it('adds and removes up to four intermediate views without changing endpoints', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    rig = addCameraWaypoint(rig);
    expect(activeCameraMotion(rig)?.waypoints?.[0].at).toBe(.5);
    expect(cameraEndpointView(rig, 'start')).toEqual(start);
    expect(cameraEndpointView(rig, 'end')).toEqual(start);
    rig = removeCameraWaypoint(rig, 0);
    expect(activeCameraMotion(rig)?.waypoints).toEqual([]);
  });
  it('samples both sides of a timed intermediate frame and preserves independent poses', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    rig = updateCameraEndpoint(rig, end, 'end');
    rig = addCameraWaypoint(rig);
    const middle = { position: [4, -4, 4] as [number, number, number], target: [0, 0, 1] as [number, number, number], fov: 48 };
    rig = updateCameraEndpoint(rig, middle, 0);
    rig = setCameraWaypointTime(rig, 0, .25);
    const motion = { ...activeCameraMotion(rig)!, easing: 'linear' as const };
    expect(sampleSceneCameraMotion(rig.camera, motion, 1, 4)).toEqual(middle);
    expect(sampleSceneCameraMotion(rig.camera, motion, .5, 4)).toEqual({ position: [2, -7, 3], target: [0, 0, .5], fov: 39 });
    expect(sampleSceneCameraMotion(rig.camera, motion, 2.5, 4)).toEqual({ position: [7, -2, 4], target: [0, 0, 1.5], fov: 59 });
    expect(rig.camera).toEqual(start);
    expect(activeCameraMotion(rig)?.end).toEqual(end);
    const saved = webModelingPlanSchema.parse({ version: 1, objects: [], ...sceneCameraFields(rig) });
    expect(cameraEndpointView(readSceneCameraRig(saved), 0)).toEqual(middle);
  });
  it('inserts four unique, ordered frames and refuses a fifth without changing the rig', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    for (let index = 0; index < 4; index++) rig = addCameraWaypoint(rig);
    expect(activeCameraMotion(rig)?.waypoints?.map(point => point.at)).toEqual([.125, .25, .5, .75]);
    const before = JSON.stringify(rig);
    expect(() => addCameraWaypoint(rig)).toThrow(/4/);
    expect(JSON.stringify(rig)).toBe(before);
  });
  it('refuses to sample a new frame from invalid draft arrival times', () => {
    let rig = addCameraWaypoint(enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true));
    rig = setCameraWaypointTime(rig, 0, NaN);
    expect(() => addCameraWaypoint(rig)).toThrow(/到达时间/);
    rig = setCameraWaypointTime(rig, 0, 1);
    expect(() => addCameraWaypoint(rig)).toThrow(/到达时间/);
    rig = addCameraWaypoint(setCameraWaypointTime(rig, 0, .5));
    expect(() => addCameraWaypoint(setCameraWaypointTime(rig, 0, .75))).toThrow(/递增/);
  });
  it('passes continuously through a waypoint instead of restarting easing', () => {
    const middle = { position: [4, -4, 3] as [number, number, number], target: [0, 0, 1] as [number, number, number], fov: 48 };
    const motion = { end, easing: 'smooth' as const, waypoints: [{ at: .25, camera: middle }] };
    const channels = (view: typeof start) => [...view.position, ...view.target, view.fov];
    const step = .0001, center = channels(middle);
    const before = channels(sampleSceneCameraMotion(start, motion, 1 - step, 4) as typeof start);
    const after = channels(sampleSceneCameraMotion(start, motion, 1 + step, 4) as typeof start);
    center.forEach((value, axis) => expect((value - before[axis]) / step).toBeCloseTo((after[axis] - value) / step, 2));
    expect((after[0] - before[0]) / (2 * step)).toBeGreaterThan(1);
    expect(sampleSceneCameraMotion(start, motion, 1, 4)).toEqual(middle);
    for (let time = 0; time <= 4; time += .01) {
      const fov = sampleSceneCameraMotion(start, motion, time, 4).fov!;
      expect(fov).toBeGreaterThanOrEqual(30); expect(fov).toBeLessThanOrEqual(70);
    }
  });
  it('keeps the subject framed while translating the path, independent of sample history', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    rig = setCameraFollowSubject(updateCameraEndpoint(rig, end, 'end'), { index: 0, position: [2, 1, 3] });
    const motion = activeCameraMotion(rig)!;
    expect(rig.camera.target).toEqual([2, 1, 3]); expect(motion.end.target).toEqual([2, 1, 3]);
    const subject = { initialPosition: [2, 1, 3] as [number, number, number], position: [5, 3, 1] as [number, number, number] };
    const base = sampleSceneCameraMotion(rig.camera, motion, 2, 4), tracked = sampleSceneCameraMotion(rig.camera, motion, 2, 4, subject);
    expect(tracked.target).toEqual(subject.position);
    expect(tracked.position).toEqual(base.position.map((value, axis) => value + [3, 2, -2][axis]));
    sampleSceneCameraMotion(rig.camera, motion, 3.9, 4, subject);
    expect(sampleSceneCameraMotion(rig.camera, motion, 2, 4, subject)).toEqual(tracked);
    expect(sampleSceneCameraMotion(rig.camera, { ...motion, follow: undefined }, 2, 4, subject)).toEqual(base);
    expect(activeCameraMotion(setCameraFollowSubject(rig))?.follow).toBeUndefined();
  });
  it('repairs follow references on deletion and clears a hidden subject across saved cameras', () => {
    let rig = enableCameraMotion(readSceneCameraRig({ version: 1, objects: [], camera: start }), true);
    rig = setCameraFollowSubject(rig, { index: 2, position: [0, 0, 0] });
    const first = rig.activeCameraId!;
    rig = setCameraFollowSubject(enableCameraMotion(addSceneCamera(rig, 'other'), true), { index: 0, position: [0, 0, 0] });
    rig = removeCameraFollowSubject(rig, 0, true);
    expect(rig.cameras.find(item => item.id === first)?.motion?.follow?.objectIndex).toBe(1);
    expect(activeCameraMotion(rig)?.follow).toBeUndefined();
    expect(removeCameraFollowSubject(rig, 1, false).cameras.every(item => !item.motion?.follow)).toBe(true);
  });
});
