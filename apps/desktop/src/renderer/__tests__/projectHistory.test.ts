import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyVideoProject, enableProduction, reviewProductionStage } from "@jarvis/runtime/videoStudio/browser";
import { CURRENT_PROJECT_RECOVERY_KEY, HISTORY_KEY, HISTORY_RECOVERY_KEY, LEGACY_HISTORY_KEY, PREVIOUS_PROJECT_KEY, PROJECT_STORAGE_KEY, forgetProject, historyWithCurrent, loadStoredProject, prepareHistoryProject, projectHistoryThumbnail, readProjectHistory, readProjectHistorySnapshot, rememberProject } from "../videoStudio/projects/projectHistory";
const NOW = "2026-09-15T00:00:00Z";
const project = (id: string, updatedAt = NOW) => ({ ...createEmptyVideoProject({ id, title: id, prompt: "test", initialRevisionId: "r", createdAt: NOW }), updatedAt });
beforeEach(() => localStorage.clear());
describe("project history storage", () => {
  it("recovers legacy previous project and updates latest without duplication", () => {
    localStorage.setItem(PREVIOUS_PROJECT_KEY, JSON.stringify(project("old")));
    rememberProject(localStorage, project("new")); const updated = project("new"); updated.title = "edited"; rememberProject(localStorage, updated);
    expect(readProjectHistory(localStorage).map(item => item.title)).toEqual(["edited", "old"]);
  });
  it("caps records, skips corrupt history and preserves its raw data before writing", () => {
    localStorage.setItem(HISTORY_KEY, "broken"); expect(readProjectHistory(localStorage)).toEqual([]);
    for (let index = 0; index < 25; index++) rememberProject(localStorage, project(String(index)));
    expect(readProjectHistory(localStorage)).toHaveLength(20); expect(readProjectHistory(localStorage)[0].id).toBe("24");
    expect(localStorage.getItem(HISTORY_RECOVERY_KEY)).toBe("broken");
  });
  it("does not evict the explicitly saved current project just because its timestamp is older", () => {
    for (let index = 0; index < 20; index++) rememberProject(localStorage, project(String(index), "2026-09-16T00:00:00Z"));
    rememberProject(localStorage, project("current", "2025-01-01T00:00:00Z"));
    expect(readProjectHistory(localStorage).some(item => item.id === "current")).toBe(true);
  });
  it("reports write failures instead of pretending to save", () => {
    const storage = { getItem: () => null, setItem: () => { throw Error("quota"); } } as unknown as Storage;
    expect(() => rememberProject(storage, project("x"))).toThrow("quota");
  });
  it("sorts legacy records by update time and selects the latest duplicate", () => {
    localStorage.setItem(HISTORY_KEY, JSON.stringify([project("a"), project("b", "2026-09-16T00:00:00Z"), { ...project("a", "2026-09-17T00:00:00Z"), title: "Newest A" }]));
    expect(readProjectHistory(localStorage).map(item => item.title)).toEqual(["Newest A", "b"]);
  });
  it("keeps a current in-memory edit pinned even when its stored version differs", () => {
    const current = { ...project("a"), title: "Unsaved current" };
    expect(historyWithCurrent(current, [project("b"), project("a")]).map(item => item.title)).toEqual(["Unsaved current", "b"]);
  });
  it("migrates old arrays and prevents removed previous-project records from returning", () => {
    localStorage.setItem(PREVIOUS_PROJECT_KEY, JSON.stringify(project("old")));
    const legacy = JSON.stringify([project("current"), project("old")]);
    localStorage.setItem(LEGACY_HISTORY_KEY, legacy);
    forgetProject(localStorage, "old", "current");
    expect(readProjectHistory(localStorage).map(item => item.id)).toEqual(["current"]);
    rememberProject(localStorage, project("current"));
    expect(readProjectHistory(localStorage).some(item => item.id === "old")).toBe(false);
    expect(JSON.parse(localStorage.getItem(HISTORY_KEY)!).version).toBe(2);
    expect(localStorage.getItem(LEGACY_HISTORY_KEY)).toBe(legacy);
    rememberProject(localStorage, project("old"));
    expect(readProjectHistory(localStorage).some(item => item.id === "old")).toBe(true);
  });
  it("never removes the current project and leaves records intact when a write fails", () => {
    rememberProject(localStorage, project("current"));
    expect(() => forgetProject(localStorage, "current", "current")).toThrow("当前项目");
    const original = localStorage.getItem(HISTORY_KEY);
    const storage = { getItem: (key: string) => localStorage.getItem(key), setItem: () => { throw Error("quota"); } } as unknown as Storage;
    expect(() => forgetProject(storage, "other", "current")).toThrow();
    expect(localStorage.getItem(HISTORY_KEY)).toBe(original);
  });
  it("does not overwrite a future history format", () => {
    const raw = JSON.stringify({ version: 99, projects: [] }); localStorage.setItem(HISTORY_KEY, raw);
    expect(readProjectHistorySnapshot(localStorage).writable).toBe(false);
    expect(() => rememberProject(localStorage, project("current"))).toThrow("未覆盖");
    expect(localStorage.getItem(HISTORY_KEY)).toBe(raw);
  });
  it("distinguishes unreadable storage from an honestly empty list", () => {
    const storage = { getItem: () => { throw Error("blocked"); } } as unknown as Storage;
    const result = readProjectHistorySnapshot(storage);
    expect(result.projects).toEqual([]); expect(result.writable).toBe(false); expect(result.warnings.length).toBeGreaterThan(0);
  });
  it("keeps active task evidence and revokes node and production approvals on restore", () => {
    let p = enableProduction(project("managed")); p.budget.limitCents = 0; p = reviewProductionStage(p, "brief", "approved", NOW);
    p.graph.nodes.push({ id: "node", capabilityId: "image.generate", capabilityVersion: "1", title: "Task", inputs: {}, params: {}, position: { x: 0, y: 0 }, status: "retrying", approval: "approved", jobId: "original-task", outputAssetIds: [] });
    const restored = prepareHistoryProject(p, "2026-09-16T00:00:00Z");
    expect(restored.graph.nodes[0]).toMatchObject({ jobId: "original-task", status: "retrying", approval: "required" });
    expect(restored.production!.reviews.at(-1)?.decision).toBe("rejected");
    expect(p.production!.reviews).toHaveLength(1);
  });
  it("recovers a damaged current project without deleting the original raw record", () => {
    rememberProject(localStorage, project("backup")); localStorage.setItem(PROJECT_STORAGE_KEY, "damaged-current");
    const loaded = loadStoredProject(localStorage, NOW);
    expect(loaded.project?.id).toBe("backup"); expect(loaded.warning).toContain("读取失败");
    expect(localStorage.getItem(PROJECT_STORAGE_KEY)).toBe("damaged-current");
    expect(localStorage.getItem(CURRENT_PROJECT_RECOVERY_KEY)).toBe("damaged-current");
  });
  it("protects current data when a damaged-record backup cannot be written", () => {
    const storage = { getItem: (key: string) => key === PROJECT_STORAGE_KEY ? "damaged" : null, setItem: () => { throw Error("quota"); } } as unknown as Storage;
    expect(loadStoredProject(storage, NOW).writable).toBe(false);
  });
  it("does not silently overwrite another recovery backup", () => {
    localStorage.setItem(HISTORY_RECOVERY_KEY, "earlier damage"); localStorage.setItem(HISTORY_KEY, "new damage");
    expect(() => rememberProject(localStorage, project("current"))).toThrow("未处理");
    expect(localStorage.getItem(HISTORY_KEY)).toBe("new damage");
  });
  it("does not load expired blob or signed remote thumbnails while browsing", () => {
    const p = project("p"); p.graph.nodes.push({ id: "image", capabilityId: "asset.import", capabilityVersion: "1", title: "Image", inputs: {}, params: {}, position: { x: 0, y: 0 }, status: "cached", approval: "required", outputAssetIds: ["asset"] });
    p.assetIndex.asset = { id: "asset", kind: "image", name: "Image", uri: "https://example.com/image.png?token=private", createdAt: NOW, provenance: { source: "upload", parentAssetIds: [] } };
    expect(projectHistoryThumbnail(p)).toBeUndefined();
    p.assetIndex.asset.uri = "blob:expired"; expect(projectHistoryThumbnail(p)).toBeUndefined();
    p.assetIndex.asset.uri = "file:///private/secret.png"; expect(projectHistoryThumbnail(p)).toBeUndefined();
    p.assetIndex.asset.uri = "file:///app/video-studio/outputs/p/job/frame.png"; expect(projectHistoryThumbnail(p)).toBe(p.assetIndex.asset.uri);
  });
});

