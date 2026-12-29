import {transitionLength} from '../videoStudio/editing/CutAdvice';
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { applyProjectPatch, createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioTimeline } from "../videoStudio/editing/StudioTimeline";
function Editor({ chain = false }: { chain?: boolean }) {
  const [project, setProject] = useState(() => {
    const p = createEmptyVideoProject({ id: "ui-dissolve", title: "Test", prompt: "Test", initialRevisionId: "r0", createdAt: "2026-09-08T00:00:00.000Z" });
    p.timeline.tracks = [{ id: "v", title: "画面", kind: "video", exclusive: true }];
    for (const [i, id] of (chain ? ["a", "b", "c"] : ["a", "b"]).entries()) {
      p.assetIndex[id] = { id, name: id, kind: "image", uri: `https://example.test/${id}.png`, createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
      p.timeline.clips.push({ id, assetId: id, trackId: "v", startSeconds: i * 2, sourceInSeconds: 0, sourceOutSeconds: 2 });
    }
    return p;
  });
  return <><output data-testid="state">{JSON.stringify(project.timeline.clips)}</output><StudioTimeline project={project} onEdit={(operations, baseRevision) => {
    const next = applyProjectPatch(project, { baseRevision, operations }, new Map(), { revisionId: project.headRevision + "n", now: project.createdAt }).project;
    setProject(next); return next.headRevision;
  }} /></>;
}
const clips = () => JSON.parse(screen.getByTestId("state").textContent!);
afterEach(() => { cleanup(); localStorage.clear(); });
describe("dissolve editor", () => {
  it("edits both transitions of a middle clip and requires tail consent", () => {
    const { container } = render(<Editor chain />);
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" }));
    fireEvent.click(screen.getByRole("button", { name: "a" }));
    fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" }));
    expect(screen.getByRole("alert")).toHaveTextContent("确认移动");expect(clips().map((c: any) => c.startSeconds)).toEqual([0,2,3.5]);
    fireEvent.click(screen.getByRole("checkbox", { name: /移动后续关联片段/ }));
    fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" }));
    expect(clips().map((c: any) => c.startSeconds)).toEqual([0,1.5,3]);
    expect(container.querySelector('[data-clip-id="b"]')).toHaveClass("is-dissolve-incoming");
    expect(container.querySelector('[data-clip-id="c"]')).not.toHaveClass("is-dissolve-incoming");
    fireEvent.click(screen.getByRole("button", { name: "b" }));
    expect(screen.getByText(/叠化来自/)).toBeInTheDocument();expect(screen.getByRole("button", { name: "单独应用叠化" })).toBeEnabled();
    fireEvent.change(screen.getByLabelText("镜头叠化时长"), { target: { value: ".75" } });fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" }));
    expect(clips()[2].startSeconds).toBe(2.75);
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" }));expect(clips()[2].startSeconds).toBe(3);
  });
  it("applies explicitly, exposes both weighted layers, undoes/redoes and removes", () => {
    const { container } = render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "a" }));
    fireEvent.change(screen.getByLabelText("镜头叠化时长"), { target: { value: "1" } }); expect(clips()[1].startSeconds).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" })); expect(clips()[1].startSeconds).toBe(1);
    expect(screen.getByRole("button", { name: "在播放头分割" })).toBeDisabled(); expect(screen.getByRole("button", { name: "删除片段" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("播放位置"), { target: { value: "1.5" } });
    const frames = container.querySelectorAll('.studio-visual-frame'); expect(frames).toHaveLength(2);
    for (const frame of frames) expect(frame).toHaveStyle({ opacity: .5, mixBlendMode: 'plus-lighter' });
    fireEvent.click(screen.getByRole("button", { name: "撤销剪辑" })); expect(clips()[1].startSeconds).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "重做剪辑" })); expect(clips()[1].startSeconds).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "移除叠化并恢复首尾相接" })); expect(clips()[1].startSeconds).toBe(2); expect(clips()[0].dissolveTo).toBeUndefined();
  });
  it("rejects oversized overlap and explains incoming connections", () => {
    render(<Editor />); fireEvent.click(screen.getByRole("button", { name: "a" }));
    fireEvent.change(screen.getByLabelText("镜头叠化时长"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" })); expect(screen.getByRole("alert")).toBeInTheDocument(); expect(clips()[1].startSeconds).toBe(2);
    fireEvent.change(screen.getByLabelText("镜头叠化时长"), { target: { value: "1" } }); fireEvent.click(screen.getByRole("button", { name: "单独应用叠化" }));
    fireEvent.click(screen.getByRole("button", { name: "b" })); expect(screen.getByText(/叠化来自/)).toBeInTheDocument(); expect(screen.queryByRole("button", { name: "单独应用叠化" })).not.toBeInTheDocument();
  });
});
it('keeps distant assets out of local analysis and honors input focus for edit shortcuts',()=>{
  render(<Editor/>);
  fireEvent.click(screen.getByRole('button',{name:'a'}));
  expect(screen.queryByText('分析相邻镜头')).toBeNull();
  const apply=screen.getByRole('button',{name:'单独应用叠化'});
  fireEvent.click(apply);
  const press=(target:HTMLElement,shift=false)=>fireEvent.keyDown(target,{key:'z',ctrlKey:true,shiftKey:shift});
  press(screen.getByLabelText('镜头叠化时长'));expect(clips()[1].startSeconds).toBe(1.5);
  press(screen.getByRole('button',{name:'撤销剪辑'}));expect(clips()[1].startSeconds).toBe(2);
  press(screen.getByRole('button',{name:'重做剪辑'}),true);expect(clips()[1].startSeconds).toBe(1.5);
});
it('suggests whole frames only when both sources and the difference allow it',()=>{
  expect(transitionLength(77,3,3,30)).toBe(.3);
  expect(transitionLength(20,3,3,30)).toBe(0);
  expect(transitionLength(77,.1,3,30)).toBe(0);
  expect(transitionLength(44,1,1,24)).toBe(7/24);
});
