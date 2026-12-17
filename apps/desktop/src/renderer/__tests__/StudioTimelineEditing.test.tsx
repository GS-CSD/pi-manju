import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioTimeline } from "../videoStudio/editing/StudioTimeline";

function Editor({ locked = false }: { locked?: boolean }) {
  const [project, setProject] = useState(() => {
    const value = createEmptyVideoProject({ id: "edit", title: "Edit", prompt: "编辑测试", initialRevisionId: "r1", createdAt: "2026-09-08T00:00:00.000Z" });
    value.assetIndex.image = { id: "image", name: "场景", kind: "image", uri: "https://example.test/image.png", createdAt: value.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
    value.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }];
    value.timeline.clips = [{ id: "c", assetId: "image", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 4 }];
    return value;
  });
  return <><output data-testid="clips">{JSON.stringify(project.timeline.clips)}</output><output data-testid="tracks">{JSON.stringify(project.timeline.tracks)}</output>
    <button onClick={() => setProject({ ...project, headRevision: "external" })}>外部更新</button>
    <StudioTimeline project={project} editingDisabled={locked} onEdit={(operations, baseRevision) => {
      const next = applyProjectPatch(project, { baseRevision, operations }, new Map(), { revisionId: `${project.headRevision}_next`, now: project.createdAt }).project;
      setProject(next); return next.headRevision;
    }} /></>;
}
const clips = () => JSON.parse(screen.getByTestId("clips").textContent!);
afterEach(() => { cleanup(); localStorage.clear(); });

