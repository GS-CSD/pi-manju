import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '@jarvis/runtime/videoStudio/browser';
import { addSceneCamera, presetSceneCamera, readSceneCameraRig, removeSceneCamera, sceneCameraFields, sceneCamerasMatch, selectSceneCamera, updateSceneCamera } from '../videoStudio/modeling/sceneCameras';

describe('scene camera editing', () => {
  it('keeps outgoing shot adjustments while switching, saves the active shot, and reopens it', () => {
    let rig = addSceneCamera(readSceneCameraRig({ version: 1, objects: [] }), 'first');
    rig = updateSceneCamera(rig, { position: [0, -8, 2], target: [0, 0, 1], fov: 30 });
    rig = addSceneCamera(rig, 'second');
    rig = updateSceneCamera(rig, presetSceneCamera({ ...rig.camera, fov: 65 }, 'side'));
    const second = rig.camera;
    rig = selectSceneCamera(rig, 'first');
    expect(rig.camera).toEqual({ position: [0, -8, 2], target: [0, 0, 1], fov: 30 });
    rig = selectSceneCamera(rig, 'second');
    const saved = webModelingPlanSchema.parse({ version: 1, objects: [], ...sceneCameraFields(rig) });
    expect(readSceneCameraRig(saved)).toEqual(rig);
    expect(saved.camera).toEqual(second);
  });
  it('does not mutate legacy plans and keeps the view when the final named shot is removed', () => {
    const legacy = { version: 1 as const, objects: [], camera: { position: [6, -9, 6] as [number, number, number], target: [0, 0, 0] as [number, number, number] } };
    const before = JSON.stringify(legacy), rig = readSceneCameraRig(legacy);
    expect(rig.cameras).toHaveLength(1);
    expect(rig.camera.fov).toBe(40);
    expect(JSON.stringify(legacy)).toBe(before);
    expect(removeSceneCamera(rig)).toEqual({ camera: rig.camera, cameras: [] });
  });
  it('compares export FOV as well as position and target, with legacy default compatibility', () => {
    const rig = readSceneCameraRig({ version: 1, objects: [] });
    expect(sceneCamerasMatch(rig.camera, { ...rig.camera, fov: undefined })).toBe(true);
    expect(sceneCamerasMatch(rig.camera, { ...rig.camera, fov: 55 })).toBe(false);
    expect(sceneCamerasMatch(rig.camera, { ...rig.camera, target: [1, 0, 0] })).toBe(false);
    expect(sceneCamerasMatch(undefined, rig.camera)).toBe(false);
  });
  it('keeps quick framing valid near the scene coordinate limits', () => {
    for (const target of [[20, 20, 20], [-20, -20, -20]] as [number, number, number][]) {
      for (const preset of ['front', 'side', 'top', 'perspective'] as const) {
        const camera = presetSceneCamera({ position: [0, 0, 0], target }, preset);
        expect(webModelingPlanSchema.safeParse({ version: 1, objects: [], camera }).success).toBe(true);
      }
    }
  });
});
