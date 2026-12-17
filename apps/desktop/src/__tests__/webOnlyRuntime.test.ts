// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error Shared HTTP helpers are plain ESM for Node startup.
import { sendJson } from "../../scripts/server/http.mjs";
const source = readFileSync(path.resolve(__dirname, "../../scripts/preview-with-ai.mjs"), "utf8");
describe("web-only shared API runtime is not removed with Electron", () => {
  it("keeps callable JSON/error helpers rather than checking homepage startup only", () => {
    const response = { statusCode: 0, writeHead(status: number) { this.statusCode = status; }, setHeader() {}, end(value: string) { expect(JSON.parse(value)).toEqual({ ok: true }); } };
    sendJson(response, 200, { ok: true }); expect(response.statusCode).toBe(200);
  });
  it("retains the Agent loop, terminal guards and workflow notifications without desktop automation", () => {
    for (const name of ["runPreviewAgentLoop", "previewDispatchDecision", "runTerminalCommand", "validateTerminalCommand"])
      expect(source).toMatch(new RegExp(`(?:async )?function ${name}\\(`));
    expect(source).toContain('from "./server/http.mjs"');
    expect(source).toContain("} = createProgressChannels()");
    expect(source).toContain("handleAgentProgressUpgrade(request, socket, expectedHost)");
    expect(source).toContain("const TERMINAL_DESTRUCTIVE_PATTERNS");
    expect(source).not.toContain('"desktop.execute":'); expect(source).not.toContain("function executeDesktopCommand(");
  });
});
