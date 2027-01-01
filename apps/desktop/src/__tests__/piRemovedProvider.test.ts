// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let directory: string;
const worker = path.resolve("apps/desktop/scripts/agent/pi/worker.mjs");
const model = (provider: string, id = "text-model", baseUrl = "https://example.test/v1") => ({ provider, id, name: id, baseUrl, input: ["text"] });
beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-provider-removal-"));
  await writeFile(path.join(directory, "sdk.mjs"), `import { readFile } from 'node:fs/promises';
const fixture=JSON.parse(await readFile(new URL('./fixture.json',import.meta.url),'utf8'));
export const ModelRuntime={create:async()=>({getAvailable:async()=>fixture.models,registerProvider:(provider,config)=>fixture.models.push(...config.models.map(model=>({...model,provider,baseUrl:config.baseUrl}))),setRuntimeApiKey:async()=>{}})};
export const SettingsManager={inMemory:value=>value};
export const SessionManager={inMemory:()=>({})};
export const createExtensionRuntime=()=>({});
export const defineTool=value=>value;
export const loadSkills=()=>({skills:[],diagnostics:[]});
export const createAgentSession=async options=>({session:{model:fixture.restoredModel??options.model,thinkingLevel:options.thinkingLevel,dispose:()=>{}}});`);
});
afterEach(async () => { await rm(directory, { recursive: true, force: true }); });
async function status(models: ReturnType<typeof model>[], options: { selected?: { provider: string; id: string }; gateway?: boolean; dshApiKey?: string; dshModelIds?: string[]; restoredModel?: ReturnType<typeof model>; engineMode?: 'auto' | 'pi' } = {}) {
  await writeFile(path.join(directory, "fixture.json"), JSON.stringify({ models, restoredModel: options.restoredModel }));
  const result = spawnSync(process.execPath, [worker], {
    input: JSON.stringify({ type: "status", agentDir: directory, cwd: directory, sdkPath: path.join(directory, "sdk.mjs"), model: options.selected, engineMode: options.engineMode, ...(options.dshApiKey ? { dshApiKey: options.dshApiKey, dshModelIds: options.dshModelIds ?? [] } : {}) }),
    encoding: "utf8", timeout: 5000,
    env: { PATH: process.env.PATH, HOME: directory, ...(options.gateway ? { JARVIS_AGENT_API_KEY: "test-gateway-key", JARVIS_AGENT_PROVIDER: "ai778", JARVIS_AGENT_BASE_URL: "https://api.lk888.ai/v1", JARVIS_AGENT_MODEL: "tt-6.1-sol" } : {}) }
  });
  expect(result.error).toBeUndefined();
  return JSON.parse(result.stdout.trim());
}
describe("removed provider in the real Pi worker (local SDK fixture, no inference)", () => {
  it("does not advertise or select a provider inherited from shared Pi configuration", async () => {
    const result = await status([model("yuanxi"), model("openai-codex")], { selected: { provider: "openai-codex", id: "text-model" } });
    expect(result.model.provider).toBe("openai-codex");
    expect(result.models.map((item: { provider: string }) => item.provider)).toEqual(["openai-codex"]);
  });
  it("rejects stale explicit selections instead of falling back to another provider", async () => {
    expect(await status([model("yuanxi"), model("openai-codex")], { selected: { provider: "yuanxi", id: "text-model" } })).toMatchObject({ type: "error", code: "PI_MODEL_UNAVAILABLE" });
  });
  it("excludes gateway aliases and the removed host from the catalog", async () => {
    const result = await status([model("Yuanxi-gateway"), model("custom", "alias", "https://api.yuanxi.example/v1"), model("openai-codex")], { selected: { provider: 'openai-codex', id: 'text-model' } });
    expect(result.models).toHaveLength(1); expect(result.models[0].provider).toBe("openai-codex");
  });
  it("remains unconfigured if only the removed provider is available", async () => {
    const result = await status([model("yuanxi")]);
    expect(result).toMatchObject({ type: "status", configured: false, models: [] });
  });
  it("does not fall back to the old gateway when the requested DeepSeek connection lacks a key", async () => {
    const result = await status([model("yuanxi"), model("openai-codex")], { gateway: true });
    expect(result.configured).toBe(false); expect(result.model).toBeUndefined();
    expect(result.message).toContain("DeepSeek");
    expect(result.models.some((item: { provider: string }) => item.provider === "ai778")).toBe(true);
    expect(JSON.stringify(result)).not.toContain("test-gateway-key");
  });
  it("rejects an SDK session that restores the retired provider", async () => {
    expect(await status([model("openai-codex")], { selected: { provider: "openai-codex", id: "text-model" }, restoredModel: model("yuanxi") })).toMatchObject({ type: "error", code: "PI_MODEL_UNAVAILABLE" });
  });
  it("selects the official DeepSeek model after credentials make it available", async () => {
    const result = await status([model("openai-codex"), model("deepseek", "deepseek-flash", "https://api.deepseek.com")], { gateway: true });
    expect(result).toMatchObject({ configured: true, model: { provider: "deepseek", id: "deepseek-flash" }, thinkingLevel: "high" });
  });
  it("exposes V4.1 Flash with its official API ID and real SDK model metadata", async () => {
    const flash = { ...model("deepseek", "deepseek-flash", "https://api.deepseek.com"), name: "old display name", contextWindow: 1_000_000, reasoning: true };
    const pro = { ...model("deepseek", "deepseek-v4-pro", "https://api.deepseek.com/v1"), name: "DeepSeek V4 Pro" };
    const result = await status([flash, pro]);
    expect(result.model).toEqual({ provider: "deepseek", id: "deepseek-flash", name: "DeepSeek V4.1 Flash", engines: ["pi"], version: "V4.1", inputModalities: ["text"], contextWindow: 1_000_000, reasoning: true });
    expect(result.models[1]).toEqual({ provider: "deepseek", id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", engines: ["pi"], inputModalities: ["text"] });
    expect(result.models.map((m: { id: string }) => m.id)).toEqual(["deepseek-flash", "deepseek-v4-pro"]);
  });
  it("does not label a custom gateway or legacy model as official V4.1", async () => {
    const result = await status([model("deepseek", "deepseek-flash", "https://relay.example.test"), model("deepseek", "deepseek-v4-flash", "https://api.deepseek.com")]);
    expect(result.models.every((m: { version?: string }) => m.version === undefined)).toBe(true);
  });
  it('selects the embedded DSH engine for DeepSeek and keeps other models on Pi', async () => {
    const catalog = [model('deepseek', 'deepseek-flash', 'https://api.deepseek.com'), model('openai-codex')];
    const result = await status(catalog, { engineMode: 'auto', dshApiKey: 'dsh-test-key', dshModelIds: ['deepseek-flash', 'deepseek-v4-pro'] });
    expect(result).toMatchObject({ engine: 'dsh', configured: true, model: { provider: 'deepseek', id: 'deepseek-flash', engine: 'dsh' } });
    expect(JSON.stringify(result)).not.toContain('dsh-test-key');
    expect(result.models.find((item: { provider: string }) => item.provider === 'openai-codex')).toMatchObject({ engine: 'pi' });
    const pro = await status(catalog, { engineMode: 'auto', dshApiKey: 'test-key', dshModelIds: ['deepseek-flash', 'deepseek-v4-pro'], selected: { provider: 'deepseek', id: 'deepseek-v4-pro' } });
    expect(pro.model).toMatchObject({ engine: 'dsh', id: 'deepseek-v4-pro' });
    expect(result.models).toContainEqual(expect.objectContaining({ engine: 'dsh', id: 'deepseek-v4-pro' }));
    const unknown = await status(catalog, { engineMode: 'auto', dshApiKey: 'test-key', selected: { provider: 'deepseek', id: 'missing' } });
    expect(unknown.configured).toBe(false);
    const other = await status(catalog, { engineMode: 'auto', selected: { provider: 'openai-codex', id: 'text-model' } });
    expect(other).toMatchObject({ engine: 'pi', configured: true, model: { provider: 'openai-codex', engine: 'pi' } });
  });
});