describe("timeline editing UI", () => {
  it("adds and edits an intermediate frame only on apply, then deletes and restores it", () => {
    const { container } = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
    expect(screen.getByRole("alert")).toHaveTextContent("片段内部");
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
    fireEvent.change(screen.getByLabelText("关键帧 1 画面旋转"), { target: { value: "90" } });
    expect(clips()[0].visualMotion).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
    expect(screen.getByRole("alert")).toHaveTextContent("已有关键帧");
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(clips()[0].visualMotion.keyframes).toEqual([{ at: .25, value: { offsetX: 0, offsetY: 0, scale: 1, rotationDegrees: 90 } }]);
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: ".5" } });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ transform: "rotate(45deg)" });
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "2.5" } });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ transform: "rotate(45deg)" });
    fireEvent.click(screen.getByRole("button", { name: "删除关键帧 1（待应用）" }));
    expect(clips()[0].visualMotion.keyframes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(clips()[0].visualMotion.keyframes).toBeUndefined();
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ transform: "rotate(0deg)" });
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0].visualMotion.keyframes).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0].visualMotion.keyframes).toBeUndefined();
  });
  it("sorts entered times without changing values or unapplied timing drafts", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    for (const [time, index, angle] of [[3, 1, 90], [1, 2, -90]]) {
      fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: String(time) } });
      fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
      fireEvent.change(screen.getByLabelText(`关键帧 ${index} 画面旋转`), { target: { value: String(angle) } });
    }
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(clips()[0].startSeconds).toBe(0);
    expect(clips()[0].visualMotion.keyframes.map((frame: any) => [frame.at, frame.value.rotationDegrees])).toEqual([[.25, -90], [.75, 90]]);
  });
  it.each(["", "0", "4", "NaN", "Infinity"])("rejects intermediate time %s atomically", value => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
    fireEvent.change(screen.getByLabelText("关键帧 1 时间"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(screen.getByRole("alert")).toBeInTheDocument(); expect(clips()[0].visualMotion).toBeUndefined();
  });
  it("rejects edited duplicate frame times and disables editing during a workflow", () => {
    const view = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    for (const time of [1, 2]) {
      fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: String(time) } });
      fireEvent.click(screen.getByRole("button", { name: "在播放头添加关键帧" }));
    }
    fireEvent.change(screen.getByLabelText("关键帧 2 时间"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(screen.getByRole("alert")).toHaveTextContent("不能重复"); expect(clips()[0].visualMotion).toBeUndefined();
    view.rerender(<Editor locked />);
    expect(screen.getByRole("button", { name: "在播放头添加关键帧" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "应用镜头运动" })).toBeDisabled();
  });
  it("applies motion explicitly, seeks, splits without jumps and restores history", () => {
    const { container } = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    expect(screen.getByRole("button", { name: "画面手柄" })).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText("终点画面旋转"), { target: { value: "90" } });
    fireEvent.change(screen.getByLabelText("终点水平偏移"), { target: { value: "50" } });
    expect(clips()[0].visualMotion).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(clips()[0].visualMotion.end).toMatchObject({ offsetX: .5, rotationDegrees: 90 });
    expect(screen.getByRole("button", { name: "画面手柄" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "2" } });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ transform: "rotate(45deg)" });
    fireEvent.click(screen.getByRole("button", { name: "在播放头分割" }));
    expect(clips()[0].visualMotion.end).toMatchObject({ offsetX: .25, rotationDegrees: 45 });
    expect(clips()[1].visualTransform).toMatchObject({ offsetX: .25, rotationDegrees: 45 });
    expect(clips()[1].visualMotion.end.rotationDegrees).toBe(90);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "移除镜头运动" }));
    expect(clips()[0].visualMotion).toBeUndefined();
    expect(screen.getByRole("button", { name: "画面手柄" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0].visualMotion.end.rotationDegrees).toBe(90);
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0].visualMotion).toBeUndefined();
  });
  it.each(["", "181", "NaN", "Infinity"])("rejects invalid motion endpoint %s without changing timing", value => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("终点画面旋转"), { target: { value } });
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: "应用镜头运动" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(clips()[0].visualMotion).toBeUndefined(); expect(clips()[0].startSeconds).toBe(0);
  });
  it("applies rotation explicitly, preserves it through split/history and resets it", () => {
    const { container } = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("画面旋转"), { target: { value: "-45.5" } });
    expect(clips()[0].visualTransform).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0].visualTransform.rotationDegrees).toBe(-45.5);
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ transform: "rotate(-45.5deg)", transformOrigin: "50% 50%" });
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "在播放头分割" }));
    expect(clips().map((c: any) => c.visualTransform.rotationDegrees)).toEqual([-45.5, -45.5]);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    fireEvent.click(screen.getByRole("button", { name: "重置画面参数（待应用）" }));
    expect(clips()[0].visualTransform.rotationDegrees).toBe(-45.5);
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0].visualTransform).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0].visualTransform.rotationDegrees).toBe(-45.5);
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0].visualTransform).toBeUndefined();
  });
  it.each(["181", "-181", ""])("rejects invalid rotation %s without committing other edits", angle => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("画面旋转"), { target: { value: angle } });
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "1" } });
    fireEvent.submit(screen.getByRole("form", { name: "片段编辑" }));
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(clips()[0].startSeconds).toBe(0); expect(clips()[0].visualTransform).toBeUndefined();
  });
  it("applies picture fades, seeks their opacity and supports reset/history", () => {
    const { container } = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("画面淡入"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("画面淡出"), { target: { value: "1" } });
    expect(clips()[0].visualFadeInSeconds).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0]).toMatchObject({ visualFadeInSeconds: 1, visualFadeOutSeconds: 1 });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ opacity: 0 });
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: ".5" } });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ opacity: .5 });
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "3.5" } });
    expect(container.querySelector('.studio-visual-frame')).toHaveStyle({ opacity: .5 });
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0].visualFadeInSeconds).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0].visualFadeOutSeconds).toBe(1);
    fireEvent.change(screen.getByLabelText("画面淡入"), { target: { value: "0" } });
    fireEvent.change(screen.getByLabelText("画面淡出"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0].visualFadeInSeconds).toBeUndefined();
    expect(clips()[0].visualFadeOutSeconds).toBeUndefined();
  });
  it("rejects picture fade totals before committing time or picture changes", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("画面淡入"), { target: { value: "3" } });
    fireEvent.change(screen.getByLabelText("画面淡出"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(screen.getByRole("alert")).toHaveTextContent("合计不能超过片段时长");
    expect(clips()[0].startSeconds).toBe(0);
  });
  it("applies visual fields explicitly, preserves them through split/history and resets", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("水平偏移"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("画面缩放"), { target: { value: "50" } });
    fireEvent.change(screen.getByLabelText("裁剪左侧"), { target: { value: "50" } });
    expect(clips()[0].visualTransform).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    const transform = clips()[0].visualTransform;
    expect(transform).toEqual({ offsetX: .25, offsetY: 0, scale: .5, crop: { left: .5, right: 0, top: 0, bottom: 0 } });
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "在播放头分割" }));
    expect(clips().map((c: any) => c.visualTransform)).toEqual([transform, transform]);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    fireEvent.click(screen.getByRole("button", { name: "重置画面参数（待应用）" }));
    expect(clips()[0].visualTransform).toEqual(transform);
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0].visualTransform).toBeUndefined();
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0].visualTransform).toEqual(transform);
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0].visualTransform).toBeUndefined();
  });
  it("rejects opposing crop totals atomically", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("裁剪左侧"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("裁剪右侧"), { target: { value: "40" } });
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(screen.getByRole("alert")).toHaveTextContent("合计不超过 95%");
    expect(clips()[0]).toMatchObject({ startSeconds: 0 });
    expect(clips()[0].visualTransform).toBeUndefined();
  });
  it("persists mute/solo/lock and protects the clip editor", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "轨道设置：画面" }));
    fireEvent.click(screen.getByRole("button", { name: "静音" }));
    fireEvent.click(screen.getByRole("button", { name: "独奏" }));
    fireEvent.click(screen.getByRole("button", { name: "锁定轨道" }));
    expect(JSON.parse(screen.getByTestId("tracks").textContent!)[0]).toMatchObject({ muted: true, solo: true, locked: true });
    expect(screen.getByRole("button", { name: "删除轨道" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "关闭轨道设置" }));
    fireEvent.click(screen.getByRole("button", { name: "场景" }));
    expect(screen.getByRole("button", { name: "应用调整" })).toBeDisabled();
    expect(screen.getByText("轨道已锁定，请在轨道设置中解锁。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(screen.getByRole("button", { name: "应用调整" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(screen.getByRole("button", { name: "应用调整" })).toBeDisabled();
  });
  it("requires deletion confirmation and restores tracks and clips with undo", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "轨道设置：画面" }));
    fireEvent.click(screen.getByRole("button", { name: "删除轨道" }));
    expect(clips()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "取消删除" }));
    expect(screen.queryByRole("button", { name: "确认删除轨道" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "删除轨道" }));
    fireEvent.click(screen.getByRole("button", { name: "确认删除轨道" }));
    expect(clips()).toHaveLength(0); expect(screen.getByTestId("tracks").textContent).toBe("[]");
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()).toHaveLength(1); expect(screen.getByRole("button", { name: "轨道设置：画面" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" })); expect(clips()).toHaveLength(0);
  });
  it("disables track mutation during workflow execution", () => {
    render(<Editor locked />); fireEvent.click(screen.getByRole("button", { name: "轨道设置：画面" }));
    for (const name of ["静音", "独奏", "锁定轨道", "删除轨道"]) expect(screen.getByRole("button", { name })).toBeDisabled();
  });
  it("selects, applies explicit edits and undoes them", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByLabelText("片段起点"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("素材入点"), { target: { value: "1" } });
    expect(clips()[0].startSeconds).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "应用调整" }));
    expect(clips()[0]).toMatchObject({ startSeconds: 1, sourceInSeconds: 1 });
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));
    expect(clips()[0]).toMatchObject({ startSeconds: 0, sourceInSeconds: 0 });
    expect(screen.getByRole("button", { name: "撤销剪辑" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" }));
    expect(clips()[0]).toMatchObject({ startSeconds: 1, sourceInSeconds: 1 });
    expect(screen.getByRole("button", { name: "重做剪辑" })).toBeDisabled();
  });
  it("splits at the playhead and undo restores one original clip", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.change(screen.getByRole("slider", { name: "播放位置" }), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "在播放头分割" }));
    expect(clips()).toHaveLength(2); expect(clips()[1].sourceInSeconds).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" })); expect(clips()).toHaveLength(1);
  });
  it("keeps deletion undo available after the inspector disappears", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.click(screen.getByRole("button", { name: "删除片段" })); expect(clips()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" })); expect(clips()).toHaveLength(1);
  });
  it("disables undo after an external project revision", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.click(screen.getByRole("button", { name: "删除片段" }));
    expect(screen.getByRole("button", { name: "撤销剪辑" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "外部更新" }));
    expect(screen.getByRole("button", { name: "撤销剪辑" })).toBeDisabled();
  });
  it("locks all editing controls during workflow execution", () => {
    render(<Editor locked />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    expect(screen.getByRole("button", { name: "应用调整" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "删除片段" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "在播放头分割" })).toBeDisabled();
  });
  it("surfaces invalid split errors and preserves the timeline", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "场景" }));
    fireEvent.click(screen.getByRole("button", { name: "在播放头分割" }));
    expect(screen.getByRole("alert")).toHaveTextContent("至少一帧"); expect(clips()).toHaveLength(1);
  });
});
