import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectCover } from "../videoStudio/projects/ProjectCover";
import { loadLocalAssetFile } from "../videoStudio/localAssetStore";
vi.mock("../videoStudio/localAssetStore", () => ({ loadLocalAssetFile: vi.fn() }));
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); });
describe("project-scoped cover previews", () => {
  it("uses the trusted image proxy without loading browser imports", () => {
    render(<ProjectCover projectId="a" assetId="cover" uri="file:///root/.jarvis-video-studio-preview/outputs/a/j/c.png" title="A" />);
    expect(screen.getByRole("img")).toHaveAttribute("src", "/api/jarvis/studio-image/a/j/c.png"); expect(loadLocalAssetFile).not.toHaveBeenCalled();
  });
  it("loads imported images only from the matching project and revokes its object URL", async () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:local-cover"), revokeObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    vi.mocked(loadLocalAssetFile).mockResolvedValue(new Blob(["png"], { type: "image/png" }));
    const view = render(<ProjectCover projectId="a" assetId="cover" title="A" />);
    expect(await screen.findByRole("img")).toHaveAttribute("src", "blob:local-cover"); expect(loadLocalAssetFile).toHaveBeenCalledWith("a", "cover"); view.unmount(); expect(revokeObjectURL).toHaveBeenCalledWith("blob:local-cover");
  });
  it("drops late import results from another project", async () => {
    let finish!: (blob: Blob) => void; const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.mocked(loadLocalAssetFile).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const view = render(<ProjectCover key="a" projectId="a" assetId="cover" title="A" />); view.rerender(<ProjectCover key="b" projectId="b" assetId="cover" title="B" />);
    finish(new Blob(["png"], { type: "image/png" })); await waitFor(() => expect(loadLocalAssetFile).toHaveBeenCalledWith("b", "cover")); expect(createObjectURL).not.toHaveBeenCalled(); expect(screen.queryByRole("img")).toBeNull();
  });
  it("does not embed imported active SVG documents", async () => {
    const createObjectURL = vi.fn(); vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() }); vi.mocked(loadLocalAssetFile).mockResolvedValue(new Blob(["<svg/>"], { type: "image/svg+xml" }));
    render(<ProjectCover projectId="a" assetId="cover" title="A" />); await waitFor(() => expect(loadLocalAssetFile).toHaveBeenCalled()); expect(createObjectURL).not.toHaveBeenCalled();
  });
});
