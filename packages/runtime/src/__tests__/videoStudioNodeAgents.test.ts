import { describe, expect, it } from "vitest";
import { createCanvasConnectionCheck, buildCanvasAgentGraph, canConnectCanvasAgents, createEmptyVideoProject, resolveCanvasAgentInputs, type StudioNode } from "../videoStudio/browser";

function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "Test", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
  const node = (id: string, capabilityId: string, prompt = ""): StudioNode => ({ id, capabilityId, capabilityVersion: "1", title: id, position: { x: 0, y: 0 }, inputs: {}, params: { prompt }, status: "draft", approval: "required", outputAssetIds: [] });
  project.graph.nodes = [node("character", "character.design", "银发飞行员"), node("scene", "scene.design", "月面基地"), node("image", "image.generate", "电影感构图"), node("video", "video.generate")];
  project.graph.edges = [
    { id: "c-i", sourceNodeId: "character", sourcePortId: "card", targetNodeId: "image", targetPortId: "characterCards" },
    { id: "s-i", sourceNodeId: "scene", sourcePortId: "card", targetNodeId: "image", targetPortId: "sceneCards" }
  ];
  return project;
}
describe("canvas node Agent graph", () => {
  function withFrames() {
    const p = fixture(), image = p.graph.nodes.find(node => node.id === 'image')!, video = p.graph.nodes.find(node => node.id === 'video')!;
    for (const id of ['first', 'second', 'local']) p.assetIndex[id] = { id, name: id, kind: 'image', uri: `https://cdn.example/${id}.png`, createdAt: p.createdAt, provenance: { source: id === 'local' ? 'upload' : 'generated', parentAssetIds: [] } };
    image.status = 'succeeded'; image.outputAssetIds = ['first', 'second'];
    p.graph.edges.push({ id: 'i-v', sourceNodeId: 'image', sourcePortId: 'image', targetNodeId: 'video', targetPortId: 'image' });
    return { p, image, video };
  }
  it('projects exactly one selected image to the provider and node executor without mutating workflow links', () => {
    const { p, video } = withFrames(); video.params = { image_mode: 'first_frame', firstFrameAssetId: 'second', firstFrameSourceNodeId: 'image' };
    const before = JSON.stringify(p), resolved = resolveCanvasAgentInputs(p, 'video'), graph = buildCanvasAgentGraph(p, 'video');
    expect(resolved.image).toEqual([expect.objectContaining({ id: 'second', kind: 'image' })]);
    expect(graph.nodes.find(node => node.id === 'video')!.inputs).toEqual(resolved);
    expect(graph.edges.some(edge => edge.id === 'i-v')).toBe(false); expect(JSON.stringify(p)).toBe(before);
  });
  it('uses a local replacement or an explicit empty selection instead of appending connected images', () => {
    const { p, video } = withFrames(); video.params = { image_mode: 'first_frame', firstFrameAssetId: 'local' };
    expect(resolveCanvasAgentInputs(p, 'video').image).toEqual([expect.objectContaining({ id: 'local' })]);
    video.params.firstFrameAssetId = ''; expect(resolveCanvasAgentInputs(p, 'video').image).toEqual([]); expect(p.graph.edges).toHaveLength(3);
  });
  it('blocks removed or changed upstream results before a request can be built', () => {
    const { p, video, image } = withFrames(); video.params = { image_mode: 'first_frame', firstFrameAssetId: 'second', firstFrameSourceNodeId: 'image' };
    image.outputAssetIds = ['first']; expect(() => resolveCanvasAgentInputs(p, 'video')).toThrow('上游图片已变化');
    image.outputAssetIds.push('second'); image.status = 'stale'; expect(() => resolveCanvasAgentInputs(p, 'video')).toThrow('尚未就绪');
    delete p.assetIndex.second; expect(() => resolveCanvasAgentInputs(p, 'video')).toThrow('已不存在');
    video.params.firstFrameAssetId = 42; expect(() => resolveCanvasAgentInputs(p, 'video')).toThrow('无效的首帧');
  });
  it('keeps the legacy multi-image reference behavior until the user explicitly chooses a first frame', () => {
    const { p, video } = withFrames(); expect(resolveCanvasAgentInputs(p, 'video').image).toHaveLength(2);
    video.params = { image_mode: 'reference_image', firstFrameAssetId: 'second' }; expect(resolveCanvasAgentInputs(p, 'video').image).toHaveLength(2);
  });
  it("maps every node to its own Agent and routes text by target port", () => {
    const project = fixture();
    expect(buildCanvasAgentGraph(project, "image").nodes.map(agent => agent.id)).toEqual(["character", "scene", "image", "video"]);
    expect(resolveCanvasAgentInputs(project, "image")).toEqual({ characterCards: [{ kind: "text", text: "银发飞行员" }], sceneCards: [{ kind: "text", text: "月面基地" }] });
    expect(project.graph.nodes[2].inputs).toEqual({});
  });
  it("blocks missing/stale outputs and never reuses stale generated media", () => {
    const project = fixture();
    project.graph.edges.push({ id: "i-v", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" });
    expect(() => resolveCanvasAgentInputs(project, "video")).toThrow("尚未就绪");
    project.graph.nodes[0].status = "stale";
    expect(() => resolveCanvasAgentInputs(project, "image")).toThrow("尚未就绪");
  });
  it("rejects duplicate, incompatible and cyclic channels", () => {
    const project = fixture();
    expect(canConnectCanvasAgents(project, { ...project.graph.edges[0], id: "duplicate" })).toBe(false);
    expect(canConnectCanvasAgents(project, { id: "invalid", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "character", targetPortId: "brief" })).toBe(false);
    expect(canConnectCanvasAgents(project, { id: "self", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "image", targetPortId: "reference" })).toBe(false);
    expect(canConnectCanvasAgents(project, { id: "valid", sourceNodeId: "image", sourcePortId: "image", targetNodeId: "video", targetPortId: "image" })).toBe(true);
  });
});

it('matches full validation for both drag directions, duplicate bindings and cycles without consuming ports', () => {
  const p = fixture();
  const image = p.graph.nodes.find(n => n.id === 'image')!;
  for (const id of ['a','b','c','d']) p.graph.nodes.push({...image,id});
  const edge = (source:string,target:string) => ({
    id:source+'-'+target,sourceNodeId:source,sourcePortId:'image',targetNodeId:target,targetPortId:'reference'
  });
  p.graph.edges.push(edge('a','b'),edge('b','c'));
  const check = createCanvasConnectionCheck(p);
  expect(check(edge('c','a'))).toBe(false);
  expect(check(edge('a','d'))).toBe(true);
  const ids=['a','b','c','d','missing'];
  const candidates=ids.flatMap(a=>ids.map(b=>edge(a,b)));
  candidates.push({...edge('a','d'),id:'a-b'}, {...edge('a','b'),id:'duplicate'}, {...edge('a','d'),targetPortId:'prompt'});
  for (const candidate of [...candidates,...candidates.reverse().sort((a,b)=>a.targetNodeId.localeCompare(b.targetNodeId))]) {
    expect(check(candidate),candidate.id).toBe(canConnectCanvasAgents(p,candidate));
  }
  const invalid = {...p,graph:{...p.graph,edges:[...p.graph.edges,edge('c','a')]}};
  expect(createCanvasConnectionCheck(invalid)(edge('a','d'))).toBe(false);
});
