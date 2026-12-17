import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { DirectorWorkbench } from "../videoStudio/DirectorWorkbench";
afterEach(cleanup);
const project=()=>createEmptyVideoProject({id:"p",title:"Test",prompt:"Test",createdAt:"2026-10-30T00:00:00Z",initialRevisionId:"r"});
describe("director explicit review",()=>{
 it("does not modify project until preview and explicit apply",()=>{
  const apply=vi.fn(),p=project();render(<DirectorWorkbench project={p} disabled={false} close={vi.fn()} apply={apply}/>);
  fireEvent.change(screen.getByLabelText("镜头1画面/动作"),{target:{value:"人物推门进入"}});expect(apply).not.toHaveBeenCalled();fireEvent.click(screen.getByText("生成差异预览（不调用模型）"));expect(screen.getByLabelText("导演草案差异")).toBeInTheDocument();expect(apply).not.toHaveBeenCalled();fireEvent.click(screen.getByText("确认应用导演草案（不生成）"));expect(apply).toHaveBeenCalledTimes(1);expect(apply.mock.calls[0][0].operations[0].node.approval).toBe("required");expect(p.graph.nodes).toHaveLength(0);
 });
 it("rejects missing shot content and clears review on edit",()=>{
  render(<DirectorWorkbench project={project()} disabled={false} close={vi.fn()} apply={vi.fn()}/>);fireEvent.click(screen.getByText("生成差异预览（不调用模型）"));expect(screen.getByRole("alert")).toBeInTheDocument();fireEvent.change(screen.getByLabelText("镜头1画面/动作"),{target:{value:"转身"}});fireEvent.click(screen.getByText("生成差异预览（不调用模型）"));fireEvent.change(screen.getByLabelText("镜头1运镜"),{target:{value:"推进"}});expect(screen.queryByLabelText("导演草案差异")).not.toBeInTheDocument();
 });
 it("locks configuration while execution is busy",()=>{
  render(<DirectorWorkbench project={project()} disabled={true} close={vi.fn()} apply={vi.fn()}/>);expect(screen.getByText("生成差异预览（不调用模型）")).toBeDisabled();expect(screen.getByLabelText("镜头1画面/动作")).toBeDisabled();
 });
});
