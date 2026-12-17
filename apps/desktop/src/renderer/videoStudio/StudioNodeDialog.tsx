import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function StudioNodeDialog({ children, label, closeLabel, onClose, closeDisabled = false, className = "" }: {
  children: ReactNode; label: string; closeLabel: string; onClose(): void; closeDisabled?: boolean; className?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus(); };
  }, []);
  return createPortal(<div ref={root} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
    className={`studio-node-dialog ${className}`} style={{ position: "fixed", inset: 24, zIndex: 1000, background: "#181c24", color: "#eee", overflow: "auto", padding: 24, border: "1px solid #586070", borderRadius: 16 }}
    onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape" && !event.defaultPrevented) { event.preventDefault(); if (!closeDisabled) onClose(); }
      if (event.key !== "Tab") return;
      const controls = [...(root.current?.querySelectorAll<HTMLElement>('button,input,select,textarea,summary,a[href],[tabindex="0"]') ?? [])]
        .filter(item => {
          if (item.matches(":disabled") || item.getAttribute("tabindex") === "-1" || item.closest("[hidden]")) return false;
          const closed = item.closest("details:not([open])");
          return !closed || item.closest("summary")?.parentElement === closed;
        });
      if (!controls.length) { event.preventDefault(); return; }
      const first = controls[0], last = controls.at(-1)!;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === root.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root.current)) { event.preventDefault(); first.focus(); }
    }}>
    <button type="button" className="studio-node-dialog-close" disabled={closeDisabled} onClick={onClose}>{closeLabel}</button>
    {children}
  </div>, document.body);
}
