import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

export type SceneCamera = NonNullable<WebModelingPlan['camera']>;
export type NamedSceneCamera = NonNullable<WebModelingPlan['cameras']>[number];
export type SceneCameraRig = { camera: SceneCamera; cameras: NamedSceneCamera[]; activeCameraId?: string };
export const SCENE_CAMERA_LIMIT = 12;
const defaultCamera: SceneCamera = { position: [6, -9, 6], target: [0, 0, 0], fov: 40 };

function copyCamera(camera: SceneCamera): SceneCamera {
  return { position: [...camera.position], target: [...camera.target], fov: camera.fov ?? 40 };
}

/** Old single-camera plans remain readable; migration is only persisted on explicit save. */
export function readSceneCameraRig(plan: WebModelingPlan): SceneCameraRig {
  const cameras = plan.cameras?.map(item => ({ ...copyCamera(item), id: item.id, name: item.name, ...(item.motion ? { motion: structuredClone(item.motion) } : {}) }))
    ?? (plan.camera ? [{ ...copyCamera(plan.camera), id: 'camera_legacy', name: '机位 1' }] : []);
  const activeCameraId = plan.activeCameraId ?? (!plan.cameras && plan.camera ? 'camera_legacy' : undefined);
  return { camera: copyCamera(cameras.find(item => item.id === activeCameraId) ?? plan.camera ?? defaultCamera), cameras, activeCameraId };
}

export function sceneCamerasMatch(left?: SceneCamera, right?: SceneCamera): boolean {
  return Boolean(left && right && Math.abs((left.fov ?? 40) - (right.fov ?? 40)) < .0001
    && left.position.every((value, axis) => Math.abs(value - right.position[axis]) < .0001)
    && left.target.every((value, axis) => Math.abs(value - right.target[axis]) < .0001));
}

export function updateSceneCamera(rig: SceneCameraRig, view: SceneCamera): SceneCameraRig {
  const camera = copyCamera(view);
  return { ...rig, camera, cameras: rig.cameras.map(item => item.id === rig.activeCameraId ? { ...item, ...copyCamera(camera) } : item) };
}

export function addSceneCamera(rig: SceneCameraRig, id: string): SceneCameraRig {
  if (rig.cameras.length >= SCENE_CAMERA_LIMIT) throw Error('最多保存 12 个机位');
  if (rig.cameras.some(item => item.id === id)) throw Error('机位 ID 已存在');
  const usedNames = new Set(rig.cameras.map(item => item.name));
  let number = 1; while (usedNames.has(`机位 ${number}`)) number++;
  return { ...rig, activeCameraId: id, cameras: [...rig.cameras, { ...copyCamera(rig.camera), id, name: `机位 ${number}` }] };
}

export function selectSceneCamera(rig: SceneCameraRig, id: string): SceneCameraRig {
  const camera = rig.cameras.find(item => item.id === id);
  if (!camera) throw Error('机位不存在');
  return { ...rig, activeCameraId: id, camera: copyCamera(camera) };
}

export function removeSceneCamera(rig: SceneCameraRig): SceneCameraRig {
  const cameras = rig.cameras.filter(item => item.id !== rig.activeCameraId);
  if (cameras.length === rig.cameras.length) return rig;
  return cameras.length ? selectSceneCamera({ ...rig, cameras }, cameras[0].id) : { camera: copyCamera(rig.camera), cameras: [] };
}

export function sceneCameraFields(rig: SceneCameraRig): Pick<WebModelingPlan, 'camera' | 'cameras' | 'activeCameraId'> {
  return { camera: copyCamera(rig.camera), cameras: rig.cameras.map(item => ({ ...item, ...copyCamera(item) })), activeCameraId: rig.activeCameraId };
}

export function presetSceneCamera(view: SceneCamera, preset: 'front' | 'side' | 'top' | 'perspective'): SceneCamera {
  const offsets = { front: [0, -12, 2], side: [12, 0, 2], top: [0, -.01, 12], perspective: [6, -9, 6] };
  return { ...copyCamera(view), position: view.target.map((value, axis) => (value + offsets[preset][axis] > 20 || value + offsets[preset][axis] < -20 ? value - offsets[preset][axis] : value + offsets[preset][axis])) as SceneCamera['position'] };
}
