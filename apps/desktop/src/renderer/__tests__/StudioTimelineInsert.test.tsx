import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioTimelineInsert } from "../videoStudio/editing/StudioTimelineInsert";
import { readTimelineMediaDuration } from "../videoStudio/editing/timelineInsert";
vi.mock("../videoStudio/editing/timelineInsert", async original => ({ ...await original<object>(), readTimelineMediaDuration: vi.fn() }));
function project() {
  const p = createEmptyVideoProject({ id: "p", title: "P", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
  for (const kind of ["image", "audio", "video"] as const) p.assetIndex[kind] = { id: kind, kind, name: kind, uri: `blob:${kind}`, createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  return p;
}
afterEach(() => { cleanup(); vi.resetAllMocks(); });
describe("timeline insertion dialog", () => {
  it("adds images with explicit duration without probing or model calls", () => {
    const commit = vi.fn(); const close = vi.fn();
    render(<StudioTimelineInsert project={project()} disabled={false} commit={commit} close={close} />);
    fireEvent.change(screen.getByLabelText("图片停留时长"), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "确认加入" }));
    expect(commit.mock.calls[0][0][1]).toMatchObject({ type: "addClip", clip: { assetId: "image", sourceOutSeconds: 4 } });
    expect(close).toHaveBeenCalled(); expect(readTimelineMediaDuration).not.toHaveBeenCalled();
  });
  it("waits for audio metadata and can create a music track", async () => {
    vi.mocked(readTimelineMediaDuration).mockResolvedValue(6.25); const commit = vi.fn();
    render(<StudioTimelineInsert project={project()} disabled={false} commit={commit} close={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("时间线素材"), { target: { value: "audio" } });
    fireEvent.change(screen.getByLabelText("音频用途"), { target: { value: "music" } });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("6.25"));
    fireEvent.click(screen.getByRole("button", { name: "确认加入" }));
    expect(commit.mock.calls[0][0][0]).toMatchObject({ track: { kind: "music" } });
    expect(commit.mock.calls[0][0][1]).toMatchObject({ clip: { sourceOutSeconds: 6.25 } });
  });
  it("ignores a stale duration after switching assets and aborts on close", async () => {
    let finish!: (value: number) => void;
    vi.mocked(readTimelineMediaDuration).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockImplementationOnce(() => new Promise(() => {}));
    const view = render(<StudioTimelineInsert project={project()} disabled={false} commit={vi.fn()} close={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("时间线素材"), { target: { value: "audio" } });
    const firstSignal = vi.mocked(readTimelineMediaDuration).mock.calls[0][2];
    fireEvent.change(screen.getByLabelText("时间线素材"), { target: { value: "video" } });
    expect(firstSignal.aborted).toBe(true);
    await act(async () => finish(50)); expect(screen.getByRole("button", { name: "确认加入" })).toBeDisabled();
    const secondSignal = vi.mocked(readTimelineMediaDuration).mock.calls[1][2]; view.unmount(); expect(secondSignal.aborted).toBe(true);
  });
  it("shows metadata failures, retries only on request, and never fabricates a duration", async () => {
    vi.mocked(readTimelineMediaDuration).mockRejectedValueOnce(new Error("无法读取素材时长")).mockResolvedValueOnce(2);
    render(<StudioTimelineInsert project={project()} disabled={false} commit={vi.fn()} close={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("时间线素材"), { target: { value: "video" } });
    await screen.findByRole("alert"); expect(screen.getByRole("button", { name: "确认加入" })).toBeDisabled();
    expect(readTimelineMediaDuration).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "重新读取" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "确认加入" })).toBeEnabled());
  });
  it("uses known metadata without a new request and honors workflow lock", () => {
    const p = project(); p.assetIndex.audio.durationSeconds = 5;
    const view = render(<StudioTimelineInsert project={p} disabled={false} commit={vi.fn()} close={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("时间线素材"), { target: { value: "audio" } });
    expect(screen.getByRole("status")).toHaveTextContent("5.00"); expect(readTimelineMediaDuration).not.toHaveBeenCalled();
    view.rerender(<StudioTimelineInsert project={p} disabled commit={vi.fn()} close={vi.fn()} />);
    expect(screen.getByRole("button", { name: "确认加入" })).toBeDisabled();
  });
  it("shows an empty state when there are no supported media assets", () => {
    const p = project(); p.assetIndex = {};
    render(<StudioTimelineInsert project={p} disabled={false} commit={vi.fn()} close={vi.fn()} />);
    expect(screen.getByText(/暂无可编排素材/)).toBeInTheDocument(); expect(screen.queryByRole("button", { name: "确认加入" })).not.toBeInTheDocument();
  });
});
