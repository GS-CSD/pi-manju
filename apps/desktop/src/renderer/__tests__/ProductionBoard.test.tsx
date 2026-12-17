import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, enableProduction } from "@jarvis/runtime/videoStudio/browser";
import { ProductionBoard } from "../videoStudio/production/ProductionBoard";
afterEach(cleanup);
const createProject = () => createEmptyVideoProject({ id: "product", title: "Product", prompt: "Product ad", createdAt: new Date().toISOString(), initialRevisionId: "initial" });
describe("production board", () => {
  it("does not enable governance, generate assets or edit the project on mount", () => {
    const onChange = vi.fn(); const project = createProject();
    render(<ProductionBoard project={project} disabled={false} close={vi.fn()} onChange={onChange} />);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("启用生产审批"));
    expect(onChange).toHaveBeenCalledOnce();
    expect(onChange.mock.calls[0][0].production.reviews).toEqual([]);
    expect(project.production).toBeUndefined();
  });
  it("appends a draft Blender/video pipeline only after the user's explicit click", () => {
    const onChange = vi.fn();
    render(<ProductionBoard project={createProject()} disabled={false} close={vi.fn()} onChange={onChange} />);
    fireEvent.click(screen.getByText("追加产品 3D 流程（不执行）"));
    const next = onChange.mock.calls[0][0];
    expect(next.graph.nodes).toHaveLength(5);
    expect(next.graph.nodes.some((node: { capabilityId: string }) => node.capabilityId === "blender.video")).toBe(true);
    expect(next.production.reviews).toEqual([]);
  });
  it("disables all approvals and project mutations while execution is active", () => {
    const onChange = vi.fn();
    render(<ProductionBoard project={enableProduction(createProject())} disabled close={vi.fn()} onChange={onChange} />);
    expect((screen.getByText("批准方案与报价") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByText("追加产品 3D 流程（不执行）"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
