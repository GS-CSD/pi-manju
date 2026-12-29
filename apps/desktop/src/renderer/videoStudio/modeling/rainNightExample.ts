import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

/** Hand-authored, deterministic art fixture; not a natural-language modeling engine. */
export const RAIN_NIGHT_BRIEF = '雨夜末班车。风格化3D短片，16:9，约4秒。短黑发的成年女邮差穿芥末黄雨衣，背棕色挎包，站在深蓝色的小站雨棚下，身旁有长椅、暖色站灯和反光的地面。远处车灯扫来，她抬头转向光源，手扶挎包。镜头从站台全景缓慢推进到人物中景，能辨认脸、发型和衣服。';

type V = [number, number, number];
type Mesh = { vertices: V[]; faces: number[][] };
type ObjectPlan = WebModelingPlan['objects'][number];
const empty = (): Mesh => ({ vertices: [], faces: [] });
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V, n: number): V => [a[0] * n, a[1] * n, a[2] * n];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => mul(a, 1 / Math.hypot(...a));
function merge(...parts: Mesh[]): Mesh {
  const out = empty();
  for (const part of parts) {
    const offset = out.vertices.length;
    out.vertices.push(...part.vertices);
    out.faces.push(...part.faces.map(face => face.map(i => i + offset)));
  }
  return out;
}
/** Closed rings, with triangulated end caps (never n-gons above eight vertices). */
function rings(rows: V[][]): Mesh {
  const n = rows[0].length, out: Mesh = { vertices: rows.flat(), faces: [] };
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    out.faces.push([j * n + i, j * n + next, (j + 1) * n + next, (j + 1) * n + i]);
  }
  for (const end of [0, rows.length - 1]) {
    const center = mul(rows[end].reduce<V>((sum, v) => add(sum, v), [0, 0, 0]), 1 / n);
    const index = out.vertices.push(center) - 1;
    for (let i = 0; i < n; i++) out.faces.push(end === 0
      ? [index, (i + 1) % n, i] : [index, end * n + i, end * n + (i + 1) % n]);
  }
  return out;
}
function loft(sections: { center: V; rx: number; ry: number }[], n = 24): Mesh {
  return rings(sections.map(({ center, rx, ry }) => Array.from({ length: n }, (_, i) => {
    const a = i * Math.PI * 2 / n;
    return add(center, [rx * Math.cos(a), ry * Math.sin(a), 0]);
  })));
}
function ellipsoid(center: V, radius: V, n = 24, stacks = 14): Mesh {
  const out = empty();
  out.vertices.push(add(center, [0, 0, -radius[2]]));
  for (let j = 1; j < stacks; j++) for (let i = 0; i < n; i++) {
    const p = Math.PI * j / stacks, a = 2 * Math.PI * i / n;
    out.vertices.push(add(center, [radius[0] * Math.sin(p) * Math.cos(a), radius[1] * Math.sin(p) * Math.sin(a), -radius[2] * Math.cos(p)]));
  }
  const top = out.vertices.push(add(center, [0, 0, radius[2]])) - 1;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    out.faces.push([0, 1 + next, 1 + i], [top, 1 + (stacks - 2) * n + i, 1 + (stacks - 2) * n + next]);
    for (let j = 0; j < stacks - 2; j++) out.faces.push([1 + j * n + i, 1 + j * n + next, 1 + (j + 1) * n + next, 1 + (j + 1) * n + i]);
  }
  return out;
}
function tube(points: V[], radii: number[], sides = 10): Mesh {
  return rings(points.map((point, i) => {
    const tangent = unit(sub(points[Math.min(i + 1, points.length - 1)], points[Math.max(0, i - 1)]));
    const u = unit(cross(Math.abs(tangent[2]) < .9 ? [0, 0, 1] : [0, 1, 0], tangent));
    const v = cross(tangent, u);
    return Array.from({ length: sides }, (_, k) => add(point, add(mul(u, radii[i] * Math.cos(k * Math.PI * 2 / sides)), mul(v, radii[i] * Math.sin(k * Math.PI * 2 / sides)))));
  }));
}
function box(c: V, half: V): Mesh {
  const vertices: V[] = [[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(v => add(c, [v[0] * half[0], v[1] * half[1], v[2] * half[2]]));
  return { vertices, faces: [[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]] };
}
function hair(): Mesh {
  // Uneven cropped cap: open face, low nape, asymmetric side part.
  const n = 48, rows: V[][] = [];
  for (let j = 0; j <= 12; j++) rows.push(Array.from({ length: n }, (_, i) => {
    const a = i * 2 * Math.PI / n;
    const front = Math.max(0, -Math.sin(a));
    const end = 1.94 - .87 * front + .08 * Math.cos(a * 3);
    const p = .025 + (end - .025) * j / 12;
    return [.133 * Math.sin(p) * Math.cos(a), .108 * Math.sin(p) * Math.sin(a) + .018, 1.711 + .157 * Math.cos(p)];
  }));
  const cap = rings(rows.reverse());
  // Remove the lower cap: a hair shell must not bridge across the open face.
  cap.faces.splice((rows.length - 1) * n, n);
  const parts = [cap];
  for (let i = 0; i < 9; i++) {
    const x = -.112 + i * .025;
    parts.push(tube([[x + .035, -.046, 1.844], [x + .018, -.095, 1.805], [x, -.109 + Math.abs(x) * .13, 1.758 + .025 * Math.sin(i * .55)]], [.025,.021,.002], 8));
  }
  for (const s of [-1, 1]) parts.push(tube([[s * .118,.012,1.756],[s * .132,-.008,1.673],[s * .114,-.004,1.61]], [.031,.025,.002], 10));
  return merge(...parts);
}
function hand(right: boolean): Mesh {
  const c: V = right ? [.255,-.219,1.075] : [-.265,-.044,.91];
  const parts = [ellipsoid(c, [.041,.023,.061], 16, 10)];
  for (let i = 0; i < 4; i++) {
    const x = c[0] - .026 + i * .017;
    const length = [.045,.058,.054,.04][i];
    parts.push(tube([[x,c[1],c[2]-.025],[x,c[1]-.008,c[2]-.053],[x,c[1]+.003,c[2]-.025-length]], [.009,.008,.004], 8));
  }
  parts.push(tube([[c[0]-.034,c[1],c[2]+.024],[c[0]-.055,c[1]-.013,c[2]-.006],[c[0]-.044,c[1]-.023,c[2]-.027]], [.014,.011,.006], 8));
  return merge(...parts);
}

/** Fresh scene per call, allowing camera/visibility/color-only derivatives without rebuilding art. */
export function createRainNightExample(): WebModelingPlan {
  const objects: ObjectPlan[] = [];
  const skin = '#c58d70', coat = '#b49328';
  function object(name: string, color: string, mesh: Mesh, location: V = [0,0,0], options: Partial<ObjectPlan> = {}): void {
    objects.push({ name, shape: 'cube', location, rotation: [0,0,0], scale: [1,1,1], color, roughness: .48,
      bodyType: 'fixed', surface: { metallic: 0, bevel: .002, smooth: true },
      mesh: { vertices: mesh.vertices.map(v => sub(v, location)), faces: mesh.faces }, ...options });
  }
  const head = { bodyGroup: 'head', bodyType: 'dynamic' as const };
  const arm = { bodyGroup: 'bag-arm', bodyType: 'dynamic' as const };
  const neck: V = [0,0,1.52], shoulder: V = [.193,0,1.43];
  object('head-origin-neck-hidden', skin, box(neck,[.01,.01,.01]), neck, { ...head, hidden: true });
  const face = loft([
    {center:[0,-.014,1.565],rx:.045,ry:.045}, {center:[0,-.015,1.59],rx:.073,ry:.067},
    {center:[0,-.003,1.635],rx:.102,ry:.079}, {center:[0,.005,1.683],rx:.116,ry:.087},
    {center:[0,.012,1.735],rx:.115,ry:.088}, {center:[0,.016,1.79],rx:.096,ry:.079},
    {center:[0,.018,1.827],rx:.055,ry:.05}, {center:[0,.018,1.841],rx:.012,ry:.012},
  ], 40);
  const faceParts = [face, ellipsoid([0,-.086,1.688],[.019,.021,.047]), ellipsoid([0,-.108,1.658],[.024,.026,.017]), ellipsoid([0,-.074,1.594],[.041,.012,.02])];
  for (const s of [-1,1]) {
    faceParts.push(ellipsoid([s*.115,.008,1.673],[.019,.021,.038],16,10));
    const lid: V[] = Array.from({length:25},(_,i) => { const a=i*Math.PI*2/24; return [s*.05 + .034*Math.cos(a),-.081 - .008*Math.sin(a),1.704+.017*Math.sin(a)]; });
    faceParts.push(tube(lid,lid.map(()=>.005),8));
  }
  object('face-nose-bridge-tip-orbits-ears-chin',skin,merge(...faceParts),neck,head);
  object('short-black-hair-parted-cap-pointed-locks','#11151d',hair(),neck,head);
  object('eyes-sclera','#eee1ce',merge(...[-1,1].map(s=>ellipsoid([s*.05,-.085,1.704],[.029,.013,.013],20,10))),neck,head);
  object('eyes-iris-pupils','#202e32',merge(...[-1,1].map(s=>ellipsoid([s*.047,-.097,1.705],[.009,.004,.01],16,10))),neck,head);
  object('eyebrows-lashes','#252023',merge(...[-1,1].map(s=>tube([[s*.021,-.087,1.733],[s*.046,-.092,1.738],[s*.079,-.077,1.731]],[.004,.005,.002],8))),neck,head);
  object('lips-and-inner-ears','#975c53',merge(ellipsoid([0,-.092,1.627],[.026,.009,.005]),ellipsoid([0,-.092,1.619],[.023,.008,.005]),...[-1,1].map(s=>ellipsoid([s*.126,-.003,1.674],[.005,.012,.024],12,8))),neck,head);
  object('neck',skin,loft([{center:[0,0,1.46],rx:.047,ry:.043},{center:[0,0,1.59],rx:.044,ry:.041}]));
  const coatParts = [loft([
    {center:[0,0,.66],rx:.245,ry:.144},{center:[0,0,.7],rx:.25,ry:.145},
    {center:[0,0,.91],rx:.197,ry:.127},{center:[0,0,1.13],rx:.15,ry:.105},
    {center:[0,0,1.3],rx:.171,ry:.113},{center:[0,0,1.425],rx:.187,ry:.087},
    {center:[0,0,1.477],rx:.069,ry:.056},
  ],40),box([.006,-.126,1.035],[.017,.012,.32])];
  for (const s of [-1,1]) coatParts.push(box([s*.126,-.118,.91],[.061,.013,.061]),box([s*.126,-.135,.96],[.068,.011,.012]));
  object('coat-body-placket-patch-pockets',coat,merge(...coatParts));
  object('coat-collar-and-folded-hood',coat,merge(
    ellipsoid([0,.076,1.424],[.123,.073,.068]),
    tube([[-.097,-.025,1.451],[-.067,-.083,1.448],[-.039,-.094,1.387]],[.027,.024,.009],12),
    tube([[.097,-.025,1.451],[.067,-.083,1.448],[.039,-.094,1.387]],[.027,.024,.009],12)));
  object('coat-left-sleeve',coat,tube([[-.167,0,1.418],[-.218,.006,1.29],[-.248,-.02,1.12],[-.261,-.036,.968]],[.074,.066,.055,.047],20));
  object('coat-right-sleeve',coat,tube([[.172,0,1.418],[.23,.012,1.304],[.296,-.037,1.18],[.273,-.154,1.119],[.259,-.208,1.111]],[.074,.067,.061,.049,.044],20),shoulder,arm);
  object('left-hand-five-fingers',skin,hand(false));
  object('right-hand-five-fingers-on-bag',skin,hand(true),shoulder,arm);
  object('trousers-two-legs','#303e4c',merge(...[-1,1].map(s=>loft([{center:[s*.105,.008,.73],rx:.086,ry:.088},{center:[s*.111,.012,.46],rx:.068,ry:.071},{center:[s*.12,0,.13],rx:.055,ry:.058}]))));
  object('boots-shaped-toe-and-soles','#23282e',merge(...[-1,1].flatMap(s=>[ellipsoid([s*.12,-.043,.075],[.071,.133,.065]),loft([{center:[s*.12,0,.08],rx:.06,ry:.067},{center:[s*.12,0,.265],rx:.058,ry:.062}]),box([s*.12,-.04,.022],[.068,.125,.016])])));
  object('satchel-leather-body','#75472f',loft([{center:[.267,-.087,.807],rx:.112,ry:.068},{center:[.267,-.087,.835],rx:.137,ry:.077},{center:[.267,-.087,1.058],rx:.136,ry:.073},{center:[.267,-.087,1.082],rx:.112,ry:.06}],28));
  object('satchel-envelope-flap','#895539',merge(box([.267,-.16,1.024],[.127,.013,.055]),tube([[.145,-.173,1.014],[.267,-.179,.963],[.389,-.173,1.014]],[.005,.005,.005],8)));
  object('satchel-cross-body-strap','#50362c',merge(tube([[-.151,.005,1.454],[-.125,-.104,1.416],[0,-.132,1.281],[.14,-.143,1.133],[.286,-.125,1.062]],[.019,.019,.019,.019,.019],8),tube([[-.151,.005,1.454],[-.11,.115,1.39],[.06,.123,1.215],[.285,-.013,1.063]],[.019,.019,.019,.019],8)));
  object('brass-coat-snaps-and-bag-clasp','#c6a96b',merge(...[.79,.94,1.09,1.24,1.38].map(z=>ellipsoid([.007,-.146,z],[.006,.004,.006],12,8)),box([.267,-.18,1.005],[.018,.006,.024])),[0,0,0],{surface:{metallic:.75,bevel:.002,smooth:true}});
  // Extended environment; retain the original twenty character objects unchanged.
  object('wet-platform-reflective','#273b50',box([0,1.15,-.065],[3.9,2.7,.065]),[0,0,0],{scale:[3,1,1],roughness:.38,surface:{metallic:.09,bevel:.02,smooth:false}});
  object('shelter-navy-roof-posts-back','#142c49',merge(box([-.25,.39,2.3],[2.17,1.03,.075]),box([-.25,1.29,1.11],[2.14,.065,1.11]),...[-2.26,1.76].map(x=>box([x,-.47,1.13],[.047,.05,1.13])),box([-.25,-.54,2.19],[2.12,.045,.045])),[0,0,0],{roughness:.35,surface:{metallic:.42,bevel:.015,smooth:false}});
  object('bench-timber-slats','#805639',merge(...[-.18,-.035,.11].map(y=>box([-1.15,.53+y,.49],[.64,.058,.028])),...[.69,.84].map(z=>box([-1.15,.81,z],[.64,.034,.055]))),[0,0,0],{surface:{metallic:0,bevel:.012,smooth:false}});
  object('station-metal-lamp-bench-legs','#3c5264',merge(...[-1.62,-.68].flatMap(x=>[box([x,.51,.239],[.029,.19,.239]),box([x,.8,.64],[.024,.024,.26])]),tube([[1.24,.61,0],[1.24,.61,1.94],[1.03,.61,2.06]],[.032,.032,.032],12),box([1.01,.61,1.99],[.18,.13,.025])),[0,0,0],{surface:{metallic:.7,bevel:.008,smooth:true}});
  object('station-warm-lantern-diffuser','#ffd69a',box([1.01,.61,1.956],[.132,.09,.022]),[0,0,0],{surface:{metallic:0,bevel:.008,smooth:false,emission:2.5}});
  object('rain-road-beyond-platform','#17293c',box([0,-4.6,-.102],[3.9,3.05,.027]),[0,-4.6,0],{scale:[3,1,1],roughness:.42,surface:{metallic:.07,bevel:0,smooth:false}});
  object('platform-safety-edge-and-stop-marker','#a6b4ac',merge(box([0,-1.49,.006],[2.6,.022,.006]),box([1.5,1.208,1.58],[.25,.014,.23]),box([1.5,1.186,1.62],[.13,.008,.022]),box([1.5,1.186,1.52],[.07,.008,.012])),[0,0,0],{roughness:.46,surface:{metallic:.1,bevel:.004,smooth:false}});
  const rain: Mesh[] = [];
  // 720 short fine streaks, all in front of the roof's minimum Y=-.64.
  // Their complete segments stay below Y=-1.63: no shelter/portrait penetration.
  for(let i=0;i<720;i++) {
    const x = ((i*47)%727)/727*7.6-3.8, y = -1.65-((i*29)%719)/719*2.2, z=.2+((i*31)%709)/709*3.2;
    const length = .035 + (i%7)*.007;
    rain.push(tube([[x,y,z],[x+.009,y+.003,z-length]],[.00045,.00025],4));
  }
  object('rain-streaks-outside-shelter','#49647c',merge(...rain),[0,0,0],{roughness:.65,surface:{metallic:0,bevel:0,smooth:false,emission:0}});
  // Background stays behind the shelter and never crosses the portrait sightline.
  object('distant-rails-and-platform-extension','#35495c',merge(
    ...[4.17,4.87].map(y=>box([0,y,-.048],[3.85,.018,.028])),
    ...Array.from({length:25},(_,i)=>box([-3.7+i*.3,4.52,-.09],[.035,.55,.018])),
    box([0,5.68,-.09],[3.85,.42,.09])),[0,4.5,0],{scale:[3,1,1],roughness:.64,surface:{metallic:.12,bevel:.006,smooth:false}});
  object('night-blue-distant-silhouette','#233b54',merge(
    box([0,7.1,1.03],[3.9,.12,1.18]),
    ...Array.from({length:13},(_,i)=>box([-3.6+i*.6,7.18,2.08],[.22,.12,.18+(i%3)*.12]))),[0,7,1],{scale:[3,1,1],roughness:1,surface:{metallic:0,bevel:.02,smooth:false}});
  object('distant-muted-lamp-points','#b39b78',merge(...Array.from({length:13},(_,i)=>ellipsoid([-3.6+i*.6,6.68,1.15+(i%3)*.14],[.009,.025,.025],12,8))),[0,6.7,1],{scale:[3,1,1],roughness:1,surface:{metallic:0,bevel:0,smooth:true,emission:.35}});
  const camera = { position: [.8,-6.9,2.65] as V, target: [-.3,.15,1.12] as V, fov: 41 };
  return { version:1,title:'雨夜末班车 · 原创手工网格样例',background:'#172b44',durationSeconds:4,
    output:{aspectRatio:'16:9',resolution:'1080p'},physics:{gravity:[0,0,0],groundZ:-.2},
    blender:{engine:'eevee',quality:'preview',device:'cpu',worldStrength:.24,ground:false,lights:[
      {name:'station-warm-practical',type:'area',color:'#ffd097',energy:100,position:[1.01,.59,1.91],target:[0,-.1,.8],size:.65},
      {name:'soft-blue-night-fill',type:'area',color:'#739ecf',energy:150,position:[-2,-2.2,3.8],target:[0,0,1.15],size:4},
      {name:'face-readable-warm-bounce',type:'area',color:'#ffe0ba',energy:35,position:[.4,-1.7,2.1],target:[0,0,1.64],size:1.7},
      {name:'distant-headlight-motion-left',type:'area',color:'#c6daef',energy:8,position:[4.8,-2.8,1.2],target:[1.6,.3,1.45],size:1.1,motion:{easing:'smooth',keyframes:[
        {at:0,position:[4.8,-2.8,1.2],target:[1.6,.3,1.45],energy:8},
        {at:.3,position:[4.8,-2.8,1.2],target:[1.1,.3,1.45],energy:15},
        {at:.65,position:[4.3,-2.8,1.2],target:[0,.3,1.45],energy:55},
        {at:1,position:[3.8,-2.8,1.2],target:[-.6,.3,1.45],energy:42},
      ]}},
      {name:'distant-headlight-motion-right',type:'area',color:'#c6daef',energy:6,position:[4.35,-2.8,1.2],target:[1.2,.3,1.35],size:1.1,motion:{easing:'smooth',keyframes:[
        {at:0,position:[4.35,-2.8,1.2],target:[1.2,.3,1.35],energy:6},
        {at:.3,position:[4.35,-2.8,1.2],target:[.7,.3,1.35],energy:12},
        {at:.65,position:[3.85,-2.8,1.2],target:[-.4,.3,1.35],energy:45},
        {at:1,position:[3.35,-2.8,1.2],target:[-1,.3,1.35],energy:34},
      ]}},
    ]},camera,cameras:[{id:'platform-push',name:'站台全景 → 邮差中景',...camera,motion:{easing:'smooth',end:{position:[.48,-2.7,1.8],target:[.025,-.015,1.39],fov:36}}}],activeCameraId:'platform-push',
    objectMotions:[
      {bodyGroup:'head',easing:'smooth',keyframes:[{at:0,location:neck,rotation:[0,0,0]},{at:.32,location:neck,rotation:[0,0,0]},{at:.78,location:neck,rotation:[-.13,0,.48]},{at:1,location:neck,rotation:[-.15,0,.54]}]},
      {bodyGroup:'bag-arm',easing:'smooth',keyframes:[{at:0,location:shoulder,rotation:[0,0,0]},{at:.36,location:shoulder,rotation:[0,0,0]},{at:.76,location:shoulder,rotation:[.025,-.015,-.035]},{at:1,location:shoulder,rotation:[.018,-.01,-.025]}]},
    ],objects };
}
