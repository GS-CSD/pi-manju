import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const workspaceRoot = resolve(__dirname, "../../../..");

describe("Pixelle video workspace source cleanup", () => {
  it("does not keep the retired Comfy canvas implementation in the renderer", () => {
    const appSource = readFileSync(resolve(workspaceRoot, "apps/desktop/src/renderer/App.tsx"), "utf8");
    const stylesSource = readFileSync(resolve(workspaceRoot, "apps/desktop/src/renderer/styles.css"), "utf8");

    expect(appSource).not.toContain("closest(\".comfy-canvas\")");
    expect(appSource).not.toContain("function beginCanvasNodeDrag");
    expect(stylesSource).not.toContain(".comfy-video-workspace");
    expect(stylesSource).not.toContain(".comfy-canvas");
    expect(stylesSource).not.toContain("ComfyUI-style video workflow workbench");
  });
});
