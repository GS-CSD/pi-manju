import type { CanvasWorkflowConnection, CanvasWorkflowEvent } from "@jarvis/runtime/videoStudio/browser";

/** Read-only events: never contains commands, credentials or provider request bodies. */
export function subscribeStudioWorkflowEvents(runId: string, listener: (event: CanvasWorkflowEvent) => void,
  onConnection?: (state: CanvasWorkflowConnection) => void): () => void {
  let disposed = false;
  let socket: WebSocket | undefined;
  let reconnect: ReturnType<typeof setTimeout>;
  let watchdog: ReturnType<typeof setTimeout>;
  let attempts = 0;
  let lastSequence = 0;
  const state = (value: CanvasWorkflowConnection) => { if (!disposed) onConnection?.(value); };
  const connect = () => {
    if (disposed) return;
    state(attempts ? "reconnecting" : "connecting");
    const retry = () => {
      if (disposed) return;
      clearTimeout(watchdog);
      state("reconnecting");
      reconnect = setTimeout(connect, Math.min(15_000, 1_000 * 2 ** Math.min(attempts++, 4)));
    };
    try {
      socket = new WebSocket(`ws://${window.location.host}/api/jarvis/video-studio-workflow-ws?runId=${encodeURIComponent(runId)}`);
    } catch { retry(); return; }
    const current = socket;
    const armWatchdog = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => current.close(), 45_000);
    };
    armWatchdog();
    current.onopen = () => { if (disposed) return; attempts = 0; armWatchdog(); state("live"); };
    current.onmessage = event => {
      if (disposed || typeof event.data !== "string") return;
      try {
        const data = JSON.parse(event.data);
        if (data.type === "studio.workflow.heartbeat") { armWatchdog(); return; }
        if (data.type !== "studio.workflow.changed" || data.runId !== runId || typeof data.projectId !== "string"
          || !Number.isSafeInteger(data.sequence) || data.sequence <= lastSequence) return;
        lastSequence = data.sequence;
        armWatchdog();
        listener(data);
      } catch { /* Malformed / unrelated events never alter the canvas. */ }
    };
    current.onerror = () => current.close();
    current.onclose = retry;
  };
  connect();
  return () => {
    disposed = true;
    clearTimeout(reconnect); clearTimeout(watchdog);
    if (socket) { socket.onopen = null; socket.onmessage = null; socket.onclose = null; socket.onerror = null; socket.close(); }
  };
}
