import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';
import { createSceneGeometry } from './sceneGeometry';
import { canManipulateSceneObject, type SceneObject } from './sceneObjects';

type Three = typeof import('three');
type Vector = SceneObject['location'];
export type PrecisionSelection = {
  objects: WebModelingPlan['objects']; selected: number; motions: WebModelingPlan['objectMotions']; group: boolean;
};
export const materials = [
  { name: '哑光象牙白', color: '#eee6d4', roughness: .85 },
  { name: '半哑石墨灰', color: '#41464d', roughness: .55 },
  { name: '亮光珊瑚红', color: '#df5044', roughness: .18 },
  { name: '亮光湖蓝', color: '#257b99', roughness: .24 },
];
export type PrecisionAction =
  | { type: 'offset'; delta: Vector }
  | { type: 'snap'; step: number }
  | { type: 'ground' }
  | { type: 'align'; reference: number; axis: 0 | 1 | 2 | 'top' }
  | { type: 'material'; preset: number };

export function precisionTargets({ objects, selected, group, motions }: PrecisionSelection) {
  const body = objects[selected]?.bodyGroup;
  const indices = objects.map((_, i) => i);
  const targets = indices.filter(i => group && body ? objects[i].bodyGroup === body : i === selected);
  const references = indices.filter(i => !objects[i].hidden && !targets.includes(i));
  let problem = '';
  if (!targets.length) problem = '请先选择物体';
  else if (targets.some(i => !canManipulateSceneObject(objects[i]))) problem = '选择中有隐藏或锁定的部件';
  else if (body && motions?.some(motion => motion.bodyGroup === body)) problem = '该组由运动轨迹控制，不能编辑';
  return { targets, references, problem };
}

function bounds(T: Three, parts: SceneObject[]) {
  const box = new T.Box3(), point = new T.Vector3(), transform = new T.Object3D();
  for (const part of parts) {
    transform.position.fromArray(part.location);
    transform.scale.fromArray(part.scale);
    transform.rotation.set(...part.rotation);
    transform.updateMatrix();
    const geometry = createSceneGeometry(T, part.shape, part.mesh);
    // Transform vertices rather than the local box corners (not tight for curved shapes).
    try {
      const positions = geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        box.expandByPoint(point.fromBufferAttribute(positions, i).applyMatrix4(transform.matrix));
      }
    } finally { geometry.dispose(); }
  }
  return box;
}

export function applyPrecision(selection: PrecisionSelection, action: PrecisionAction, T?: Three) {
  const { objects } = selection;
  const { targets, references, problem } = precisionTargets(selection);
  if (problem) throw Error(problem);
  const next = objects.slice();
  if (action.type === 'material') {
    const preset = materials[action.preset];
    if (!preset) throw Error('请选择材质预设');
    for (const i of targets) {
      const { color, roughness } = preset;
      if (objects[i].color !== color || objects[i].roughness !== roughness) next[i] = { ...objects[i], color, roughness };
    }
  } else {
    let delta: Vector = [0, 0, 0];
    if (action.type === 'offset') delta = action.delta;
    else if (action.type === 'snap') {
      const { step } = action;
      if (!Number.isFinite(step) || step <= 0) throw Error('网格步长必须大于 0');
      // The first member is the rigid body's origin, regardless of which part was picked.
      delta = objects[targets[0]].location.map(v => Math.round(v / step) * step - v) as Vector;
    } else {
      if (!T) throw Error('几何工具尚未就绪');
      const box = bounds(T, targets.map(i => objects[i]));
      if (action.type === 'ground') delta[2] = -box.min.z;
      else {
        const { reference, axis } = action;
        if (!references.includes(reference)) throw Error('请选择其他可见部件');
        const other = bounds(T, [objects[reference]]);
        if (axis === 'top') delta[2] = other.max.z - box.min.z;
        else delta[axis] = other.getCenter(new T.Vector3()).getComponent(axis) - box.getCenter(new T.Vector3()).getComponent(axis);
      }
    }
    for (const i of targets) {
      const part = objects[i];
      const location = part.location.map((v, axis) => v + delta[axis]) as Vector;
      if (location.some(v => !Number.isFinite(v) || Math.abs(v) > 20)) throw Error('位置必须在 -20 到 20 之间，未应用修改');
      if (location.some((v, axis) => v !== part.location[axis])) next[i] = { ...part, location };
    }
  }
  return targets.some(i => next[i] !== objects[i]) ? next : objects;
}
