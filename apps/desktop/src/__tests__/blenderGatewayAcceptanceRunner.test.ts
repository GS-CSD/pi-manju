import { spawnSync } from "node:child_process";
import { access, chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "../../../..");
const runnerUrl = pathToFileURL(path.join(repoRoot, "tools/verify-blender-gateway.mjs")).href;
const fixtureFile = "apps/desktop/src/__tests__/blenderGatewayAcceptanceRunner.test.ts";
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
async function setup() {
  const reportRoot = await mkdtemp(path.join(tmpdir(), "blender-acceptance-"));
  roots.push(reportRoot);
  const runner = await import(runnerUrl);
  const runAcceptance = (options: Record<string, unknown>) => runner.runAcceptance({ expectedFiles: [fixtureFile], ...options });
  return { reportRoot, runAcceptance };
}
function summary() {
  return {
    success: true, numTotalTests: 2, numPassedTests: 2, numFailedTests: 0,
    numPendingTests: 0, numTodoTests: 0, numTotalTestSuites: 1,
    numPassedTestSuites: 1, numFailedTestSuites: 0, numPendingTestSuites: 0,
    testResults: [{ name: path.join(repoRoot, fixtureFile), status: "passed", assertionResults: [{ status: "passed" }, { status: "passed" }] }],
  };
}

