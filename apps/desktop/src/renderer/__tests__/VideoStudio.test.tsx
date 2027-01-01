import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type StudioNode, createEmptyVideoProject, formatShotTable, planCanvasWorkflow, type StartCanvasWorkflowInput, type CanvasWorkflowRun } from "@jarvis/runtime/videoStudio/browser";
import type { DiscoveredModel } from "@jarvis/runtime/videoStudio/providerHub";
import type { VideoStudioJob } from "@jarvis/runtime/videoStudio/jobs";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { VideoStudio } from "../videoStudio/VideoStudio";
import * as localAssets from "../videoStudio/localAssetStore";

vi.mock("@xyflow/react", () => ({
  Background: () => null,
  BackgroundVariant: { Dots: "dots" },
  Controls: () => <div aria-label="Canvas controls" />,
  Handle: () => null,
  MarkerType: { ArrowClosed: "arrowclosed" },
  MiniMap: () => <div aria-label="Canvas minimap" />,
  Position: { Left: "left", Right: "right" },
  ReactFlow: ({ nodes, children, onNodeClick, panOnDrag, snapToGrid, selectionOnDrag }: {
    nodes: Array<{ id: string; data: { title: string } }>;
    children?: React.ReactNode;
    onNodeClick?: (event: React.MouseEvent, node: unknown) => void;
    panOnDrag?: boolean | number[];
    snapToGrid?: boolean;
    selectionOnDrag?: boolean;
  }) => (
    <div data-testid="react-flow" data-pan-mode={panOnDrag === true} data-snap={snapToGrid} data-selection={selectionOnDrag}>
      {nodes.map(node => (
        <button data-testid="studio-flow-node" key={node.id} onClick={event => onNodeClick?.(event, node)} type="button">
          {node.data.title}
        </button>
      ))}
      {children}
    </div>
  )
}));

const noCharacters={configured:true,text:JSON.stringify({analysis:'纯场景',characters:[]})};
function directorReply(source:string, duration=5) {
  return {configured:true,text:JSON.stringify({analysis:"用连续的揭示镜头建立悬念",shared:"夜色",
    shots:[{duration,framing:"远景",description:"灯塔穿过薄雾",motion:"低空推向塔顶",analysis:"由暗到明",source}]})};
}

function patchResponse(): string {
  return JSON.stringify({
    baseRevision: "revision_initial",
    summary: "根据产品广告需求创建一套动态画布",
    operations: [{
      type: "setBrief",
      sourceRequest: "为新款耳机生成 15 秒产品广告画布",
      brief: {
        prompt: "为新款耳机生成 15 秒产品广告画布",
        objective: "制作新款耳机产品广告",
        audience: "消费电子用户",
        durationSeconds: 15,
        aspectRatio: "9:16",
        style: "科技感",
        constraints: ["保持产品外观一致"],
        acceptanceCriteria: ["15 秒成片", "产品形象一致"],
        characterCards: [{
          id: "hero",
          label: "银翼主角",
          description: "佩戴新款耳机的年轻创作者",
          visualAnchors: ["银色短发", "深色机能夹克"]
        }],
        sceneCards: [{
          id: "neon-studio",
          label: "霓虹影棚",
          description: "蓝紫色未来感产品摄影棚",
          visualAnchors: ["蓝紫轮廓光", "镜面地台"]
        }]
      }
    }, {
      type: "addNode",
      node: {
        id: "brief_product",
        capabilityId: "brief.input",
        capabilityVersion: "1",
        title: "产品广告需求",
        position: { x: 160, y: 120 },
        inputs: {},
        params: { prompt: "为新款耳机制作 15 秒广告" },
        approval: "required",
        status: "draft",
        outputAssetIds: []
      }
    }],
    affectedNodeIds: ["brief_product"],
    missingInputs: []
  });
}

function providerBridge(capabilityConfirmed = true): VideoStudioBridge {
  const model: DiscoveredModel = {
    connectionId: "relay",
    remoteId: "gpt-image-2",
    displayName: "GPT Image 2",
    rawMetadata: { id: "gpt-image-2" },
    capabilities: [{
      id: "image.generate",
      verified: capabilityConfirmed,
      status: capabilityConfirmed ? "confirmed" : "suggested",
      source: "manifest",
      operationId: "image.generate"
    }],
    discoveredAt: "2026-07-10T00:00:00.000Z"
  };
  return {
    listProviders: vi.fn().mockResolvedValue([{
      schemaVersion: "jarvis.provider-profile.v2",
      id: "relay",
      name: "视频中转",
      baseUrl: "https://relay.example/v1",
      credentials: [{
        alias: "primary",
        enabled: true,
        health: { status: "healthy", failureCount: 0 }
      }],
      manifestId: "openai-compatible",
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote"
    }]),
    saveProvider: vi.fn(),
    addProviderCredential: vi.fn(),
    setProviderCredentialEnabled: vi.fn(),
    deleteProviderCredential: vi.fn(),
    setModelCapabilityStatus: vi.fn().mockResolvedValue({
      ...model,
      capabilities: model.capabilities.map(capability => ({
        ...capability,
        verified: true,
        status: "confirmed",
        source: "manual"
      }))
    }),
    deleteProvider: vi.fn(),
    discoverModels: vi.fn().mockResolvedValue([model]),
    listModels: vi.fn().mockResolvedValue([model]),
    submitNode: vi.fn().mockImplementation(async ({ project, nodeId }) => ({
      id: "job_image_1",
      projectId: project.id,
      nodeId,
      revisionId: project.headRevision,
      connectionId: "relay",
      status: "succeeded",
      outputs: [{
        uri: "file:///C:/jarvis/generated.png",
        mimeType: "image/png",
        checksum: "a".repeat(64)
      }],
      updatedAt: "2026-07-10T00:00:00.000Z"
    })),
    pollJob: vi.fn(),
    resumeNode: vi.fn(),
    cancelJob: vi.fn(),
    getJob: vi.fn()
  };
}

function imagePatchResponse(): string {
  return JSON.stringify({
    baseRevision: "revision_initial",
    summary: "创建图片素材生成节点",
    operations: [{
      type: "setBrief",
      sourceRequest: "生成广告主视觉",
      brief: {
        prompt: "生成广告主视觉",
        objective: "生成广告主视觉素材",
        constraints: [],
        acceptanceCriteria: ["主视觉可用于视频制作"],
        characterCards: [],
        sceneCards: []
      }
    }, {
      type: "addNode",
      node: {
        id: "image_key_visual",
        capabilityId: "image.generate",
        capabilityVersion: "1",
        title: "广告主视觉",
        position: { x: 180, y: 120 },
        inputs: {},
        params: { prompt: "银色耳机，红色影棚背景" },
        approval: "required",
        status: "draft",
        outputAssetIds: []
      }
    }],
    affectedNodeIds: ["image_key_visual"],
    missingInputs: []
  });
}

function modelingPatchResponse(request: string): string {
  const response = JSON.parse(imagePatchResponse());
  response.operations[0].sourceRequest = request;
  response.operations[0].brief.prompt = request;
  response.summary = '保留建模跟拍与最终剪辑';
  const camera = { position: [6, -9, 5], target: [0, 0, 2] };
  const nodes = [
    { id: 'scene_draft', title: '3D 跟拍场景', capabilityId: 'model.generate', params: { modelingPlan: { version: 1, durationSeconds: 4, objects: [{ name: 'Ball', shape: 'sphere', location: [0, 0, 2], bodyType: 'dynamic' }], camera, cameras: [{ id: 'follow', name: '连续跟拍', ...camera, motion: { easing: 'smooth', follow: { objectIndex: 0 }, end: camera } }], activeCameraId: 'follow' } } },
    { id: 'video_draft', title: '跟拍视频', capabilityId: 'video.generate', params: { prompt: '沿用本地场景的连续跟拍' } },
    { id: 'edit_draft', title: '最终剪辑', capabilityId: 'timeline.compose', params: {} }
  ].map(node => ({ ...node, capabilityVersion: '1', position: { x: 0, y: 0 }, inputs: {}, approval: 'required', status: 'draft', outputAssetIds: [] }));
  response.operations.push(...nodes.map(node => ({ type: 'addNode', node })),
    { type: 'connectPorts', edge: { id: 'first_frame_reference', sourceNodeId: 'image_key_visual', sourcePortId: 'image', targetNodeId: 'video_draft', targetPortId: 'image' } },
    { type: 'connectPorts', edge: { id: 'final_video', sourceNodeId: 'video_draft', sourcePortId: 'video', targetNodeId: 'edit_draft', targetPortId: 'media' } });
  response.affectedNodeIds.push(...nodes.map(node => node.id));
  return JSON.stringify(response);
}

