import { visualTransformSchema, type TimelineVisualTransform } from "@jarvis/runtime/videoStudio/browser";

export type VisualHandle = "move" | "scale" | "rotate";
type Point = { x: number; y: number };
export type VisualDrag = {
  mode: VisualHandle; transform: TimelineVisualTransform; start: Point; center: Point;
  frame: { width: number; height: number };
};
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
export const normalizedRotation = (degrees: number) => ((degrees + 180) % 360 + 360) % 360 - 180;

export function pointerVisualTransform(drag: VisualDrag, point: Point): TimelineVisualTransform {
  if (![point.x, point.y, drag.start.x, drag.start.y, drag.center.x, drag.center.y, drag.frame.width, drag.frame.height].every(Number.isFinite)
    || drag.frame.width <= 0 || drag.frame.height <= 0) throw new Error("预览尺寸或指针位置无效。");
  const next = structuredClone(drag.transform);
  if (drag.mode === "move") {
    next.offsetX = clamp(next.offsetX + (point.x - drag.start.x) / drag.frame.width, -1, 1);
    next.offsetY = clamp(next.offsetY + (point.y - drag.start.y) / drag.frame.height, -1, 1);
  } else if (drag.mode === "scale") {
    const initial = Math.hypot(drag.start.x - drag.center.x, drag.start.y - drag.center.y);
    if (initial < 1) return next;
    next.scale = clamp(next.scale * Math.hypot(point.x - drag.center.x, point.y - drag.center.y) / initial, .1, 4);
  } else {
    const angle = (p: Point) => Math.atan2(p.y - drag.center.y, p.x - drag.center.x);
    if (Math.hypot(point.x - drag.center.x, point.y - drag.center.y) < 1) return next;
    next.rotationDegrees = normalizedRotation((next.rotationDegrees ?? 0) + (angle(point) - angle(drag.start)) * 180 / Math.PI);
  }
  return visualTransformSchema.parse(next);
}

export function keyboardVisualTransform(transform: TimelineVisualTransform, mode: VisualHandle, key: string, shift: boolean,
  width: number, height: number): TimelineVisualTransform | undefined {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)) return;
  const amount = shift ? 10 : 1, next = structuredClone(transform);
  const direction = key === "ArrowLeft" || key === "ArrowDown" ? -1 : 1;
  if (mode === "move") {
    if (key === "ArrowLeft" || key === "ArrowRight") next.offsetX = clamp(next.offsetX + (key === "ArrowLeft" ? -amount : amount) / width, -1, 1);
    else next.offsetY = clamp(next.offsetY + (key === "ArrowUp" ? -amount : amount) / height, -1, 1);
  } else if (mode === "scale") next.scale = clamp(next.scale + direction * amount / 100, .1, 4);
  else next.rotationDegrees = normalizedRotation((next.rotationDegrees ?? 0) + direction * amount);
  return visualTransformSchema.parse(next);
}
