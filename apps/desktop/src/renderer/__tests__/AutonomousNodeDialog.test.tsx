import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type DiscoveredModel } from "@jarvis/runtime/videoStudio/browser";
import { AutonomousNodeDialog } from "../videoStudio/agents/AutonomousNodeDialog";
import type { VideoStudioBridge } from "../../videoStudioBridge";

afterEach(cleanup);
function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "test", prompt: "robot", initialRevisionId: "r", createdAt: "2026-09-09T00:00:00.000Z" });
  project.graph.nodes.push({ id: "n", title: "image", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "robot" }, approval: "required", status: "draft", outputAssetIds: [], providerBinding: { connectionId: "relay", modelId: "image", operationId: "image.generate" } });
  const models = [
    { connectionId: "relay", remoteId: "planner", displayName: "Planner", capabilities: [{ id: "chat.completions", verified: true }] },
    { connectionId: "relay", remoteId: "image", displayName: "Image", capabilities: [{ id: "image.generate", verified: true }] }
  ] as DiscoveredModel[];
  const bridge = { listAutonomousNodes: vi.fn().mockResolvedValue([]), startAutonomousNode: vi.fn().mockRejectedValue(new Error("not submitted")) } as unknown as VideoStudioBridge;
  return { project, models, bridge, nodeId: "n", onClose: vi.fn(), onApply: vi.fn() };
}
describe("node autonomous approval", () => {
  it("never starts on open and requires budgets, tools and explicit approval", async () => {
    const props = fixture(); render(<AutonomousNodeDialog {...props} />);
    await waitFor(() => expect(props.bridge.listAutonomousNodes).toHaveBeenCalled());
    const start = screen.getByRole("button", { name: "批准并启动自主 Agent" });
    expect(start).toBeDisabled(); expect(props.bridge.startAutonomousNode).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("自主控制模型"), { target: { value: "relay/planner" } });
    fireEvent.click(screen.getByLabelText("Image"));
    for (const label of ["总金额预留（微单位）", "每次规划／评估预留（微单位）", "每次生成预留（微单位）"]) fireEvent.change(screen.getByLabelText(label), { target: { value: "1000" } });
    expect(start).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/我批准以上工具/)); expect(start).toBeEnabled(); fireEvent.click(start);
    await waitFor(() => expect(props.bridge.startAutonomousNode).toHaveBeenCalledTimes(1));
    expect(vi.mocked(props.bridge.startAutonomousNode!).mock.calls[0][0]).toMatchObject({ approved: true, modelIds: ["image"], evaluateImages: false, controller: { modelId: "planner" } });
    expect(props.project.graph.nodes[0].approval).toBe("required");
  });
  it("blocks startup when the server cannot read prior run state", async () => {
    const props = fixture(); vi.mocked(props.bridge.listAutonomousNodes!).mockRejectedValue(new Error("old server"));
    render(<AutonomousNodeDialog {...props} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取");
    expect(screen.getByRole("button", { name: "批准并启动自主 Agent" })).toBeDisabled();
  });
  it("Escape closes only the UI, without cancelling or restarting a run", async () => {
    const props = fixture(); render(<AutonomousNodeDialog {...props} />);
    await waitFor(() => expect(props.bridge.listAutonomousNodes).toHaveBeenCalled());
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(props.onClose).toHaveBeenCalledOnce(); expect(props.bridge.startAutonomousNode).not.toHaveBeenCalled();
  });
});
