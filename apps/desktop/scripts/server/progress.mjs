import { createHash } from "node:crypto";
import { sendJson } from "./http.mjs";

const MAX_BUFFER_BYTES = 256 * 1024;
const MAX_SOCKET_CLIENTS = 32;

function websocketTextFrame(text) {
  const payload = Buffer.from(text, "utf8");
  if (payload.length <= 125) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.allocUnsafe(payload.length <= 65_535 ? 4 : 10);
  header[0] = 0x81;
  if (header.length === 4) {
    header[1] = 126;
    header.writeUInt16BE(payload.length, 2);
  } else {
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(payload.length), 2);
  }
  return Buffer.concat([header, payload]);
}

// Each server owns its subscribers; imports have no shared connection state.
export function createProgressChannels() {
  const agentProgressClients = new Set();
  const agentProgressSockets = new Set();
  const studioWorkflowSockets = new Map();

  function writeSocket(socket, frame) {
    if (socket.writableLength > MAX_BUFFER_BYTES) {
      socket.destroy();
      return;
    }
    try { socket.write(frame); }
    catch { socket.destroy(); }
  }

  function sendStudioWorkflowEvent(event) {
    const frame = websocketTextFrame(JSON.stringify(event));
    for (const [socket, runId] of studioWorkflowSockets) {
      if (runId === event.runId) writeSocket(socket, frame);
    }
  }

  function handleAgentProgressUpgrade(request, socket, expectedHost) {
    let url;
    try { url = new URL(request.url ?? "/", `http://${expectedHost}`); }
    catch { socket.destroy(); return true; }
    const workflow = url.pathname === "/api/jarvis/video-studio-workflow-ws";
    if (!workflow && url.pathname !== "/api/jarvis/agent-progress-ws") return false;
    const key = request.headers["sec-websocket-key"];
    const runId = url.searchParams.get("runId");
    if (
      request.method !== "GET" ||
      request.headers.host !== expectedHost ||
      request.headers.origin !== `http://${expectedHost}` ||
      request.headers["sec-fetch-site"] === "cross-site" ||
      request.headers.upgrade?.toLowerCase() !== "websocket" ||
      request.headers["sec-websocket-version"] !== "13" ||
      typeof key !== "string" || !/^[A-Za-z0-9+/]{22}==$/.test(key) ||
      (workflow && (!runId || !/^workflow_[\w-]{1,100}$/.test(runId))) ||
      studioWorkflowSockets.size + agentProgressSockets.size >= MAX_SOCKET_CLIENTS
    ) {
      socket.destroy();
      return true;
    }
    const accept = createHash("sha1")
      .update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "\r\n"
    ].join("\r\n"));
    if (workflow) studioWorkflowSockets.set(socket, runId);
    else agentProgressSockets.add(socket);
    const heartbeat = setInterval(() => writeSocket(socket, Buffer.from([0x89, 0])), 20_000);
    heartbeat.unref?.();
    const remove = () => {
      clearInterval(heartbeat);
      studioWorkflowSockets.delete(socket);
      agentProgressSockets.delete(socket);
    };
    socket.on("data", data => {
      if ((data[0] & 0x0f) === 0x08) socket.end(Buffer.from([0x88, 0]));
    });
    socket.on("close", remove);
    socket.on("error", remove);
    return true;
  }

  function sendAgentProgress(progress) {
    const payload = JSON.stringify(progress);
    for (const client of agentProgressClients) {
      try { client.write(`data: ${payload}\n\n`); }
      catch { agentProgressClients.delete(client); }
    }
    const frame = websocketTextFrame(payload);
    for (const socket of agentProgressSockets) writeSocket(socket, frame);
  }

  function handleAgentProgress(request, response) {
    if (request.method !== "GET") {
      sendJson(response, 405, { error: "method_not_allowed" });
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no"
    });
    response.write(": connected\n\n");
    agentProgressClients.add(response);
    request.on("close", () => agentProgressClients.delete(response));
  }

  return { sendStudioWorkflowEvent, handleAgentProgressUpgrade, sendAgentProgress, handleAgentProgress };
}
