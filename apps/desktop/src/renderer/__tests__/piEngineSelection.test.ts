import { afterEach, describe, expect, it } from "vitest";
import { CHOICES_STORAGE_KEY, selectEngineModel, compatibleModels, ENGINE_STORAGE_KEY, initialEngineSelection, modelKey, reconcileEngineSelection, switchEngine } from "../videoStudio/providers/piEngineSelection";
import type { PiStudioStatus } from "../../agent/pi/agentService";
const shared = { provider: "supplier", id: "shared", name: "Shared", engine: "pi" as const, engines: ["pi", "codex"] as ("pi" | "codex")[] };
const status: PiStudioStatus = { available: true, configured: true, model: shared, models: [shared, { provider: "deepseek", id: "dsh", name: "DSH", engine: "dsh" }], message: "ready" };
afterEach(() => localStorage.clear());
describe("explicit engine selection", () => {
  it("keeps the same supplier/model on Pi/Codex switches", () => {
    const initial = reconcileEngineSelection(initialEngineSelection(), status);
    const switched = switchEngine(initial, "codex", status);
    expect(switched.choice).toBe(modelKey(shared));
    expect(reconcileEngineSelection(switched, status)).toEqual(switched);
  });
  it("clears incompatible selections and never falls back on refresh", () => {
    const initial = reconcileEngineSelection(initialEngineSelection(), status);
    const switched = switchEngine(initial, "dsh", status);
    expect(switched.choice).toBe("");
    expect(reconcileEngineSelection(switched, { ...status, model: status.models[1] }).choice).toBe("");
    const removed = reconcileEngineSelection(initial, { ...status, models: [] });
    expect(reconcileEngineSelection(removed, status).choice).toBe("");
  });
  it("honors a persisted engine and a user switch before late initial status", () => {
    localStorage.setItem(ENGINE_STORAGE_KEY, "codex");
    expect(reconcileEngineSelection(initialEngineSelection(), status).engine).toBe("codex");
    const switched = switchEngine(initialEngineSelection(), "dsh");
    expect(reconcileEngineSelection(switched, status)).toEqual(switched);
  });
  it("uses the native default only on first boot without a Codex route", () => {
    expect(compatibleModels(status, "dsh").map(m => m.id)).toEqual(["dsh"]);
    const legacy = { ...status, engine: "dsh" as const, model: { provider: "legacy", id: "legacy", name: "Legacy" }, models: [{ provider: "legacy", id: "legacy", name: "Legacy" }] };
    expect(initialEngineSelection().engine).toBe("codex");
    expect(reconcileEngineSelection(initialEngineSelection(), status).engine).toBe("codex");
    expect(reconcileEngineSelection(initialEngineSelection(), legacy).engine).toBe("dsh");
    localStorage.setItem(ENGINE_STORAGE_KEY,"codex");
    expect(reconcileEngineSelection(initialEngineSelection(), legacy)).toMatchObject({engine:"codex",choice:""});
    expect(compatibleModels(legacy, "pi")).toEqual([]);
  });
});

it('restores a different supplier for each engine even for identical model IDs', () => {
  const second = {...shared,provider:'other'};
  const catalog = {...status,models:[...status.models, second]};
  let value = reconcileEngineSelection(initialEngineSelection(),catalog);
  value = switchEngine(value,'codex',catalog);
  value = selectEngineModel(value,'codex',modelKey(second),catalog);
  value = switchEngine(value,'dsh',catalog);
  value = selectEngineModel(value,'dsh',modelKey(status.models[1]),catalog);
  expect(switchEngine(value,'pi',catalog).choice).toBe(modelKey(shared));
  expect(switchEngine(value,'codex',catalog).choice).toBe(modelKey(second));
  expect(selectEngineModel(value,'codex',modelKey(second),catalog)).toBe(value);
  localStorage.setItem(ENGINE_STORAGE_KEY,'codex');
  localStorage.setItem(CHOICES_STORAGE_KEY,JSON.stringify(value.choices));
  const restored = reconcileEngineSelection(initialEngineSelection(),catalog);
  expect(restored.choice).toBe(modelKey(second));
  const failed = reconcileEngineSelection(restored,{...catalog,available:false,models:[]});
  expect(reconcileEngineSelection(failed,catalog).choice).toBe(modelKey(second));
  const removed = reconcileEngineSelection(restored,status);
  expect(removed.choice).toBe('');
  expect(reconcileEngineSelection(removed,catalog).choice).toBe('');
});

it('keeps a requested GPT route through a partial listing and restores it on arrival',()=>{
  const desired={...shared,provider:'studio-config-01',id:'specific'};
  localStorage.setItem(ENGINE_STORAGE_KEY,'codex');
  localStorage.setItem(CHOICES_STORAGE_KEY,JSON.stringify({codex:modelKey(desired)}));
  const slow=reconcileEngineSelection(initialEngineSelection(),{...status,partialCatalog:{provider:desired.provider,state:'loading'}});
  expect(slow.choice).toBe('');
  expect(slow.choices.codex).toBe(modelKey(desired));
  expect(reconcileEngineSelection(slow,{...status,models:[shared,desired]}).choice).toBe(modelKey(desired));
});
