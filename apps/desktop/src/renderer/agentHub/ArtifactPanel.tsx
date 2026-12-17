import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), video[controls], audio[controls], [tabindex]:not([tabindex="-1"])';

function isTabbable(element: HTMLElement, panel: HTMLElement): boolean {
  if (
    element.matches(":disabled") ||
    element.hasAttribute("disabled") ||
    element.getAttribute("aria-disabled") === "true" ||
    element.getAttribute("tabindex") === "-1"
  ) {
    return false;
  }

  let current: HTMLElement | null = element;
  while (current) {
    if (
      current.hidden ||
      current.hasAttribute("inert") ||
      current.getAttribute("aria-hidden") === "true"
    ) {
      return false;
    }
    const style = getComputedStyle(current);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse" ||
      style.contentVisibility === "hidden"
    ) {
      return false;
    }
    if (current === panel) {
      break;
    }
    current = current.parentElement;
  }
  return true;
}

type ArtifactPanelProps = {
  title: string;
  count: number;
  children: ReactNode;
  metadata: ReactNode;
  onClose(): void;
};

export function ArtifactPanel({ title, count, children, metadata, onClose }: ArtifactPanelProps): JSX.Element {
  const panelRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }

      const panel = panelRef.current;
      const focusable = panel
        ? Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(element => isTabbable(element, panel))
        : [];
      const first = focusable.at(0);
      const last = focusable.at(-1);
      if (!first || !last) {
        return;
      }

      const active = document.activeElement;
      if (event.shiftKey && (active === first || !panelRef.current?.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !panelRef.current?.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      openerRef.current?.focus();
    };
  }, []);

  return (
    <aside
      aria-label="Artifact workspace"
      aria-modal={false}
      className="agenthub-context-panel agenthub-artifact-panel"
      ref={panelRef}
      role="dialog"
    >
      <header>
        <div>
          <span>任务产物 / {count}</span>
          <strong>{title}</strong>
        </div>
        <button aria-label="关闭产物面板" onClick={onClose} ref={closeRef} title="关闭产物面板" type="button">
          <X size={16} />
        </button>
      </header>
      <div className="agenthub-artifact-content">{children}</div>
      <footer aria-label="Canvas metadata">{metadata}</footer>
    </aside>
  );
}
