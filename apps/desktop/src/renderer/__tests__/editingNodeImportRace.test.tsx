import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioTimeline } from "../videoStudio/editing/StudioTimeline";
import { readTimelineMediaDuration } from "../videoStudio/editing/timelineInsert";
vi.mock("../videoStudio/editing/timelineInsert", async actual => ({ ...await actual<typeof import("../videoStudio/editing/timelineInsert")>(), readTimelineMediaDuration: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
function fixture() {
  const p = createEmptyVideoProject({ id: "race", title: "Race", prompt: "Film", createdAt: "2026-11-12T00:00:00Z", initialRevisionId: "r1" });
  p.graph.nodes = [{ id: "source", title: "Video", capabilityId: "video.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, status: "succeeded", approval: "approved", outputAssetIds: ["a"] },
    { id: "edit", title: "Edit", capabilityId: "timeline.compose", capabilityVersion: "1", position: { x: 500, y: 0 }, inputs: {}, params: {}, status: "draft", approval: "required", outputAssetIds: [] }];
  p.assetIndex.a = { id: "a", name: "Video", kind: "video", uri: "https://media.example/a.mp4", createdAt: p.createdAt, provenance: { source: "generated", parentAssetIds: [] } };
  p.graph.edges = [{ id: "e", sourceNodeId: "source", sourcePortId: "video", targetNodeId: "edit", targetPortId: "media" }];
  const request = { id: "request", projectId: p.id, nodeId: "edit", assetIds: ["a"] };
  return { p, request };
}
describe("asynchronous editing input handoff", () => {
  it("does not apply metadata fetched against an older project revision", async () => {
    let resolve!: (duration: number) => void;
    vi.mocked(readTimelineMediaDuration).mockImplementation(() => new Promise(done => { resolve = done; }));
    const { p, request } = fixture(), edit = vi.fn(), settled = vi.fn();
    const view = render(<StudioTimeline project={p} onEdit={edit} batchInsertRequest={request} onBatchInsertSettled={settled} />);
    fireEvent.click(screen.getByRole("button", { name: "打开成片预览" }));
    view.rerender(<StudioTimeline project={{ ...p, headRevision: "newer" }} onEdit={edit} batchInsertRequest={request} onBatchInsertSettled={settled} />);
    resolve(3); await waitFor(() => expect(settled).toHaveBeenCalled());
    expect(edit).not.toHaveBeenCalled(); expect(screen.getByRole("alert")).toHaveTextContent("项目或输入素材已变化");
  });
  it("aborts metadata loading on dialog teardown and never appends afterwards", async () => {
    let signal: AbortSignal | undefined, resolve!: (duration: number) => void;
    vi.mocked(readTimelineMediaDuration).mockImplementation((_uri, _kind, received) => { signal = received; return new Promise(done => { resolve = done; }); });
    const { p, request } = fixture(), edit = vi.fn();
    const view = render(<StudioTimeline project={p} onEdit={edit} batchInsertRequest={request} />);
    view.unmount(); expect(signal?.aborted).toBe(true); resolve(3);
    await Promise.resolve(); await Promise.resolve(); expect(edit).not.toHaveBeenCalled();
  });
});
