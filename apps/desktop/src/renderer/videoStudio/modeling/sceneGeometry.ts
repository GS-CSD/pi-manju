import type { WebModelingPlan } from '@jarvis/runtime/videoStudio/browser';

export function createSceneGeometry(T: typeof import('three'), shape: WebModelingPlan['objects'][number]['shape'], mesh?: WebModelingPlan['objects'][number]['mesh']) {
  if (mesh) {
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(mesh.vertices.flat(), 3));
    if(mesh.uv)geometry.setAttribute('uv',new T.Float32BufferAttribute(mesh.uv.flat(),2));
    const indices: number[] = [];
    for (const face of mesh.faces) {
      for (let i = 1; i < face.length - 1; i++) indices.push(face[0], face[i], face[i + 1]);
    }
    // Preserve shared vertices: computed normals support smooth shading; the material
    // can request flatShading for surface.smooth=false without changing topology.
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }
  if (shape === 'cube') return new T.BoxGeometry(2, 2, 2);
  if (shape === 'sphere' || shape === 'apple') {
    const geometry = new T.SphereGeometry(1, 48, 32);
    if (shape === 'apple') {
      const p = geometry.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const a = Math.atan2(y, x), b = 1 + .055 * Math.cos(5 * a) * z * z;
        p.setXYZ(i, x * b * (1 + .1 * z), y * b * (1 + .1 * z),
          .88 * z - .14 * Math.exp(-(((1 - z) / .22) ** 2)) + .06 * Math.exp(-(((1 + z) / .2) ** 2)));
      }
      geometry.computeVertexNormals();
    }
    return geometry;
  }
  if (shape === 'cylinder' || shape === 'cone') {
    const geometry = shape === 'cylinder' ? new T.CylinderGeometry(1, 1, 2, 48) : new T.ConeGeometry(1, 2, 48);
    return geometry.rotateX(Math.PI / 2);
  }
  return new T.TorusGeometry(1, .25, 16, 48);
}
