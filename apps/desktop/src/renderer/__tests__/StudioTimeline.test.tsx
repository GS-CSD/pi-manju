import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type VideoProject } from "@jarvis/runtime/videoStudio/browser";
import { activeTimelineClips, StudioTimeline, timelineClipVolume, timelineDuration, timelineTimecode } from "../videoStudio/editing/StudioTimeline";

function emptyProject(): VideoProject {
  return createEmptyVideoProject({ id: "preview-test", title: "Preview", prompt: "", initialRevisionId: "initial", createdAt: "2026-09-08T00:00:00.000Z" });
}

function project(): VideoProject {
  const result = emptyProject();
  result.timeline.tracks = [{ id: "picture", kind: "video", title: "画面", exclusive: true }, { id: "voice", kind: "voice", title: "配音", exclusive: true }];
  result.timeline.clips = [
    { id: "a", trackId: "picture", assetId: "photo", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2 },
    { id: "b", trackId: "picture", assetId: "video", startSeconds: 2, sourceInSeconds: 3, sourceOutSeconds: 5 },
    { id: "c", trackId: "voice", assetId: "audio", startSeconds: 1, sourceInSeconds: 2, sourceOutSeconds: 5, volume: 0.4 }
  ];
  for (const [id, kind] of [["photo", "image"], ["video", "video"], ["audio", "audio"]] as const) {
    result.assetIndex[id] = { id, kind, name: id, uri: `https://media.example/${id}`, createdAt: new Date().toISOString(), provenance: { source: "upload", parentAssetIds: [] } };
  }
  return result;
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
});
afterEach(() => { cleanup(); document.querySelectorAll("[data-test-monitor-host]").forEach(element => element.remove()); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
function monitorHosts() {
  const monitor = document.createElement("div"), inspector = document.createElement("div");
  monitor.dataset.testMonitorHost = "program"; inspector.dataset.testMonitorHost = "inspector";
  document.body.append(monitor, inspector); return { monitor, inspector };
}

describe("timeline preview", () => {
  it("keeps Escape inside an empty insertion dialog and restores toolbar focus", () => {
    render(<StudioTimeline project={emptyProject()} onEdit={vi.fn()} />);
    const insert = screen.getByRole("button", { name: "添加素材到时间线" });
    fireEvent.click(insert);
    expect(insert).toHaveAttribute("aria-expanded", "true");
    const close = screen.getByRole("button", { name: "关闭素材编排" });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Escape" });
    expect(insert).toHaveAttribute("aria-expanded", "false");
    expect(insert).toHaveFocus();
  });
  it("opens a large preview and shows subtitles at their timeline position", () => {
    const value = project();
    value.timeline.tracks.push({ id: "captions", kind: "caption", title: "字幕", exclusive: true });
    value.timeline.clips.push({ id: "caption", trackId: "captions", assetId: "subtitle", startSeconds: 1, sourceInSeconds: 0, sourceOutSeconds: 1.4, captionText: "别相信任何人！" });
    render(<StudioTimeline project={value} />);
    fireEvent.click(screen.getByRole("button", { name: "大屏预览" }));
    expect(screen.getByLabelText("成片预览画面").parentElement).toHaveClass("is-screening");
    expect(screen.getByLabelText("预览配音与字幕轨道")).toHaveTextContent("配音");
    fireEvent.change(screen.getByRole("slider", { name: "大屏播放位置" }), { target: { value: "1.5" } });
    expect(screen.getByLabelText("成片预览画面")).toHaveTextContent("别相信任何人！");
    fireEvent.click(screen.getByRole("button", { name: "关闭大屏预览" }));
    expect(screen.queryByLabelText("成片预览画面")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "大屏预览" })).toHaveFocus();
  });
  it("docks one existing player and inspector and preserves parameter drafts when viewing source", () => {
    const value = project(), { monitor, inspector } = monitorHosts();
    const props = { project: value, docked: true, monitorTarget: monitor, inspectorTarget: inspector, onEdit: vi.fn().mockReturnValue("next") };
    const view = render(<StudioTimeline {...props} />);
    expect(monitor).toContainElement(screen.getByLabelText("成片预览画面"));
    fireEvent.click(screen.getByRole("button", { name: "photo" }));
    expect(inspector).toContainElement(screen.getByRole("form", { name: "片段编辑" }));
    fireEvent.change(screen.getByRole("spinbutton", { name: "片段起点" }), { target: { value: "0.5" } });
    fireEvent.click(screen.getByRole("button", { name: "播放成片" }));
    expect(screen.getByRole("button", { name: "暂停成片" })).toBeInTheDocument();
    view.rerender(<StudioTimeline {...props} monitorVisible={false} />);
    expect(screen.getByRole("button", { name: "播放成片" })).toBeInTheDocument();
    expect(screen.getByRole("spinbutton", { name: "片段起点" })).toHaveValue(0.5);
    expect(props.onEdit).not.toHaveBeenCalled();
  });
  it("shares docked seek with timeline and steps by project frames", () => {
    const value = project(), { monitor, inspector } = monitorHosts();
    render(<StudioTimeline project={value} docked monitorTarget={monitor} inspectorTarget={inspector} />);
    fireEvent.change(screen.getByRole("slider", { name: "监看播放位置" }), { target: { value: "2.5" } });
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:02.50");
    expect(screen.getByRole("slider", { name: "播放位置" })).toHaveValue("2.5");
    fireEvent.click(screen.getByRole("button", { name: "下一帧" }));
    expect(Number((screen.getByRole("slider", { name: "监看播放位置" }) as HTMLInputElement).value)).toBeCloseTo(2.5 + 1 / value.timeline.fps);
    fireEvent.click(screen.getByRole("button", { name: "上一帧" }));
    expect(screen.getByRole("slider", { name: "播放位置" })).toHaveValue("2.5");
  });
  it("returns from fullscreen to the monitor without remounting the timeline", () => {
    const { monitor, inspector } = monitorHosts(); render(<StudioTimeline project={project()} docked monitorTarget={monitor} inspectorTarget={inspector} />);
    const timeline = screen.getByLabelText("Studio timeline workspace");
    fireEvent.click(screen.getByRole("button", { name: "大屏预览" }));
    expect(screen.getByLabelText("成片预览画面").parentElement).toHaveClass("is-screening");
    expect(monitor).not.toContainElement(screen.getByLabelText("成片预览画面"));
    fireEvent.keyDown(screen.getByRole("button", { name: "关闭大屏预览" }), { key: "Escape" });
    expect(screen.getByRole("button", { name: "大屏预览" })).toHaveFocus();
    expect(monitor).toContainElement(screen.getByLabelText("成片预览画面"));
    expect(screen.getByLabelText("Studio timeline workspace")).toBe(timeline);
  });
  it("uses actual clip ranges and formats minutes and hours", () => {
    expect(timelineDuration(project())).toBe(4);
    expect(timelineDuration(emptyProject())).toBe(0);
    expect(timelineTimecode(3661.25)).toBe("01:01:01.25");
  });
  it("switches clips at exclusive end boundaries and preserves concurrent audio", () => {
    expect(activeTimelineClips(project(), 1).map(clip => clip.id)).toEqual(["a", "c"]);
    expect(activeTimelineClips(project(), 2).map(clip => clip.id)).toEqual(["b", "c"]);
    expect(activeTimelineClips(project(), 4)).toEqual([]);
  });
  it("applies gain and fades without exceeding browser volume limits", () => {
    const clip = { ...project().timeline.clips[2], volume: 0.8, fadeInSeconds: 1, fadeOutSeconds: 1 };
    expect(timelineClipVolume(clip, 1.5)).toBeCloseTo(0.4);
    expect(timelineClipVolume(clip, 3.5)).toBeCloseTo(0.4);
    expect(timelineClipVolume({ ...clip, volume: 8 }, 2)).toBe(1);
  });
  it("disables playback on an empty timeline", () => {
    render(<StudioTimeline project={emptyProject()} />);
    expect(screen.getByRole("button", { name: "播放预览" })).toBeDisabled();
    expect(screen.getByRole("slider", { name: "播放位置" })).toBeDisabled();
  });
  it("seeks to a clip, translates source offsets and previews simultaneous audio", () => {
    render(<StudioTimeline project={project()} />);
    fireEvent.click(screen.getByRole("button", { name: "video" }));
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:02.00");
    const video = screen.getByLabelText("video") as HTMLVideoElement;
    const audio = screen.getByLabelText("audio") as HTMLAudioElement;
    Object.defineProperty(video, "readyState", { value: 4 });
    Object.defineProperty(audio, "readyState", { value: 4 });
    fireEvent.loadedMetadata(video); fireEvent.loadedMetadata(audio);
    expect(video.currentTime).toBe(3);
    expect(audio.currentTime).toBe(3);
    expect(audio.volume).toBe(0.4);
    fireEvent.change(screen.getByRole("slider", { name: "播放位置" }), { target: { value: "2.5" } });
    expect(video.currentTime).toBe(3.5);
    expect(audio.currentTime).toBe(3.5);
  });
  it("advances, pauses, stops at the end and replays from zero", () => {
    let frame: FrameRequestCallback = () => {};
    vi.spyOn(performance, "now").mockReturnValue(0);
    vi.stubGlobal("requestAnimationFrame", vi.fn(callback => { frame = callback; return 1; }));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    render(<StudioTimeline project={project()} />);
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    act(() => frame(500));
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:00.50");
    fireEvent.click(screen.getByRole("button", { name: "暂停预览" }));
    expect(cancelAnimationFrame).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    act(() => frame(6000));
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:04.00");
    expect(screen.getByRole("button", { name: "播放预览" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:00.00");
  });
  it("stops and exposes media errors instead of pretending to play", () => {
    render(<StudioTimeline project={project()} />);
    fireEvent.click(screen.getByRole("button", { name: "video" }));
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    fireEvent.error(screen.getByLabelText("video"));
    expect(screen.getByRole("alert")).toHaveTextContent("加载失败");
    expect(screen.getByRole("button", { name: "播放预览" })).toBeEnabled();
  });
  it("shows missing assets without substituting fake media", () => {
    const value = project(); delete value.assetIndex.photo;
    render(<StudioTimeline project={value} />);
    fireEvent.click(screen.getByRole("button", { name: "打开成片预览" }));
    expect(screen.getByRole("status")).toHaveTextContent("缺少 1 个素材");
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
  });
  it("pauses and cleans up media when collapsed", () => {
    const value = project();
    const view = render(<StudioTimeline project={value} />);
    fireEvent.click(screen.getByRole("button", { name: "video" }));
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    view.rerender(<StudioTimeline project={value} hidden />);
    view.rerender(<StudioTimeline project={value} />);
    expect(screen.getByRole("button", { name: "播放预览" })).toBeEnabled();
  });
  it("holds the playhead while media buffers and resumes after canplay", () => {
    render(<StudioTimeline project={project()} />);
    fireEvent.click(screen.getByRole("button", { name: "video" }));
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    expect(screen.getByRole("status")).toHaveTextContent("正在缓冲");
    for (const name of ["video", "audio"]) {
      const media = screen.getByLabelText(name);
      Object.defineProperty(media, "readyState", { value: 4 });
      fireEvent.canPlay(media);
    }
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    fireEvent.waiting(screen.getByLabelText("audio"));
    expect(screen.getByRole("status")).toHaveTextContent("正在缓冲");
  });
  it("renders caption text safely and stops when the timeline changes", () => {
    const value = project();
    value.timeline.tracks.push({ id: "caption", kind: "caption", title: "字幕", exclusive: true });
    value.timeline.clips.push({ id: "subtitle", trackId: "caption", assetId: "caption", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2, captionText: "<script>plain text</script>" });
    const view = render(<StudioTimeline project={value} />);
    fireEvent.click(screen.getByRole("button", { name: "播放预览" }));
    expect(screen.getByText("<script>plain text</script>", { selector: ".studio-playback-caption" })).toBeInTheDocument();
    view.rerender(<StudioTimeline project={{ ...value, timeline: { ...value.timeline, clips: [] } }} />);
    expect(screen.getByRole("button", { name: "播放预览" })).toBeDisabled();
    expect(screen.getByLabelText("当前播放时间")).toHaveTextContent("00:00:00.00");
  });
});

it('holds the final picture at the exact out-point, keeps real gaps empty and replays from zero',()=>{
  const p=project(),{monitor,inspector}=monitorHosts();
  p.assetIndex.video.localVideoUri='/api/jarvis/studio-media/p/playback/'+'a'.repeat(64)+'.mp4';
  const view=render(<StudioTimeline project={p} docked monitorTarget={monitor} inspectorTarget={inspector}/>);
  const slider=screen.getByLabelText('监看播放位置');
  fireEvent.change(slider,{target:{value:'4'}});
  expect(slider).toHaveValue('4');
  expect(monitor.querySelector('video')).toHaveAttribute('src',p.assetIndex.video.localVideoUri);
  expect(monitor.querySelector('audio')).toBeNull();
  expect(screen.queryByText('当前为音频或空白片段')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'播放成片'}));
  expect(slider).toHaveValue('0');
  expect(monitor.querySelector('img')).not.toBeNull();
  const longer=structuredClone(p);longer.timeline.clips[2].sourceOutSeconds=7;
  view.rerender(<StudioTimeline project={longer} docked monitorTarget={monitor} inspectorTarget={inspector}/>);
  fireEvent.change(slider,{target:{value:'5'}});
  expect(screen.getByText('当前为音频或空白片段')).toBeVisible();
});
