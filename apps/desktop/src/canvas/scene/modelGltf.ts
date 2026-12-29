import { Matrix4, Quaternion, Vector3 } from 'three';
import { z } from 'zod';

// Deliberately a data-only glTF subset. Never invoke an importer, execute extras,
// read a URI, decompress a codec or follow a reference from this module.
const integer = z.number().int().nonnegative();
const vec = (n: number) => z.array(z.number().finite()).length(n);
const texture = z.object({ index: integer, texCoord: z.literal(0).optional() }).strict();
const gltfSchema = z.object({
  asset: z.object({ version: z.literal('2.0'), generator: z.string().max(1000).optional(), copyright: z.string().max(1000).optional() }).strict(),
  scene: integer.optional(), scenes: z.array(z.object({ name: z.string().optional(), nodes: z.array(integer).max(64) }).strict()).min(1).max(8),
  nodes: z.array(z.object({ name: z.string().max(500).optional(), mesh: integer.optional(), children: z.array(integer).max(64).optional(),
    matrix: vec(16).optional(), translation: vec(3).optional(), rotation: vec(4).optional(), scale: vec(3).optional() }).strict()).min(1).max(64),
  meshes: z.array(z.object({ name: z.string().max(500).optional(), primitives: z.array(z.object({
    attributes: z.object({ POSITION: integer, NORMAL: integer.optional(), TEXCOORD_0: integer.optional() }).strict(),
    indices: integer.optional(), material: integer.optional(), mode: z.literal(4).optional(),
  }).strict()).min(1).max(16) }).strict()).min(1).max(32),
  accessors: z.array(z.object({ bufferView: integer, byteOffset: integer.optional(), componentType: z.union([z.literal(5121), z.literal(5123), z.literal(5125), z.literal(5126)]),
    count: z.number().int().min(1).max(150000), type: z.enum(['SCALAR', 'VEC2', 'VEC3', 'VEC4']), min: vec(3).optional(), max: vec(3).optional(), normalized: z.literal(false).optional() }).strict()).max(256),
  bufferViews: z.array(z.object({ buffer: integer, byteOffset: integer.optional(), byteLength: integer, byteStride: z.number().int().min(4).max(252).optional(), target: z.union([z.literal(34962), z.literal(34963)]).optional() }).strict()).max(256),
  buffers: z.array(z.object({ uri: z.string().max(200), byteLength: z.number().int().positive().max(32 * 1024 * 1024) }).strict()).min(1).max(8),
  images: z.array(z.object({ uri: z.string().max(200), mimeType: z.literal('image/jpeg').optional(), name: z.string().optional() }).strict()).max(32).optional(),
  textures: z.array(z.object({ sampler: integer.optional(), source: integer }).strict()).max(32).optional(),
  samplers: z.array(z.object({ magFilter: integer.optional(), minFilter: integer.optional(), wrapS: integer.optional(), wrapT: integer.optional() }).strict()).max(32).optional(),
  materials: z.array(z.object({ name: z.string().optional(), doubleSided: z.boolean().optional(), alphaMode: z.literal('OPAQUE').optional(),
    pbrMetallicRoughness: z.object({ baseColorFactor: vec(4).optional(), metallicFactor: z.number().min(0).max(1).optional(), roughnessFactor: z.number().min(0).max(1).optional(),
      baseColorTexture: texture.optional(), metallicRoughnessTexture: texture.optional() }).strict().optional(),
    normalTexture: texture.extend({ scale: z.number().min(0).max(2).optional() }).optional(), occlusionTexture: texture.extend({ strength: z.number().min(0).max(1).optional() }).optional(),
  }).strict()).max(32).optional(),
}).strict();

