import { spawn } from "node:child_process";

export type TerminalCommandRequest = {
  command: string;
  cwd?: string;
};

export type TerminalCommandResult = {
  ok: boolean;
  command: string;
  cwd: string;
  exitCode?: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  error?: "empty_command" | "destructive_command" | "timeout" | "spawn_failed";
};

export type TerminalCommandValidation = {
  ok: boolean;
  error?: "empty_command" | "destructive_command";
  reason?: string;
};

export type TerminalCommandRunOptions = {
  cwd: string;
  timeoutMs?: number;
  keepAliveOnTimeout?: boolean;
  timeoutMessage?: string;
};

const DESTRUCTIVE_PATTERNS = [
  /\brm\s+-rf\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+clean\s+-fd\b/i,
  /\bformat\b/i,
  /\bshutdown\b/i,
  /\bdel\s+\/[sq]\b/i,
  /\brmdir\s+\/s\b/i,
  /\bRemove-Item\b[\s\S]*-Recurse\b/i,
  /\bRemove-Item\b[\s\S]*-Force\b/i
];

export function validateTerminalCommand(command: string): TerminalCommandValidation {
  const trimmed = command.trim();
  if (!trimmed) {
    return { ok: false, error: "empty_command", reason: "Command is empty." };
  }

  if (DESTRUCTIVE_PATTERNS.some(pattern => pattern.test(trimmed))) {
    return {
      ok: false,
      error: "destructive_command",
      reason: "This command looks destructive. Run it manually after reviewing it."
    };
  }

  return { ok: true };
}

function shellInvocation(command: string): { file: string; args: string[] } {
  if (process.platform === "win32") {
    return {
      file: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", command]
    };
  }

  return {
    file: "/bin/sh",
    args: ["-lc", command]
  };
}

export async function runTerminalCommand(
  request: TerminalCommandRequest,
  options: TerminalCommandRunOptions
): Promise<TerminalCommandResult> {
  const startedAt = Date.now();
  const command = String(request.command ?? "").trim();
  const validation = validateTerminalCommand(command);
  const cwd = request.cwd?.trim() || options.cwd;

  if (!validation.ok) {
    return {
      ok: false,
      command,
      cwd,
      stdout: "",
      stderr: validation.reason ?? validation.error ?? "Command rejected.",
      durationMs: Date.now() - startedAt,
      error: validation.error
    };
  }

  const invocation = shellInvocation(command);
  const timeoutMs = options.timeoutMs ?? 20_000;

  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const child = spawn(invocation.file, invocation.args, {
      cwd,
      windowsHide: true
    });
    const timer = setTimeout(() => {
      if (settled) {
        return;
      }

      settled = true;
      if (!options.keepAliveOnTimeout) {
        child.kill();
      }
      resolve({
        ok: false,
        command,
        cwd,
        exitCode: null,
        stdout,
        stderr: stderr || options.timeoutMessage || `Command timed out after ${timeoutMs}ms.`,
        durationMs: Date.now() - startedAt,
        error: "timeout"
      });
    }, timeoutMs);

    child.stdout?.on("data", chunk => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", chunk => {
      stderr += String(chunk);
    });
    child.on("error", error => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        command,
        cwd,
        stdout,
        stderr: error.message,
        durationMs: Date.now() - startedAt,
        error: "spawn_failed"
      });
    });
    child.on("close", exitCode => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);
      resolve({
        ok: exitCode === 0,
        command,
        cwd,
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt
      });
    });
  });
}
