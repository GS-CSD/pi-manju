// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createEmptyVideoProject, planImageBlaster } from "@jarvis/runtime/videoStudio/browser";
import { ImageBlasterPanel } from "../videoStudio/ImageBlasterPanel";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import type { ImageBlasterJob } from "../../imageBlasterJobs";
import type { PiToolApproval } from "../../agent/tools/approvals";

afterEach(cleanup);
function fixture() {
  const project = createEmptyVideoProject({ id: "p", title: "Room", prompt: "Room", createdAt: "2026-01-01", initialRevisionId: "r1" });
  project.assetIndex.source = { id: "source", kind: "image", name: "Room PNG", uri: "file:///tmp/outputs/p/source/image.png", createdAt: project.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  const plan = planImageBlaster(project, { projectId: "p", sourceAssetId: "source", environmentPrompt: "Room", objects: [] });
  const job: ImageBlasterJob = { id: "blast_abc", projectId: "p", sourceAssetId: "source", sourceRevision: "r1", workKey: "a".repeat(64), step: plan.steps[0], status: "queued", artifacts: [], createdAt: "2026-01-01", updatedAt: "2026-01-01", version: 1 };
  const bridge = {
    getImageBlasterDraft: vi.fn().mockResolvedValue(undefined),
    saveImageBlasterDraft: vi.fn().mockResolvedValue({ version: 1 }),
    getImageBlasterStatus: vi.fn().mockResolvedValue({ falConfigured: true, worldlabsConfigured: true, allowedHosts: ["cdn.example"] }),
    listImageBlasterJobs: vi.fn().mockResolvedValue([]), getImageBlasterApprovals: vi.fn().mockResolvedValue([]),
    resolveImageBlasterApproval: vi.fn().mockResolvedValue(undefined), startImageBlaster: vi.fn().mockResolvedValue(job),
    importImageBlasterSource: vi.fn().mockResolvedValue(project.assetIndex.source),
    setImageBlasterKey: vi.fn().mockResolvedValue(undefined), pollImageBlaster: vi.fn().mockResolvedValue(job), cancelImageBlaster: vi.fn().mockResolvedValue(job)
  };
  const props = { project, bridge: bridge as unknown as VideoStudioBridge, disabled: false, beforeStart: vi.fn(async () => true), onImport: vi.fn(), onAttach: vi.fn(), close: vi.fn() };
  return { project, plan, job, bridge, props };
}

describe("Image Blaster Studio panel", () => {
  it("shows the world plan without generating", async () => {
    const { props, bridge } = fixture(); render(<ImageBlasterPanel {...props} />);
    await waitFor(() => expect(bridge.getImageBlasterStatus).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Image Blaster 图片转 3D" })).toBeTruthy();
    await waitFor(() => expect((screen.getByRole("button", { name: "审阅并提交 world" }) as HTMLButtonElement).disabled).toBe(false));
    expect(bridge.startImageBlaster).not.toHaveBeenCalled();
  });
  it("saves the project before submitting exactly one reviewed step", async () => {
    const { props, bridge } = fixture(); render(<ImageBlasterPanel {...props} />);
    const button = screen.getByRole("button", { name: "审阅并提交 world" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(bridge.startImageBlaster).toHaveBeenCalledTimes(1));
    expect(props.beforeStart).toHaveBeenCalledTimes(1);
    expect(bridge.startImageBlaster.mock.calls[0][0]).toMatchObject({ expectedRevision: "r1", stepId: "world", dependencyJobIds: [], config: { sourceAssetId: "source" } });
  });
  it("does not submit when project persistence fails", async () => {
    const { props, bridge } = fixture(); props.beforeStart.mockResolvedValue(false); render(<ImageBlasterPanel {...props} />);
    const button = screen.getByRole("button", { name: "审阅并提交 world" });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false)); fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("未能保存"));
    expect(bridge.startImageBlaster).not.toHaveBeenCalled();
  });
  it("shows content-bound approval and never approves it automatically", async () => {
    const { props, bridge } = fixture();
    const approval: PiToolApproval = { id: "approval", requestId: "req", projectId: "p", baseRevision: "r1", tool: "image_blaster_generate", label: "批准单步图片上传与付费生成", input: { destination: "queue.fal.run", cost: "费用未知" }, createdAt: "2026-01-01", expiresAt: "2026-01-01" };
    bridge.getImageBlasterApprovals.mockResolvedValue([approval]);
    render(<ImageBlasterPanel {...props} />);
    await screen.findByText("批准单步图片上传与付费生成");
    expect(bridge.resolveImageBlasterApproval).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "拒绝此步骤" }));
    await waitFor(() => expect(bridge.resolveImageBlasterApproval).toHaveBeenCalledWith({ id: "approval", projectId: "p", baseRevision: "r1", decision: "reject" }));
  });
  it("refuses generation when the host has no download allowlist", async () => {
    const { props, bridge } = fixture(); bridge.getImageBlasterStatus.mockResolvedValue({ falConfigured: true, worldlabsConfigured: true, allowedHosts: [] });
    render(<ImageBlasterPanel {...props} />);
    await waitFor(() => expect(bridge.getImageBlasterStatus).toHaveBeenCalled());
    expect((screen.getByRole("button", { name: "审阅并提交 world" }) as HTMLButtonElement).disabled).toBe(true);
    expect(bridge.startImageBlaster).not.toHaveBeenCalled();
  });
  it("rejects an old draft that asks for a removed mesh backend", async () => {
    const { props, bridge } = fixture();
    bridge.getImageBlasterDraft.mockResolvedValue({ version: 3, config: { projectId: "p", sourceAssetId: "source", environmentPrompt: "Saved room", objects: [{ id: "stable-chair", prompt: "Saved chair" }], faceCount: 60000, enablePbr: false } });
    render(<ImageBlasterPanel {...props} />);
    await waitFor(() => expect((screen.getByLabelText("静态环境描述") as HTMLTextAreaElement).value).toBe("Saved room"));
    expect(screen.queryByRole("button", { name: "审阅并提交 world" })).toBeNull();
    expect(bridge.startImageBlaster).not.toHaveBeenCalled();
  });
  it("clears the password field after storing an independent key", async () => {
    const { props, bridge } = fixture(); render(<ImageBlasterPanel {...props} />);
    fireEvent.click(screen.getByText("API Key 与下载域名配置"));
    fireEvent.change(screen.getByLabelText("Image Blaster API Key"), { target: { value: "private-test-key" } });
    fireEvent.click(screen.getByRole("button", { name: "保存独立 Key" }));
    await waitFor(() => expect(bridge.setImageBlasterKey).toHaveBeenCalledWith({ provider: "worldlabs", key: "private-test-key" }));
    expect((screen.getByLabelText("Image Blaster API Key") as HTMLInputElement).value).toBe("");
  });
});