describe("AI Video Studio", () => {
  it.each(['text', 'pi'])('keeps local modeling and follow motion without storage through the %s planner', async engine => {
    const request = '生成包含3D建模和连续跟拍的完整工作流';
    const bridge = providerBridge();
    bridge.getMediaStorageStatus = vi.fn().mockResolvedValue({ configured: false });
    bridge.uploadReferenceVideo = vi.fn();
    const reply = { configured: true, text: modelingPatchResponse(request), model: 'test' };
    const askAi = vi.fn().mockResolvedValue(reply);
    if (engine === 'pi') {
      bridge.getPiStudioAgentStatus = vi.fn().mockResolvedValue({ available: true, configured: true, models: [{provider:'test',id:'fixture',name:'Fixture',engine:'pi'}], model:{provider:'test',id:'fixture',name:'Fixture',engine:'pi'}, message: 'ready' });
      bridge.askPiStudioAgent = vi.fn().mockResolvedValue(reply);
    }
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    if (engine === 'pi') await waitFor(()=>expect(screen.getByRole('button',{name:'对话模型'}).textContent).toContain('Fixture'));
    fireEvent.change(screen.getByLabelText('Studio prompt'), { target: { value: request } });
    fireEvent.submit(screen.getByLabelText('Studio planner composer'));
    await screen.findByRole('button', { name: '应用方案' });
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('studio-flow-node')).not.toBeInTheDocument();
    expect(bridge.getMediaStorageStatus).not.toHaveBeenCalled();
    if (engine === 'pi') {
      expect(bridge.askPiStudioAgent).toHaveBeenCalledWith(expect.objectContaining({ request }));
      expect(askAi).not.toHaveBeenCalled();
    } else expect(askAi).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining(request) }));
    fireEvent.click(screen.getByRole('button', { name: '应用方案' }));
    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
      expect(stored.graph.nodes.find((node: { id: string }) => node.id === 'scene_draft').params.modelingPlan.cameras[0].motion.follow).toEqual({ objectIndex: 0 });
      expect(stored.graph.edges).toContainEqual(expect.objectContaining({ id: 'first_frame_reference' }));
      expect(stored.graph.nodes.filter((node: { capabilityId: string }) => node.capabilityId === 'timeline.compose')).toHaveLength(1);
    });
    expect(bridge.submitNode).not.toHaveBeenCalled();expect(bridge.uploadReferenceVideo).not.toHaveBeenCalled();
  });

  it('keeps an already returned modeling proposal without repeating the model request', async () => {
    const request = '生成完整广告工作流';
    const bridge = providerBridge();bridge.getMediaStorageStatus = vi.fn().mockResolvedValue({ configured: false });
    const askAi = vi.fn().mockResolvedValue({ configured: true, text: modelingPatchResponse(request) });
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    fireEvent.change(screen.getByLabelText('Studio prompt'), { target: { value: request } });
    fireEvent.submit(screen.getByLabelText('Studio planner composer'));
    fireEvent.click(await screen.findByRole('button', { name: '应用方案' }));
    await waitFor(() => expect(screen.getAllByTestId('studio-flow-node').some(node => node.textContent === '3D 跟拍场景')).toBe(true));
    expect(askAi).toHaveBeenCalledOnce();expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it("arranges and undoes positions without changing node content or calling models", async () => {
    const project = createEmptyVideoProject({ id: "p_layout", title: "layout", prompt: "layout", initialRevisionId: "r", createdAt: "2026-09-10T00:00:00Z" });
    project.graph.nodes = ["one", "two", "three"].map(id => ({ id, title: id, capabilityId: "image.generate", capabilityVersion: "1", position: { x: 10, y: 10 }, params: { prompt: "keep this" }, inputs: {}, status: "draft", approval: "required", outputAssetIds: [] }));
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const askAi = vi.fn(), bridge = providerBridge(); render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    expect(screen.getByRole("button", { name: "撤销自动整理" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "自动整理节点" }));
    const stored = () => JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!);
    await waitFor(() => expect(stored().graph.nodes[0].position).not.toEqual({ x: 10, y: 10 }));
    expect(stored().graph.nodes.map((node: Record<string, unknown>) => ({ ...node, position: { x: 10, y: 10 } }))).toEqual(project.graph.nodes);
    fireEvent.click(screen.getByRole("button", { name: "自动整理节点" })); expect(screen.getByText("节点已排列整齐，无需调整。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "撤销自动整理" }));
    await waitFor(() => expect(stored().graph.nodes).toEqual(project.graph.nodes));
    expect(askAi).not.toHaveBeenCalled(); expect(bridge.submitNode).not.toHaveBeenCalled();
    expect(stored().graph.edges).toEqual(project.graph.edges); expect(stored().timeline).toEqual(project.timeline);
  });
  it("disables automatic arrangement on an empty canvas", () => {
    render(<VideoStudio askAi={vi.fn()} />); expect(screen.getByRole("button", { name: "自动整理节点" })).toBeDisabled();
  });
  it("persists uploaded files before reporting success without calling models", async () => {
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:new-upload"); static revokeObjectURL = vi.fn(); });
    const save = vi.spyOn(localAssets, "saveLocalAssetFiles").mockResolvedValue();
    const askAi = vi.fn(); render(<VideoStudio askAi={askAi} />);
    const file = new File(["image"], "scene.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("导入素材"), { target: { files: [file] } });
    await screen.findByText(/已保存 1 个素材/);
    expect(save).toHaveBeenCalledWith([expect.objectContaining({ projectId: "project_current", file })]);
    await waitFor(() => {
      const saved = JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!);
      expect(Object.values(saved.assetIndex)).toEqual([expect.objectContaining({ uri: "blob:new-upload", name: "scene.png" })]);
    });
    expect(askAi).not.toHaveBeenCalled();
  });
  it("imports a script from the Pi composer and prepares a grounded planning request", async () => {
    const script = "场次一：雨夜车站\n小林：我们走。\n他拎起行李，回头看了一眼。";
    const askAi = vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(directorReply("他拎起行李"));
    render(<VideoStudio askAi={askAi} />);
    fireEvent.change(screen.getByLabelText("上传剧本"), {
      target: { files: [new File([script], "rain-station.md", { type: "text/markdown" })] }
    });
    await screen.findByText(/已载入 rain-station\.md/);
    expect((screen.getByLabelText("Studio prompt") as HTMLTextAreaElement).value).toContain("刚上传的剧本");
    let saved: any;
    await waitFor(() => {
      saved = JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!);
      expect(saved?.graph?.nodes).toBeDefined();
    });
    expect(Object.values(saved.graph.nodes)).toEqual(expect.arrayContaining([
      expect.objectContaining({ capabilityId: "script.write", params: expect.objectContaining({ prompt: script, importedFileName: "rain-station.md" }) })
    ]));
    fireEvent.click(screen.getByRole("button", { name: "生成画布方案" }));
    await waitFor(() => expect(askAi).toHaveBeenCalledTimes(2));
    expect(askAi.mock.calls[0][0].message).toContain("刚上传的剧本");
    expect(askAi.mock.calls[0][0].message).toContain("他拎起行李");
    await screen.findByRole("button",{name:"应用方案"});
  });
  it("keeps current uploads usable when persistent file storage fails", async () => {
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:temporary"); static revokeObjectURL = vi.fn(); });
    vi.spyOn(localAssets, "saveLocalAssetFiles").mockRejectedValue(new Error("QuotaExceededError"));
    render(<VideoStudio askAi={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("导入素材"), { target: { files: [new File(["x"], "keep.png", { type: "image/png" })] } });
    await screen.findByText(/素材已导入，但本地文件保存失败/);
    expect(screen.getByText("keep.png")).toBeInTheDocument();
    expect(screen.getByLabelText("导入素材")).toBeEnabled();
  });
  it("restores local URLs without changing asset IDs, timeline or revision", async () => {
    vi.stubGlobal("URL", class extends URL { static createObjectURL = vi.fn(() => "blob:restored"); static revokeObjectURL = vi.fn(); });
    vi.spyOn(localAssets, "loadLocalAssetFile").mockResolvedValue(new Blob(["x"]));
    const p = createEmptyVideoProject({ id: "restore", title: "Restore", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "same" });
    p.assetIndex.local = { id: "local", name: "old.png", kind: "image", uri: "blob:old-page", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
    p.timeline.tracks = [{ id: "v", kind: "video", title: "画面", exclusive: true }];
    p.timeline.clips = [{ id: "c", trackId: "v", assetId: "local", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 3 }];
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(p));
    render(<VideoStudio askAi={vi.fn()} />);
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).assetIndex.local.uri).toBe("blob:restored"));
    const saved = JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!);
    expect(saved.headRevision).toBe("same"); expect(saved.timeline).toEqual(p.timeline);
    expect(screen.getByLabelText("导入素材")).toBeEnabled();
  });
  it("persists local timeline edits and undo without calling any model", async () => {
    const project = createEmptyVideoProject({ id: "edit_persist", title: "编辑测试", prompt: "剪辑", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r1" });
    project.assetIndex.image = { id: "image", kind: "image", name: "时间线测试图", uri: "https://example.test/image.png", createdAt: project.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
    project.timeline.tracks = [{ id: "video", kind: "video", title: "画面", exclusive: true }];
    project.timeline.clips = [{ id: "clip", trackId: "video", assetId: "image", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 4 }];
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const askAi = vi.fn(); const bridge = providerBridge();
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    fireEvent.click(screen.getByRole("button", { name: "打开剪辑节点" }));
    fireEvent.click(within(screen.getByLabelText("Studio timeline workspace")).getByRole("button", { name: "时间线测试图" }));
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).timeline.clips[0].startSeconds).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).timeline.clips[0].startSeconds).toBe(0));
    fireEvent.click(screen.getByRole("button", { name: "添加素材到时间线" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "加入时间线" })).getByRole("button", { name: "确认加入" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).timeline.clips).toHaveLength(2));
    expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).timeline.clips[1]).toMatchObject({ assetId: "image", startSeconds: 4, sourceOutSeconds: 3 });
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).timeline.clips).toHaveLength(1));
    expect(askAi).not.toHaveBeenCalled(); expect(bridge.submitNode).not.toHaveBeenCalled();
  });
  it("renders pushed workflow progress without resubmitting and releases the lock at completion", async () => {
    const project = createEmptyVideoProject({ id: "p_push", title: "Push test", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
    project.graph.nodes.push({ id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", position: { x: 0, y: 0 },
      params: {}, inputs: {}, status: "running", approval: "approved", outputAssetIds: [] });
    const run: CanvasWorkflowRun = { id: "run_push", projectId: project.id, baseRevision: "r", sequence: 1, status: "running", project,
      plan: { executeNodeIds: ["image"], reusedNodeIds: [], blockers: [] }, activeNodeId: "image", completedNodeIds: [],
      jobs: { image: { id: "job_image", nodeId: "image", projectId: project.id, status: "running", progress: 0.25 } as VideoStudioJob } };
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    localStorage.setItem("jarvis.videoStudio.workflowRunId", run.id);
    const bridge = providerBridge();
    bridge.getWorkflow = vi.fn().mockResolvedValue(run);
    const unsubscribe = vi.fn();
    let receive!: Parameters<NonNullable<VideoStudioBridge["onWorkflowChanged"]>>[1];
    bridge.onWorkflowChanged = (_id, listener, state) => { receive = listener; state?.("live"); return unsubscribe; };
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    await waitFor(() => expect(screen.getByRole("progressbar", { name: "当前 Agent 进度" })).toHaveAttribute("value", "0.25"));
    expect(screen.getByRole("button", { name: "自动整理节点" })).toBeDisabled();
    expect(screen.getByRole("status", { name: "流程连接状态" })).toHaveTextContent("实时同步");
    const parallel = structuredClone(run); parallel.sequence = 2; parallel.activeNodeIds = ["image", "image2"];
    parallel.project.graph.nodes.push({ ...parallel.project.graph.nodes[0], id: "image2", title: "Image 2" });
    parallel.plan.executeNodeIds.push("image2"); parallel.jobs.image2 = { ...parallel.jobs.image, id: "job_image2", nodeId: "image2", progress: .6 };
    vi.mocked(bridge.getWorkflow).mockResolvedValue(parallel);
    receive({ type: "studio.workflow.changed", runId: run.id, projectId: project.id, sequence: 2 });
    await waitFor(() => expect(screen.getByRole("progressbar", { name: "Agent image2 进度" })).toHaveAttribute("value", "0.6"));
    expect(screen.getByRole("progressbar", { name: "Agent image 进度" })).toHaveAttribute("value", "0.25");
    const done = structuredClone(parallel); done.sequence = 3; done.status = "succeeded"; done.completedNodeIds = ["image", "image2"]; done.activeNodeIds = []; delete done.activeNodeId; done.project.graph.nodes.forEach(node => { node.status = "succeeded"; });
    vi.mocked(bridge.getWorkflow).mockResolvedValue(done);
    receive({ type: "studio.workflow.changed", runId: run.id, projectId: project.id, sequence: 3 });
    await waitFor(() => expect(screen.getByLabelText("Agent 流程状态")).toHaveTextContent("流程完成"));
    expect(screen.getByRole("button", { name: "运行流程" })).toBeDisabled();
    expect(bridge.submitNode).not.toHaveBeenCalled();
    expect(bridge.pollJob).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalled();
  });

  it("confirms only necessary upstream nodes when running to the selection",async()=>{
    const bridge=providerBridge();
    bridge.startWorkflow=vi.fn().mockRejectedValue(new Error("simulated"));
    const p=createEmptyVideoProject({id:'scope',title:'scope',prompt:'test',createdAt:'2026-12-18T00:00:00Z',initialRevisionId:'r'});
    p.graph.nodes=['a','b','unused'].map(id=>({id,title:id,inputs:{},params:{prompt:id},approval:'required',status:'draft',
      position:{x:0,y:0},capabilityId:'image.generate',capabilityVersion:'1',outputAssetIds:[],
      providerBinding:{connectionId:'relay',modelId:'gpt-image-2',operationId:'image.generate'}}));
    p.graph.edges=[{id:'a-b',sourceNodeId:'a',sourcePortId:'image',targetNodeId:'b',targetPortId:'reference'}];
    localStorage.setItem("jarvis.videoStudio.project.v1",JSON.stringify(p));
    const approve=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    try{
      render(<VideoStudio askAi={vi.fn()} providerBridge={bridge}/>);
      await waitFor(()=>expect(bridge.listModels).toHaveBeenCalled());
      fireEvent.click(screen.getAllByTestId('studio-flow-node')[1]);
      const run=screen.getByRole("button",{name:'运行到选中节点'});
      fireEvent.click(run);
      expect(approve).toHaveBeenCalledWith(expect.stringContaining('执行 2 个，复用 0 个，跳过 1 个'));
      expect(bridge.startWorkflow).not.toHaveBeenCalled();
      fireEvent.click(run);
      await waitFor(()=>expect(bridge.startWorkflow).toHaveBeenCalledWith(expect.objectContaining({targetNodeId:'b',approvedNodeIds:['a','b']})));
    }finally{approve.mockRestore();}
  });

  it("reviews a workflow without executing and blocks unconfigured nodes", async () => {
    const bridge = providerBridge();
    bridge.startWorkflow = vi.fn();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加节点" })).getByRole("button", { name: /^图片/ }));
    fireEvent.click(screen.getByRole("button", { name: "运行流程" }));
    expect(screen.queryByRole("dialog", { name: "审阅整图执行" })).toBeNull();
    expect(await screen.findAllByText(/缺少可用输出或模型绑定/)).not.toHaveLength(0);
    expect(bridge.startWorkflow).not.toHaveBeenCalled();
    expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it("saves a model binding without generating and waits for explicit workflow confirmation", async () => {
    const approval=vi.spyOn(window,'confirm').mockReturnValue(true);
    const bridge = providerBridge();
    bridge.startWorkflow = vi.fn().mockRejectedValue(new Error("test dispatch reached"));
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加节点" })).getByRole("button", { name: /^图片/ }));
    fireEvent.click(screen.getByLabelText("选择节点模型"));
    fireEvent.click(await screen.findByRole("option", { name: /GPT Image 2/ }));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).graph.nodes[0].providerBinding.modelId).toBe("gpt-image-2"));
    expect(bridge.submitNode).not.toHaveBeenCalled();
    approval.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "运行流程" }));
    expect(bridge.startWorkflow).not.toHaveBeenCalled();
    expect(approval).toHaveBeenCalledWith(expect.stringContaining('gpt-image-2'));
    fireEvent.click(screen.getByRole("button", { name: "运行流程" }));
    expect(screen.queryByRole("dialog", { name: "审阅整图执行" })).toBeNull();
    await waitFor(() => expect(bridge.startWorkflow).toHaveBeenCalledOnce());
    const input = vi.mocked(bridge.startWorkflow).mock.calls[0][0];
    expect(input.approvedNodeIds).toEqual([input.project.graph.nodes[0].id]);
  });

  it("keeps model discovery inside the selected official provider configuration", async () => {
    const bridge = providerBridge();
    const [provider] = await bridge.listProviders();
    vi.mocked(bridge.listProviders).mockResolvedValue([{ ...provider, templateId: "deepseek-text", baseUrl: "https://api.deepseek.com" }]);
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getAllByRole("button", { name: "模型与中转配置" })[0]);
    const dialog = screen.getByRole("dialog", { name: "模型与中转配置" });
    await within(dialog).findByRole("button", { name: /视频中转/ });
    expect(within(dialog).queryByLabelText("模型目录")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "读取模型" }));
    await waitFor(() => expect(bridge.discoverModels).toHaveBeenCalledWith("relay"));
    expect(await within(dialog).findByText("GPT Image 2")).toBeInTheDocument();
  });

  it("does not claim live API connections in a browser without the secure bridge", () => {
    render(<VideoStudio askAi={vi.fn()} />);
    fireEvent.click(screen.getAllByRole("button", { name: "模型与中转配置" })[0]);
    const catalog = screen.getByRole("dialog", { name: "模型与中转配置" });
    expect(catalog).toHaveTextContent("模型连接服务暂不可用");
    expect(within(catalog).queryByRole("button", { name: "读取全部模型" })).not.toBeInTheDocument();
    expect(within(catalog).queryByLabelText("模型目录")).not.toBeInTheDocument();
  });

  it("opens the provider catalog without exposing raw adapter settings", async () => {
    const bridge = providerBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(within(screen.getByLabelText("Studio chat workspace")).getByRole("button", { name: "模型与中转配置" }));
    const dialog = await screen.findByRole("dialog", { name: "模型与中转配置" });
    expect(within(dialog).getByRole("button", { name: "添加供应商" })).toBeInTheDocument();
    expect(within(dialog).queryByText("兼容接口")).toBeNull();
    expect(within(dialog).queryByText("高级设置")).toBeNull();
    expect(within(dialog).queryByLabelText("接口描述 JSON")).toBeNull();
    expect(within(dialog).queryByLabelText("允许私有网络")).toBeNull();
  });

  it("toggles the canvas tools and panels without calling a model", () => {
    const askAi = vi.fn();
    render(<VideoStudio askAi={askAi} />);
    expect(screen.getByLabelText("Studio asset workspace")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "资产管理" }));
    expect(screen.getByLabelText("Studio asset workspace")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "关闭素材库" }));
    expect(screen.getByLabelText("Studio asset workspace")).not.toBeVisible();
    const workflow = within(screen.getByRole("group", { name: "工作流操作" }));
    expect(workflow.getByRole("button", { name: "运行流程" })).toBeDisabled();
    expect(workflow.getByLabelText("Dynamic production flow")).toBeInTheDocument();
    const zoom = within(screen.getByRole("group", { name: "缩放工具" }));
    expect(zoom.getByRole("combobox", { name: "画布缩放" })).toBeInTheDocument();
    for (const name of ["缩小画布", "放大画布", "适应画布"]) {
      expect(zoom.getByRole("button", { name })).toBeEnabled();
    }
    const dock = screen.getByRole("navigation", { name: "画布工具栏" });
    expect(within(dock).getByRole("button", { name: "添加节点" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "收起 Agent" }));
    expect(screen.getByLabelText("Studio chat workspace")).not.toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "打开 Agent" }));
    expect(screen.getByLabelText("Studio chat workspace")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "关闭聊天面板" }));
    const reopen = screen.getByRole("button", { name: "打开 Agent", expanded: false });
    expect(reopen).toHaveFocus();
    fireEvent.click(reopen);
    fireEvent.click(within(dock).getByRole("button", { name: "移动画布" }));
    expect(screen.getByTestId("react-flow")).toHaveAttribute("data-pan-mode", "true");
    expect(screen.getByTestId("react-flow")).toHaveAttribute("data-selection", "false");
    fireEvent.keyDown(window, { key: "v" });
    expect(screen.getByTestId("react-flow")).toHaveAttribute("data-selection", "true");
    fireEvent.click(screen.getByRole("button", { name: "网格吸附" }));
    expect(screen.getByTestId("react-flow")).toHaveAttribute("data-snap", "true");
    fireEvent.click(screen.getByRole("button", { name: "切换小地图" }));
    expect(screen.getByLabelText("Canvas minimap")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换小地图" }));
    expect(screen.queryByLabelText("Canvas minimap")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换节点连线" }));
    expect(screen.getByRole("button", { name: "切换节点连线" })).toHaveAttribute("aria-pressed", "false");
    expect(askAi).not.toHaveBeenCalled();
  });

  it("shows keyboard help and does not intercept shortcuts while typing", () => {
    render(<VideoStudio askAi={vi.fn()} />);
    fireEvent.keyDown(screen.getByLabelText("Studio prompt"), { key: "h" });
    expect(screen.getByRole("button", { name: "选择工具" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "画布快捷键" }));
    expect(screen.getByRole("dialog", { name: "画布快捷键" })).toHaveTextContent("双击空白处");
    fireEvent.keyDown(screen.getByRole("button", { name: "关闭快捷键" }), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "画布快捷键" })).not.toBeInTheDocument();
  });

  it("adds and edits a manual node without running the model, and saves it", () => {
    const askAi = vi.fn();
    render(<VideoStudio askAi={askAi} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.change(screen.getByLabelText("搜索节点"), { target: { value: "图片" } });
    fireEvent.click(screen.getByRole("button", { name: "图片 图片生成节点" }));
    expect(screen.getByTestId("studio-flow-node")).toHaveTextContent("图片");
    fireEvent.change(screen.getByLabelText("节点内容"), { target: { value: "一座雪山上的小屋" } });
    fireEvent.blur(screen.getByLabelText("节点内容"));
    fireEvent.click(screen.getByRole("button", { name: "保存项目" }));
    const saved = JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1") ?? "{}");
    expect(saved.graph.nodes[0]).toMatchObject({ capabilityId: "image.generate", status: "draft", params: { prompt: "一座雪山上的小屋" } });
    expect(askAi).not.toHaveBeenCalled();
  });

  it("addresses the selected node Agent in the supervisor draft without executing it", () => {
    const askAi = vi.fn();
    render(<VideoStudio askAi={askAi} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(screen.getByRole("button", { name: "图片 图片生成节点" }));
    fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
    fireEvent.click(screen.getByRole("button", { name: "助手" }));
    const agentPanel = screen.getByRole("region", { name: "节点助手" });
    const identity = agentPanel.querySelector("code")!;
    expect(identity).not.toBeVisible();
    const agentId = identity.textContent!;
    fireEvent.click(within(agentPanel).getByText("更多操作与记录"));
    fireEvent.click(within(agentPanel).getByRole("button", { name: "让总控 Agent 调整此节点" }));
    expect((screen.getByLabelText("Studio prompt") as HTMLTextAreaElement).value).toContain(`agentId=${agentId}`);
    expect(askAi).not.toHaveBeenCalled();
    expect(agentPanel).toHaveTextContent("输入未就绪时禁止提交");
  });

  it('creates and undoes a batch of library first frames without submitting generation or deleting assets', () => {
    const key = 'jarvis.videoStudio.project.v1';
    const createdAt = '2026-09-10T00:00:00Z';
    const project = createEmptyVideoProject({ id: 'frames', title: '首帧', prompt: '场景', initialRevisionId: 'r', createdAt });
    for (const id of ['lake', 'boat']) project.assetIndex[id] = {
      id, name: id, kind: 'image', uri: `/api/jarvis/studio-image/frames/shots/${id}.jpg`, createdAt,
      provenance: { source: 'upload', parentAssetIds: [] }
    };
    localStorage.setItem(key, JSON.stringify(project));
    const askAi = vi.fn();
    render(<VideoStudio askAi={askAi} />);
    const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
    click('项目素材库'); click(/从项目图片创建视频草稿/); click('选择 lake');
    fireEvent.keyDown(screen.getByLabelText('镜头 1 运镜提示词'), { key: 'Escape' });
    expect(screen.queryByTestId('studio-flow-node')).toBeNull();
    click(/从项目图片创建视频草稿/); click('选择 boat'); click('选择 lake'); click('环绕');
    click('创建 2 个草稿'); click('切换镜头');
    expect((screen.getByLabelText('节点内容') as HTMLTextAreaElement).value).toContain('绕主体');
    click('保存项目');
    const saved = JSON.parse(localStorage.getItem(key)!);
    expect(saved.graph.nodes.map((n: StudioNode) => n.params.firstFrameAssetId)).toEqual(['boat', 'lake']);
    fireEvent.keyDown(screen.getByLabelText('节点内容'), { key: 'z', ctrlKey: true });
    expect(screen.getAllByTestId('studio-flow-node')).toHaveLength(2);
    fireEvent.keyDown(document.body, { key: 'z', ctrlKey: true });
    click('保存项目');
    const restored = JSON.parse(localStorage.getItem(key)!);
    expect(restored.graph.nodes).toHaveLength(0);
    expect(Object.keys(restored.assetIndex)).toEqual(['lake', 'boat']);
    expect(askAi).not.toHaveBeenCalled();
  });

  it("shows an honest empty generation history and closes the node menu with Escape", () => {
    render(<VideoStudio askAi={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.keyDown(screen.getByLabelText("搜索节点"), { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "添加节点" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(screen.getByRole("button", { name: "从本项目生成历史选择" }));
    expect(screen.getByRole("dialog", { name: "选择项目素材" })).toHaveTextContent("暂无可选素材");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    localStorage.clear();
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    vi.restoreAllMocks();
  });

  it("opens Seedance configuration from a video node without saving, generating or changing its binding", async () => {
    const bridge = providerBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加节点" })).getByRole("button", { name: /^视频视频生成节点$|^视频\s+视频生成节点$/ }));
    fireEvent.click(screen.getByLabelText("选择节点模型"));
    fireEvent.click(within(screen.getByRole("region", { name: "可接入的视频渠道" })).getByRole("button", { name: /Seedance 视频/ }));
    const dialog = await screen.findByRole("dialog", { name: "模型与中转配置" });
    expect(within(dialog).getByRole('dialog',{name:/添加 · 火山方舟 · Seedance/})).toBeVisible();
    expect(within(dialog).queryByLabelText("API 地址")).toBeNull();
    expect(bridge.saveProvider).not.toHaveBeenCalled();
    expect(bridge.submitNode).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "关闭配置" }));
    expect(screen.getByLabelText("选择节点模型")).toHaveTextContent("选择视频模型");
  });

  it("offers a Seedance preset without saving or generating until requested", async () => {
    const bridge = providerBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getAllByRole("button", { name: "模型与中转配置" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "模型与中转配置" });
    fireEvent.click(within(dialog).getByRole("button", { name: "添加供应商" }));
    fireEvent.click(within(within(dialog).getByRole("region",{name:"选择供应商"})).getByRole("button",{name:/火山方舟 · Seedance 视频/}));
    expect(within(dialog).getByLabelText("连接 API Key")).toBeVisible();
    expect(within(dialog).queryByLabelText("API 地址")).toBeNull();
    expect(bridge.saveProvider).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText('连接 API Key'), { target: { value: 'ark-test-key' } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(bridge.saveProvider).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
      manifest: expect.objectContaining({ operations: expect.objectContaining({ "video.generate": expect.objectContaining({ requestAdapter: "seedance-video" }) }) })
    })));
    expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it("switches native providers safely and saves the built-in speech catalog without typing names", async () => {
    const bridge = providerBridge();
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);
    fireEvent.click(screen.getAllByRole("button", { name: "模型与中转配置" })[0]);
    const dialog = await screen.findByRole("dialog", { name: "模型与中转配置" });
    fireEvent.click(within(dialog).getByRole("button", { name: "添加供应商" }));
    fireEvent.click(within(within(dialog).getByRole("region",{name:"选择供应商"})).getByRole("button",{name:/火山方舟 · Seedance 视频/}));
    fireEvent.click(within(dialog).getByRole('button',{name:'返回供应商列表'}));
    const presets = within(dialog).getByRole('region',{name:'选择供应商'});
    expect(within(presets).getAllByRole('button', { name: /MiniMax/ }).length).toBeGreaterThan(0);
    fireEvent.click(within(presets).getByRole('button',{name:/Seedream/}));
    fireEvent.change(within(dialog).getByLabelText("连接 API Key"), { target: { value: "unsaved-key" } });
    fireEvent.click(within(dialog).getByRole('button',{name:'返回供应商列表'}));
    fireEvent.click(within(within(dialog).getByRole('region',{name:'选择供应商'})).getByRole('button',{name:/MiniMax 官方 · 配音/}));
    expect(within(dialog).getByLabelText("连接 API Key")).toHaveValue("");
    expect(within(dialog).queryByLabelText('模型来源')).toBeNull();
    const speechForm=within(dialog).getByRole('dialog',{name:/添加 · MiniMax 官方 · 配音/});
    expect(within(speechForm).queryByRole("button", { name: "读取模型" })).toBeNull();
    expect(within(dialog).queryByLabelText('手动模型 ID')).toBeNull();
    fireEvent.change(within(dialog).getByLabelText('连接 API Key'), { target: { value: 'speech-test-key' } });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存连接" }));
    await waitFor(() => expect(bridge.saveProvider).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: "https://api.minimaxi.com", discoveryMode: "manual", manualModelIds: ['speech-2.8-hd', 'speech-2.8-turbo'],
      manifest: expect.objectContaining({ operations: expect.objectContaining({ "audio.tts": expect.objectContaining({ requestAdapter: "minimax-tts" }) }) })
    })));
    expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it("keeps the canvas focused while editing is encapsulated in its node", () => {
    render(<VideoStudio askAi={vi.fn()} />);

    expect(screen.getByLabelText("Studio asset workspace")).toBeInTheDocument();
    expect(screen.getByLabelText("Studio canvas workspace")).toBeInTheDocument();
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Studio chat workspace")).toBeInTheDocument();
    expect(screen.getByLabelText("Dynamic production flow")).toHaveTextContent("统一需求");
    expect(screen.getByLabelText("Dynamic production flow")).toHaveTextContent("等待结构化");
    expect(screen.getByLabelText("角色卡")).toHaveTextContent("等待生成");
    expect(screen.getByLabelText("场景背景卡")).toHaveTextContent("等待生成");
    expect(screen.queryByTestId("studio-flow-node")).not.toBeInTheDocument();
    expect(screen.getByRole('button', {name: '预览成片'})).toBeDisabled();
    expect(within(screen.getByRole('group', {name:'创作起点'})).getAllByRole('button')).toHaveLength(3);
    const starts = within(screen.getByRole('group', {name:'快速添加节点'}));
    expect(starts.getAllByRole('button')).toHaveLength(4);
    fireEvent.click(starts.getByRole('button', {name:'添加图片'}));
    expect(screen.queryByRole('group', {name:'快速添加节点'})).not.toBeInTheDocument();
    expect(screen.getByLabelText('Dynamic production flow')).toHaveTextContent('1 节点');
  });

  it("navigates filtered node choices without leaving the dialog or creating a node", () => {
    render(<VideoStudio askAi={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "添加节点" });
    fireEvent.click(trigger);
    const dialog = within(screen.getByRole("dialog", { name: "添加节点" }));
    const search = dialog.getByLabelText("搜索节点");
    fireEvent.change(search, { target: { value: "图片生成节点" } });
    const choice = dialog.getByRole("button", { name: /^图片/ });
    fireEvent.keyDown(search, { key: "ArrowDown", isComposing: true });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(choice).toHaveFocus();
    fireEvent.keyDown(choice, { key: "Tab" });
    expect(dialog.getByRole("button", { name: "关闭添加节点" })).toHaveFocus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(trigger).toHaveFocus();
    expect(screen.queryByTestId("studio-flow-node")).not.toBeInTheDocument();
  });

  it("lets creators prepare an idea and expand the canvas without calling a model", async () => {
    const askAi = vi.fn();
    render(<VideoStudio askAi={askAi} />);
    fireEvent.click(screen.getByRole("button", { name: "角色与世界" }));
    await waitFor(() => expect(screen.getByLabelText("Studio prompt")).toHaveFocus());
    expect(screen.getByLabelText("Studio prompt")).toHaveValue("先帮我建立主角的角色卡和场景背景卡，保持后续镜头的视觉一致性。");
    expect(askAi).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "打开剪辑节点" }));
    expect(screen.getByLabelText("Studio timeline workspace")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "关闭剪辑页面" }));
    expect(screen.queryByLabelText("Studio timeline workspace")).not.toBeInTheDocument();
  });

  it("previews an AI-generated patch and only changes the canvas after explicit approval", async () => {
    const askAi = vi.fn().mockResolvedValue({
      text: patchResponse(),
      configured: true,
      model: "planner-model"
    });
    render(<VideoStudio askAi={askAi} />);

    fireEvent.change(screen.getByLabelText("Studio prompt"), {
      target: { value: "为新款耳机生成 15 秒产品广告画布" }
    });
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));

    await waitFor(() => expect(askAi).toHaveBeenCalledTimes(1));
    expect(askAi).toHaveBeenCalledWith(expect.objectContaining({
      message: expect.stringContaining("为新款耳机生成 15 秒产品广告画布"),
      skipToolContexts: true
    }));
    expect((await screen.findAllByText("根据产品广告需求创建一套动态画布")).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByTestId("studio-flow-node")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "应用方案" }));

    expect((await screen.findAllByText("产品广告需求")).length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Dynamic production flow")).toHaveTextContent("制作新款耳机产品广告");
    expect(screen.getByLabelText("角色卡")).toHaveTextContent("银翼主角");
    expect(screen.getByLabelText("角色卡")).toHaveTextContent("银色短发");
    expect(screen.getByLabelText("场景背景卡")).toHaveTextContent("霓虹影棚");
    expect(screen.getByLabelText("场景背景卡")).toHaveTextContent("镜面地台");
    expect(screen.queryByText("描述你的视频，AI 会生成对应的画布结构")).not.toBeInTheDocument();
  });

  it("opens a distinct storyboard editor immediately after adding and persists edits without AI calls", async () => {
    const askAi = vi.fn();
    const bridge = providerBridge();
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    const menu = screen.getByRole("dialog", { name: "添加节点" });
    fireEvent.click(within(menu).getByRole("button", { name: /分镜表/ }));
    const boardPanel=screen.getByLabelText("分镜表编辑面板");
    expect(boardPanel.querySelector('.studio-composer-bottom')).toBeNull();
    expect(within(boardPanel).queryByLabelText('选择节点模型')).toBeNull();
    expect(within(boardPanel).queryByRole('button',{name:'生成'})).toBeNull();
    expect(within(boardPanel).queryByText('请先选择模型')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "添加镜头" }));
    fireEvent.change(screen.getByLabelText("镜头 1"), { target: { value: "全景：晨光中的海面" } });
    fireEvent.blur(screen.getByLabelText("镜头 1"));
    await waitFor(() => expect(JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).graph.nodes[0].params.prompt).toBe("全景：晨光中的海面"));
    fireEvent.click(screen.getByRole("tab", { name: "Agent" }));
    fireEvent.click(screen.getByRole("button", { name: "交给 Agent 完善" }));
    expect((screen.getByLabelText("Studio prompt") as HTMLTextAreaElement).value).toContain("全景：晨光中的海面");
    expect(askAi).not.toHaveBeenCalled();
    expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it('discloses the missing preceding still, submits both approved shots once and never starts video', async () => {
    const bridge = providerBridge(), askAi = vi.fn();
    const now='2026-12-12T01:23:45Z';
    const project=createEmptyVideoProject({id:'stills',title:'文生图',prompt:'完整剧本',initialRevisionId:'r',createdAt:now});
    const prompt=formatShotTable({shared:'暮色',rows:['群山','小船'].map(description=>({description,framing:'远景',motion:'推进',duration:8,analysis:'氛围',source:''}))});
    project.graph.nodes.push({id:'board',title:'分镜表',capabilityId:'storyboard.plan',capabilityVersion:'1',position:{x:0,y:0},
      approval:'required',status:'draft',inputs:{},outputAssetIds:[],params:{prompt}});
    localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));
    let result:CanvasWorkflowRun;
    bridge.startWorkflow=vi.fn(async (input: StartCanvasWorkflowInput) => {
      const next=structuredClone(input.project);
      const plan=planCanvasWorkflow(next,input.storyboardId,input.storyboardImages);
      for(const id of input.approvedNodeIds) {
        const image=next.graph.nodes.find(n=>n.id===id)!;
        image.status='succeeded'; image.outputAssetIds=[id];
        next.assetIndex[id]={id,name:'首帧',kind:'image',uri:`https://cdn.example/${id}.png`,createdAt:now,provenance:{source:'generated',parentAssetIds:[]}};
      }
      result={id:`run_${input.storyboardImages}`,project:next,projectId:next.id,baseRevision:next.headRevision,status:'succeeded',plan,jobs:{},completedNodeIds:input.approvedNodeIds};
      return result;
    });
    bridge.getWorkflow=vi.fn(async()=>result);
    const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValue(true);
    try {
      render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
      fireEvent.click(await screen.findByTestId('studio-flow-node'));
      await screen.findByRole('option',{name:/GPT Image 2/});
      const single=screen.getByRole('button',{name:'第 2 镜文生图'});
      expect(single).toBeDisabled();
      const field=screen.getByRole('combobox',{name:'首帧模型'}) as HTMLSelectElement;
      fireEvent.change(field,{target:{value:field.options[1].value}});
      fireEvent.click(screen.getByLabelText('第 2 镜文生图提示词'));
      expect(screen.getByText('远景 小船')).toBeVisible();
      expect(screen.queryByText('暮色 远景 小船')).toBeNull();
      fireEvent.click(single);
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('2 张首帧，不生成视频。\n分镜编号：1、2'));
      expect(bridge.startWorkflow).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('studio-flow-node')).toHaveLength(1);
      fireEvent.click(single);
      expect(await screen.findByRole('button',{name:'放大查看 第 2 镜首帧'})).toBeVisible();
      const batch=screen.getByRole('button',{name:'批量文生图'});
      await waitFor(()=>expect(batch).toBeEnabled());
      fireEvent.click(batch);
      await screen.findByRole('button',{name:'放大查看 第 1 镜首帧'});
      const inputs=vi.mocked(bridge.startWorkflow).mock.calls.map(([input])=>input);
      expect(inputs.map(i=>i.storyboardImages)).toEqual([[1,2]]);
      expect(inputs.map(i=>i.approvedNodeIds.length)).toEqual([2]);
      expect(inputs[0].project.graph.nodes.filter(n=>n.capabilityId !== 'timeline.compose').map(n=>n.capabilityId)).toEqual(['storyboard.plan','image.generate','image.generate']);
      expect(inputs[0].approvedNodeIds.map(id=>inputs[0].project.graph.nodes.find(n=>n.id===id)?.params.prompt)).toEqual(['远景\n群山','远景\n小船']);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(askAi).not.toHaveBeenCalled(); expect(bridge.submitNode).not.toHaveBeenCalled();
    } finally { confirm.mockRestore(); }
  });

  it('previews billed seconds, expands the saved table locally and cancels before workflow submission', async () => {
    const bridge = providerBridge(), askAi = vi.fn();
    const [provider] = await bridge.listProviders(), [image] = await bridge.listModels(provider.id);
    bridge.listProviders = vi.fn().mockResolvedValue([provider, {...provider, id:'movie',name:'火山',manifestId:'volcengine-seedance'}]);
    bridge.listModels = vi.fn().mockImplementation(async id => id === 'relay' ? [image] : [{ ...image,connectionId:'movie',remoteId:'seedance-2-0',displayName:'Seedance',
      capabilities:[{id:'video.generate',operationId:'video.generate',verified:true,source:'manifest'}]}]);
    bridge.startWorkflow = vi.fn();
    const confirm = vi.spyOn(window,'confirm').mockReturnValue(false);
    try {
      render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
      fireEvent.click(screen.getByRole('button',{name:'添加节点'}));
      fireEvent.click(within(screen.getByRole('dialog',{name:'添加节点'})).getByRole('button',{name:/分镜表/}));
      fireEvent.click(screen.getByRole('button',{name:'添加镜头'}));
      for (const [label,value] of [['镜头 1','山路'],['镜头 1 时长秒','3.5'],['镜头 1 运镜','推近']]) {
        const field = screen.getByLabelText(label);
        fireEvent.change(field,{target:{value}}); fireEvent.blur(field);
      }
      await screen.findByRole('option',{name:/Seedance/});
      for(const name of ['首帧模型','视频模型']) {
        const input = screen.getByRole('combobox',{name}) as HTMLSelectElement;
        fireEvent.change(input,{target:{value:input.options[1].value}});
      }
      expect(screen.getByText(/请求 4 秒 \/ 成片 3.5 秒/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button',{name:'自动切分并提交'}));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('视频请求 4 秒，剪辑使用 3.5 秒'));
      expect(bridge.startWorkflow).not.toHaveBeenCalled();
      expect(screen.getAllByTestId('studio-flow-node')).toHaveLength(1);
      confirm.mockClear();
      fireEvent.click(screen.getByRole('button',{name:'按时间展开节点'}));
      expect(await screen.findByRole('button',{name:'节点已同步'})).toBeDisabled();
      await waitFor(() => expect(JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1') ?? 'null')?.graph.nodes).toHaveLength(3));
      const stored = JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
      expect(stored.graph.nodes[2]).toMatchObject({approval:'required',status:'draft',params:{prompt:'推近',duration:4}});
      expect(confirm).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button',{name:'运行流程'}));
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('视频请求 4 秒，剪辑使用 3.5 秒'));
      expect(bridge.startWorkflow).not.toHaveBeenCalled();
      expect(bridge.submitNode).not.toHaveBeenCalled();
      expect(askAi).not.toHaveBeenCalled();
    } finally { confirm.mockRestore(); }
  });

  it.each(['分镜表','视频节点'])('automatically splits a 12s %s submission before the first model call', async mode => {
    const bridge = providerBridge(), askAi=vi.fn();
    const [provider] = await bridge.listProviders(), [image] = await bridge.listModels(provider.id);
    bridge.listProviders = vi.fn().mockResolvedValue([provider,{...provider,id:'movie',name:'火山',manifestId:'volcengine-seedance'}]);
    bridge.listModels = vi.fn().mockImplementation(async id => id === 'relay' ? [image] : [{...image,connectionId:'movie',remoteId:'seedance-2-0',displayName:'Seedance',
      capabilities:[{id:'video.generate',operationId:'video.generate',verified:true,source:'manifest'}]}]);
    bridge.startWorkflow=vi.fn().mockRejectedValue(new Error('模拟网关拒绝，未提交'));
    const project=createEmptyVideoProject({id:'cuts',title:'分段',prompt:'分段',initialRevisionId:'r',createdAt:'2026-12-12T01:23:45Z'});
    const board = mode==='分镜表';
    project.graph.nodes.push({id:'target',title:'长镜测试',capabilityId:board?'storyboard.plan':'video.generate',capabilityVersion:'1',position:{x:0,y:0},
      approval:'required',status:'draft',inputs:{},outputAssetIds:[],params:board?{prompt:'湖面'}:{prompt:'湖面缓慢推近',duration:12},
      ...(!board && {providerBinding:{connectionId:'movie',modelId:'seedance-2-0',operationId:'video.generate'}})});
    localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(project));
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(true);
    try {
      render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
      fireEvent.click(await screen.findByTestId('studio-flow-node'));
      if (board) {
        const duration=screen.getByLabelText('镜头 1 时长秒');
        fireEvent.change(duration,{target:{value:'12'}}); fireEvent.blur(duration);
        await screen.findByRole('option',{name:/Seedance/});
        for (const name of ['首帧模型','视频模型']) {
          const field = screen.getByRole('combobox',{name}) as HTMLSelectElement;
          fireEvent.change(field,{target:{value:field.options[1].value}});
        }
        fireEvent.click(screen.getByRole('button',{name:'自动切分并提交'}));
      } else {
        await waitFor(()=>expect(screen.getByRole('button',{name:'生成'})).toBeEnabled());
        confirm.mockReturnValueOnce(false);
        fireEvent.click(screen.getByRole('button',{name:'生成'}));
        expect(bridge.startWorkflow).not.toHaveBeenCalled();
        expect(bridge.submitNode).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button',{name:'生成'}));
      }
      await waitFor(()=>expect(bridge.startWorkflow).toHaveBeenCalledTimes(1));
      const input=vi.mocked(bridge.startWorkflow).mock.calls[0][0];
      expect(input.storyboardId).toBeTruthy();
      expect(input.approvedNodeIds).toHaveLength(board ? 4 : 3);
      expect(input.project.graph.nodes.filter(n=>n.capabilityId==='video.generate').map(n=>n.params.duration)).toEqual([5,5,2]);
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('视频请求 12 秒，剪辑使用 12 秒'));
      expect(bridge.submitNode).not.toHaveBeenCalled(); expect(askAi).not.toHaveBeenCalled();
    } finally { confirm.mockRestore(); }
  });

  it("offers explicit AI text generation and switches to audio-specific controls", () => {
    render(<VideoStudio askAi={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加节点" })).getByRole("button", { name: /^文本/ }));
    expect(screen.getByLabelText("AI 文本编辑面板")).toBeInTheDocument();
    expect(screen.getByLabelText("选择节点模型")).toHaveTextContent("选择文本模型");
    expect(screen.getByRole("button", { name: "生成" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "添加节点" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "添加节点" })).getByRole("button", { name: /^音频/ }));
    expect(screen.queryByLabelText("AI 文本编辑面板")).not.toBeInTheDocument();
    expect(screen.getByLabelText("配音工作台编辑面板")).toBeInTheDocument();
    expect(screen.getByLabelText("音色 ID")).toBeInTheDocument();
    expect(screen.getByText("朗读文本")).toBeInTheDocument();
  });

  it("opens provider settings and discovers models from an official provider", async () => {
    const bridge = providerBridge(false);
    const [provider] = await bridge.listProviders();
    vi.mocked(bridge.listProviders).mockResolvedValue([{ ...provider, templateId: "seedance", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" }]);
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);

    const chat = screen.getByLabelText("Studio chat workspace");
    fireEvent.click(within(chat).getByRole("button", { name: "模型与中转配置" }));
    const dialog = await screen.findByRole("dialog", { name: "模型与中转配置" });
    expect(within(dialog).getByRole("button", { name: /视频中转/ })).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("API 地址")).toBeNull();

    fireEvent.click(within(dialog).getByRole("button", { name: "读取模型" }));

    await waitFor(() => expect(bridge.discoverModels).toHaveBeenCalledWith("relay"));
    expect((await within(dialog).findAllByText("GPT Image 2")).length).toBeGreaterThan(0);
    fireEvent.click(within(dialog).getByRole('button',{name:'配置模型 gpt-image-2'}));
    expect(within(dialog).getAllByText('图片生成').length).toBeGreaterThan(0);
    expect(within(dialog).getByText("primary")).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText("凭证别名"), { target: { value: "image-backup" } });
    fireEvent.change(within(dialog).getByLabelText("新 API Key"), { target: { value: "test-image-key" } });
    vi.mocked(bridge.addProviderCredential).mockImplementationOnce(async () => {
      vi.mocked(bridge.listModels).mockResolvedValue([]);
      return provider;
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "添加凭证" }));
    await waitFor(() => expect(bridge.addProviderCredential).toHaveBeenCalledWith({
      connectionId: "relay",
      alias: "image-backup",
      apiKey: "test-image-key"
    }));

    // A changed credential pool invalidates the old account's candidates.
    await waitFor(() => expect(within(dialog).queryByRole('button', {name: '确认能力 gpt-image-2 image.generate'})).toBeNull());
    expect(bridge.setModelCapabilityStatus).not.toHaveBeenCalled();
    const fresh = (await bridge.discoverModels('relay'));
    vi.mocked(bridge.discoverModels).mockClear();
    vi.mocked(bridge.listModels).mockResolvedValue(fresh);
    fireEvent.click(within(dialog).getByRole('button', {name: '读取模型'}));
    await waitFor(() => expect(bridge.discoverModels).toHaveBeenCalledWith('relay'));
    fireEvent.click(await within(dialog).findByRole('button', {name: '配置模型 gpt-image-2'}));
    fireEvent.click(await within(dialog).findByRole("button", { name: "确认能力 gpt-image-2 image.generate" }));
    await waitFor(() => expect(bridge.setModelCapabilityStatus).toHaveBeenCalledWith({
      connectionId: "relay",
      modelId: "gpt-image-2",
      capabilityId: "image.generate",
      status: "confirmed"
    }));
  });

  it("does not leave a rejected submission queued or lose its editable prompt", async () => {
    vi.spyOn(window,'confirm').mockReturnValue(true);
    const bridge = providerBridge();
    vi.mocked(bridge.submitNode).mockRejectedValue(new Error("Prompt exceeds provider limit"));
    const askAi = vi.fn().mockResolvedValue({ text: imagePatchResponse(), configured: true });
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);
    fireEvent.change(screen.getByLabelText("Studio prompt"), { target: { value: "生成广告主视觉" } });
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    await screen.findByLabelText("Pending canvas proposal");
    fireEvent.click(screen.getByRole("button", { name: "应用方案" }));
    fireEvent.click(await screen.findByTestId("studio-flow-node"));
    fireEvent.click(screen.getByLabelText("选择节点模型"));
    fireEvent.click(await screen.findByRole("option", { name: /GPT Image 2/ }));
    fireEvent.click(screen.getByRole("button", { name: "生成" }));
    await screen.findByText("Prompt exceeds provider limit");
    expect(screen.queryByText("排队中")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "生成" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("节点内容"), { target: { value: "修正后的短提示词" } });
    expect(screen.getByLabelText("节点内容")).toHaveValue("修正后的短提示词");
  });

  it("runs an approved image node with gpt-image-2 and adds the output to project assets", async () => {
    const approval=vi.spyOn(window,'confirm').mockReturnValue(true);
    const bridge = providerBridge();
    const askAi = vi.fn().mockResolvedValue({ text: imagePatchResponse(), configured: true });
    render(<VideoStudio askAi={askAi} providerBridge={bridge} />);

    fireEvent.change(screen.getByLabelText("Studio prompt"), { target: { value: "生成广告主视觉" } });
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    await screen.findByLabelText("Pending canvas proposal");
    fireEvent.click(screen.getByRole("button", { name: "应用方案" }));
    fireEvent.click(await screen.findByTestId("studio-flow-node"));

    expect(await screen.findByText("节点执行")).toBeInTheDocument();
    expect(screen.getByLabelText("选择节点模型")).toBeEnabled();
    expect(screen.getByRole("button", { name: "生成" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("选择节点模型"));
    fireEvent.click(await screen.findByRole("option", { name: /GPT Image 2/ }));
    approval.mockReturnValueOnce(false);
    fireEvent.click(screen.getByRole("button", { name: "生成" }));
    await waitFor(()=>expect(approval).toHaveBeenCalledWith(expect.stringContaining('gpt-image-2')));
    expect(bridge.submitNode).not.toHaveBeenCalled();
    await waitFor(()=>expect(screen.getByRole("button",{name:"生成"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "生成" }));

    await waitFor(() => expect(bridge.submitNode).toHaveBeenCalledWith(expect.objectContaining({
      project: expect.objectContaining({
        graph: expect.objectContaining({
          nodes: expect.arrayContaining([expect.objectContaining({
            id: "image_key_visual",
            approval: "approved",
            providerBinding: expect.objectContaining({
              connectionId: "relay",
              modelId: "gpt-image-2",
              operationId: "image.generate"
            })
          })])
        })
      }),
      nodeId: "image_key_visual"
    })));
    expect((await screen.findAllByText("广告主视觉 结果 1")).length).toBeGreaterThan(0);
  });

  it("recovers a persisted running node without submitting a duplicate job", async () => {
    const project = createEmptyVideoProject({
      id: "project_recovery",
      title: "Recovery",
      prompt: "Recover the current job",
      createdAt: "2026-07-10T00:00:00.000Z",
      initialRevisionId: "revision_running"
    });
    project.graph.nodes.push({
      id: "image_recovery",
      capabilityId: "image.generate",
      capabilityVersion: "1",
      title: "恢复中的主视觉",
      position: { x: 100, y: 100 },
      inputs: {},
      params: { prompt: "Recovery image" },
      providerBinding: { connectionId: "relay", modelId: "gpt-image-2", operationId: "image.generate" },
      approval: "approved",
      status: "running",
      outputAssetIds: [],
      jobId: "job_recovery"
    });
    project.graph.nodes.push({
      id: "image_waiting",
      capabilityId: "image.generate",
      capabilityVersion: "1",
      title: "待运行主视觉",
      position: { x: 420, y: 100 },
      inputs: {},
      params: { prompt: "Waiting image" },
      approval: "required",
      status: "draft",
      outputAssetIds: []
    });
    localStorage.setItem("jarvis.videoStudio.project.v1", JSON.stringify(project));
    const bridge = providerBridge();
    const runningJob: VideoStudioJob = {
      schemaVersion: "jarvis.video-studio-job.v1",
      id: "job_recovery",
      projectId: project.id,
      revisionId: project.headRevision,
      nodeId: "image_recovery",
      capabilityId: "image.generate",
      connectionId: "relay",
      manifestId: "openai-compatible",
      manifestVersion: 1,
      connectionFingerprint: "a".repeat(64),
      manifestFingerprint: "b".repeat(64),
      operationId: "image.generate",
      modelId: "gpt-image-2",
      status: "running",
      remoteTaskId: "remote-1",
      inputHash: "c".repeat(64),
      idempotencyKey: "jarvis-recovery",
      requestSummary: {
        operationId: "image.generate",
        method: "POST",
        origin: "https://relay.example",
        path: "/v1/images/generations",
        bodyFields: ["model", "prompt"]
      },
      attempts: 1,
      retryCount: 0,
      nextPollAt: "2099-01-01T00:00:00.000Z",
      outputs: [],
      createdAt: "2026-07-10T00:00:00.000Z",
      updatedAt: "2026-07-10T00:00:01.000Z"
    };
    vi.mocked(bridge.getJob).mockResolvedValue(runningJob);
    render(<VideoStudio askAi={vi.fn()} providerBridge={bridge} />);

    await waitFor(() => expect(bridge.getJob).toHaveBeenCalledWith("job_recovery"));
    expect(bridge.submitNode).not.toHaveBeenCalled();
    fireEvent.click((await screen.findAllByTestId("studio-flow-node"))[0]);
    expect(await screen.findByRole("button", { name: "取消任务" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "待运行主视觉" }));
    expect(await screen.findByRole("button", { name: "生成" })).toBeDisabled();
  });

  it("never sends a filename as a script and only restores a deleted source by explicit choice",async()=>{
    const name="pacific-rim-gundam.md", direction="按照剧本内容拆分分镜镜头，生成工作流";
    const bridge=providerBridge();
    const entry={projectId:"project_current",nodeId:"removed",kind:"deleted" as const,title:"pacific-rim-gundam",
      sequence:7,createdAt:"2026-12-18T15:35:30Z",changedFields:[],status:"draft"};
    bridge.loadNodeHistory=vi.fn().mockResolvedValue({entries:[entry],hasMore:false});
    bridge.getNodeHistoryDetail=vi.fn().mockResolvedValue({...entry,snapshot:{node:{id:"removed",
      capabilityId:"script.write",params:{prompt:"薄雾中的灯塔",importedFileName:name}},edges:[{id:"unrelated"}]}});
    const ask=vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(directorReply("灯塔"));
    render(<VideoStudio askAi={ask} providerBridge={bridge}/>);
    const input=screen.getByLabelText("Studio prompt");
    fireEvent.change(input,{target:{value:"《"+name+"》 "+direction}});
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    expect(await screen.findByText(/找不到.*的正文/)).toBeTruthy();
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole("button",{name:"从历史重新载入剧本"}));
    await screen.findByText(/已载入 pacific-rim-gundam.md/);
    expect(input).toHaveValue(direction);
    expect(ask).not.toHaveBeenCalled();
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    await screen.findByRole("button",{name:"应用方案"});
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0][0].message).toContain("薄雾中的灯塔");
    expect(ask.mock.calls[0][0].message).not.toContain("unrelated");
    expect(bridge.submitNode).not.toHaveBeenCalled();
  });

  it("resolves a copied chat label to a single current script, never an unrelated attachment",async()=>{
    const ask=vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(directorReply("海浪"));
    render(<VideoStudio askAi={ask}/>);
    fireEvent.change(screen.getByLabelText("上传剧本"),{target:{files:[new File(["山下海浪"],"海岸.md")]}});
    await screen.findByText(/已载入 海岸.md/);
    const send=(name:string)=>{
      fireEvent.change(screen.getByLabelText("Studio prompt"),{target:{value:"《"+name+"》 按照剧本生成分镜"}});
      fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    };
    send("其他.md");
    await screen.findByText(/文件名与当前附件不匹配/);
    expect(ask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText("移除剧本引用"));
    send("海岸.md");
    await screen.findByRole("button",{name:"应用方案"});
    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[0][0].message).toContain("山下海浪");
  });

  it('reviews character evidence from the dropped script before applying the card and creating a portrait draft',async()=>{
    const source="阿梨敲门，门边挂着旧信箱。";
    const bridge=providerBridge();
    let finish!:(run:CanvasWorkflowRun)=>void;
    let run!:CanvasWorkflowRun;
    bridge.getWorkflow=vi.fn(async()=>new Promise<CanvasWorkflowRun>(resolve=>finish=resolve));
    bridge.startWorkflow=vi.fn(async(input:StartCanvasWorkflowInput)=>{
      run={id:'cast-run',projectId:input.project.id,baseRevision:input.project.headRevision,project:input.project,status:'running',
        completedNodeIds:[],jobs:{},plan:{executeNodeIds:input.approvedNodeIds,blockers:[],reusedNodeIds:[]}};
      return run;
    });
    const askAi=vi.fn().mockResolvedValue({configured:true,text:JSON.stringify({
      analysis:'入场',shared:'午后',characters:[{name:'阿梨',description:'邮递员',visual:'红围巾',source:'阿梨敲门'}],
      shots:[{duration:3,framing:'中景',description:'阿梨抬手敲门',motion:'慢推',analysis:'引出角色',characters:['阿梨'],source:'阿梨敲门'}]
    })});
    render(<VideoStudio askAi={askAi} providerBridge={bridge}/>);
    const form=screen.getByLabelText("Studio planner composer");
    fireEvent.drop(form,{dataTransfer:{files:[new File([source],"actor.md")]}});
    await screen.findByText(/已载入 actor.md/);
    expect(askAi).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Studio prompt"),{target:{value:"/plan"}});
    fireEvent.submit(form);
    const review=within(await screen.findByLabelText("Pending canvas proposal"));
    expect(review.getByText("邮递员")).toBeVisible();
    expect(review.getByText("阿梨：红围巾")).toBeVisible();
    fireEvent.click(review.getByText("原文依据"));
    expect(review.getByText("阿梨敲门")).toBeVisible();
    expect(review.queryByText(/查看模型分镜/)).toBeNull();
    fireEvent.click(review.getByRole("button",{name:"应用角色卡"}));
    const panel=within(await screen.findByLabelText('角色定妆图任务'));
    await waitFor(()=>{
      const project=JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
      const actor=project.graph.nodes.find((n:StudioNode)=>n.capabilityId==='character.design');
      const portrait=project.graph.nodes.find((n:StudioNode)=>n.params.portraitOf===actor.id);
      expect(portrait).toMatchObject({status:'draft',approval:'required'});
      expect(project.graph.edges).toContainEqual(expect.objectContaining({sourceNodeId:actor.id,targetNodeId:portrait.id,targetPortId:'prompt'}));
    });
    const select=panel.getByLabelText('角色图片模型') as HTMLSelectElement;
    fireEvent.change(select,{target:{value:select.options[1].value}});
    const start=panel.getByRole('button',{name:/生成 1 张定妆图/});
    const confirm=vi.spyOn(window,'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(start);
    expect(bridge.startWorkflow).not.toHaveBeenCalled();
    fireEvent.click(start);
    await waitFor(()=>expect(bridge.getWorkflow).toHaveBeenCalled());
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(askAi).toHaveBeenCalledOnce();
    expect(askAi.mock.calls[0][0].message).toContain('禁止编排剧情分镜');
    expect(run.project.graph.nodes.some(n=>n.capabilityId==='storyboard.plan')).toBe(false);
    expect(run.plan.executeNodeIds).toHaveLength(1);
    const next=structuredClone(run);
    const portrait=next.project.graph.nodes.find(n=>n.params.portraitOf)!;
    portrait.status='succeeded';portrait.outputAssetIds=['portrait'];
    next.project.assetIndex.portrait={id:'portrait',kind:'image',name:'阿梨',uri:'https://cdn.example/portrait.png',createdAt:next.project.createdAt,
      provenance:{source:'generated',nodeId:portrait.id,parentAssetIds:[]}};
    next.status='succeeded';next.completedNodeIds=[portrait.id];
    const sheets=await import('../videoStudio/modeling/storyboardImages');
    const images=vi.spyOn(sheets,'imageSheets').mockResolvedValue({images:['data:image/jpeg;base64,QQ=='],assetIds:['portrait']});
    finish(next);
    await waitFor(()=>expect(askAi).toHaveBeenCalledTimes(2));
    expect(images.mock.calls[0][1][0].asset.id).toBe('portrait');
    expect(askAi.mock.calls[1][0].imageDataUrls).toEqual(['data:image/jpeg;base64,QQ==']);
    expect(askAi.mock.calls[1][0].message).toContain('ROLE 01');
    fireEvent.click(await screen.findByRole('button',{name:'应用方案'}));
    await waitFor(()=>{
      const project=JSON.parse(localStorage.getItem('jarvis.videoStudio.project.v1')!);
      expect(project.graph.nodes.filter((n:StudioNode)=>n.capabilityId==='character.design')).toHaveLength(1);
      const frame=project.graph.nodes.find((n:StudioNode)=>n.capabilityId==='image.generate'&&n.params.timedShot);
      expect(project.graph.edges).toContainEqual(expect.objectContaining({sourceNodeId:portrait.id,targetNodeId:frame.id,targetPortId:'reference'}));
    });
    expect(bridge.startWorkflow).toHaveBeenCalledOnce();
    images.mockRestore();confirm.mockRestore();
  });

  it("uses the right-hand command line to start a conversation and turn a dropped Markdown table into reviewable shots",async()=>{
    const askAi=vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(directorReply("灯塔"));
    render(<VideoStudio askAi={askAi}/>);
    const run=(value:string)=>{
      fireEvent.change(screen.getByLabelText("Studio prompt"),{target:{value}});
      fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    };
    run("/new");
    run("/history");
    expect(screen.getByLabelText("项目对话")).toHaveTextContent("新对话");
    run("/switch 1");
    const source="# 《海岸》\n共同设定：夜景\n\n|编号|时长|景别|运镜|画面|镜头分析|\n|---|---|---|---|---|---|\n|1|2秒|近景|上摇|灯塔|起|\n|2|3秒|全景|后拉|海浪|落|\n\n## 音效\n海风";
    fireEvent.drop(screen.getByLabelText("Studio planner composer"),{dataTransfer:{files:[new File([source],"coast.MARKDOWN")]}});
    await screen.findByText(/已载入 coast.MARKDOWN.*字/);
    expect(askAi).not.toHaveBeenCalled();
    expect(screen.queryByText(/已识别 2 镜/)).toBeNull();
    run("/plan");
    await screen.findByText(/用连续的揭示镜头建立悬念/);
    const apply=await screen.findByRole("button",{name:"应用方案"});
    expect(screen.getByRole("button",{name:"新对话"})).toBeDisabled();
    fireEvent.click(apply);
    await waitFor(()=>{
      const nodes=JSON.parse(localStorage.getItem("jarvis.videoStudio.project.v1")!).graph.nodes as {capabilityId:string;params:Record<string,unknown>}[];
      const find=(cap:string)=>nodes.filter(n=>n.capabilityId===cap);
      expect(find("script.write")).toHaveLength(1);
      expect(find("script.write")[0].params.prompt).toBe(source);
      expect(find("storyboard.shot")).toHaveLength(1);
      expect(find("storyboard.plan")[0].params.prompt).toContain("低空推向塔顶");
      expect(find("video.generate").length).toBeGreaterThan(0);
    });
    expect(askAi).toHaveBeenCalledTimes(2);
    expect(askAi.mock.calls[0][0].message).toContain("海风");
  });

  it.each([
    [{configured:false,error:"供应商不可用"},/供应商不可用/],
    [directorReply("上一次的剧本"),/引用不在本轮剧本中/],
    [{configured:true,text:"我会为你规划"},/未返回有效的分镜分析/]
  ] as const)("keeps the script after invalid inference without using the local timeline (%#)",async(reply,reason)=>{
    const askAi=vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(reply);
    render(<VideoStudio askAi={askAi}/>);
    fireEvent.change(screen.getByLabelText("上传剧本"),{target:{files:[new File(["# 机甲\n0-2秒 亮灯\n3-5秒 展开"],"gaps.md")]}});
    await screen.findByText(/已载入 gaps.md/);
    fireEvent.submit(screen.getByLabelText("Studio planner composer"));
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(askAi).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button",{name:"应用方案"})).toBeNull();
    expect(screen.getByText(/已载入 gaps.md/)).toBeTruthy();
  });
});

