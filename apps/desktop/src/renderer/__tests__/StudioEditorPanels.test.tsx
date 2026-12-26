import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StudioAsset } from "@jarvis/runtime/videoStudio/browser";
import { StudioPanelResize } from "../videoStudio/StudioPanelResize";
import { StudioSourceMonitor } from "../videoStudio/editing/StudioSourceMonitor";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const photo: StudioAsset = { id: "still", kind: "image", name: "海岸镜头", uri: "https://media.example/still.png", createdAt: "2026-09-17T00:00:00Z", provenance: { source: "upload", parentAssetIds: [] } };

describe("editor resizing", () => {
  it("supports keyboard direction, larger increments and bounds", () => {
    const onChange = vi.fn(); render(<StudioPanelResize label="宽度" orientation="vertical" value={250} min={200} max={380} onChange={onChange} />);
    const handle = screen.getByRole("separator", { name: "宽度" });
    expect(handle).toHaveAttribute("aria-orientation", "vertical");
    fireEvent.keyDown(handle, { key: "ArrowRight" }); expect(onChange).toHaveBeenLastCalledWith(260);
    fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true }); expect(onChange).toHaveBeenLastCalledWith(210);
    fireEvent.keyDown(handle, { key: "End" }); expect(onChange).toHaveBeenLastCalledWith(380);
    fireEvent.keyDown(handle, { key: "Home" }); expect(onChange).toHaveBeenLastCalledWith(200);
    fireEvent.keyDown(handle, { key: "ArrowDown" }); expect(onChange).toHaveBeenCalledTimes(4);
  });
  it("grows the timeline upward and the right sidebar leftward", () => {
    const onChange = vi.fn(); render(<StudioPanelResize label="高度" orientation="horizontal" reverse value={260} min={160} max={480} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowUp" }); expect(onChange).toHaveBeenLastCalledWith(270);
  });
  it("captures one pointer, clamps drag, and stops on cancellation", () => {
    class TestPointerEvent extends MouseEvent { pointerId: number; constructor(type: string, init: MouseEventInit & { pointerId?: number }) { super(type, init); this.pointerId = init.pointerId ?? 1; } }
    vi.stubGlobal("PointerEvent", TestPointerEvent);
    const onChange = vi.fn(); render(<StudioPanelResize label="宽度" orientation="vertical" value={250} min={200} max={380} onChange={onChange} />);
    const handle = screen.getByRole("separator");
    const capture = vi.fn(); Object.assign(handle, { setPointerCapture: capture });
    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 100, button: 0 }); expect(capture).toHaveBeenCalledWith(1);
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 1000 }); expect(onChange).not.toHaveBeenCalled();
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 1000 }); expect(onChange).toHaveBeenLastCalledWith(380);
    fireEvent.pointerCancel(handle, { pointerId: 1 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 120 }); expect(onChange).toHaveBeenCalledTimes(1);
  });
});

describe("actual source monitoring", () => {
  it("shows empty and missing-document guidance", async () => {
    const view = render(<StudioSourceMonitor active />); expect(screen.getByText("选择一个源素材")).toBeInTheDocument();
    view.rerender(<StudioSourceMonitor active asset={{ ...photo, kind: "document" }} />);
    expect(await screen.findByText(/该素材尚无可读取的文档文字/)).toBeInTheDocument();
  });
  it("loads the selected image, reports failure, and never inserts automatically", () => {
    const insert = vi.fn(); render(<StudioSourceMonitor active asset={photo} onInsert={insert} />);
    const image = screen.getByRole("img", { name: photo.name }); expect(image).toHaveAttribute("src", photo.uri);
    expect(insert).not.toHaveBeenCalled(); fireEvent.click(screen.getByRole("button", { name: "加入时间线" })); expect(insert).toHaveBeenCalledOnce();
    fireEvent.error(image); expect(screen.getByRole("status")).toHaveTextContent("素材暂时无法预览");
  });
  it("routes local stills through the preview gateway and recovers when the same asset gets a new address", () => {
    const root = "file:///C:/work/.jarvis-video-studio-preview/outputs/project-1/node-2/";
    const insert = vi.fn();
    const view = render(<StudioSourceMonitor active asset={{ ...photo, uri: `${root}still.png` }} onInsert={insert} />);
    const image = screen.getByRole("img", { name: photo.name });
    expect(image).toHaveAttribute("src", "/api/jarvis/studio-image/project-1/node-2/still.png");
    fireEvent.error(image);
    expect(screen.getByRole("status")).toHaveTextContent("素材暂时无法预览");
    view.rerender(<StudioSourceMonitor active asset={{ ...photo, uri: `${root}updated.webp` }} onInsert={insert} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("img", { name: photo.name })).toHaveAttribute("src", "/api/jarvis/studio-image/project-1/node-2/updated.webp");
    expect(insert).not.toHaveBeenCalled();
  });
  it("recovers a failed video when only its local playback address changes", () => {
    const asset = { ...photo, kind: "video" as const, uri: "https://media.example/video.mp4" };
    const view = render(<StudioSourceMonitor active asset={asset} />);
    fireEvent.error(screen.getByLabelText(`源视频：${asset.name}`));
    const localVideoUri = `/api/jarvis/studio-media/project/playback/${"a".repeat(64)}.mp4`;
    view.rerender(<StudioSourceMonitor active asset={{ ...asset, localVideoUri }} />);
    expect(screen.getByLabelText(`源视频：${asset.name}`)).toHaveAttribute("src", localVideoUri);
  });
  it("preserves execution/save locks on source insertion", () => {
    const insert = vi.fn(); render(<StudioSourceMonitor active asset={photo} disabled onInsert={insert} />);
    expect(screen.getByRole("button", { name: "加入时间线" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "加入时间线" })); expect(insert).not.toHaveBeenCalled();
  });
  it("stops a previously playing source when hidden or replaced", () => {
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(false);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    const asset = { ...photo, kind: "video" as const };
    const view = render(<StudioSourceMonitor active asset={asset} />);
    expect(screen.getByLabelText(`源视频：${asset.name}`)).toHaveAttribute("controls");
    view.rerender(<StudioSourceMonitor active={false} asset={asset} />); expect(pause).toHaveBeenCalled();
    pause.mockClear(); view.rerender(<StudioSourceMonitor active asset={{ ...asset, id: "another", uri: "https://media.example/other.mp4" }} />);
    expect(pause).toHaveBeenCalled();
    pause.mockClear(); view.unmount(); expect(pause).toHaveBeenCalled();
  });
});
