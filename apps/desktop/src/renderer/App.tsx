import {CastCanvasPage} from './videoStudio/canvas/CastCanvasPage';
import { useEffect, useReducer, useState } from "react";
import { createInitialWorkspaceState, reduceWorkspaceState } from "@jarvis/runtime/workspaces";
import type { JarvisState } from "@jarvis/runtime/state";
import type { AgentProgressEvent, AskAiConfig, AskAiRequest, AskAiResponse } from "../llm";
import type {
  AgentHubDiscoveredModel,
  DiscoverAgentHubModelsInput
} from "../modelDiscovery";
import type { VideoStudioBridge } from "../videoStudioBridge";
import { compressedContextPrompt, createCompressedContext, type CompressibleMessage } from "../contextCompression";
import type { CompressibleWorkspaceMessage } from "./AgentWorkspace";
import { VideoStudio } from "./videoStudio/VideoStudio";
import { createStudioPreviewBridge } from "./videoStudio/previewBridge";
import { WorkspaceLauncher, type StudioEntry } from "./WorkspaceLauncher";
import "./workspace.css";

type JarvisBridge = {
  videoStudio?: VideoStudioBridge;
  getState?(): Promise<JarvisState>;
  onState?(listener: (state: JarvisState) => void): () => void;
  getModelConfig?(): Promise<AskAiConfig | undefined>;
  saveModelConfig?(config: AskAiConfig): Promise<void>;
  discoverModels?(input: DiscoverAgentHubModelsInput): Promise<AgentHubDiscoveredModel[]>;
  askAi?(request: AskAiRequest): Promise<AskAiResponse>;
  onAgentProgress?(listener: (progress: AgentProgressEvent) => void): () => void;
};

const studioPreviewBridge = createStudioPreviewBridge();

// Desktop builds may expose an older native bridge while the local preview
// gateway already has newer Studio capabilities. Fill only missing methods
// from the preview gateway so Blender detection/rendering works during rollout
// without replacing the native provider and persistence handlers.
const studioBridge = window.jarvis?.videoStudio && studioPreviewBridge
  ? { ...studioPreviewBridge, ...window.jarvis.videoStudio }
  : window.jarvis?.videoStudio ?? studioPreviewBridge;

declare global {
  interface Window {
    jarvis?: JarvisBridge;
  }
}

const MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE = "无法读取模型列表，请检查地址或 API Key。";

function parseDiscoveredModels(value: unknown): AgentHubDiscoveredModel[] {
  if (!Array.isArray(value)) {
    throw new Error(MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE);
  }

  const models: AgentHubDiscoveredModel[] = [];
  const seenIds = new Set<string>();

  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const source = item as { id?: unknown; name?: unknown };
    if (typeof source.id !== "string" || !source.id.trim()) continue;
    if (source.name !== undefined && typeof source.name !== "string") continue;

    const id = source.id.trim();
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    models.push({
      id,
      name: source.name?.trim() || id
    });
  }

  return models;
}

export async function discoverModelsThroughBridge(
  input: DiscoverAgentHubModelsInput
): Promise<AgentHubDiscoveredModel[]> {
  try {
    let discoveredModels: unknown;
    if (window.jarvis?.discoverModels) {
      discoveredModels = await window.jarvis.discoverModels(input);
    } else {
      const response = await fetch("/api/jarvis/discover-models", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input)
      });
      if (!response.ok) {
        throw new Error(MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE);
      }

      const payload = await response.json() as unknown;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        throw new Error(MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE);
      }
      discoveredModels = (payload as { models?: unknown }).models;
    }

    return parseDiscoveredModels(discoveredModels);
  } catch (error) {
    if (error instanceof Error && error.message === MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE) {
      throw error;
    }
    throw new Error(MODEL_DISCOVERY_BRIDGE_ERROR_MESSAGE);
  }
}