it.each(['使用libtv的模型','按上次运镜恢复'])('routes a camera timeline and provider follow-up into a reviewable workflow (%s)',async action=>{
  const bridge=providerBridge();
  const p=createEmptyVideoProject({id:'test',title:'test',prompt:'test',initialRevisionId:'r',createdAt:'2026-12-18T00:00:00Z'});
  const connectionId='libtv-cli-'+'a'.repeat(24);
  if(action==='按上次运镜恢复')p.graph.nodes.push({id:'failed',title:'旧视频',status:'failed',capabilityId:'video.generate',capabilityVersion:'1',
    inputs:{},params:{prompt:'旧任务'},outputAssetIds:[],position:{x:0,y:0},approval:'approved',
    providerBinding:{connectionId,modelId:'libtv-video-star-video2.5',operationId:'libtv.video'}});
  localStorage.setItem('jarvis.videoStudio.project.v1',JSON.stringify(p));
  const [profile]=await bridge.listProviders();
  vi.mocked(bridge.listProviders).mockResolvedValue([{...profile,id:connectionId,manifestId:'studio-libtv-cli',name:'LibTV CLI'}]);
  vi.mocked(bridge.listModels).mockResolvedValue(['libtv-image-lib-image-2.6-a','libtv-video-star-video2.5'].map((remoteId,i)=>({
    remoteId,connectionId,displayName:remoteId,discoveredAt:p.createdAt,rawMetadata:{},capabilities:[{id:i?'video.generate':'image.generate',verified:true,source:'manifest',operationId:i?'libtv.video':'libtv.image'}]
  })));
  const messages=[{id:'a',role:'user' as const,text:'一镜到底，按运镜生成\n#### 1. 起飞（0-2 秒）\n升空\n#### 2. 飞行（2-5 秒）\n掠过山谷'},
    {id:'b',role:'assistant' as const,text:'| 时间 | 画面 | 运镜 |\n|---|---|---|\n|0–2s|起飞|上摇|\n|2–5s|飞行|低空跟随|'}];
  if(action==='按上次运镜恢复')messages.push({id:'c',role:'user',text:'使用libtv的模型'});
  bridge.loadStudioChat=vi.fn().mockResolvedValue({messages,hasMore:false});
  bridge.appendStudioChat=vi.fn().mockResolvedValue(undefined);
  bridge.startWorkflow=vi.fn();
  const ask=vi.fn().mockResolvedValueOnce(noCharacters).mockResolvedValue(directorReply('升空'));
  render(<VideoStudio providerBridge={bridge} askAi={ask}/>);
  await waitFor(()=>expect(bridge.listModels).toHaveBeenCalled());
  if(action==='按上次运镜恢复')fireEvent.click(await screen.findByRole('button',{name:'让模型重新分析上次运镜'}));
  else{
    await screen.findByText(/按运镜生成/);
    fireEvent.change(screen.getByLabelText('Studio prompt'),{target:{value:action}});
    fireEvent.submit(screen.getByLabelText('Studio planner composer'));
  }
  const proposal=within(await screen.findByLabelText('Pending canvas proposal'));
  expect(proposal.getByLabelText('参考图 1')).toBeVisible();
  expect(proposal.queryByText('{{图1}}')).toBeNull();
  expect(proposal.getByText('待生成')).toBeVisible();
  fireEvent.click(proposal.getByRole('button',{name:'应用方案'}));
  expect(await screen.findByRole('button',{name:'审阅并运行连续运镜'})).toBeEnabled();
  expect(screen.queryByRole('button',{name:'自动切分并提交'})).toBeNull();
  expect(ask).toHaveBeenCalledTimes(2);expect(bridge.startWorkflow).not.toHaveBeenCalled();expect(bridge.submitNode).not.toHaveBeenCalled();
});
