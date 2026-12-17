import "@testing-library/jest-dom/vitest";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BootBoundary } from "../BootBoundary";

function BrokenApp(): JSX.Element {
  throw new Error("bad startup state");
}

describe("BootBoundary", () => {
  it("shows a visible startup failure instead of a blank page", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    render(
      <BootBoundary>
        <BrokenApp />
      </BootBoundary>
    );

    expect(screen.getByRole("alert", { name: "pi-漫剧 startup failure" })).toBeInTheDocument();
    expect(screen.getByText("前端启动失败")).toBeInTheDocument();
    expect(screen.getByText("bad startup state")).toBeInTheDocument();
  });
});
