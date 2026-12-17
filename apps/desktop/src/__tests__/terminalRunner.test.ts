import { describe, expect, it } from "vitest";
import { runTerminalCommand, validateTerminalCommand } from "../terminalRunner";

describe("terminal runner", () => {
  it("accepts ordinary read-only command line requests", () => {
    expect(validateTerminalCommand("pnpm test")).toEqual({ ok: true });
    expect(validateTerminalCommand("Get-ChildItem apps")).toEqual({ ok: true });
  });

  it("blocks empty and obviously destructive commands", () => {
    expect(validateTerminalCommand("")).toMatchObject({ ok: false, error: "empty_command" });
    expect(validateTerminalCommand("git reset --hard")).toMatchObject({ ok: false, error: "destructive_command" });
    expect(validateTerminalCommand("Remove-Item -Recurse C:\\Users\\test")).toMatchObject({
      ok: false,
      error: "destructive_command"
    });
  });

  it("runs an ordinary command and captures output", async () => {
    const result = await runTerminalCommand({ command: "node --version" }, { cwd: process.cwd(), timeoutMs: 5000 });

    expect(result.ok).toBe(true);
    expect(result.stdout.trim()).toMatch(/^v\d+\./);
    expect(result.stderr).toBe("");
  });
});
