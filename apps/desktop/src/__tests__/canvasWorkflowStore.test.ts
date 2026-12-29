// @vitest-environment node
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createEmptyVideoProject, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import { createJsonCanvasWorkflowStore, parseStoredWorkflows } from "../canvas/workflow/canvasWorkflowStore";

const dirs: string[] = [];
afterEach(async () => {
  for (const directory of dirs.splice(0)) {
    const resolved = path.resolve(directory);
    if (path.dirname(resolved) !== path.resolve(tmpdir()) || !path.basename(resolved).startsWith("jarvis-workflow-store-")) throw new Error("Unsafe test cleanup target");
    await rm(resolved, { recursive: true, force: true });
  }
});
async function store() { const dir = await mkdtemp(path.join(tmpdir(), "jarvis-workflow-store-")); dirs.push(dir); return { dir, file: path.join(dir, "workflows.json"), store: createJsonCanvasWorkflowStore(path.join(dir, "workflows.json")) }; }
function run(): CanvasWorkflowRun {
  const project = createEmptyVideoProject({ id: "p", title: "Test", prompt: "test", initialRevisionId: "r", createdAt: "2026-09-08T00:00:00.000Z" });
  project.graph.nodes = [{ id: "a", title: "A", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "approved", status: "draft", outputAssetIds: [] }];
  return { id: "run", projectId: "p", baseRevision: "r", sequence: 1, status: "running", activeNodeId: "a", project, plan: { executeNodeIds: ["a"], reusedNodeIds: [], blockers: [] }, completedNodeIds: [], jobs: {} };
}
describe("local workflow journal", () => {
  it("writes real JSON that a fresh store can recover, without leftover temporary files", async () => {
    const data = await store(); expect(await data.store.load()).toEqual([]);
    const original = run(); await data.store.save([original]);
    expect(await createJsonCanvasWorkflowStore(data.file).load()).toEqual([original]);
    expect(JSON.parse(await readFile(data.file, "utf8")).version).toBe(1);
    expect((await readdir(data.dir)).sort()).toEqual([".studio-writes.sqlite","workflows.json"]);
  });
  it("serializes concurrent writes and captures snapshots before caller mutation", async () => {
    const data = await store(); const first = run(); const second = { ...run(), sequence: 2 };
    const a = data.store.save([first]); const b = data.store.save([second]); second.sequence = 99;
    await Promise.all([a, b]); expect((await data.store.load())[0].sequence).toBe(2);
    expect((await readdir(data.dir)).sort()).toEqual([".studio-writes.sqlite","workflows.json"]);
  });
  it("does not turn corrupt or unsupported files into an empty journal", async () => {
    const data = await store(); await writeFile(data.file, "broken json"); await expect(data.store.load()).rejects.toThrow();
    await writeFile(data.file, JSON.stringify({ version: 2, runs: [] })); await expect(data.store.load()).rejects.toThrow();
  });
  it("checks node/project ownership, duplicate IDs and completion evidence", () => {
    const valid = run(); expect(parseStoredWorkflows({ version: 1, runs: [valid] })).toEqual([valid]);
    for (const bad of [{ ...valid, projectId: "other" }, { ...valid, activeNodeId: "missing" }, { ...valid, completedNodeIds: ["a"] }, { ...valid, jobs: { a: {} } }]) {
      expect(() => parseStoredWorkflows({ version: 1, runs: [bad] })).toThrow();
    }
    expect(() => parseStoredWorkflows({ version: 1, runs: [valid, valid] })).toThrow("重复");
  });
  it("accepts additive active-node lists but rejects duplicates and legacy projection mismatch", () => {
    const valid = { ...run(), activeNodeIds: ["a"], scheduling: { maxActiveNodes: 4, maxPerWorkflow: 2, maxPerConnection: 1 } };
    expect(parseStoredWorkflows({ version: 1, runs: [valid] })[0]).toEqual(valid);
    for (const activeNodeIds of [["a", "a"], ["missing"], []]) expect(() => parseStoredWorkflows({ version: 1, runs: [{ ...valid, activeNodeIds }] })).toThrow();
  });
  it("reuses immutable snapshots without skipping validation of other records or direct edits", async () => {
    const data = await store();
    const archived = {...run(), status:"stopped" as const};
    const live = {...run(),id:"live"};
    await data.store.save([archived,live],{immutableSnapshots:true});
    const next = {...live,sequence:2};
    await data.store.save([archived,next],{immutableSnapshots:true});
    expect(()=> data.store.save([archived,archived],{immutableSnapshots:true})).toThrow("重复");
    expect(()=> data.store.save([archived,{...next,projectId:"x"}],{immutableSnapshots:true})).toThrow();
    expect(await data.store.load()).toEqual([archived,next]);
    const mutable = run();
    await data.store.save([mutable]);
    mutable.projectId="x";
    expect(()=>data.store.save([mutable])).toThrow();
  });
  it("does not replace a valid journal with an invalid update", async () => {
    const data = await store(); await data.store.save([run()]);
    expect(() => data.store.save([{ ...run(), projectId: "wrong" }])).toThrow();
    expect((await data.store.load())[0].projectId).toBe("p");
  });
});

it('round-trips large execution plans including reused dependencies',async()=>{
  const {store:journal,file}=await store(), snapshot=run();
  for(let i=0;i<160;i++){
    const id='item'+i;
    snapshot.project.graph.nodes.push({...snapshot.project.graph.nodes[0],id});
    (i<80?snapshot.plan.executeNodeIds:snapshot.plan.reusedNodeIds).push(id);
  }
  await journal.save([snapshot]);
  expect(await createJsonCanvasWorkflowStore(file).load()).toEqual([snapshot]);
});

it('refuses to overwrite a newer journal with a stale peer snapshot',async()=>{
  const data=await store();
  await data.store.save([run()]);
  const peer=createJsonCanvasWorkflowStore(data.file);
  const [older]=await peer.load();
  await data.store.save([{...run(),sequence:3,status:'stopped'}]);
  await expect(peer.save([{...older,sequence:2}])).rejects.toThrow('未覆盖');
  expect((await data.store.load())[0].sequence).toBe(3);
});
