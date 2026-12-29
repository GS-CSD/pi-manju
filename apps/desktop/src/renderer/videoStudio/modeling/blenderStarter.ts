import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

type ObjectPart = WebModelingPlan['objects'][number];
type Vector = ObjectPart['location'];

/** Original primitive assemblies, not generated high-poly meshes or rigged characters.
 * Adds a complete kit or nothing; existing objects and their transforms are untouched.
 */
export function buildBlenderStarter(plan: WebModelingPlan, kind: 'character' | 'environment'): WebModelingPlan {
  let sequence = 1;
  const prefix = `starter_${kind}_`;
  while (plan.objects.some(object => object.bodyGroup === `${prefix}${sequence}`)) sequence++;
  const bodyGroup = `${prefix}${sequence}`;
  const parts: ObjectPart[] = [];
  function part(name: string, shape: ObjectPart['shape'], location: Vector, scale: Vector, color: string, rotation: Vector = [0, 0, 0]) {
    parts.push({ name, shape, location, scale, color, rotation, roughness: .55,
      bodyGroup, bodyType: kind === 'environment' ? 'fixed' : 'dynamic',
      surface: { metallic: 0, bevel: .06, smooth: true } });
  }
  if (kind === 'character') {
    // Front faces -Y; soles touch Z=0. All dimensions use the editor's half extents.
    part('邮差 · 左靴', 'cube', [-.23, -.10, .14], [.19, .30, .14], '#33434d');
    part('邮差 · 右靴', 'cube', [.23, -.10, .14], [.19, .30, .14], '#33434d');
    part('邮差 · 左裤腿', 'cylinder', [-.23, 0, .53], [.14, .14, .25], '#417d81');
    part('邮差 · 右裤腿', 'cylinder', [.23, 0, .53], [.14, .14, .25], '#417d81');
    part('邮差 · 外套', 'cube', [0, 0, 1.08], [.43, .25, .34], '#d28a42');
    part('邮差 · 围巾', 'cube', [0, -.04, 1.42], [.36, .26, .07], '#d15f56');
    part('邮差 · 头部', 'sphere', [0, -.02, 1.77], [.34, .30, .34], '#efbd93');
    part('邮差 · 帽冠', 'sphere', [0, .01, 2.02], [.38, .34, .19], '#417d81');
    part('邮差 · 帽檐', 'cube', [0, -.24, 1.99], [.41, .28, .045], '#315c67');
    part('邮差 · 左眼', 'sphere', [-.12, -.304, 1.80], [.037, .035, .047], '#303b48');
    part('邮差 · 右眼', 'sphere', [.12, -.304, 1.80], [.037, .035, .047], '#303b48');
    part('邮差 · 背包', 'cube', [0, .39, 1.13], [.34, .19, .35], '#788746');
    part('邮差 · 邮包盖', 'cube', [0, .40, 1.46], [.36, .21, .06], '#a8b369');
    part('邮差 · 左袖', 'cube', [-.55, 0, 1.12], [.13, .19, .25], '#d28a42', [0, -.18, 0]);
    part('邮差 · 右袖', 'cube', [.55, 0, 1.12], [.13, .19, .25], '#d28a42', [0, .18, 0]);
    part('邮差 · 左手', 'sphere', [-.60, -.02, .84], [.14, .15, .14], '#efbd93');
    part('邮差 · 右手', 'sphere', [.60, -.02, .84], [.14, .15, .14], '#efbd93');
    part('邮差 · 邮袋徽章', 'cube', [0, -.263, 1.11], [.13, .025, .09], '#f0d99b');
  } else {
    part('驿站 · 平台', 'cylinder', [0, 0, .12], [2.5, 2.5, .12], '#617e83');
    part('驿站 · 左柱', 'cylinder', [-1.5, .9, 1.04], [.16, .16, .80], '#d8bb88');
    part('驿站 · 右柱', 'cylinder', [1.5, .9, 1.04], [.16, .16, .80], '#d8bb88');
    // Full torus ornaments are deliberately named rings, not claimed to be cut arches.
    part('驿站 · 左拱环饰', 'torus', [-1.0, .9, 1.83], [.64, .64, .64], '#d58b61', [Math.PI / 2, 0, 0]);
    part('驿站 · 右拱环饰', 'torus', [1.0, .9, 1.83], [.64, .64, .64], '#d58b61', [Math.PI / 2, 0, 0]);
    part('驿站 · 天空浮环', 'torus', [0, .5, 3.0], [.90, .90, .90], '#e3c16d');
  }
  if (plan.objects.length + parts.length > 32) return plan;
  const empty = plan.objects.length === 0;
  return {
    ...plan,
    ...(empty && !plan.camera && !plan.cameras?.length ? { camera: { position: [5, -7, 4] as Vector, target: [0, 0, 1.2] as Vector, fov: 42 } } : {}),
    ...(empty && !plan.blender ? { blender: {
      engine: 'eevee' as const, quality: 'preview' as const, device: 'cpu' as const, worldStrength: .35, ground: true,
      lights: [
        { name: '主光', type: 'area' as const, color: '#ffe1bf', energy: 850, position: [4, -4, 6] as Vector, target: [0, 0, 1] as Vector, size: 4 },
        { name: '补光', type: 'area' as const, color: '#c8e4ff', energy: 450, position: [-4, -2, 3] as Vector, target: [0, 0, 1] as Vector, size: 3 },
        { name: '轮廓光', type: 'area' as const, color: '#fff0cf', energy: 700, position: [1, 4, 5] as Vector, target: [0, 0, 1.4] as Vector, size: 3 },
      ],
    } } : {}),
    objects: [...plan.objects, ...parts],
  };
}
