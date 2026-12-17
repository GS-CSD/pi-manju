import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { sampleWebSceneCameraPath } from '@jarvis/runtime/videoStudio/browser';
import { addSceneCamera, updateSceneCamera, type SceneCamera, type SceneCameraRig } from './sceneCameras';

export type CameraEndpoint = 'start' | 'end' | number;
export type SceneCameraMotion = NonNullable<NonNullable<WebModelingPlan['cameras']>[number]['motion']>;
export type SceneCameraWaypoint = NonNullable<SceneCameraMotion['waypoints']>[number];
export function activeCameraMotion(rig: SceneCameraRig): SceneCameraMotion | undefined {
  return rig.cameras.find(item => item.id === rig.activeCameraId)?.motion;
}
export function cameraEndpointView(rig: SceneCameraRig, endpoint: CameraEndpoint): SceneCamera {
  const motion = activeCameraMotion(rig);
  return typeof endpoint === 'number' ? motion?.waypoints?.[endpoint]?.camera ?? rig.camera : endpoint === 'end' ? motion?.end ?? rig.camera : rig.camera;
}
export function updateCameraEndpoint(rig: SceneCameraRig, view: SceneCamera, endpoint: CameraEndpoint): SceneCameraRig {
  if (endpoint === 'start') return updateSceneCamera(rig, view);
  return { ...rig, cameras: rig.cameras.map(item => item.id === rig.activeCameraId && item.motion
    ? { ...item, motion: typeof endpoint === 'number' ? { ...item.motion, waypoints: item.motion.waypoints?.map((point, index) => index === endpoint ? { ...point, camera: structuredClone(view) } : point) } : { ...item.motion, end: structuredClone(view) } } : item) };
}
export function addCameraWaypoint(rig: SceneCameraRig): SceneCameraRig {
  const active = rig.cameras.find(item => item.id === rig.activeCameraId);
  if (!active?.motion) return rig;
  const points = [...(active.motion.waypoints ?? [])];
  if (points.length >= 4) throw Error('最多添加 4 个中间关键帧');
  if (points.some((point, index) => !Number.isFinite(point.at) || point.at < .01 || point.at > .99 || (index > 0 && point.at <= points[index - 1].at))) {
    throw Error('请先将中间关键帧的到达时间设为有效且递增的时间');
  }
  const boundaries = [0, ...points.map(point => point.at), 1];
  let gap = 1;
  for (let index = 2; index < boundaries.length; index++) if (boundaries[index] - boundaries[index - 1] > boundaries[gap] - boundaries[gap - 1]) gap = index;
  const at = (boundaries[gap] + boundaries[gap - 1]) / 2;
  points.push({ at, camera: sampleSceneCameraMotion(rig.camera, active.motion, at, 1) }); points.sort((left, right) => left.at - right.at);
  return { ...rig, cameras: rig.cameras.map(item => item.id === rig.activeCameraId && item.motion ? { ...item, motion: { ...item.motion, waypoints: points } } : item) };
}
export function removeCameraWaypoint(rig: SceneCameraRig, index: number): SceneCameraRig {
  return { ...rig, cameras: rig.cameras.map(item => item.id === rig.activeCameraId && item.motion ? { ...item, motion: { ...item.motion, waypoints: item.motion.waypoints?.filter((_, pointIndex) => pointIndex !== index) } } : item) };
}
export function setCameraWaypointTime(rig: SceneCameraRig, index: number, at: number): SceneCameraRig {
  return { ...rig, cameras: rig.cameras.map(item => item.id === rig.activeCameraId && item.motion ? { ...item, motion: { ...item.motion,
    waypoints: item.motion.waypoints?.map((point, pointIndex) => pointIndex === index ? { ...point, at } : point) } } : item) };
}
export function enableCameraMotion(rig: SceneCameraRig, enabled: boolean): SceneCameraRig {
  if (enabled && !rig.activeCameraId) rig = addSceneCamera(rig, `camera_${crypto.randomUUID()}`);
  return { ...rig, cameras: rig.cameras.map(item => {
    if (item.id !== rig.activeCameraId) return item;
    const { motion, ...rest } = item;
    return enabled ? { ...rest, motion: motion ?? { end: structuredClone(rig.camera), easing: 'smooth' as const } } : rest;
  }) };
}

/** Selecting a subject frames it at every path pose; later edits can refine the composition. */
export function setCameraFollowSubject(rig: SceneCameraRig, subject?: { index: number; position: SceneCamera['target'] }): SceneCameraRig {
  const aim = (view: SceneCamera): SceneCamera => subject ? { ...view, target: [...subject.position] } : view;
  return { ...rig, camera: aim(rig.camera), cameras: rig.cameras.map(item => {
    if (item.id !== rig.activeCameraId || !item.motion) return item;
    const { follow: _follow, ...motion } = item.motion;
    return { ...item, ...aim({ position: item.position, target: item.target, fov: item.fov }), motion: { ...motion,
      end: aim(motion.end), ...(motion.waypoints ? { waypoints: motion.waypoints.map(point => ({ ...point, camera: aim(point.camera) })) } : {}),
      ...(subject ? { follow: { objectIndex: subject.index } } : {}) } };
  }) };
}

/** Object indices are serialized references: never let deletion silently track a different object. */
export function removeCameraFollowSubject(rig: SceneCameraRig, index: number, deleted: boolean): SceneCameraRig {
  return { ...rig, cameras: rig.cameras.map(item => {
    if (!item.motion?.follow) return item;
    const subjectIndex = item.motion.follow.objectIndex;
    if (subjectIndex === index) { const { follow: _follow, ...motion } = item.motion; return { ...item, motion }; }
    return deleted && subjectIndex > index ? { ...item, motion: { ...item.motion, follow: { objectIndex: subjectIndex - 1 } } } : item;
  }) };
}

/** The same sampler drives viewport playback and MP4 recording. */
export function sampleSceneCameraMotion(start: SceneCamera, motion: SceneCameraMotion | undefined, time: number, duration: number,
  subject?: { initialPosition: SceneCamera['position']; position: SceneCamera['position'] }): SceneCamera {
  const view = sampleWebSceneCameraPath(start, motion, time, duration);
  if (!motion?.follow || !subject) return view;
  const offset = subject.position.map((value, axis) => value - subject.initialPosition[axis]);
  return { ...view, position: view.position.map((value, axis) => value + offset[axis]) as SceneCamera['position'],
    target: view.target.map((value, axis) => value + offset[axis]) as SceneCamera['target'] };
}