describe("Blender gateway technical acceptance runner", () => {
  it("runs fixed commands from the repository and persists counts and scope warnings", async () => {
    const { runAcceptance, reportRoot } = await setup();
    const calls: unknown[] = [];
    const result = await runAcceptance({ reportRoot, processRunner: async (command: string, args: string[], options: { cwd: string }) => {
      calls.push({ command, args, cwd: options.cwd });
      if (args.includes("vitest")) await writeFile(path.join(reportRoot, "vitest.json"), JSON.stringify(summary()));
      return { code: 0, signal: null };
    } });
    expect(calls).toEqual([
      { command: "corepack", args: ["pnpm", "typecheck"], cwd: repoRoot },
      { command: "corepack", args: ["pnpm", "exec", "vitest", "run", "--config", "config/vitest.blender-gateway.config.ts", "--reporter=default", "--reporter=json", `--outputFile.json=${path.join(reportRoot, "vitest.json")}`], cwd: repoRoot },
    ]);
    expect(result).toMatchObject({ passed: true, scope: "simulated_gateway", realGateway: "not_run", visualAcceptance: "not_assessed", sceneFingerprint: "unavailable", installedOrStarted: false, counts: { tests: 2, passed: 2, suites: 1, files: 1 } });
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(JSON.parse(await readFile(path.join(reportRoot, "result.json"), "utf8"))).toEqual(result);
    expect(await readFile(path.join(reportRoot, "result.md"), "utf8")).toContain(result.warnings[0]);
    expect(JSON.parse(await readFile(path.join(reportRoot, "vitest.json"), "utf8"))).toEqual(summary());
  });

  it("requires every file in the shared production manifest, independently of describe-suite counts", async () => {
    const { reportRoot } = await setup();
    const { runAcceptance } = await import(runnerUrl);
    const { acceptanceTestFiles } = await import(pathToFileURL(path.join(repoRoot, "config/blender-gateway-acceptance.mjs")).href);
    const files = acceptanceTestFiles as string[];
    const processRunner = (omitOne: boolean) => async (_command: string, args: string[]) => {
      if (args.includes("vitest")) {
        const included = omitOne ? files.slice(1) : files;
        await writeFile(path.join(reportRoot, "vitest.json"), JSON.stringify({
          ...summary(), numTotalTests: included.length, numPassedTests: included.length,
          numTotalTestSuites: included.length * 3, numPassedTestSuites: included.length * 3,
          testResults: included.map(name => ({ name, status: "passed", assertionResults: [{ status: "passed" }] })),
        }));
      }
      return { code: 0, signal: null };
    };
    expect((await runAcceptance({ reportRoot, processRunner: processRunner(false) })).counts).toMatchObject({ files: files.length, suites: files.length * 3 });
    expect((await runAcceptance({ reportRoot, processRunner: processRunner(true) })).passed).toBe(false);
  });

  it("removes stale green evidence before typecheck and prevents tests after typecheck failure", async () => {
    const { runAcceptance, reportRoot } = await setup();
    for (const name of ["result.json", "result.md", "vitest.json"]) await writeFile(path.join(reportRoot, name), "stale green");
    let calls = 0;
    const result = await runAcceptance({ reportRoot, processRunner: async () => {
      calls++;
      for (const name of ["result.json", "result.md", "vitest.json"]) await expect(access(path.join(reportRoot, name))).rejects.toThrow();
      return { code: 2, signal: null };
    } });
    expect(calls).toBe(1);
    expect(result).toMatchObject({ passed: false, typecheck: "failed", tests: "not_run", counts: null });
    expect(JSON.parse(await readFile(path.join(reportRoot, "result.json"), "utf8"))).toMatchObject({ passed: false });
  });

  it("cannot reuse an earlier green report after a failed test process", async () => {
    const { runAcceptance, reportRoot } = await setup();
    const green = async (_command: string, args: string[]) => {
      if (args.includes("vitest")) await writeFile(path.join(reportRoot, "vitest.json"), JSON.stringify(summary()));
      return { code: 0, signal: null };
    };
    expect((await runAcceptance({ reportRoot, processRunner: green })).passed).toBe(true);
    const result = await runAcceptance({ reportRoot, processRunner: async (_command: string, args: string[]) => ({ code: args.includes("vitest") ? 1 : 0, signal: null }) });
    expect(result).toMatchObject({ passed: false, typecheck: "passed", tests: "failed", counts: null });
    expect(await readFile(path.join(reportRoot, "result.md"), "utf8")).toContain("Result: FAILED");
    await expect(access(path.join(reportRoot, "vitest.json"))).rejects.toThrow();
  });

  it.each([
    ["missing", undefined],
    ["truncated", '{"success":true'],
    ["null", "null"],
    ["empty tests", JSON.stringify({ ...summary(), numTotalTests: 0, numPassedTests: 0, testResults: [] })],
    ["skipped", JSON.stringify({ ...summary(), numPendingTests: 1 })],
    ["todo", JSON.stringify({ ...summary(), numTodoTests: 1 })],
    ["failed suite", JSON.stringify({ ...summary(), numFailedTestSuites: 1 })],
    ["failed test", JSON.stringify({ ...summary(), numFailedTests: 1 })],
    ["pending assertion", JSON.stringify({ ...summary(), testResults: [{ name: fixtureFile, status: "passed", assertionResults: [{ status: "pending" }, { status: "passed" }] }] })],
    ["empty file", JSON.stringify({ ...summary(), testResults: [{ name: fixtureFile, status: "passed", assertionResults: [] }] })],
    ["unlisted file", JSON.stringify({ ...summary(), testResults: [{ ...summary().testResults[0], name: "other.test.ts" }] })],
    ["missing file", JSON.stringify({ ...summary(), testResults: [] })],
    ["duplicate file", JSON.stringify({ ...summary(), testResults: [summary().testResults[0], summary().testResults[0]] })],
    ["inconsistent counts", JSON.stringify({ ...summary(), numTotalTests: 3, numPassedTests: 3 })],
    ["oversized", " ".repeat(8 * 1024 * 1024 + 1)],
  ])("rejects %s summaries even when both processes exit zero", async (_label, contents) => {
    const { runAcceptance, reportRoot } = await setup();
    const result = await runAcceptance({ reportRoot, processRunner: async (_command: string, args: string[]) => {
      if (args.includes("vitest") && contents !== undefined) await writeFile(path.join(reportRoot, "vitest.json"), contents);
      return { code: 0, signal: null };
    } });
    expect(result.passed).toBe(false);
    expect(result.counts).toBeNull();
    expect(result.diagnostics).toContain("Vitest summary is missing, invalid, oversized, empty or not fully passed.");
    expect(JSON.parse(await readFile(path.join(reportRoot, "result.json"), "utf8"))).toMatchObject({ passed: false });
  });

  it.each(["typecheck", "tests"])("handles thrown %s spawn/abort errors without leaking diagnostics", async stage => {
    const { runAcceptance, reportRoot } = await setup();
    const secret = "https://private.invalid/?token=do-not-persist";
    const result = await runAcceptance({ reportRoot, processRunner: async (_command: string, args: string[]) => {
      if ((stage === "tests") === args.includes("vitest")) throw new Error(secret);
      return { code: 0, signal: null };
    } });
    expect(result.passed).toBe(false);
    for (const name of ["result.json", "result.md"]) expect(await readFile(path.join(reportRoot, name), "utf8")).not.toContain(secret);
    // A failed run releases its lock so a subsequent run can proceed.
    expect((await runAcceptance({ reportRoot, processRunner: async () => ({ code: 1 }) })).passed).toBe(false);
  });

  it("does not pass an aborted process even if it supplies exit code zero and green JSON", async () => {
    const { runAcceptance, reportRoot } = await setup();
    const result = await runAcceptance({ reportRoot, processRunner: async (_command: string, args: string[]) => {
      if (!args.includes("vitest")) return { code: 0, signal: null };
      await writeFile(path.join(reportRoot, "vitest.json"), JSON.stringify(summary()));
      return { code: 0, signal: "SIGTERM" };
    } });
    expect(result).toMatchObject({ passed: false, tests: "failed", counts: null });
  });

  it("does not spawn when already cancelled and releases its lock with a failed report", async () => {
    const { runAcceptance, reportRoot } = await setup();
    const controller = new AbortController();
    controller.abort(new Error("private cancellation reason"));
    let calls = 0;
    const result = await runAcceptance({ reportRoot, signal: controller.signal, processRunner: async () => { calls++; return { code: 0 }; } });
    expect(calls).toBe(0);
    expect(result.passed).toBe(false);
    expect(result.diagnostics).toContain("Acceptance was cancelled.");
    expect(await readFile(path.join(reportRoot, "result.json"), "utf8")).not.toContain("private cancellation reason");
    await expect(access(path.join(reportRoot, ".lock"))).rejects.toThrow();
  });

  it.each(["typecheck", "tests"])("passes the signal to the boundary and rejects green output after abort during %s", async stage => {
    const { runAcceptance, reportRoot } = await setup();
    const controller = new AbortController();
    let calls = 0;
    const result = await runAcceptance({ reportRoot, signal: controller.signal, processRunner: async (_command: string, args: string[], options: { signal: AbortSignal }) => {
      calls++;
      expect(options.signal).toBe(controller.signal);
      if (args.includes("vitest")) await writeFile(path.join(reportRoot, "vitest.json"), JSON.stringify(summary()));
      if ((stage === "tests") === args.includes("vitest")) controller.abort();
      return { code: 0, signal: null };
    } });
    expect(calls).toBe(stage === "tests" ? 2 : 1);
    expect(result).toMatchObject({ passed: false, counts: null });
    expect(result.diagnostics).toContain("Acceptance was cancelled.");
    await expect(access(path.join(reportRoot, ".lock"))).rejects.toThrow();
  });

  it("cancels the default executor's owned process group, waits for exit, and permits another run", async () => {
    // The executable/process-group fixture is POSIX-specific; Windows uses child.kill instead.
    if (process.platform === "win32") return;
    const { runAcceptance, reportRoot } = await setup();
    const executable = path.join(reportRoot, "corepack");
    const ready = path.join(reportRoot, "ready.json");
    const descendantSource = `require('node:fs').writeFileSync(${JSON.stringify(ready)}, JSON.stringify({ parent: process.ppid, child: process.pid })); setInterval(() => {}, 1000);`;
    await writeFile(executable, `#!${process.execPath}\nconst { spawn } = require('node:child_process');\nprocess.on('SIGTERM', () => {});\nspawn(process.execPath, ['-e', ${JSON.stringify(descendantSource)}], { stdio: 'ignore' });\nsetInterval(() => {}, 1000);\n`);
    await chmod(executable, 0o755);
    const previousPath = process.env.PATH;
    const controller = new AbortController();
    let running: Promise<unknown> | undefined;
    try {
      process.env.PATH = `${reportRoot}${path.delimiter}${previousPath ?? ""}`;
      running = runAcceptance({ reportRoot, signal: controller.signal });
      let pids: { parent: number; child: number } | undefined;
      for (let attempt = 0; attempt < 200; attempt++) {
        try { pids = JSON.parse(await readFile(ready, "utf8")); break; } catch { await new Promise(resolve => setTimeout(resolve, 10)); }
      }
      expect(pids).toBeDefined();
      controller.abort();
      expect(await running).toMatchObject({ passed: false });
      for (const pid of [pids!.parent, pids!.child]) expect(() => process.kill(pid, 0)).toThrow();
      await expect(access(path.join(reportRoot, ".lock"))).rejects.toThrow();
      expect(JSON.parse(await readFile(path.join(reportRoot, "result.json"), "utf8"))).toMatchObject({ passed: false });
      await writeFile(executable, `#!${process.execPath}\nprocess.exit(1);\n`);
      expect(await runAcceptance({ reportRoot })).toMatchObject({ passed: false, typecheck: "failed" });
    } finally {
      controller.abort();
      if (running) await running;
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
  }, 10_000);

  it("rejects concurrent writers without deleting the active run's evidence", async () => {
    const { runAcceptance, reportRoot } = await setup();
    let release!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const active = runAcceptance({ reportRoot, processRunner: async () => { entered(); await blocked; return { code: 1 }; } });
    await started;
    try {
      await expect(runAcceptance({ reportRoot, processRunner: async () => { throw new Error("must not run"); } })).rejects.toThrow();
      await expect(access(path.join(reportRoot, "result.json"))).rejects.toThrow();
    } finally { release(); await active; }
  });

  it("supports help from another cwd, rejects unsupported arguments, and never runs acceptance for either", async () => {
    const { reportRoot } = await setup();
    const filename = path.join(repoRoot, "tools/verify-blender-gateway.mjs");
    const help = spawnSync(process.execPath, [filename, "--help"], { cwd: reportRoot, encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("simulated gateway");
    const invalid = spawnSync(process.execPath, [filename, "--endpoint=https://private.invalid"], { cwd: reportRoot, encoding: "utf8" });
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).not.toContain("private.invalid");
  });
});
