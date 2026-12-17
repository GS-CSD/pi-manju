import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, type DiscoveredModel, type StudioNode } from "@jarvis/runtime/videoStudio/browser";
import { ShotContinuationPanel } from "../videoStudio/production/ShotContinuationPanel";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { ShotContinuationContext, ShotContinuationReply } from "../../shotContinuation";

vi.mock("../videoStudio/captureEndingFrame", () => ({ captureEndingFrame: vi.fn().mockResolvedValue({ dataUrl: "data:image/jpeg;base64,/9j/2Q==", seconds: 4.99, durationSeconds: 5 }) }));
afterEach(cleanup);
function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "Rain", prompt: "Test", createdAt: "2026-11-16T00:00:00Z", initialRevisionId: "r1" });
  const node: StudioNode = { id: "v1", title: "递信", capabilityId: "video.generate", capabilityVersion: "1", inputs: {}, params: {}, position: { x: 0, y: 0 }, status: "succeeded", approval: "required", outputAssetIds: ["video1"] };
  project.graph.nodes = [node]; project.assetIndex.video1 = { id: "video1", name: "Video", kind: "video", uri: "/api/jarvis/studio-media/p/j/v.mp4", createdAt: project.createdAt, provenance: { source: "generated", parentAssetIds: [] } };
  const models: DiscoveredModel[] = [{ connectionId: "deepseek", remoteId: "deepseek-flash", displayName: "DeepSeek V4.1", rawMetadata: {}, discoveredAt: project.createdAt, capabilities: [{ id: "chat.completions", verified: true, source: "manual" }] }];
  const context: ShotContinuationContext = { scriptNodeId: "script", sourceHash: "a".repeat(64), currentNodeId: "v1", nextNodeId: "v2", imageNodeId: "i2", currentEvidence: { lineStart: 2, lineEnd: 2, quote: "递信" },
    nextLineStart: 3, nextLineEnd: 3, totalLines: 3, lines: [{ line: 2, text: "递信" }, { line: 3, text: "旧友握住信封" }], currentTitle: "递信", nextTitle: "握信", currentPrompt: "递信", analysisContext: "" };
  const reply: ShotContinuationReply = { draft: { observedFrame: "旧友已拿到信封", alignment: "consistent", title: "握信", script: "旧友握住信封", imagePrompt: "蓝衣旧友握信", videoPrompt: "旧友握信看向巷口", dialogue: "", continuityNotes: "保留旧友手部位置", questions: [], lineStart: 3, lineEnd: 3, quote: "旧友握住信封" },
    proposal: { baseRevision: "r1", operations: [{ type: "setNodeParams", nodeId: "v2", params: { prompt: "握信" } }] } };
  const getShotContinuationContext = vi.fn().mockResolvedValue(context); const draftShotContinuation = vi.fn().mockResolvedValue(reply); const onReview = vi.fn();
  const props = { project, node, models, bridge: { getShotContinuationContext, draftShotContinuation } as unknown as VideoStudioBridge, disabled: false, onReview };
  return { props, getShotContinuationContext, draftShotContinuation, onReview };
}
describe("next-shot content UI", () => {
  it("shows the default capability and locates automatically without a feature toggle or paid call", async () => {
    const f = fixture(); const before = JSON.stringify(f.props.project);
    render(<ShotContinuationPanel {...f.props} />);
    expect(f.draftShotContinuation).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox")).toBeNull();
    await screen.findByText(/下一镜：握信/);
    const action = screen.getByRole("button", { name: "生成下一镜内容草案" }) as HTMLButtonElement;
    expect(action.disabled).toBe(false);
    expect(f.getShotContinuationContext).toHaveBeenCalledOnce();
    fireEvent.click(action);
    await screen.findByText("旧友已拿到信封");
    expect(f.draftShotContinuation).toHaveBeenCalledOnce();
    expect(f.onReview).not.toHaveBeenCalled(); expect(JSON.stringify(f.props.project)).toBe(before);
    fireEvent.click(screen.getByRole("button", { name: "送入现有画布审阅（不生成素材）" }));
    expect(f.onReview).toHaveBeenCalledOnce();
  });
  it("prepares automatically when the current video becomes available", async () => {
    const f = fixture();
    const view = render(<ShotContinuationPanel {...f.props} node={{ ...f.props.node, status: "draft", outputAssetIds: [] }} />);
    expect(screen.getByText("尾帧衔接下一镜")).toBeTruthy();
    expect(f.getShotContinuationContext).not.toHaveBeenCalled();
    view.rerender(<ShotContinuationPanel {...f.props} />);
    await screen.findByText(/下一镜：握信/);
    expect(f.getShotContinuationContext).toHaveBeenCalledOnce();
    expect(f.draftShotContinuation).not.toHaveBeenCalled();
  });
  it("blocks a proposal after the project revision changes", async () => {
    const f = fixture(); const view = render(<ShotContinuationPanel {...f.props} />);
    await screen.findByText(/下一镜：握信/);
    fireEvent.click(screen.getByRole("button", { name: "生成下一镜内容草案" }));
    await waitFor(() => expect(f.draftShotContinuation).toHaveBeenCalledOnce()); await screen.findByText("旧友已拿到信封");
    view.rerender(<ShotContinuationPanel {...f.props} project={{ ...f.props.project, headRevision: "r2" }} />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "送入现有画布审阅（不生成素材）" })).toBeNull());
    expect(f.onReview).not.toHaveBeenCalled();
  });
  it("does not send a model request when extraction finishes after a revision change", async () => {
    const f = fixture();
    const { captureEndingFrame } = await import("../videoStudio/captureEndingFrame");
    let resolveFrame!: (value: { dataUrl: string; seconds: number; durationSeconds: number }) => void;
    vi.mocked(captureEndingFrame).mockImplementationOnce(() => new Promise(resolve => { resolveFrame = resolve; }));
    const view = render(<ShotContinuationPanel {...f.props} />);
    await screen.findByText(/下一镜：握信/);
    fireEvent.click(screen.getByRole("button", { name: "生成下一镜内容草案" }));
    view.rerender(<ShotContinuationPanel {...f.props} project={{ ...f.props.project, headRevision: "r2" }} />);
    resolveFrame({ dataUrl: "data:image/jpeg;base64,/9j/2Q==", seconds: 4.99, durationSeconds: 5 });
    await screen.findByRole("button", { name: "生成下一镜内容草案" });
    expect(f.draftShotContinuation).not.toHaveBeenCalled();
  });
});