it('opens a legacy storyboard with its stills upstream and preserves the linked assets and model',async()=>{
  const {promptStoryboard,applyProjectPatch,createVideoStudioCapabilityRegistry,readTimedShot,sceneBoardInput,resolveCanvasAgentInputs}=await import('@jarvis/runtime/videoStudio/browser');
  const base=project('legacy');
  let i=0;
  const proposal=promptStoryboard(base,'Three.js 短片\n0–1秒 海浪\n1–2秒 灯塔',prefix=>prefix+(++i))!;
  if(proposal.duplicate)throw Error('unexpected');
  const p=applyProjectPatch(base,proposal.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{now:NOW,revisionId:'r1'}).project;
  const frames=p.graph.nodes.filter(n=>n.capabilityId==='image.generate');
  const board=p.graph.nodes.find(n=>n.id===proposal.boardId)!;
  const model=p.graph.nodes.find(n=>n.capabilityId==='model.generate')!;
  const source=p.graph.nodes.find(n=>n.capabilityId==='script.write')!;
  source.capabilityId='brief.input';delete board.params.shotScriptId;
  p.graph.nodes=p.graph.nodes.filter(n=>!['storyboard.text','storyboard.shot'].includes(n.capabilityId));
  p.graph.edges=p.graph.edges.filter(e=>e.targetNodeId===model.id);
  p.graph.edges.push({id:'brief',sourceNodeId:source.id,sourcePortId:'brief',targetNodeId:board.id,targetPortId:'brief'});
  model.position.x=board.position.x+1340;
  for(const n of frames){
    const seq=readTimedShot(n)!.sequence;
    p.graph.edges.push({id:'legacy_'+seq,sourceNodeId:board.id,sourcePortId:'storyboard',targetNodeId:n.id,targetPortId:'prompt'});
    n.position={x:board.position.x+850,y:board.position.y+440*(seq-1)};
    n.providerBinding={connectionId:'conn',modelId:'still',operationId:'image.generate'};
    n.status='succeeded';n.outputAssetIds=['pic'+seq];
    p.assetIndex['pic'+seq]={id:'pic'+seq,createdAt:NOW,kind:'image',name:'pic',uri:'https://example.com/'+seq+'.png',provenance:{source:'generated',nodeId:n.id,parentAssetIds:[]}};
  }
  const updated=prepareHistoryProject(p,NOW);
  const sheet=updated.graph.nodes.find(n=>n.id===board.id)!;
  expect(updated.graph.nodes.filter(n=>n.capabilityId==='storyboard.shot')).toHaveLength(2);
  expect(updated.graph.nodes.filter(n=>n.capabilityId==='storyboard.text')).toHaveLength(2);
  for(const n of frames){
    expect(updated.graph.nodes.find(item=>item.id===n.id)!.position.x+400).toBeLessThan(sheet.position.x);
    expect(updated.graph.edges).toContainEqual(expect.objectContaining({sourceNodeId:n.id,sourcePortId:'image',targetPortId:'image'}));
    expect(updated.graph.nodes.find(item=>item.id===n.id)?.providerBinding).toEqual(n.providerBinding);
  }
  expect(sheet.position.x+740).toBeLessThan(model.position.x);
  expect(sceneBoardInput(updated,model.id)?.frames.map(f=>f.asset.id)).toEqual(['pic1','pic2']);
  expect(resolveCanvasAgentInputs(updated,sheet.id).shots).toHaveLength(2);
  expect(prepareHistoryProject(updated,NOW).graph).toEqual(updated.graph);
  frames[0].status='paused';
  expect(prepareHistoryProject(p,NOW).graph.edges).toEqual(p.graph.edges);
});

