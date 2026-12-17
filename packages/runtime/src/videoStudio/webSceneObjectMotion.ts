type Vector3 = [number, number, number];
export type WebSceneObjectMotion = {
  bodyGroup: string;
  easing: 'linear' | 'smooth';
  keyframes: { at: number; location: Vector3; rotation?: Vector3 }[];
};

const interpolate = (from: number[], to: number[], amount: number) => from.map((value, index) => value + (to[index] - value) * amount);

/** Sample a grouped object's world-space path at a shot time. */
export function sampleWebSceneObjectMotion(motion: WebSceneObjectMotion, time: number, duration: number) {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) throw Error('无效的对象运动时间');
  const progress = Math.max(0, Math.min(1, time / duration));
  const keyframes = motion.keyframes;
  const segment = keyframes.find((item, index) => progress <= item.at || index === keyframes.length - 1) ?? keyframes[keyframes.length - 1];
  const index = Math.max(0, keyframes.indexOf(segment) - 1);
  const from = keyframes[index];
  const span = Math.max(.000001, segment.at - from.at);
  const raw = Math.max(0, Math.min(1, (progress - from.at) / span));
  const amount = motion.easing === 'smooth' ? raw * raw * (3 - 2 * raw) : raw;
  return {
    location: interpolate(from.location, segment.location, amount) as Vector3,
    ...(from.rotation || segment.rotation ? { rotation: interpolate(from.rotation ?? [0, 0, 0], segment.rotation ?? from.rotation ?? [0, 0, 0], amount) as Vector3 } : {})
  };
}
