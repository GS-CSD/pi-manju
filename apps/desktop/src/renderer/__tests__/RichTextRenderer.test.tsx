import "@testing-library/jest-dom/vitest";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RichTextRenderer } from "../RichTextRenderer";

describe("RichTextRenderer", () => {
  it("renders markdown tables as real table elements", () => {
    render(
      <RichTextRenderer
        text={[
          "| 模块 | 状态 |",
          "| --- | --- |",
          "| 天气 | 正常 |",
          "| 搜索 | 降级 |"
        ].join("\n")}
      />
    );

    const table = screen.getByRole("table");
    expect(within(table).getByText("模块")).toBeInTheDocument();
    expect(within(table).getByText("天气")).toBeInTheDocument();
    expect(within(table).getByText("降级")).toBeInTheDocument();
  });

  it("renders safe html tables while stripping unsafe script content", () => {
    render(
      <RichTextRenderer text={'<table><tr><th>城市</th><th>温度</th></tr><tr><td>上海</td><td>28°C</td></tr></table><script>alert("x")</script>'} />
    );

    const table = screen.getByRole("table");
    expect(within(table).getByText("城市")).toBeInTheDocument();
    expect(within(table).getByText("上海")).toBeInTheDocument();
    expect(screen.queryByText(/alert/)).not.toBeInTheDocument();
  });

  it("renders markdown lists, code blocks, links, and inline emphasis", () => {
    render(
      <RichTextRenderer
        text={[
          "### 计划",
          "- **检索** 天气",
          "- 渲染 `table`",
          "",
          "```json",
          "{\"ok\":true}",
          "```",
          "",
          "[Open-Meteo](https://open-meteo.com)"
        ].join("\n")}
      />
    );

    expect(screen.getByRole("heading", { name: "计划" })).toBeInTheDocument();
    expect(screen.getByText("检索")).toBeInTheDocument();
    expect(screen.getByText("table")).toBeInTheDocument();
    expect(screen.getByText('{"ok":true}')).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open-Meteo" })).toHaveAttribute("href", "https://open-meteo.com");
  });
});