it("upgrades only generated row prompts, preserving custom wording and the original board",async()=>{
  const {promptStoryboard,applyProjectPatch,createVideoStudioCapabilityRegistry,readTimedShot,resolveCanvasAgentInputs,shotBasis,formatShotTable}=
    await import('@jarvis/runtime/videoStudio/browser');
  const base=project('old_stills');
  let i=0;
  const shared='全局信息不应发给图片模型';
  const rows=['海浪','灯塔'].map(description=>({duration:2,framing:'全景',motion:'推进',analysis:'铺垫',source:'',description}));
  const request=formatShotTable({shared,rows});
  const proposal=promptStoryboard(base,request,prefix=>prefix+(++i))!;
  if(proposal.duplicate)throw Error();
  const p=applyProjectPatch(base,proposal.proposal,createVideoStudioCapabilityRegistry().asValidationMap(),{now:NOW,revisionId:'r1'}).project;
  const frames=p.graph.nodes.filter(n=>n.capabilityId==='image.generate');
  frames.forEach((n,index)=>{
    const prior=[shared,'全景',rows[index].description].join('\n');
    n.params.timedShot={...readTimedShot(n)!,basis:shotBasis(prior)};
    n.params.prompt=index===0 ? prior : '保留手动输入的灯塔构图';
  });
  expect(resolveCanvasAgentInputs(p,frames[0].id).prompt).toEqual([{kind:'text',text:'全景\n海浪'}]);
  const loaded=prepareHistoryProject(p,NOW);
  const updated=loaded.graph.nodes.filter(n=>n.capabilityId==='image.generate');
  expect(updated.map(n=>n.params.prompt)).toEqual(['全景\n海浪','保留手动输入的灯塔构图']);
  expect(loaded.graph.edges).toEqual(p.graph.edges);
  expect(loaded.graph.nodes.find(n=>n.id===proposal.boardId)?.params.prompt).toBe(request);
  expect(frames[0].params.prompt).toContain(shared);
  expect(prepareHistoryProject(loaded,NOW)).toEqual(loaded);
});
