import type { SceneObject } from './sceneObjects';

export const models = {
  desk: { name: '现代木质工作桌', structure: '实木桌板、四根细腿、后横梁、悬挂抽屉与黄铜拉手',
    size: 1.6, depth: .76, height: .76, color: '#bd8052', min: [1, .5, .62], max: [2.4, 1.1, 1.1] },
  podium: { name: '圆形展示台', structure: '深色底座、分层台身、双道金色饰带与台面',
    size: .65, depth: 0, height: .85, color: '#38716c', min: [.3, 0, .4], max: [1.6, 0, 1.8] },
  lamp: { name: '台灯', structure: '圆盘底座、灯杆、暖白内衬与圆筒灯罩（不发光）',
    size: .18, depth: 0, height: .5, color: '#c56846', min: [.12, 0, .36], max: [.32, 0, .8] },
};
export type Parameters = {
  kind: keyof typeof models;
  size: number; // desk width or radius
  depth: number;
  height: number;
  color: string;
};
type Point = SceneObject['location'];

export function validDimensions({ kind, size, depth, height }: Parameters) {
  const { min, max } = models[kind];
  return [size, depth, height].every((n, i) => n >= min[i] && n <= max[i] && +n.toFixed(2) === n);
}

export function nextGroup(objects: SceneObject[], kind: Parameters['kind']) {
  let id = 1;
  while (objects.some(item => item.bodyGroup === `asm1_${kind}_${id}`)) id++;
  return `asm1_${kind}_${id}`;
}

export function buildAssembly({ kind, size: w, depth: d, height: h, color }: Parameters,
  bodyGroup: string, origin: Point = [0, 0, 0]): SceneObject[] {
  const parts: SceneObject[] = [];
  const ink = '#303438', brass = '#e2b579';
  function part(name: string, x: number, y: number, bottom: number, top: number,
    width: number, depth: number, paint: string, roughness: number) {
    parts.push({ name: `${models[kind].name} · ${name}`, shape: kind === 'desk' ? 'cube' : 'cylinder',
      bodyType: 'fixed', bodyGroup, color: paint, roughness, rotation: [0, 0, 0],
      location: [origin[0] + x, origin[1] + y, origin[2] + (top + bottom) / 2],
      scale: [width / 2, depth / 2, (top - bottom) / 2] });
  }
  function tier(name: string, bottom: number, top: number, radius: number, paint: string, roughness: number) {
    part(name, 0, 0, h * bottom, h * top, 2 * radius, 2 * radius, paint, roughness);
  }
  if (kind === 'desk') {
    const underside = .94 * h, leg = Math.max(.02, .055 * h), x = .43 * w, y = .39 * d;
    part('桌板', 0, 0, underside, h, w, d, color, .42);
    for (const side of [-1, 1]) for (const end of [1, -1]) {
      part(`${side < 0 ? '左' : '右'}${end < 0 ? '前' : '后'}腿`, side * x, end * y, 0, underside, leg, leg, ink, .32);
    }
    part('后横梁', 0, y, .83 * h, underside, x * 2 - leg, leg, ink, .32);
    part('抽屉', .21 * w, -.1 * d, .78 * h, underside, .32 * w, .7 * d, color, .53);
    part('拉手', .21 * w, -.45 * d - .012, .84 * h, .88 * h, .11 * w, .024, brass, .22);
  } else if (kind === 'podium') {
    tier('底座', 0, .12, w, ink, .36);
    tier('下饰带', .12, .18, .96 * w, brass, .21);
    tier('台身', .18, .79, .88 * w, color, .52);
    tier('上饰带', .79, .85, .91 * w, brass, .21);
    tier('台面', .85, 1, .97 * w, color, .3);
  } else {
    tier('底座', 0, .08, .7 * w, color, .38);
    tier('轴套', .08, .15, .18 * w, ink, .33);
    tier('灯杆', .15, .59, .012, brass, .24);
    tier('内衬', .59, .66, .94 * w, '#ffe8ba', .62);
    tier('灯罩', .66, 1, w, color, .46);
  }
  return parts;
}

// Recover only candidates from geometry. Every field must then match a regenerated
// group, including redundant dimensions/colors on other parts. Allow only translation.
export function readAssembly(objects: SceneObject[], selected: number) {
  const group = objects[selected]?.bodyGroup;
  const match = group?.match(/^asm1_(desk|podium|lamp)_[1-9]\d*$/);
  if (!group || !match) return;
  const kind = match[1] as Parameters['kind'];
  const members = objects.filter(o => o.bodyGroup === group);
  const first = members[0], last = members[members.length - 1];
  const params: Parameters = {
    kind, color: kind === 'desk' ? first.color : last.color,
    size: +(kind === 'desk' ? first.scale[0] * 2 : kind === 'lamp' ? last.scale[0] : first.scale[0]).toFixed(2),
    depth: kind === 'desk' ? +(first.scale[1] * 2).toFixed(2) : 0,
    height: +(first.scale[2] * 2 / (kind === 'desk' ? .06 : kind === 'lamp' ? .08 : .12)).toFixed(2),
  };
  if (!validDimensions(params)) return;
  const expected = buildAssembly(params, group);
  if (expected.length !== members.length) return;
  const origin = first.location.map((n, i) => n - expected[0].location[i]) as Point;
  const intact = members.every(({ location, ...fields }, i) => {
    const { location: base, ...template } = expected[i];
    const keys = Object.keys(template) as (keyof typeof template)[];
    return Object.keys(fields).length === keys.length && keys.every(key =>
      JSON.stringify(fields[key]) === JSON.stringify(template[key])) &&
      location.every((n, axis) => Math.abs(n - base[axis] - origin[axis]) < 1e-12);
  });
  if (intact) return { params, group, origin };
}
