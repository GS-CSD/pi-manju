import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { StudioSubtitleTools } from "../videoStudio/editing/StudioSubtitleTools";
import { saveLocalAssetFiles } from "../videoStudio/localAssetStore";
vi.mock("../videoStudio/localAssetStore", () => ({ saveLocalAssetFiles: vi.fn() }));
const project = () => createEmptyVideoProject({ id: "p", title: "P", prompt: "test", createdAt: "2026-09-08T00:00:00.000Z", initialRevisionId: "r" });
const file = () => ({ name: "example.srt", size: 60, arrayBuffer: async () => new TextEncoder().encode("1\n00:00:00,000 --> 00:00:01,000\nHello").buffer });
async function readFile() {
  fireEvent.change(screen.getByLabelText("导入字幕文件"), { target: { files: [file()] } });
  await screen.findByRole("button", { name: "确认加入字幕轨" });
}
afterEach(() => { cleanup(); vi.resetAllMocks(); });
describe("subtitle staging UI", () => {
  it("requires confirmation, persists bytes first, and uses the latest commit handler", async () => {
    const oldCommit = vi.fn(); const latestCommit = vi.fn(); const close = vi.fn(); const p = project();
    let finish!: () => void; vi.mocked(saveLocalAssetFiles).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const view = render(<StudioSubtitleTools project={p} disabled={false} commit={oldCommit} close={close} />);
    await readFile(); expect(oldCommit).not.toHaveBeenCalled(); expect(saveLocalAssetFiles).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认加入字幕轨" }));
    expect(oldCommit).not.toHaveBeenCalled();
    view.rerender(<StudioSubtitleTools project={p} disabled={false} commit={latestCommit} close={close} />);
    await act(async () => finish());
    expect(oldCommit).not.toHaveBeenCalled(); expect(latestCommit).toHaveBeenCalledOnce(); expect(close).toHaveBeenCalled();
    expect(latestCommit.mock.calls[0][0][2]).toMatchObject({ type: "addClip", clip: { captionText: "Hello" } });
  });
  it("does not commit if storage fails", async () => {
    vi.mocked(saveLocalAssetFiles).mockRejectedValue(new Error("存储不可用")); const commit = vi.fn();
    render(<StudioSubtitleTools project={project()} disabled={false} commit={commit} close={vi.fn()} />);
    await readFile(); fireEvent.click(screen.getByRole("button", { name: "确认加入字幕轨" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("存储不可用"); expect(commit).not.toHaveBeenCalled();
  });
  it.each(["locked", "unmounted"])("does not commit after the workspace becomes %s", async mode => {
    let finish!: () => void; vi.mocked(saveLocalAssetFiles).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const p = project(); const commit = vi.fn(); const close = vi.fn();
    const view = render(<StudioSubtitleTools project={p} disabled={false} commit={commit} close={close} />);
    await readFile(); fireEvent.click(screen.getByRole("button", { name: "确认加入字幕轨" }));
    if (mode === "locked") view.rerender(<StudioSubtitleTools project={p} disabled commit={commit} close={close} />); else view.unmount();
    await act(async () => finish()); expect(commit).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
  it("rejects invalid files without a write or partially staged cues", async () => {
    render(<StudioSubtitleTools project={project()} disabled={false} commit={vi.fn()} close={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("导入字幕文件"), { target: { files: [{ ...file(), size: 3000000 }] } });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("2 MB"));
    expect(screen.queryByRole("button", { name: "确认加入字幕轨" })).not.toBeInTheDocument(); expect(saveLocalAssetFiles).not.toHaveBeenCalled();
  });
});
