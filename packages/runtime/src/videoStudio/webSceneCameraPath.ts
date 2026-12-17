type Vector3 = [number, number, number];
type CameraPose = { position: Vector3; target: Vector3; fov?: number };
type CameraMotion = { end: CameraPose; easing: 'linear' | 'smooth'; waypoints?: { at: number; camera: CameraPose }[] };
const channels = (view: CameraPose) => [...view.position, ...view.target, view.fov ?? 40];

/** Time-weighted monotone tangents keep the curve bounded and velocity continuous at waypoints. */
function segments(start: CameraPose, motion: CameraMotion) {
  const points = [{ at: 0, camera: start }, ...(motion.waypoints ?? []), { at: 1, camera: motion.end }];
  const values = points.map(point => channels(point.camera));
  const spans = points.slice(1).map((point, i) => point.at - points[i].at);
  const slopes = spans.map((span, i) => values[i].map((value, axis) => (values[i + 1][axis] - value) / span));
  const tangents = values.map((value, i) => value.map((_, axis) => {
    if (i === 0 || i === values.length - 1) return 0;
    const before = slopes[i - 1][axis], after = slopes[i][axis];
    if (before * after <= 0) return 0;
    const leftWeight = 2 * spans[i] + spans[i - 1], rightWeight = spans[i] + 2 * spans[i - 1];
    return (leftWeight + rightWeight) / (leftWeight / before + rightWeight / after);
  }));
  return spans.map((span, i) => ({ from: points[i].at, to: points[i + 1].at, controls: [values[i],
    values[i].map((value, axis) => value + (motion.easing === 'linear' ? slopes[i][axis] : tangents[i][axis]) * span / 3),
    values[i + 1].map((value, axis) => value - (motion.easing === 'linear' ? slopes[i][axis] : tangents[i + 1][axis]) * span / 3), values[i + 1]] }));
}

/** Shared by the scene viewport and recording; smooth motion only stops at the shot's two ends. */
export function sampleWebSceneCameraPath(start: CameraPose, motion: CameraMotion | undefined, time: number, duration: number): CameraPose {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) throw Error('无效的镜头预演时间');
  if (!motion) return structuredClone(start);
  const progress = Math.max(0, Math.min(1, time / duration));
  const path = segments(start, motion), segment = path.find(item => progress <= item.to) ?? path[path.length - 1];
  const u = (progress - segment.from) / (segment.to - segment.from), v = 1 - u;
  const result = segment.controls[0].map((_, axis) => v ** 3 * segment.controls[0][axis] + 3 * v * v * u * segment.controls[1][axis]
    + 3 * v * u * u * segment.controls[2][axis] + u ** 3 * segment.controls[3][axis]);
  return { position: result.slice(0, 3) as Vector3, target: result.slice(3, 6) as Vector3, fov: result[6] };
}

/** Prove each relative position curve stays outside the look-at singularity using Bezier hulls. */
export function unsafeWebSceneCameraSegment(start: CameraPose, motion: CameraMotion): number | undefined {
  const safe = (points: number[][], depth: number): boolean => {
    const nearest = [0, 1, 2].map(axis => {
      const min = Math.min(...points.map(point => point[axis])), max = Math.max(...points.map(point => point[axis]));
      return min > 0 ? min : max < 0 ? max : 0;
    });
    if (nearest.reduce((sum, value) => sum + value * value, 0) >= .01) return true;
    if (depth >= 14) return false;
    const midpoint = (a: number[], b: number[]) => a.map((value, axis) => (value + b[axis]) / 2);
    const a = midpoint(points[0], points[1]), b = midpoint(points[1], points[2]), c = midpoint(points[2], points[3]);
    const d = midpoint(a, b), e = midpoint(b, c), f = midpoint(d, e);
    return safe([points[0], a, d, f], depth + 1) && safe([f, e, c, points[3]], depth + 1);
  };
  const path = segments(start, motion);
  const index = path.findIndex(segment => !safe(segment.controls.map(point => point.slice(0, 3).map((value, axis) => value - point[axis + 3])), 0));
  return index < 0 ? undefined : index + 1;
}
