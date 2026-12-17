import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

export type SceneObject = WebModelingPlan['objects'][number];

export function canManipulateSceneObject(object?: SceneObject): boolean {
  return Boolean(object && !object.hidden && !object.locked);
}

function selectionMembers(objects: SceneObject[], selected: number): SceneObject[] {
  const object = objects[selected];
  return object ? object.bodyGroup ? objects.filter(item => item.bodyGroup === object.bodyGroup) : [object] : [];
}

export function sceneCopyProblem(objects: SceneObject[], selected: number, events: WebModelingPlan['events']): string | undefined {
  const members = selectionMembers(objects, selected), group = objects[selected]?.bodyGroup;
  if (!members.length) return '请先选择物体';
  if (objects.length + members.length > 32) return `复制后超过 32 个对象，当前选择包含 ${members.length} 个对象`;
  if (group && (events?.length ?? 0) + (events?.filter(event => event.objectGroup === group).length ?? 0) > 64) return '复制组合动作后超过 64 个事件';
  return undefined;
}

/** A compound body is copied as a unit with its own group and impulse events. */
export function copySceneObjects(objects: SceneObject[], selected: number, events: WebModelingPlan['events']) {
  const problem = sceneCopyProblem(objects, selected, events);
  if (problem) throw Error(problem);
  const members = selectionMembers(objects, selected), sourceGroup = objects[selected].bodyGroup;
  let group: string | undefined;
  if (sourceGroup) {
    do { group = `copy_${crypto.randomUUID()}`; } while (objects.some(item => item.bodyGroup === group));
  }
  // Use one common offset so compound pieces keep their relative positions.
  const offset: SceneObject['location'] = [0, 0, 0];
  for (const axis of [0, 1, 2]) {
    const min = Math.min(...members.map(item => item.location[axis])), max = Math.max(...members.map(item => item.location[axis]));
    const amount = max + 1.5 <= 20 ? 1.5 : min - 1.5 >= -20 ? -1.5 : 0;
    if (amount) { offset[axis] = amount; break; }
  }
  const names = new Set(objects.map(item => item.name));
  const copies = members.map(item => {
    let number = 1, name: string;
    do { const suffix = ` 副本 ${number++}`; name = item.name.slice(0, 100 - suffix.length) + suffix; } while (names.has(name));
    names.add(name);
    return { ...item, name, location: item.location.map((value, axis) => value + offset[axis]) as SceneObject['location'],
      rotation: [...item.rotation] as SceneObject['rotation'], scale: [...item.scale] as SceneObject['scale'],
      hidden: false, locked: false, ...(group ? { bodyGroup: group } : {}) };
  });
  return { objects: [...objects, ...copies], selected: objects.length + members.indexOf(objects[selected]),
    events: events && [...events, ...(group ? events.filter(event => event.objectGroup === sourceGroup).map(event => ({ ...event, objectGroup: group!, vector: [...event.vector] as typeof event.vector })) : [])] };
}