export function modelRelativeFile(value: string) {
  if (!/^(?:textures\/)?[A-Za-z0-9][A-Za-z0-9_.-]{0,149}\.(?:bin|jpg)$/.test(value) || value.includes('..')) throw Error('MODEL_URI_DENIED');
  return value;
}
export type DecodedModelPrimitive = {
  name: string; vertices: [number, number, number][]; faces: number[][]; uv?: [number, number][];
  material: { color: number[]; metallic: number; roughness: number; colorImage?: string; normalImage?: string; metallicRoughnessImage?: string; normalScale: number };
};
export function parseModelGltf(raw: Buffer) {
  if (raw.length > 2 * 1024 * 1024) throw Error('MODEL_JSON_BUDGET');
  const g = gltfSchema.parse(JSON.parse(raw.toString('utf8')));
  for (const file of [...g.buffers, ...(g.images ?? [])]) modelRelativeFile(file.uri);
  for (const sampler of g.samplers ?? []) {
    if (sampler.wrapS !== undefined && sampler.wrapS !== 10497 || sampler.wrapT !== undefined && sampler.wrapT !== 10497
      || sampler.magFilter !== undefined && sampler.magFilter !== 9729 || sampler.minFilter !== undefined && ![9729, 9987].includes(sampler.minFilter)) throw Error('MODEL_SAMPLER_UNSUPPORTED');
  }
  for (const t of g.textures ?? []) if (!g.images?.[t.source] || t.sampler !== undefined && !g.samplers?.[t.sampler]) throw Error('MODEL_TEXTURE_INVALID');
  return g;
}
export function decodeModelGltf(raw: Buffer, files: ReadonlyMap<string, Buffer>) {
  const g = parseModelGltf(raw);
  for (const file of [...g.buffers, ...(g.images ?? [])]) { modelRelativeFile(file.uri); if (!files.has(file.uri)) throw Error('MODEL_DEPENDENCY_MISSING'); }
  g.buffers.forEach(b => { if (files.get(b.uri)!.length !== b.byteLength) throw Error('MODEL_BUFFER_LENGTH'); });
  function accessor(index: number, type: 'SCALAR' | 'VEC2' | 'VEC3') {
    const a = g.accessors[index], v = a && g.bufferViews[a.bufferView], b = v && g.buffers[v.buffer];
    if (!a || a.type !== type || !v || !b) throw Error('MODEL_ACCESSOR_INVALID');
    const bytes = a.componentType === 5121 ? 1 : a.componentType === 5123 ? 2 : 4;
    const width = type === 'SCALAR' ? 1 : type === 'VEC2' ? 2 : 3, packed = bytes * width;
    const stride = v.byteStride ?? packed, offset = a.byteOffset ?? 0, start = (v.byteOffset ?? 0) + offset;
    if ((type !== 'SCALAR' && a.componentType !== 5126) || (type === 'SCALAR' && a.componentType === 5126) || stride < packed || stride % bytes || offset % bytes
      || offset + (a.count - 1) * stride + packed > v.byteLength || (v.byteOffset ?? 0) + v.byteLength > b.byteLength) throw Error('MODEL_ACCESSOR_BOUNDS');
    const data = files.get(b.uri)!;
    return Array.from({ length: a.count }, (_, i) => Array.from({ length: width }, (_, j) => {
      const at = start + i * stride + j * bytes;
      const n = a.componentType === 5126 ? data.readFloatLE(at) : bytes === 1 ? data.readUInt8(at) : bytes === 2 ? data.readUInt16LE(at) : data.readUInt32LE(at);
      if (!Number.isFinite(n) || Math.abs(n) > 1e6) throw Error('MODEL_NONFINITE'); return n;
    }));
  }
  function image(t: { index: number } | undefined) {
    if (!t) return undefined;
    const texture = g.textures?.[t.index], img = texture && g.images?.[texture.source];
    if (!img) throw Error('MODEL_TEXTURE_INVALID');
    return modelRelativeFile(img.uri);
  }
  const output: DecodedModelPrimitive[] = [], visited = new Set<number>(); let totalVertices = 0, totalFaces = 0;
  function visit(index: number, parent: Matrix4, depth: number) {
    const node = g.nodes[index]; if (!node || depth > 16 || visited.has(index)) throw Error('MODEL_NODE_GRAPH'); visited.add(index);
    if (node.matrix && (node.translation || node.rotation || node.scale)) throw Error('MODEL_TRANSFORM_CONFLICT');
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0]) as [number, number, number]), new Quaternion(...(node.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]), new Vector3(...(node.scale ?? [1, 1, 1]) as [number, number, number]));
    if (node.rotation && Math.abs(Math.hypot(...node.rotation) - 1) > .00001) throw Error('MODEL_ROTATION_INVALID');
    if (node.matrix && (node.matrix[3] !== 0 || node.matrix[7] !== 0 || node.matrix[11] !== 0 || node.matrix[15] !== 1)) throw Error('MODEL_TRANSFORM_INVALID');
    const matrix = parent.clone().multiply(local);
    if (matrix.elements.some(n => !Number.isFinite(n)) || Math.abs(matrix.determinant()) < 1e-12) throw Error('MODEL_TRANSFORM_INVALID');
    if (node.mesh !== undefined) {
      const mesh = g.meshes[node.mesh]; if (!mesh) throw Error('MODEL_MESH_INVALID');
      for (const p of mesh.primitives) {
        const vertices = accessor(p.attributes.POSITION, 'VEC3').map(v => { const n = new Vector3(v[0], v[1], v[2]).applyMatrix4(matrix); return [n.x, -n.z, n.y] as [number, number, number]; });
        if (p.attributes.NORMAL !== undefined && accessor(p.attributes.NORMAL, 'VEC3').length !== vertices.length) throw Error('MODEL_NORMAL_COUNT');
        const uv = p.attributes.TEXCOORD_0 === undefined ? undefined : accessor(p.attributes.TEXCOORD_0, 'VEC2').map(([u,v])=>[u,1-v] as [number,number]);
        if (uv && uv.length !== vertices.length) throw Error('MODEL_UV_COUNT');
        const indices = p.indices === undefined ? vertices.map((_, i) => i) : accessor(p.indices, 'SCALAR').flat();
        if (indices.length % 3 || indices.some(i => i >= vertices.length)) throw Error('MODEL_INDEX_INVALID');
        const faces = Array.from({ length: indices.length / 3 }, (_, i) => indices.slice(i * 3, i * 3 + 3));
        if (faces.some(f => new Set(f).size !== 3)) throw Error('MODEL_DEGENERATE_FACE');
        totalVertices += vertices.length; totalFaces += faces.length;
        if (vertices.length > 12000 || faces.length > 12000 || totalVertices > 50000 || totalFaces > 50000 || output.length >= 32) throw Error('MODEL_GEOMETRY_BUDGET');
        const mat = p.material === undefined ? undefined : g.materials?.[p.material]; if (p.material !== undefined && !mat) throw Error('MODEL_MATERIAL_INVALID');
        const surface = mat?.pbrMetallicRoughness;
        const material = { color: surface?.baseColorFactor ?? [1, 1, 1, 1], metallic: surface?.metallicFactor ?? 1, roughness: surface?.roughnessFactor ?? 1,
          colorImage: image(surface?.baseColorTexture), normalImage: image(mat?.normalTexture), metallicRoughnessImage: image(surface?.metallicRoughnessTexture), normalScale: mat?.normalTexture?.scale ?? 1 };
        if ((material.colorImage || material.normalImage || material.metallicRoughnessImage) && !uv) throw Error('MODEL_TEXTURE_UV_REQUIRED');
        if (material.colorImage && material.color.some(v => v !== 1)) throw Error('MODEL_TEXTURE_FACTOR_UNSUPPORTED');
        if (material.color.some(v => v < 0 || v > 1) || material.color[3] !== 1) throw Error('MODEL_MATERIAL_UNSUPPORTED');
        if (matrix.determinant() < 0) faces.forEach(f => f.reverse());
        output.push({ name: `${node.name ?? mesh.name ?? 'mesh'}-${output.length}`.slice(0, 100), vertices, faces, uv, material });
      }
    }
    node.children?.forEach(child => visit(child, matrix, depth + 1));
  }
  const scene = g.scenes[g.scene ?? 0]; if (!scene) throw Error('MODEL_SCENE_INVALID'); scene.nodes.forEach(n => visit(n, new Matrix4(), 0));
  if (!output.length) throw Error('MODEL_EMPTY');
  const points = output.flatMap(p => p.vertices); const min = [0, 1, 2].map(a => Math.min(...points.map(p => p[a]))), max = [0, 1, 2].map(a => Math.max(...points.map(p => p[a])));
  if ([...min, ...max].some(n => !Number.isFinite(n)) || Math.max(...max.map((v, a) => v - min[a])) < 1e-6) throw Error('MODEL_BOUNDS_INVALID');
  return { primitives: output, bounds: { min, max }, vertices: totalVertices, faces: totalFaces, source: 'gltf-mesh-data' as const };
}
export type DecodedModel = ReturnType<typeof decodeModelGltf>;
