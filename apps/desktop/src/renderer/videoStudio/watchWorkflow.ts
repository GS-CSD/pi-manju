import { isCanvasWorkflowActive, type CanvasWorkflowConnection, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";

/** Push invalidates a snapshot; only one read is in flight. Reconnect never starts a run. */
export function watchCanvasWorkflow(bridge: VideoStudioBridge, runId: string, projectId: string, callbacks: {
  onSnapshot(run: CanvasWorkflowRun): void;
  onMissing(): void;
  onError(): void;
  onConnection(state: CanvasWorkflowConnection): void;
}): () => void {
  let disposed = false;
  let inFlight = false;
  let dirty = false;
  let sequence = -1;
  let connection: CanvasWorkflowConnection = "polling";
  let timer: ReturnType<typeof setTimeout>;
  let unsubscribe = () => {};
  const cleanup = () => { disposed = true; clearTimeout(timer); unsubscribe(); };
  const refresh = async () => {
    if (disposed) return;
    if (inFlight) { dirty = true; return; }
    clearTimeout(timer);
    inFlight = true;
    dirty = false;
    try {
      const run = await bridge.getWorkflow!(runId);
      if (disposed) return;
      if (!run || run.id !== runId || run.projectId !== projectId) { callbacks.onMissing(); cleanup(); return; }
      if ((run.sequence ?? 0) >= sequence) {
        sequence = run.sequence ?? 0;
        callbacks.onSnapshot(run);
        if (!isCanvasWorkflowActive(run)) { cleanup(); return; }
      }
    } catch { if (!disposed) callbacks.onError(); }
    finally {
      inFlight = false;
      if (!disposed) {
        if (dirty) void refresh();
        else timer = setTimeout(() => void refresh(), connection === "live" ? 30_000 : 5_000);
      }
    }
  };
  callbacks.onConnection(connection);
  if (!bridge.getWorkflow) { callbacks.onMissing(); return cleanup; }
  try {
    unsubscribe = bridge.onWorkflowChanged?.(runId, event => {
      if (!disposed && event.runId === runId && event.projectId === projectId && event.sequence > sequence) void refresh();
    }, value => {
      if (disposed) return;
      connection = value;
      callbacks.onConnection(value);
      // On reconnect, re-read even if every event while offline was missed.
      void refresh();
    }) ?? (() => {});
  } catch { callbacks.onConnection("polling"); connection = "polling"; }
  void refresh();
  return cleanup;
}
