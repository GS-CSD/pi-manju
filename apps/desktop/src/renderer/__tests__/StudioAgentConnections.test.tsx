import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StudioAddMenu } from "../videoStudio/canvas/StudioAddMenu";

it("only offers compatible downstream Agent types when extending a connection", () => {
  const onAdd = vi.fn();
  render(<StudioAddMenu compatibleIds={["image.generate", "video.generate"]} onAdd={onAdd} onClose={vi.fn()} onUpload={vi.fn()} onLibrary={vi.fn()} onHistory={vi.fn()} />);
  expect(screen.queryByRole("button", { name: "音频 对白与配音生成" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "上传" })).not.toBeInTheDocument();
  expect(screen.getByRole("dialog")).toHaveTextContent("不会执行模型");
  fireEvent.click(screen.getByRole("button", { name: "视频 视频生成节点" }));
  expect(onAdd).toHaveBeenCalledWith("video.generate", "视频");
});
