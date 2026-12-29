import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { VideoStudio } from "../videoStudio/VideoStudio";
import { EDITOR_LAYOUT_KEY } from "../videoStudio/editorLayout";
import { PROJECT_STORAGE_KEY } from "../videoStudio/projects/projectHistory";
import { exportTimelineMp4 } from "../videoStudio/editing/exportTimelineMp4";
import { downloadStudioBlob } from "../videoStudio/studioMediaFiles";
import { captureMediaEvidence } from '../videoStudio/mediaEvidence';
vi.mock('../videoStudio/mediaEvidence', () => ({ captureMediaEvidence: vi.fn() }));
vi.mock("@xyflow/react", () => ({ Background: () => null, BackgroundVariant: { Dots: "dots" }, Handle: () => null, MarkerType: { ArrowClosed: "arrowclosed" }, MiniMap: () => null, Position: { Left: "left", Right: "right" }, ReactFlow: ({ children, nodes, onNodeClick }: any) => <div data-testid="preserved-flow">{nodes.map((n: any) => <button type="button" key={n.id} onClick={e => onNodeClick(e, n)}>{n.data.node.title}节点</button>)}{children}</div> }));
vi.mock("../videoStudio/editing/exportTimelineMp4", async importActual => ({ ...await importActual<typeof import("../videoStudio/editing/exportTimelineMp4")>(), exportTimelineMp4: vi.fn() }));
vi.mock("../videoStudio/studioMediaFiles", async importActual => ({ ...await importActual<typeof import("../videoStudio/studioMediaFiles")>(), downloadStudioBlob: vi.fn() }));
vi.mock("../videoStudio/localAssetStore", async importActual => ({ ...await importActual<typeof import("../videoStudio/localAssetStore")>(), saveLocalAssetFiles: vi.fn().mockResolvedValue(undefined) }));
beforeEach(() => { localStorage.clear(); window.history.replaceState(null, "", "#canvas"); vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
function seed(withClips = true): VideoProject {
  const p = createEmptyVideoProject({ id: "editing-project", title: "Coast", prompt: "Keep", initialRevisionId: "revision", createdAt: "2026-09-17T00:00:00Z" });
  p.graph.nodes = ["one", "two"].map((id, i) => ({ id, title: `视频${i + 1}`, capabilityId: "video.generate", capabilityVersion: "1", position: { x: i * 450, y: 50 }, inputs: {}, params: { prompt: "Keep" }, approval: "approved", status: "succeeded", outputAssetIds: [id] }));
  for (const [id, name] of [["one", "片头"], ["two", "海岸"]]) p.assetIndex[id] = { id, name, kind: "video", uri: `https://media.example/${id}.mp4`, durationSeconds: 3, createdAt: p.createdAt, provenance: { source: "generated", parentAssetIds: [] } };
  if (withClips) { p.timeline.tracks = [{ id: "picture", title: "画面", kind: "video", exclusive: true }]; p.timeline.clips = [{ id: "clip", trackId: "picture", assetId: "one", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 3 }]; }
  localStorage.setItem(PROJECT_STORAGE_KEY, JSON.stringify(p)); return p;
}
const stored = () => JSON.parse(localStorage.getItem(PROJECT_STORAGE_KEY)!) as VideoProject;
function open() { fireEvent.click(screen.getByRole("button", { name: "打开剪辑节点" })); return screen.getByRole("dialog", { name: "节点剪辑工作台" }); }

describe("single editing node workspace", () => {
  it("opens from one reusable canvas node, keeps existing clips, and returns to the canvas on close", async () => {
    const original = seed(); const askAi = vi.fn(); render(<VideoStudio askAi={askAi} />);
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
    const dialog = open(); expect(dialog.parentElement).toBe(document.body);
    expect(within(dialog).getByLabelText("成片预览画面").parentElement).toHaveClass("is-docked");
    await waitFor(() => expect(stored().graph.nodes.filter(n => n.capabilityId === "timeline.compose")).toHaveLength(1));
    expect(stored().timeline).toEqual(original.timeline);
    expect(stored().graph.edges.map(e => e.sourceNodeId)).toEqual(["one", "two"]);
    fireEvent.click(screen.getByRole("button", { name: "关闭剪辑页面" }));
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "最终剪辑节点" }));
    expect(screen.getByRole("dialog", { name: "节点剪辑工作台" })).toBeInTheDocument();
    expect(stored().graph.nodes.filter(n => n.capabilityId === "timeline.compose")).toHaveLength(1); expect(askAi).not.toHaveBeenCalled();
  });
  it("moves keyboard focus through connected assets without inserting or changing the preview", () => {
    seed(false); render(<VideoStudio askAi={vi.fn()} />); open();
    const first = screen.getByRole("button", { name: "预览素材：片头" });
    const second = screen.getByRole("button", { name: "预览素材：海岸" });
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(second).toHaveFocus();
    expect(screen.getByRole("tab", { name: "成片" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(second);
    fireEvent.keyDown(second, { key: "Home" });
    expect(first).toHaveFocus();
    expect(second).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("源视频：海岸")).toBeVisible();
    expect(screen.getByRole("region", { name: "时间线轨道" })).toHaveAttribute("tabindex", "0");
    expect(stored().timeline.clips).toEqual([]);
  });
  it("appends connected videos in one undoable batch without duplicates", async () => {
    seed(false); render(<VideoStudio askAi={vi.fn()} />); open();
    fireEvent.click(screen.getByRole("button", { name: "一键编排 2 个素材" }));
    await waitFor(() => expect(stored().timeline.clips.map(c => c.assetId)).toEqual(["one", "two"]));
    expect(stored().timeline.clips.map(c => c.startSeconds)).toEqual([0, 3]);
    expect(screen.getByRole("button", { name: "一键编排" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    await waitFor(() => expect(stored().timeline.clips).toEqual([]));
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    await waitFor(() => expect(stored().timeline.clips).toHaveLength(2));
  });
  it("edits clips in the modal inspector and retains changes after reopening", async () => {
    seed(); render(<VideoStudio askAi={vi.fn()} />); open();
    fireEvent.click(within(screen.getByLabelText("Studio timeline workspace")).getByRole("button", { name: "片头" }));
    const editor = screen.getByRole("form", { name: "片段编辑" });
    expect(screen.getByLabelText("剪辑片段参数")).toContainElement(editor);
    fireEvent.change(screen.getByRole("spinbutton", { name: "素材出点" }), { target: { value: "2" } });
    fireEvent.submit(editor); await waitFor(() => expect(stored().timeline.clips[0].sourceOutSeconds).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "关闭剪辑页面" })); open();
    expect(stored().timeline.clips[0].sourceOutSeconds).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    await waitFor(() => expect(stored().timeline.clips[0].sourceOutSeconds).toBe(3));
  });
  it("keeps canvas startup after database hydration, including legacy editing preferences", async () => {
    const project = seed(); localStorage.clear(); localStorage.setItem(EDITOR_LAYOUT_KEY, '{"mode":"editing"}');
    const record = { project, version: 1, savedAt: project.updatedAt };
    const bridge = { listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), loadProjectLibrary: vi.fn().mockResolvedValue({ projects: [record], activeProjectId: project.id, warnings: [] }), saveStoredProject: vi.fn().mockResolvedValue(record), getStoredProject: vi.fn().mockResolvedValue(record), removeStoredProject: vi.fn() } as unknown as VideoStudioBridge;
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await screen.findByText("Coast");
    expect(screen.queryByRole("dialog", { name: "节点剪辑工作台" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Studio canvas workspace")).toBeVisible();
  });
  it("isolates Escape and deletion keys and stores the timeline height as a view preference", async () => {
    seed(); const confirm = vi.spyOn(window, "confirm"); render(<VideoStudio askAi={vi.fn()} />); open();
    fireEvent.keyDown(screen.getByRole("dialog", { name: "节点剪辑工作台" }), { key: "Backspace" }); expect(confirm).not.toHaveBeenCalled();
    const revision = stored().headRevision;
    fireEvent.keyDown(screen.getByRole("separator", { name: "调整时间线高度" }), { key: "ArrowUp" });
    expect(JSON.parse(localStorage.getItem(EDITOR_LAYOUT_KEY)!)).toMatchObject({ timelineHeight: 270 });
    expect(stored().headRevision).toBe(revision);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "节点剪辑工作台" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "节点剪辑工作台" })).not.toBeInTheDocument(); expect(confirm).not.toHaveBeenCalled();
  });
  it('records final video evidence before attaching its identity to the original export asset', async () => {
    seed(); vi.mocked(exportTimelineMp4).mockResolvedValueOnce(new Blob(['test-mp4'], { type: 'video/mp4' }));
    vi.mocked(captureMediaEvidence).mockResolvedValue({ media: { kind: 'final_video', sha256: 'a'.repeat(64), bytes: 8, width: 1280, height: 720, durationSeconds: 3 }, frames: [{ seconds: .5, mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,/9j/' }] });
    Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:export'), configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    const recordMediaEvidence = vi.fn().mockResolvedValue({ evidenceId: 'saved-evidence' });
    const api = { listProviders: vi.fn().mockResolvedValue([]), listModels: vi.fn().mockResolvedValue([]), recordMediaEvidence, listSceneReviewEvidence: vi.fn().mockResolvedValue([]) } as unknown as VideoStudioBridge;
    render(<VideoStudio askAi={vi.fn()} providerBridge={api}/>); open();
    fireEvent.click(screen.getByRole('button', { name: '导出成片 MP4' }));
    await waitFor(() => expect(recordMediaEvidence).toHaveBeenCalledOnce());
    await waitFor(() => expect(stored().graph.nodes.find(n => n.capabilityId === 'timeline.compose')?.status).toBe('succeeded'));
    const p = stored(), edit = p.graph.nodes.find(n => n.capabilityId === 'timeline.compose')!;
    expect(p.assetIndex[edit.outputAssetIds[0]].provenance.params).toMatchObject({ evidenceId: 'saved-evidence', outputSha256: 'a'.repeat(64) });
    expect(recordMediaEvidence.mock.calls[0][0]).toMatchObject({ nodeId: edit.id, media: { kind: 'final_video' } });
  });
  it("saves a validated export to the editing node's video output and retains original assets", async () => {
    seed(); vi.mocked(exportTimelineMp4).mockResolvedValueOnce(new Blob(["test-mp4"], { type: "video/mp4" }));
    Object.defineProperty(URL, "createObjectURL", { value: vi.fn(() => "blob:export"), configurable: true });
    Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
    render(<VideoStudio askAi={vi.fn()} />); open();
    fireEvent.click(screen.getByRole("button", { name: "导出成片 MP4" }));
    await waitFor(() => expect(stored().graph.nodes.find(n => n.capabilityId === "timeline.compose")?.status).toBe("succeeded"));
    const p = stored(), edit = p.graph.nodes.find(n => n.capabilityId === "timeline.compose")!;
    expect(p.assetIndex[edit.outputAssetIds[0]]).toMatchObject({ kind: "video", mimeType: "video/mp4", durationSeconds: 3, provenance: { nodeId: edit.id, parentAssetIds: ["one"] } });
    expect(downloadStudioBlob).toHaveBeenCalled(); expect(p.assetIndex.one).toBeDefined(); expect(p.assetIndex.two).toBeDefined();
  });
});

it('automatically collects mixed outputs into one final node and opens its page by clicking the node', async()=>{
 const project=seed(false),base=project.graph.nodes[0];
 project.graph.nodes.push({...base,id:'script',title:'台词',capabilityId:'script.write',status:'draft',outputAssetIds:[],params:{prompt:'你好'}},
 {...base,id:'picture',title:'海报',capabilityId:'image.generate',params:{prompt:'海岸'},outputAssetIds:['picture']},
 {...base,id:'voice',title:'旁白',capabilityId:'audio.tts',outputAssetIds:['voice']},
 {...base,id:'music',title:'配乐',capabilityId:'audio.music',outputAssetIds:['music']});
 for(const id of ['picture','voice','music'])project.assetIndex[id]={...project.assetIndex.one,id,name:id,kind:id==='picture'?'image':'audio',durationSeconds:2};
 project.assetIndex.picture.uri = 'file:///tmp/.jarvis-video-studio-preview/outputs/project/shot/frame.webp';
 project.graph.edges.push({id:'tts',sourceNodeId:'script',sourcePortId:'script',targetNodeId:'voice',targetPortId:'text'},{id:'bgm',sourceNodeId:'script',sourcePortId:'script',targetNodeId:'music',targetPortId:'prompt'});
 localStorage.setItem(PROJECT_STORAGE_KEY,JSON.stringify(project));const askAi=vi.fn();render(<VideoStudio askAi={askAi}/>);
 await waitFor(()=>expect(stored().graph.nodes.filter(node=>node.capabilityId==='timeline.compose')).toHaveLength(1));
 const final=stored().graph.nodes.find(node=>node.capabilityId==='timeline.compose')!;
 expect(stored().graph.edges.filter(edge=>edge.targetNodeId===final.id).map(edge=>edge.sourceNodeId)).toEqual(['one','two','picture','voice','music']);
 fireEvent.click(screen.getByRole('button',{name:'最终剪辑节点'}));expect(screen.getByRole('dialog',{name:'节点剪辑工作台'})).toBeVisible();
 const inputs = screen.getByLabelText('剪辑输入素材');
 const thumbnail = within(inputs).getByRole('button', { name: '预览素材：picture' }).querySelector('img')!;
 expect(inputs.querySelectorAll('img')).toHaveLength(1);
 expect(thumbnail).toHaveAttribute('src', '/api/jarvis/studio-image/project/shot/frame.webp');
 fireEvent.error(thumbnail);
 expect(thumbnail).not.toBeVisible();
 fireEvent.click(screen.getByRole('button',{name:'一键编排 5 个素材'}));await waitFor(()=>expect(stored().timeline.clips).toHaveLength(5));
 const arranged=stored();expect(arranged.timeline.tracks.map(track=>track.kind)).toEqual(['video','voice','music']);
 expect(arranged.timeline.clips.filter(clip=>clip.trackId===arranged.timeline.tracks[0].id).map(clip=>clip.startSeconds)).toEqual([0,3,6]);
 fireEvent.click(screen.getByRole('button',{name:'关闭剪辑页面'}));fireEvent.click(screen.getByRole('button',{name:'最终剪辑节点'}));
 expect(screen.getByRole('button',{name:'一键编排'})).toBeDisabled();expect(stored().timeline.clips).toHaveLength(5);expect(askAi).not.toHaveBeenCalled();
});
