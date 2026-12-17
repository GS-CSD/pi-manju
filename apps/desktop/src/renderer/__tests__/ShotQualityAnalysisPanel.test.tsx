import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { DiscoveredModel, StudioAsset, StudioNode } from "@jarvis/runtime/videoStudio/browser";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { ShotQualityAnalysisPanel } from "../videoStudio/production/ShotQualityAnalysisPanel";

vi.mock("../videoStudio/sampleVideoFrames", () => ({ sampleVideoFrames: vi.fn().mockResolvedValue([{ seconds: 1, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }]) }));
afterEach(() => { cleanup(); localStorage.clear(); });
const node = { id: "shot", title: "镜头 1", capabilityId: "video.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: { prompt: "蓝衣女子右手递信", duration: 5 }, status: "succeeded", approval: "approved", outputAssetIds: ["video"] } as StudioNode;
const video = { id: "video", name: "镜头 1.mp4", kind: "video", uri: "file:///tmp/.jarvis-video-studio-preview/outputs/p/j/shot.mp4", durationSeconds: 5, createdAt: "2026-11-15T00:00:00Z", provenance: { source: "generated", parentAssetIds: [] } } as StudioAsset;
const models = [{ connectionId: "deepseek", remoteId: "deepseek-flash", displayName: "DeepSeek V4.1 Flash", rawMetadata: {}, capabilities: [{ id: "chat.completions", verified: true, source: "manual" }], discoveredAt: "2026-11-15T00:00:00Z" }] as DiscoveredModel[];

describe("ShotQualityAnalysisPanel", () => {
  it("keeps analysis off and makes no model call by default", () => {
    const analyzeShot = vi.fn();
    render(<ShotQualityAnalysisPanel projectId="p" node={node} videos={[video]} models={models} bridge={{ analyzeShot } as unknown as VideoStudioBridge} disabled={false} />);
    expect((screen.getByLabelText("启用按需分析") as HTMLInputElement).checked).toBe(false); expect(screen.queryByRole("button", { name: "分析关键帧" })).toBeNull(); expect(analyzeShot).not.toHaveBeenCalled();
  });
  it("requires opt-in, model choice, and image-input confirmation before analyzing", async () => {
    const result = { summary: "有一处手部问题", issues: [{ seconds: 1, category: "手部", severity: "medium", detail: "手部动作不符", suggestion: "固定右手" }], totalTokens: 20 };
    const analyzeShot = vi.fn().mockResolvedValue(result);
    render(<ShotQualityAnalysisPanel projectId="p" node={node} videos={[video]} models={models} bridge={{ analyzeShot } as unknown as VideoStudioBridge} disabled={false} />);
    fireEvent.click(screen.getByLabelText("启用按需分析"));
    fireEvent.change(screen.getByLabelText("镜头分析模型"), { target: { value: "deepseek/deepseek-flash" } });
    const action = screen.getByRole("button", { name: "分析关键帧" }) as HTMLButtonElement; expect(action.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("我确认所选模型支持图片输入，并同意发送 3 张关键帧")); fireEvent.click(action);
    await waitFor(() => expect(analyzeShot).toHaveBeenCalledOnce());
    expect(analyzeShot.mock.calls[0][0]).toMatchObject({ connectionId: "deepseek", modelId: "deepseek-flash", durationSeconds: 5, confirmedImageInput: true });
    expect(await screen.findByText("有一处手部问题")).toBeTruthy(); expect(screen.getByText(/1.0s · 手部/)).toBeTruthy();
    expect(localStorage.getItem("jarvis.videoStudio.shotQuality.v1")).toContain("有一处手部问题");
    fireEvent.click(screen.getByLabelText("启用按需分析"));
    expect((screen.getByLabelText("启用按需分析") as HTMLInputElement).checked).toBe(false);
    expect(localStorage.getItem("jarvis.videoStudio.shotQuality.v1")).toContain("有一处手部问题");
    expect(node.status).toBe("succeeded");
  });
});