async function askAiThroughBridge(request: AskAiRequest): Promise<AskAiResponse> {
  if (window.jarvis?.askAi) {
    return window.jarvis.askAi(request);
  }

  const response = await fetch("/api/jarvis/ask-ai", {
    method: "POST",
    headers: {
      "content-type": "application/json"
    },
    body: JSON.stringify(request)
  });
  const rawBody = await response.text();
  const contentType = response.headers.get("content-type") ?? "";

  if (!contentType.toLowerCase().includes("application/json")) {
    return {
      text: "",
      configured: false,
      error:
        "模型地址返回的是网页而不是 JSON。请确认“模型/中转站地址”填写的是 OpenAI-compatible API 地址，例如 http://127.0.0.1:11434/v1，不要填 pi-漫剧 预览页面地址。"
    };
  }

  try {
    const parsed = JSON.parse(rawBody) as AskAiResponse;
    if (!response.ok) {
      return {
        text: parsed.text ?? "",
        configured: parsed.configured ?? false,
        error: parsed.error ?? `AI 服务返回 ${response.status}`,
        message: parsed.message,
        toolResults: parsed.toolResults
      };
    }
    return parsed;
  } catch (error) {
    return {
      text: "",
      configured: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}

function subscribeAgentProgress(listener: (progress: AgentProgressEvent) => void): () => void {
  if (window.jarvis?.onAgentProgress) {
    return window.jarvis.onAgentProgress(listener);
  }

  let closed = false;
  let source: EventSource | undefined;
  let socket: WebSocket | undefined;

  const deliver = (data: string): void => {
    try {
      listener(JSON.parse(data) as AgentProgressEvent);
    } catch {
      // Ignore malformed progress frames from development proxies.
    }
  };
  const startEventSourceFallback = (): void => {
    if (closed || source || typeof EventSource === "undefined") return;
    source = new EventSource("/api/jarvis/agent-progress");
    source.onmessage = event => deliver(event.data);
  };

  if (typeof WebSocket !== "undefined") {
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    socket = new WebSocket(`${protocol}//${window.location.host}/api/jarvis/agent-progress-ws`);
    socket.onmessage = event => deliver(String(event.data));
    socket.onerror = () => {
      if (socket?.readyState !== WebSocket.OPEN) startEventSourceFallback();
    };
    socket.onclose = () => startEventSourceFallback();
  } else {
    startEventSourceFallback();
  }

  if (!socket && !source) {
    return () => undefined;
  }

  return () => {
    closed = true;
    socket?.close();
    source?.close();
  };
}

function prepareContextAwareRequest(
  trimmedCommand: string,
  workspaceMessages: CompressibleWorkspaceMessage[],
  locale: "zh" | "en"
): string {
  const messages: CompressibleMessage[] = workspaceMessages;
  const contextSummary = compressCurrentContext(messages, locale);
  return contextSummary ? compressedContextPrompt(trimmedCommand, contextSummary, locale) : trimmedCommand;
}

function compressCurrentContext(messages: CompressibleMessage[], locale: "zh" | "en"): string {
  return messages.length > 6 ? createCompressedContext(messages, locale) : "";
}

export function App(): JSX.Element {
  if(new URLSearchParams(window.location.search).get("cast")==="1")return <CastCanvasPage bridge={studioBridge}/>;
  return <WorkspaceApp/>;
}

function WorkspaceApp(): JSX.Element {
  const [workspaceState, dispatchWorkspace] = useReducer(
    reduceWorkspaceState,
    undefined,
    createInitialWorkspaceState
  );
  const [studioEntry,setStudioEntry]=useState<StudioEntry>({});
  const [modelConfig, setModelConfig] = useState<AskAiConfig | undefined>();

  useEffect(() => {
    let mounted = true;
    void window.jarvis?.getModelConfig?.().then(config => {
      if (mounted && config) {
        setModelConfig(config);
      }
    });

    return () => {
      mounted = false;
    };
  }, []);

  if (workspaceState.active !== "video_studio") {
    return (
      <WorkspaceLauncher
        bridge={studioBridge} onSelect={(workspace,entry) => {setStudioEntry(entry??{});dispatchWorkspace({ type: "workspace.selected", workspace });}}
      />
    );
  }

  return (
      <VideoStudio
        askAi={askAiThroughBridge}
        initialConfig={modelConfig}
        onExit={() => dispatchWorkspace({ type: "workspace.returned_to_launcher" })}
        providerBridge={studioBridge}
        discoverCatalog={discoverModelsThroughBridge}
        initialProjectCenter={Boolean(studioEntry.projectCenter)} initialPrompt={studioEntry.prompt}
      />
  );
}
