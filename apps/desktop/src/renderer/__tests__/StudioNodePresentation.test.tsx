import {VideoProgressScope} from '../videoStudio/canvas/VideoGenerationProgress';
import type {CanvasWorkflowRun} from '@jarvis/runtime/videoStudio/browser';
import type {VideoStudioJob} from '@jarvis/runtime/videoStudio/jobs';
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen, within, cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioNode } from "@jarvis/runtime/videoStudio/browser";
import { StudioNodeContent, StudioNodePromptEditor, studioNodeKind, placeNewStudioNode } from "../videoStudio/canvas/StudioNodePresentation";

afterEach(cleanup);
const node = (capabilityId: string, prompt = ""): StudioNode => ({ id: "test", title: "Test", capabilityId, capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt }, approval: "required", status: "draft", outputAssetIds: [] });

describe("type-specific studio nodes", () => {
  it('previews an uploaded first frame while keeping it distinct from generated video', () => {
    render(<StudioNodeContent node={node('video.generate')} firstFrame={{ id: 'frame', kind: 'image', name: 'Uploaded frame', uri: 'https://cdn.example/frame.png', createdAt: '2026-11-16T00:00:00Z', provenance: { source: 'upload', parentAssetIds: [] } }} />);
    expect(screen.getByAltText('Uploaded frame')).toBeVisible();
    expect(screen.getByText('首帧参考 · 尚未生成视频')).toBeVisible();
  });
  it('shows only real progress on an active video and restores the player on completion',()=>{
    const target=node('video.generate');
    const job={id:'j',projectId:'p',nodeId:target.id,capabilityId:target.capabilityId,status:'queued'} as VideoStudioJob;
    const show=(single:VideoStudioJob)=><VideoProgressScope projectId="p" single={single}>
      <StudioNodeContent node={target} preview={{id:'movie',kind:'video',name:'原视频',uri:'https://cdn.example/video.mp4',
        createdAt:'2026-11-16T00:00:00Z',provenance:{source:'upload',parentAssetIds:[]}}}/>
    </VideoProgressScope>;
    const view=render(show(job));
    expect(screen.getByRole('progressbar',{name:/平台排队中/})).not.toHaveAttribute('aria-valuenow');
    expect(screen.queryByLabelText('原视频')).toBeNull();
    view.rerender(show({...job,status:'running',progress:.42}));
    expect(screen.getByRole('progressbar',{name:/视频生成中/})).toHaveAttribute('aria-valuenow','42');
    expect(screen.getByText('42%')).toBeVisible();
    for(const status of ['succeeded','cancelled','paused','failed'] as const){
      view.rerender(show({...job,status}));
      expect(screen.queryByRole('progressbar')).toBeNull();
      expect(screen.getByLabelText('原视频')).toBeVisible();
    }
    view.rerender(show({...job,projectId:'other'}));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
  it('separates parallel video tasks, preparation and stopped workflow snapshots',()=>{
    const target=node('video.generate');
    const run={id:'w',projectId:'p',status:'running',activeNodeIds:['test','second'],jobs:{
      test:{nodeId:'test',projectId:'p',capabilityId:'video.generate',status:'submitting',manifestId:'studio-libtv-cli'}
    }} as unknown as CanvasWorkflowRun;
    const show=(snapshot:CanvasWorkflowRun)=><VideoProgressScope projectId="p" run={snapshot}>
      <StudioNodeContent node={target}/>
      <StudioNodeContent node={{...target,id:'second',title:'Second'}}/>
    </VideoProgressScope>;
    const view=render(show(run));
    expect(screen.getByRole('progressbar',{name:/LibTV 处理中/})).not.toHaveAttribute('aria-valuenow');
    expect(screen.getByRole('progressbar',{name:/Second · 准备素材中/})).toBeVisible();
    view.rerender(show({...run,status:'stopped'}));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
  it("avoids occupied node footprints without moving existing nodes", () => {
    const existing = [{ ...node("image.generate"), position: { x: 100, y: 100 } }, { ...node("video.generate"), id: "second", position: { x: 530, y: 100 } }];
    expect(placeNewStudioNode({ x: 100, y: 100 }, existing)).toEqual({ x: 960, y: 100 });
    expect(existing[0].position).toEqual({ x: 100, y: 100 });
    expect(placeNewStudioNode({ x: 100, y: 600 }, existing)).toEqual({ x: 100, y: 600 });
  });
  it.each([
    ["brief.input", "text", "文本便签卡片"], ["image.generate", "image", "图片生成卡片"],
    ["video.generate", "video", "视频生成卡片"], ["audio.tts", "audio", "配音卡片"],
    ["audio.music", "music", "音乐卡片"], ["script.write", "script", "剧本卡片"],
    ["storyboard.plan", "storyboard", "分镜卡片"], ["character.design", "character", "角色档案卡片"],
    ["scene.design", "scene", "场景档案卡片"], ["timeline.compose", "timeline", "剪辑轨道卡片"]
  ])("renders %s with its own content surface", (id, kind, label) => {
    expect(studioNodeKind(id)).toBe(kind);
    render(<StudioNodeContent node={node(id)} />);
    expect(screen.getByLabelText(label)).toBeInTheDocument();
  });
  it("lets a selected text node edit in-place without executing anything", () => {
    const onPromptChange = vi.fn();
    render(<StudioNodeContent node={node("brief.input", "Original")} selected onPromptChange={onPromptChange} />);
    const editor = screen.getByLabelText("画布文本内容");
    expect(editor).toHaveClass("nodrag", "nowheel");
    fireEvent.change(editor, { target: { value: "New text" } });
    fireEvent.blur(editor);
    expect(onPromptChange).toHaveBeenCalledTimes(1);
    expect(onPromptChange).toHaveBeenCalledWith("New text");
    expect(screen.queryByRole("button", { name: "批准并运行" })).not.toBeInTheDocument();
  });
  it("renders real audio controls only when an output exists", () => {
    const { rerender } = render(<StudioNodeContent node={node("audio.tts", "你好")} />);
    expect(screen.getByText("尚未生成音频 · 非实际波形")).toBeInTheDocument();
    expect(screen.queryByLabelText("Test speech")).not.toBeInTheDocument();
    rerender(<StudioNodeContent node={node("audio.tts", "你好")} preview={{ id: "a", name: "Test speech", kind: "audio", uri: "https://cdn.example/speech.mp3", createdAt: "2026-09-07T00:00:00Z", provenance: { source: "generated", parentAssetIds: [] } }} />);
    expect(screen.getByLabelText("Test speech")).toHaveAttribute("controls");
    expect(screen.queryByText("尚未生成音频 · 非实际波形")).not.toBeInTheDocument();
  });
  it("uses actual project tracks and clips instead of fabricated results", () => {
    render(<StudioNodeContent node={node("timeline.compose")} timeline={{ fps: 30, tracks: [{ id: "v", title: "画面", kind: "video", exclusive: true }], clips: [{ id: "clip-1", trackId: "v", assetId: "a", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 5 }] }} />);
    expect(screen.getByText("1 个片段")).toBeInTheDocument();
    expect(screen.getAllByText("暂无片段")).toHaveLength(2);
  });
  it("edits, adds and deletes storyboard rows while keeping prompt compatibility", () => {
    const onChange = vi.fn();
    render(<StudioNodePromptEditor node={node("storyboard.plan", "远景：城市\n近景：人物")} onChange={onChange} />);
    const editor = screen.getByLabelText("分镜列表编辑器");
    fireEvent.change(within(editor).getByLabelText("镜头 1"), { target: { value: "全景：海边" } });
    fireEvent.blur(within(editor).getByLabelText("镜头 1"));
    expect(onChange).toHaveBeenLastCalledWith("全景：海边\n近景：人物");
    fireEvent.click(screen.getByRole("button", { name: "添加镜头" }));
    expect(screen.getByLabelText("镜头 3")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "删除镜头 2" }));
    expect(onChange).toHaveBeenLastCalledWith("全景：海边\n");
    expect(screen.queryByLabelText("镜头 3")).not.toBeInTheDocument();
  });
  it("refreshes an open editor when content changes elsewhere", () => {
    const { rerender } = render(<StudioNodePromptEditor node={node("brief.input", "Old")} onChange={vi.fn()} />);
    rerender(<StudioNodePromptEditor node={node("brief.input", "New")} onChange={vi.fn()} />);
    expect(screen.getByLabelText("节点内容")).toHaveValue("New");
  });
  it("matches the new empty editor default without changing a saved legacy scene", () => {
    const view=render(<StudioNodeContent node={node("model.generate")}/>);
    expect(screen.getByText("16:9 · 720p")).toBeInTheDocument();
    view.rerender(<StudioNodeContent node={{...node("model.generate"),params:{modelingPlan:{version:1,objects:[]}}}}/>);
    expect(screen.getByText("跟随视口")).toBeInTheDocument();
  });
  it("summarizes the saved scene without claiming generated mesh output", () => {
    render(<StudioNodeContent node={{...node("model.generate"), params:{modelingPlan:{version:1,objects:[{name:'cube',shape:'cube'},{name:'hidden',shape:'sphere',hidden:true}],output:{aspectRatio:'9:16',resolution:'1080p'},durationSeconds:3,camera:{position:[0,-10,2],target:[0,0,0]},activeCameraId:'front',cameras:[{id:'front',name:'Front',position:[0,-10,2],target:[0,0,0],motion:{end:{position:[10,0,2],target:[0,0,0]},easing:'linear'}}]}}}}/>);
    expect(screen.getByText('2 个场景对象')).toBeInTheDocument();
    expect(screen.getByText('1 个可见 · 1 个机位')).toBeInTheDocument();
    expect(screen.getByText('9:16 · 1080p')).toBeInTheDocument();
    expect(screen.getByText('2 个运镜关键帧')).toBeInTheDocument();
    expect(screen.queryByText(/GLB/)).not.toBeInTheDocument();
  });
  it("positions timeline blocks by real clip time and preserves gaps", () => {
    const {container}=render(<StudioNodeContent node={node('timeline.compose')} timeline={{fps:30,tracks:[{id:'v',title:'video',kind:'video',exclusive:true}],clips:[{id:'first',trackId:'v',assetId:'a',startSeconds:0,sourceInSeconds:0,sourceOutSeconds:2},{id:'second',trackId:'v',assetId:'b',startSeconds:5,sourceInSeconds:1,sourceOutSeconds:6}]}}/>);
    const blocks=container.querySelectorAll('.studio-mini-lane.is-video i');
    expect(blocks[0]).toHaveStyle({left:'0%',width:'20%'});
    expect(blocks[1]).toHaveStyle({left:'50%',width:'50%'});
    expect(screen.getByText(/10.0 秒/)).toBeInTheDocument();
  });
  it.each([["audio.tts", "朗读文本"], ["video.generate", "镜头与运动"], ["image.generate", "画面描述"], ["character.design", "人物设定"], ["scene.design", "环境设定"], ["script.write", "剧本正文"]])("labels %s with task-specific editing guidance", (id, label) => {
    render(<StudioNodePromptEditor node={node(id)} onChange={vi.fn()} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

it('identifies Agent-authored animation source before a rendered asset exists',()=>{
  const shot=node('code.video');
  shot.params.motionProgram={version:1,kind:'canvas-motion',title:'暮色山海',durationSeconds:3,html:'<canvas></canvas><script>window.renderFrame=t=>{};</script>'};
  render(<StudioNodeContent node={shot}/>);
  expect(screen.getByText('动画源码已就绪')).toBeInTheDocument();
  expect(screen.getByText('暮色山海')).toBeInTheDocument();
  expect(screen.getByText(/3 秒 · 可后台导出/)).toBeInTheDocument();
});

it('separates descriptions and images on the canvas and counts only actual shots', () => {
  const markdown = [
    '共同设定：橙色雪地车',
    '| 编号 | 时长 | 景别 | 运镜 | 画面 | 镜头分析 |',
    '| --- | --- | --- | --- | --- | --- |',
    '| 1 | 4 | 特写 | 贴地跟移 | 前轮破冰 | 交代重量 |',
    '| 2 | 8 | 远景 | 加速拉远 | 雪原 | 释放空间 |'
  ].join('\n');
  const board = node('storyboard.plan', markdown);
  const view = render(<StudioNodeContent node={board} />);
  const check = () => {
    const sheet = within(screen.getByRole('table',{name:'分镜表'}));
    expect(sheet.getAllByRole('columnheader').map(h=>h.textContent)).toEqual(['编号','时长','景别','运镜','镜头描述','画面','镜头分析']);
    expect(sheet.getAllByRole('rowheader')).toHaveLength(2);
    expect(sheet.getByText('4–12s')).toBeVisible();
    expect(sheet.getByText('交代重量')).toBeVisible();
    expect(screen.getByLabelText('分镜卡片')).toHaveTextContent('2 个镜头 · 12 秒');
    expect(sheet.queryByText('橙色雪地车')).toBeNull();
    expect(screen.queryByText(/---/)).toBeNull();
  };
  check();
  view.rerender(<StudioNodeContent node={{...board,status:'succeeded',params:{prompt:'要求'}}} preview={{kind:'text',id:'table',uri:'asset://table',createdAt:'now',name:'表',text:markdown,provenance:{source:'generated',parentAssetIds:[]}}}/>);
  check();
  view.rerender(<StudioNodeContent node={node('storyboard.plan','| 编号 | 时长 | 画面 |\n|---|---|---|')}/>);
  expect(screen.queryAllByRole('rowheader')).toHaveLength(0);
  expect(screen.getByText(/分镜表格式有误/)).toBeVisible();
});

it('plays the exported video directly on a completed editing node, without opening the editor',()=>{
  const clicked=vi.fn();
  const asset={id:'movie',name:'成片',kind:'video' as const,uri:'/api/jarvis/studio-media/p/playback/'+'1'.repeat(64)+'.mp4',durationSeconds:30,createdAt:new Date().toISOString(),provenance:{source:'generated' as const,parentAssetIds:[]}};
  render(<div onClick={clicked}><StudioNodeContent node={{...node('timeline.compose'),status:'succeeded',outputAssetIds:['movie']}} preview={asset}/></div>);
  const video=screen.getByLabelText('成片');
  expect(video).toHaveAttribute('controls');
  expect(video).toHaveAttribute('src',asset.uri);
  fireEvent.click(video);expect(clicked).not.toHaveBeenCalled();
});
