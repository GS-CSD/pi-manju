import { describe, expect, it, vi } from "vitest";
import { applyProjectPatch, createEmptyVideoProject, createVideoStudioCapabilityRegistry, planCanvasWorkflow, type StudioNode, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { appendEditingInputs, attachEditingExport, connectVideosToEditing, editingInputs, editTimelineNode, pendingEditingAssets } from "../videoStudio/editing/editingNode";
const registry = createVideoStudioCapabilityRegistry().asValidationMap();
function fixture() {
  const p = createEmptyVideoProject({ id: "p", title: "Edit", prompt: "Film", initialRevisionId: "r1", createdAt: "2026-11-12T00:00:00Z" });
  const node = (id: string, capabilityId: string, outputs: string[] = []): StudioNode => ({ id, title: id, capabilityId, capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, status: outputs.length ? "succeeded" : "draft", approval: "required", outputAssetIds: outputs });
  p.graph.nodes = [node("one", "video.generate", ["a"]), node("two", "video.generate", ["b"]), node("waiting", "video.generate"), node("edit", "timeline.compose")];
  for (const [id, duration] of [["a", 2], ["b", 3]] as const) p.assetIndex[id] = { id, name: id, kind: "video", uri: `https://media.example/${id}.mp4`, durationSeconds: duration, createdAt: p.createdAt, provenance: { source: "generated", parentAssetIds: [] } };
  return p;
}
function connect(p: VideoProject) { return applyProjectPatch(p, { baseRevision: p.headRevision, operations: connectVideosToEditing(p, "edit") }, registry, { revisionId: "connected", now: p.updatedAt }).project; }

describe("editing node media boundary", () => {
  it("connects all video sources once, including pending ones; completed inputs remain independently available", () => {
    const p = connect(fixture());
    expect(p.graph.edges.map(edge => edge.sourceNodeId)).toEqual(["one", "two", "waiting"]);
    expect(connectVideosToEditing(p, "edit")).toEqual([]);
    expect(editingInputs(p, "edit").map(input => input.assets.length)).toEqual([1, 1, 0]);
    expect(pendingEditingAssets(p, "edit").map(a => a.id)).toEqual(["a", "b"]);
  });
  it("appends in connection order as one patch, preserving existing clips and deduplicating repeated requests", async () => {
    const p = connect(fixture());
    const operations = await appendEditingInputs(p, "edit", ["a", "a", "b"], new AbortController().signal);
    expect(p.timeline.clips).toEqual([]);
    const next = editTimelineNode(p, "edit", operations, p.headRevision, "edited");
    expect(next.timeline.clips.map(c => [c.assetId, c.startSeconds, c.sourceOutSeconds])).toEqual([["a", 0, 2], ["b", 2, 3]]);
    expect(next.timeline.tracks).toHaveLength(1);
    expect(pendingEditingAssets(next, "edit")).toEqual([]);
    await expect(appendEditingInputs(next, "edit", ["a"], new AbortController().signal)).rejects.toThrow(/变化/);
  });
  it("rejects unreadable duration without returning partial clips or changing the project", async () => {
    const p = connect(fixture()); delete p.assetIndex.b.durationSeconds;
    const before = JSON.stringify(p), read = vi.fn().mockRejectedValue(new Error("媒体读取失败"));
    await expect(appendEditingInputs(p, "edit", ["a", "b"], new AbortController().signal, read)).rejects.toThrow(/读取失败/);
    expect(JSON.stringify(p)).toBe(before);
  });
  it("rejects cancelled imports and stale timeline revisions", async () => {
    const p = connect(fixture()), controller = new AbortController(); controller.abort();
    await expect(appendEditingInputs(p, "edit", ["a"], controller.signal)).rejects.toThrow();
    expect(() => editTimelineNode(p, "edit", [], "old", "next")).toThrow(/revision/);
    expect(p.timeline.clips).toEqual([]);
  });
  it("keeps exports as video outputs and invalidates every shared editing view when the timeline changes", () => {
    const p = fixture(); p.graph.nodes.push({ ...p.graph.nodes[3], id: "old_edit", status: "succeeded", outputAssetIds: ["old_output"] });
    p.assetIndex.old_output = { ...p.assetIndex.a, id: "old_output" };
    const exported = { ...p.assetIndex.a, id: "movie", provenance: { source: "generated" as const, nodeId: "edit", parentAssetIds: ["a", "b"] } };
    const saved = attachEditingExport(p, "edit", exported, "exported");
    expect(saved.graph.nodes.find(n => n.id === "edit")).toMatchObject({ status: "succeeded", outputAssetIds: ["movie"] });
    const edited = editTimelineNode(saved, "edit", [], saved.headRevision, "changed");
    expect(edited.graph.nodes.filter(n => n.capabilityId === "timeline.compose").map(n => n.status)).toEqual(["stale", "stale"]);
    expect(edited.assetIndex.movie).toEqual(exported);
    saved.graph.nodes[0].status = "running";
    expect(() => editTimelineNode(saved, "edit", [], saved.headRevision, "blocked")).toThrow(/任务/);
  });
  it("lets upstream generation run without treating local editing as a paid model task", () => {
    const p = connect(fixture()); p.graph.nodes = p.graph.nodes.filter(n => n.id !== "waiting"); p.graph.edges = p.graph.edges.filter(e => e.sourceNodeId !== "waiting");
    p.graph.nodes[0].status = "draft"; p.graph.nodes[0].outputAssetIds = [];
    p.graph.nodes[0].providerBinding = { connectionId: "provider", modelId: "model", operationId: "video.generate" };
    const plan = planCanvasWorkflow(p);
    expect(plan.executeNodeIds).toEqual(["one"]); expect(plan.blockers).toEqual([]);
  });
});

import {planEditing} from "../../canvas/editing/planEditing";
import {prepareEditingReview} from "../videoStudio/editing/prepareEditingReview";

describe('Agent editing handoff',()=>{
  it('uses the supplied node order, skips drafts and does not re-append the cut at export',async()=>{
    const project=fixture();
    const signal=new AbortController().signal;
    const plan=planEditing(project,{nodeIdsJson:'["two","one"]',fps:'24'},false);
    expect(plan.editing.assetIds).toEqual(['b','a']);
    expect(plan.connectedCount).toBe(2);
    expect(project.graph.edges).toHaveLength(0);
    const check=await prepareEditingReview(project,plan.editing,signal,async uri=>uri.endsWith('b.mp4')?3:2);
    const next=editTimelineNode(project,'edit',check.proposal.operations,project.headRevision,'reviewed');
    expect(next.timeline.clips.map(c=>[c.assetId,c.startSeconds,c.sourceOutSeconds])).toEqual([['b',0,3],['a',3,2]]);
    expect(next.timeline.fps).toBe(24);
    expect(next.renderSettings.fps).toBe(24);
    expect(project.timeline.clips).toHaveLength(0);
    const again=await prepareEditingReview(next,planEditing(next,{},true).editing,signal);
    expect(again.editing.exportMp4).toBe(true);
    expect(again.proposal.operations).toEqual([]);
    await expect(prepareEditingReview(next,plan.editing,signal)).rejects.toThrow('过期');
  });
  it('rejects duplicate, unfinished, foreign and self references before changing anything',()=>{
    const p=fixture();
    for(const nodeIdsJson of ['["one","one"]','["waiting"]','["unknown"]','["edit"]','[]'])
      expect(()=>planEditing(p,{nodeIdsJson},true)).toThrow();
    expect(planEditing(p,{},true).editing.assetIds).toEqual(['a','b']);
  });
});
