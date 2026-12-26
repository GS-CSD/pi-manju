await import("./build-three-sandbox.mjs");
// The sandbox build defaults NODE_ENV to production in this same process.
process.env.NODE_ENV = "development";
import { createServer } from "vite";
import { captureProcessLogs } from "./log-process.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadLocalEnvFiles } from "./load-local-env.mjs";
import { readBody as readRequestBody, sendJson } from "./server/http.mjs";
import { createProgressChannels } from "./server/progress.mjs";
import { handleModelDiscoveryRequest } from "./model-discovery-api.mjs";
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
captureProcessLogs("dev");
const desktopRoot = path.resolve(__dirname, "..");
const workspaceRoot = path.resolve(desktopRoot, "..", "..");
const bindHost = process.env.HOST ?? "127.0.0.1";
const publicHost = process.env.PUBLIC_HOST ?? "127.0.0.1";
if (!["127.0.0.1", "localhost", "[::1]"].includes(publicHost)) throw new Error("PUBLIC_HOST must be a loopback host.");
if (!["127.0.0.1", "localhost", "::1", "0.0.0.0"].includes(bindHost)) throw new Error("HOST must be a loopback address or 0.0.0.0.");
// Keep the documented Studio URL free for the database-backed host.
const serverPort = Number(process.env.PORT ?? 5173);
const publicPort = Number(process.env.PUBLIC_PORT ?? serverPort);
if (!Number.isInteger(publicPort) || publicPort < 1 || publicPort > 65_535) throw new Error("PUBLIC_PORT must be a valid TCP port.");
loadLocalEnvFiles(workspaceRoot);
loadLocalEnvFiles(desktopRoot);

function askAiRequestFromBody(body) {
  const parsed = body ? JSON.parse(body) : {};
  const parsedConfig = typeof parsed.config === "object" && parsed.config ? parsed.config : undefined;

  return {
    message: String(parsed.message ?? ""),
    locale: parsed.locale === "en" ? "en" : "zh",
    imageDataUrl: typeof parsed.imageDataUrl === "string" ? parsed.imageDataUrl : undefined,
    imageDataUrls: Array.isArray(parsed.imageDataUrls)
      ? parsed.imageDataUrls.filter(value => typeof value === "string")
      : undefined,
    config: parsedConfig
      ? {
          baseUrl: typeof parsedConfig.baseUrl === "string" ? parsedConfig.baseUrl : undefined,
          model: typeof parsedConfig.model === "string" ? parsedConfig.model : undefined,
          apiKey: typeof parsedConfig.apiKey === "string" ? parsedConfig.apiKey : undefined
        }
      : undefined,
    agentRequestId: typeof parsed.agentRequestId === "string" ? parsed.agentRequestId : undefined
  };
}

const { handleAgentProgressUpgrade, sendAgentProgress, handleAgentProgress } = createProgressChannels();

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

const jarvisAiApiPlugin = {
  name: "jarvis-ai-api",
  transformIndexHtml() {
    return [{ tag: "meta", attrs: { name: "pi-manju-mode", content: "frontend-dev" }, injectTo: "head" }];
  },
  configureServer(server) {
    server.middlewares.use("/health", (_request, response) => {
      response.setHeader("Cache-Control", "no-store");
      sendJson(response, 200, { ok: true, mode: "frontend-dev", studioBridge: false });
    });
    server.middlewares.use("/api/jarvis/video-studio", (_request, response) => {
      sendJson(response, 503, { error: "前端开发模式没有项目数据库。请运行 corepack pnpm start，打开终端显示的完整 Studio 地址。", mode: "frontend-dev" });
    });
    server.middlewares.use("/api/jarvis/discover-models", (request, response, next) => {
      if (new URL(request.url ?? "/", "http://localhost").pathname !== "/") {
        next();
        return;
      }
      void handleModelDiscoveryRequest(request, response, {
        expectedHost: `${publicHost}:${publicPort}`
      });
    });

    server.middlewares.use("/api/jarvis/ask-ai", async (request, response) => {
      if (request.method !== "POST") {
        sendJson(response, 405, {
          text: "Method not allowed",
          configured: false,
          error: "method_not_allowed"
        });
        return;
      }

      try {
        const [{ createJarvisRuntime }, { askConfiguredModel }, { askWithAgentLoop }] = await Promise.all([
          server.ssrLoadModule("/../../packages/runtime/src/createRuntime.ts"),
          server.ssrLoadModule("/src/llm.ts"),
          server.ssrLoadModule("/src/agent/core/agentConversation.ts")
        ]);
        const aiRequest = askAiRequestFromBody(await readRequestBody(request));
        const runtime = createJarvisRuntime();
        const aiResponse = await askWithAgentLoop(runtime, aiRequest, {
          askModel: modelRequest =>
            askConfiguredModel(modelRequest, {
              onDelta:
                typeof aiRequest.agentRequestId === "string" && aiRequest.agentRequestId.trim()
                  ? delta => {
                      sendAgentProgress({
                        requestId: aiRequest.agentRequestId,
                        kind: "model.delta",
                        stepId: modelRequest.streamStepId ?? "ask_model",
                        delta
                      });
                    }
                  : undefined
            }),
          onEvent:
            typeof aiRequest.agentRequestId === "string" && aiRequest.agentRequestId.trim()
              ? event => {
                  sendAgentProgress({
                    requestId: aiRequest.agentRequestId,
                    event
                  });
                }
              : undefined
        });
        sendJson(response, 200, aiResponse);
      } catch (error) {
        const message = errorMessage(error);
        sendJson(response, 500, {
          text: `AI gateway error: ${message}`,
          configured: false,
          error: "gateway_error",
          message
        });
      }
    });

    server.middlewares.use("/api/jarvis/agent-progress", (request, response) => {
      handleAgentProgress(request, response);
    });

  }
};

const server = await createServer({
  configFile: false,
  root: desktopRoot,
  server: {
    host: bindHost,
    port: serverPort,
    strictPort: true
  },
  plugins: [jarvisAiApiPlugin]
});

server.httpServer?.on("upgrade", (request, socket) => {
  handleAgentProgressUpgrade(request, socket, `${publicHost}:${publicPort}`);
});
await server.listen();
server.printUrls();
console.log("前端开发模式：无数据库。需要读写项目时，请运行 corepack pnpm start 启动完整 Studio。");
console.log("Jarvis AI gateway: /api/jarvis/ask-ai");
console.log("Jarvis agent progress stream: /api/jarvis/agent-progress");
console.log("Jarvis agent progress websocket: /api/jarvis/agent-progress-ws");
