import { describe, expect, it } from 'vitest';
import { webModelingPlanSchema } from '../videoStudio/webModeling';

const first = { id: 'front', name: '正面', position: [0, -12, 2], target: [0, 0, 0], fov: 35 };
const second = { ...first, id: 'side', name: '侧面', position: [12, 0, 2], fov: 60 };
const plan = { version: 1, objects: [], cameras: [first, second], activeCameraId: 'side', camera: { position: second.position, target: second.target, fov: second.fov } };

describe('saved scene cameras', () => {
  it('round trips multiple named shots with a consistent active export camera', () => {
    const parsed = webModelingPlanSchema.parse(plan);
    expect(parsed.cameras).toEqual([first, second]);
    expect(parsed.camera?.fov).toBe(60);
    expect(webModelingPlanSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });
  it('retains legacy single cameras without introducing camera lists or FOV', () => {
    const legacy = { version: 1, objects: [], camera: { position: [6, -9, 6], target: [0, 0, 0] } };
    expect(webModelingPlanSchema.parse(legacy)).toEqual(legacy);
  });
  it('rejects duplicate IDs, dangling selections and inconsistent export snapshots', () => {
    for (const invalid of [
      { ...plan, cameras: [first, first] },
      { ...plan, activeCameraId: 'missing' },
      { ...plan, camera: undefined },
      { ...plan, camera: { ...plan.camera, fov: 40 } },
      { ...plan, camera: { ...plan.camera, position: first.position } },
    ]) expect(webModelingPlanSchema.safeParse(invalid).success).toBe(false);
  });
  it('bounds both current and saved cameras and rejects coincident targets', () => {
    for (const camera of [
      { ...plan.camera, fov: 14 }, { ...plan.camera, fov: 101 }, { ...plan.camera, fov: NaN },
      { ...plan.camera, position: [21, 0, 1] }, { ...plan.camera, position: [0, 0, 0] },
    ]) {
      expect(webModelingPlanSchema.safeParse({ version: 1, objects: [], camera }).success).toBe(false);
      expect(webModelingPlanSchema.safeParse({ version: 1, objects: [], cameras: [{ ...camera, id: 'test', name: '测试' }] }).success).toBe(false);
    }
    expect(webModelingPlanSchema.safeParse({ version: 1, objects: [], cameras: Array.from({ length: 13 }, (_, index) => ({ ...first, id: `shot_${index}` })) }).success).toBe(false);
  });
});
