// @vitest-environment-options {"url":"http://127.0.0.1:60219"}
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { VideoStudioBridge } from "../../videoStudioBridge";
import { App } from "../App";
import { createStudioPreviewBridge } from "../videoStudio/previewBridge";

function markFrontendDev() {
  const meta = document.createElement("meta");
  meta.name = "pi-manju-mode";
  meta.content = "frontend-dev";
  document.head.append(meta);
}

function openProjects() {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "进入项目中心" }));
}

afterEach(() => {
  cleanup();
  document.querySelector('meta[name="pi-manju-mode"]')?.remove();
  delete window.jarvis;
  localStorage.clear();
  vi.unstubAllGlobals();
});

it("uses the gateway at the same origin only without the frontend-dev marker", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ result: { projects: [], warnings: [] } }));
  vi.stubGlobal("fetch", fetch);
  await createStudioPreviewBridge()?.loadProjectLibrary?.({ projects: [] });
  expect(fetch).toHaveBeenCalledWith("/api/jarvis/video-studio", expect.objectContaining({ method: "POST" }));
  fetch.mockClear();
  markFrontendDev();
  expect(createStudioPreviewBridge()).toBeUndefined();
  openProjects();
  expect(screen.getByText(/corepack pnpm start/)).toBeInTheDocument();
  expect(screen.queryByText(/数据库|正在读取项目目录|还没有项目/)).toBeNull();
  expect(screen.getByRole("button", { name: "新建项目" })).toBeDisabled();
  expect(fetch).not.toHaveBeenCalled();
});

it("uses an injected Studio bridge even in frontend-dev without adding gateway methods", async () => {
  markFrontendDev();
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const loadProjectLibrary = vi.fn().mockResolvedValue({ projects: [], warnings: [] });
  window.jarvis = { videoStudio: {
    loadProjectLibrary, saveStoredProject: vi.fn(), getStoredProject: vi.fn(), removeStoredProject: vi.fn(),
    listProviders: vi.fn().mockResolvedValue([])
  } as unknown as VideoStudioBridge };
  openProjects();
  expect(await screen.findByText("还没有项目")).toBeInTheDocument();
  expect(loadProjectLibrary).toHaveBeenCalled();
  expect(screen.queryByText(/corepack pnpm start/)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});
