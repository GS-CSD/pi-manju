import { z } from "zod";
import type { TimelineClip, TimelineVisualTransform } from "./model";

// Offsets are fractions of the output frame; crop values are fractions of the source.
export const visualTransformSchema = z.object({
  offsetX: z.number().finite().min(-1).max(1),
  offsetY: z.number().finite().min(-1).max(1),
  scale: z.number().finite().min(0.1).max(4),
  rotationDegrees: z.number().finite().min(-180).max(180).optional(),
  crop: z.object({
    left: z.number().finite().min(0).max(0.95),
    top: z.number().finite().min(0).max(0.95),
    right: z.number().finite().min(0).max(0.95),
    bottom: z.number().finite().min(0).max(0.95)
  }).strict().refine(crop => crop.left + crop.right <= 0.95 + 1e-9 && crop.top + crop.bottom <= 0.95 + 1e-9,
    "裁剪后每个方向至少保留 5% 的原画面。")
}).strict();

const motionValueSchema = visualTransformSchema.omit({ crop: true }).extend({
  rotationDegrees: z.number().finite().min(-180).max(180)
}).strict();

export const visualMotionSchema = z.object({
  end: motionValueSchema,
  keyframes: z.array(z.object({ at: z.number().finite().gt(0).lt(1), value: motionValueSchema }).strict()).max(16)
    .refine(frames => frames.every((frame, index) => index === 0 || frame.at > frames[index - 1].at),
      "中间关键帧时间必须递增且不能重复。").optional()
}).strict();

export const DEFAULT_VISUAL_TRANSFORM: TimelineVisualTransform = {
  offsetX: 0, offsetY: 0, scale: 1, crop: { left: 0, top: 0, right: 0, bottom: 0 }
};

export function timelineVisualTransformAt(clip: TimelineClip, time: number): TimelineVisualTransform | undefined {
  if (!clip.visualMotion) return clip.visualTransform;
  const duration = clip.sourceOutSeconds - clip.sourceInSeconds;
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) throw new Error("运动片段时间无效。");
  const start = clip.visualTransform ?? DEFAULT_VISUAL_TRANSFORM;
  const progress = Math.max(0, Math.min(1, (time - clip.startSeconds) / duration));
  const frames = [{ at: 0, value: { ...start, rotationDegrees: start.rotationDegrees ?? 0 } },
    ...(clip.visualMotion.keyframes ?? []), { at: 1, value: clip.visualMotion.end }];
  let index = 1;
  while (index < frames.length - 1 && frames[index].at < progress) index++;
  const left = frames[index - 1], right = frames[index];
  const localProgress = (progress - left.at) / (right.at - left.at);
  const mix = (a: number, b: number) => a + (b - a) * localProgress;
  return { ...start, offsetX: mix(left.value.offsetX, right.value.offsetX), offsetY: mix(left.value.offsetY, right.value.offsetY),
    scale: mix(left.value.scale, right.value.scale), rotationDegrees: mix(left.value.rotationDegrees, right.value.rotationDegrees) };
}

export function visualTransformGeometry(sourceWidth: number, sourceHeight: number, frameWidth: number,
  frameHeight: number, transform?: TimelineVisualTransform) {
  if (![sourceWidth, sourceHeight, frameWidth, frameHeight].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error("画面尺寸必须为有限正数。");
  }
  const value = visualTransformSchema.parse(transform ?? DEFAULT_VISUAL_TRANSFORM);
  const source = { x: sourceWidth * value.crop.left, y: sourceHeight * value.crop.top,
    width: sourceWidth * (1 - value.crop.left - value.crop.right),
    height: sourceHeight * (1 - value.crop.top - value.crop.bottom) };
  const ratio = Math.min(frameWidth / source.width, frameHeight / source.height) * value.scale;
  const destination = { x: (frameWidth - source.width * ratio) / 2 + frameWidth * value.offsetX,
    y: (frameHeight - source.height * ratio) / 2 + frameHeight * value.offsetY,
    width: source.width * ratio, height: source.height * ratio };
  // Rotate the fitted crop about its positioned center, without an additional fit.
  return { source, destination, rotationDegrees: value.rotationDegrees ?? 0 };
}
