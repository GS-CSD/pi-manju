import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { NodeImagePreview } from "../videoStudio/NodeImagePreview";
afterEach(cleanup);
it("serves preview output files through the local image endpoint", () => {
  render(<NodeImagePreview title="本地图" uri="file:///C:/app/.jarvis-video-studio-preview/outputs/project_1/job_1/output_01.png" />);
  expect(screen.getByAltText("本地图 大图预览").getAttribute("src")).toBe("/api/jarvis/studio-image/project_1/job_1/output_01.png");
});
it("opens and closes the full image without invoking generation", () => {
  const show = vi.fn(); const close = vi.fn();
  HTMLDialogElement.prototype.showModal = show;
  HTMLDialogElement.prototype.close = close;
  render(<NodeImagePreview title="定妆图" uri="https://example.com/image.png" />);
  fireEvent.click(screen.getByRole("button", { name: "放大查看 定妆图" }));
  expect(show).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "关闭图片预览", hidden: true }));
  expect(close).toHaveBeenCalledOnce();
});
it("explains loading errors instead of silently showing a broken thumbnail", () => {
  render(<NodeImagePreview title="定妆图" uri="https://example.com/image.png" />);
  fireEvent.error(screen.getByAltText("定妆图 大图预览"));
  expect(screen.getByRole("alert").textContent).toContain("请勿重复生成");
  fireEvent.load(screen.getByAltText("定妆图 大图预览"));
  expect(screen.queryByRole("alert")).toBeNull();
});
it('zooms by wheel or controls and resets to fit',()=>{
  HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  render(<NodeImagePreview compact title="首帧" uri="frame.png"/>);
  fireEvent.click(screen.getByRole('button',{name:'放大查看 首帧'}));
  const image=screen.getByAltText('首帧 原图');
  fireEvent.click(screen.getByRole('button',{name:'放大图片'}));
  expect(image.style.width).toBe('125%');
  fireEvent.wheel(image,{deltaY:-100});
  expect(image.style.width).toBe('150%');
  fireEvent.click(screen.getByRole('button',{name:'重置图片大小'}));
  expect(image.style.height).toBe('100%');
});
