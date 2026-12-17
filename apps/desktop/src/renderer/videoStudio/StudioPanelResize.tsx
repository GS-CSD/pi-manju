import { useRef } from "react";

export function StudioPanelResize({ label, orientation, value, min, max, reverse = false, dragScale=1, onChange, className = "" }: {
  label: string; orientation: "horizontal" | "vertical"; value: number; min: number; max: number;
  reverse?: boolean; dragScale?:number; onChange(value: number): void; className?: string;
}): JSX.Element {
  const drag = useRef<{ pointerId: number; start: number; value: number }>();
  const set = (next: number) => onChange(Math.round(Math.max(min, Math.min(max, next))));
  const coordinate = (event: { clientX: number; clientY: number }) => orientation === "vertical" ? event.clientX : event.clientY;
  return <div role="separator" aria-label={label} aria-orientation={orientation} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value}
    tabIndex={0} className={`studio-panel-resize ${orientation} ${className}`} onPointerDown={event => {
      if (event.button !== 0 || drag.current) return;
      event.preventDefault();
      drag.current = { pointerId: event.pointerId, start: coordinate(event), value };
      event.currentTarget.setPointerCapture?.(event.pointerId);
    }} onPointerMove={event => {
      if (!drag.current || drag.current.pointerId !== event.pointerId) return;
      set(drag.current.value + (coordinate(event) - drag.current.start) * dragScale * (reverse ? -1 : 1));
    }} onPointerUp={event => {
      if (drag.current?.pointerId !== event.pointerId) return;
      drag.current = undefined;
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }} onPointerCancel={() => { drag.current = undefined; }} onLostPointerCapture={() => { drag.current = undefined; }}
    onKeyDown={event => {
      const lower = orientation === "vertical" ? "ArrowLeft" : "ArrowUp";
      const upper = orientation === "vertical" ? "ArrowRight" : "ArrowDown";
      if (![lower, upper, "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      if (event.key === "Home") set(min);
      else if (event.key === "End") set(max);
      else set(value + (event.key === upper ? 1 : -1) * (reverse ? -1 : 1) * (event.shiftKey ? 40 : 10));
    }} />;
}
