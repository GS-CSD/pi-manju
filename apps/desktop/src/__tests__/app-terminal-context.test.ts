import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const appPath = path.resolve(__dirname, "..", "renderer", "App.tsx");
const workspacePath = path.resolve(__dirname, "..", "renderer", "AgentWorkspace.tsx");
const agentHubStylesPath = path.resolve(__dirname, "..", "renderer", "agentHub", "agentHub.css");

function cssHexToken(source: string, token: string): string {
  const value = source.match(new RegExp(`${token}:\\s*(#[0-9a-f]{3,6})\\s*;`, "i"))?.[1];
  expect(value, `missing ${token}`).toBeTruthy();
  return value ?? "#000";
}

function relativeLuminance(hex: string): number {
  const digits = hex.slice(1);
  const expanded = digits.length === 3 ? [...digits].map(digit => `${digit}${digit}`).join("") : digits;
  const channels = expanded.match(/../g)?.map(value => Number.parseInt(value, 16) / 255) ?? [];
  const [red = 0, green = 0, blue = 0] = channels.map(value =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(foreground);
  const backgroundLuminance = relativeLuminance(background);
  return (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05);
}

describe("App terminal and context compression UI", () => {
  it("wires a Codex-style terminal panel through the desktop bridge", () => {
    const workspaceSource = readFileSync(workspacePath, "utf8");

    expect(workspaceSource).toContain("submitTerminalCommand");
    expect(workspaceSource).toContain("runTerminal(trimmedCommand)");
    expect(workspaceSource).toContain("terminalResult?: TerminalCommandResult");
    expect(workspaceSource).toContain("terminalResult: result");
    expect(workspaceSource).toContain("terminal-output-message");
    expect(workspaceSource).not.toContain("terminal-panel route-card");
  });

  it("can compress chat context and include it in later AI requests", () => {
    const appSource = readFileSync(appPath, "utf8");

    expect(appSource).toContain("compressCurrentContext");
    expect(appSource).toContain("createCompressedContext(messages, locale)");
    expect(appSource).toContain("compressedContextPrompt(trimmedCommand, contextSummary, locale)");
  });

  it("marks streaming messages with an active typewriter style", () => {
    const workspaceSource = readFileSync(workspacePath, "utf8");
    const styleSource = readFileSync(agentHubStylesPath, "utf8");

    expect(workspaceSource).toContain("typewriter-active");
    expect(styleSource).toContain(".typewriter-active");
    expect(styleSource).toContain("typewriter-scan");
  });

  it("keeps disabled controls inert and preserves Glacier send CTA contrast on hover", () => {
    const styleSource = readFileSync(agentHubStylesPath, "utf8");

    expect(styleSource).toContain("button:not(:disabled):hover");
    expect(styleSource).toContain("footer > button:not(:disabled):hover");
    expect(styleSource).toContain("background: var(--hub-primary);");
  });

  it("keeps semantic small-text colors above WCAG AA contrast", () => {
    const styleSource = readFileSync(agentHubStylesPath, "utf8");
    const pairs = [
      ["success/workspace", "--hub-success-text", "--hub-workspace"],
      ["success/success-soft", "--hub-success-text", "--hub-success-soft"],
      ["failure/panel", "--hub-failure-text", "--hub-panel"],
      ["failure/error-soft", "--hub-failure-text", "--hub-error-soft"],
      ["primary/primary-soft", "--hub-primary-text", "--hub-primary-soft"]
    ] as const;

    for (const [label, foregroundToken, backgroundToken] of pairs) {
      const ratio = contrastRatio(cssHexToken(styleSource, foregroundToken), cssHexToken(styleSource, backgroundToken));
      expect(ratio, label).toBeGreaterThanOrEqual(4.5);
    }

    expect(styleSource).toContain("color: var(--hub-success-text);");
    expect(styleSource).toContain("color: var(--hub-failure-text);");
    expect(styleSource).toContain("color: var(--hub-primary-text);");
  });

  it("keeps full-screen mobile settings fields packed at the start of the scroll area", () => {
    const styleSource = readFileSync(agentHubStylesPath, "utf8");
    const mobileStart = styleSource.indexOf("@media (max-width: 759px)");
    const mobileEnd = styleSource.indexOf("@media (prefers-reduced-motion: reduce)", mobileStart);
    expect(mobileStart).toBeGreaterThanOrEqual(0);
    expect(mobileEnd).toBeGreaterThan(mobileStart);

    const mobileSource = styleSource.slice(mobileStart, mobileEnd);
    expect(mobileSource).toContain(".agenthub-settings-form {");
    expect(mobileSource).toContain("align-content: start;");
    expect(mobileSource).toContain("grid-auto-rows: max-content;");
  });
});
