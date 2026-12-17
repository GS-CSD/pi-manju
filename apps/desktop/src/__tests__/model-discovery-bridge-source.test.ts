// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AgentHubDiscoveredModel,
  DiscoverAgentHubModelsInput
} from "../modelDiscovery";
import * as appModule from "../renderer/App";

const desktopRoot = path.resolve(__dirname, "..", "..");
const source = (relative: string): string => readFileSync(path.join(desktopRoot, relative), "utf8");
const safeErrorMessage = "无法读取模型列表，请检查地址或 API Key。";

type DiscoverModelsThroughBridge = (
  input: DiscoverAgentHubModelsInput
) => Promise<AgentHubDiscoveredModel[]>;

function loadDiscoveryBridge(): DiscoverModelsThroughBridge | undefined {
  return (appModule as unknown as { discoverModelsThroughBridge?: DiscoverModelsThroughBridge })
    .discoverModelsThroughBridge;
}

describe("AgentHub model discovery renderer source contract", () => {
  it("mounts one shared plain-ESM preview discovery handler before ask-ai", () => {
    const dev = source("scripts/dev-with-ai.mjs");
    const preview = source("scripts/preview-with-ai.mjs");

    for (const script of [dev, preview]) {
      expect(script).toContain('from "./model-discovery-api.mjs"');
      expect(script).toContain("handleModelDiscoveryRequest");
      expect(script.indexOf("/api/jarvis/discover-models"))
        .toBeLessThan(script.indexOf("/api/jarvis/ask-ai"));
    }
    expect(dev).toContain('server.middlewares.use("/api/jarvis/discover-models"');
    expect(preview).toContain('startsWith("/api/jarvis/discover-models")');
  });

  it("adds the renderer bridge and wires it into AgentWorkspace", () => {
    const app = source("src/renderer/App.tsx");
    expect(app).toMatch(
      /AgentHubDiscoveredModel[\s\S]*DiscoverAgentHubModelsInput[\s\S]*from\s+"\.\.\/modelDiscovery"/
    );
    expect(app).toContain("window.jarvis?.discoverModels");
    expect(app).toContain('fetch("/api/jarvis/discover-models"');
    expect(app).toContain("discoverModelsThroughBridge");
    expect(source("src/renderer/AgentWorkspace.tsx")).toContain("discoverModels={discoverModels}");
  });
});

describe("discoverModelsThroughBridge", () => {
  afterEach(() => {
    delete window.jarvis;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("posts to the same-origin browser route and normalizes safe model data", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      models: [
        { id: "  first-model  ", name: "  First Model  " },
        { id: "second-model" },
        { id: "first-model", name: "Duplicate" },
        { id: "", name: "Empty" },
        { id: 42, name: "Wrong id" },
        { id: "wrong-name", name: 42 },
        null
      ]
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    }));
    vi.stubGlobal("fetch", fetchMock);
    const bridge = loadDiscoveryBridge();

    expect(bridge).toBeTypeOf("function");
    if (!bridge) return;

    const input = { baseUrl: "https://relay.example/v1", apiKey: "sk-browser" };
    await expect(bridge(input)).resolves.toEqual([
      { id: "first-model", name: "First Model" },
      { id: "second-model", name: "second-model" }
    ]);
    expect(fetchMock).toHaveBeenCalledWith("/api/jarvis/discover-models", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input)
    });
  });

  it.each([
    ["a non-ok response", new Response(JSON.stringify({ message: "provider leaked sk-sensitive" }), {
      status: 502,
      headers: { "content-type": "application/json" }
    })],
    ["a malformed success payload", new Response(JSON.stringify({ models: "not-an-array" }), {
      status: 200,
      headers: { "content-type": "application/json" }
    })],
    ["invalid JSON payload", new Response("provider leaked sk-sensitive", {
      status: 200,
      headers: { "content-type": "application/json" }
    })]
  ])("throws one fixed safe error for %s", async (_label, response) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
    const bridge = loadDiscoveryBridge();

    expect(bridge).toBeTypeOf("function");
    if (!bridge) return;

    await expect(bridge({ baseUrl: "https://relay.example/v1" })).rejects.toThrow(safeErrorMessage);
  });
});
