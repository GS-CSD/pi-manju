import { spawn } from "node:child_process";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { acceptanceTestFiles } from "../config/blender-gateway-acceptance.mjs";

const repoRoot = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const relativeOutput = ".scratch/harness-blender-integration/acceptance";
const maxJsonBytes = 8 * 1024 * 1024;

function execute(command, args, { cwd, signal }) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    // A detached POSIX group belongs only to this child and its descendants.
    // Do not collect or persist child logs, environment values or credentials.
    const grouped = process.platform !== "win32";
    const child = spawn(command, args, { cwd, stdio: "ignore", shell: false, detached: grouped });
    let closed = false;
    let outcome;
    let error;
    let terminating = false;
    let terminationDone = false;
    const finish = () => {
      if (!closed || (terminating && !terminationDone)) return;
      signal?.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve(outcome);
    };
    const killOwned = name => {
      if (!child.pid) return;
      try {
        if (grouped) process.kill(-child.pid, name);
        else child.kill(name);
      } catch (failure) {
        if (failure.code !== "ESRCH") error = failure;
      }
    };
    const cancel = () => {
      if (terminating) return;
      terminating = true;
      killOwned("SIGTERM");
      // Even if the group leader exits first, terminate remaining descendants.
      setTimeout(() => {
        killOwned("SIGKILL");
        terminationDone = true;
        finish();
      }, 1000);
    };
    child.once("error", failure => { error = failure; });
    child.once("close", (code, signal) => {
      closed = true;
      outcome = { code, signal };
      finish();
    });
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
  });
}

async function readSummary(filename, expectedFiles) {
  const handle = await open(filename, "r");
  let data;
  try {
    const buffer = Buffer.alloc(maxJsonBytes + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > maxJsonBytes) throw new Error("oversized");
    data = JSON.parse(buffer.subarray(0, length).toString("utf8"));
  } finally {
    await handle.close();
  }
  const expectedPaths = new Set(expectedFiles.map(file => path.resolve(repoRoot, file)));
  const reportedPaths = new Set();
  const countFields = ["numTotalTests", "numPassedTests", "numFailedTests", "numPendingTests", "numTodoTests", "numTotalTestSuites", "numPassedTestSuites", "numFailedTestSuites", "numPendingTestSuites"];
  if (!data || !countFields.every(key => Number.isSafeInteger(data[key]) && data[key] >= 0)
    || data.success !== true || data.numTotalTests < 1 || data.numTotalTestSuites < 1
    || data.numPassedTests !== data.numTotalTests || data.numPassedTestSuites !== data.numTotalTestSuites
    || ["numFailedTests", "numPendingTests", "numTodoTests", "numFailedTestSuites", "numPendingTestSuites"].some(key => data[key] !== 0)
    || expectedPaths.size < 1 || expectedPaths.size !== expectedFiles.length
    || !Array.isArray(data.testResults) || data.testResults.length !== expectedPaths.size
    || data.testResults.some(suite => {
      if (typeof suite.name !== "string") return true;
      const filename = path.resolve(repoRoot, suite.name);
      if (!expectedPaths.has(filename) || reportedPaths.has(filename)) return true;
      reportedPaths.add(filename);
      return suite.status !== "passed" || !Array.isArray(suite.assertionResults)
        || suite.assertionResults.length < 1 || suite.assertionResults.some(test => test.status !== "passed");
    })
    || data.testResults.reduce((total, suite) => total + suite.assertionResults.length, 0) !== data.numTotalTests) {
    throw new Error("invalid summary");
  }
  return { tests: data.numTotalTests, passed: data.numPassedTests, suites: data.numTotalTestSuites, files: data.testResults.length };
}

/** Runs only technical, simulated acceptance. The injected boundary executes processes, not internals. */
export async function runAcceptance({ processRunner = execute, reportRoot = path.join(repoRoot, relativeOutput), expectedFiles = acceptanceTestFiles, signal } = {}) {
  reportRoot = path.resolve(reportRoot);
  await mkdir(reportRoot, { recursive: true });
  // A second run must not remove or overwrite the active run's evidence.
  // SIGKILL cannot clean up: manually verify the run has stopped before removing a stale lock.
  const lock = path.join(reportRoot, ".lock");
  await mkdir(lock);
  const result = {
    passed: false,
    scope: "simulated_gateway",
    realGateway: "not_run",
    visualAcceptance: "not_assessed",
    sceneFingerprint: "unavailable",
    installedOrStarted: false,
    counts: null,
    warnings: ["Simulated gateway tests only; no real gateway, visual acceptance or scene fingerprint was assessed. No backend was installed or started."],
    diagnostics: [],
    typecheck: "not_run",
    tests: "not_run",
  };
  try {
    await Promise.all(["result.json", "result.md", "vitest.json"].map(name => rm(path.join(reportRoot, name), { force: true })));
    let stage = "typecheck";
    try {
      signal?.throwIfAborted();
      const executionOptions = signal === undefined ? { cwd: repoRoot } : { cwd: repoRoot, signal };
      const typecheck = await processRunner("corepack", ["pnpm", "typecheck"], executionOptions);
      signal?.throwIfAborted();
      result.typecheck = typecheck?.code === 0 && !typecheck.signal ? "passed" : "failed";
      if (result.typecheck === "passed") {
        stage = "tests";
        const output = reportRoot === path.join(repoRoot, relativeOutput)
          ? `${relativeOutput}/vitest.json` : path.join(reportRoot, "vitest.json");
        const tests = await processRunner("corepack", ["pnpm", "exec", "vitest", "run", "--config", "config/vitest.blender-gateway.config.ts", "--reporter=default", "--reporter=json", `--outputFile.json=${output}`], executionOptions);
        signal?.throwIfAborted();
        result.tests = tests?.code === 0 && !tests.signal ? "passed" : "failed";
        if (result.tests === "passed") {
          stage = "summary";
          const counts = await readSummary(path.join(reportRoot, "vitest.json"), expectedFiles);
          signal?.throwIfAborted();
          result.counts = counts;
          result.passed = true;
        } else result.diagnostics.push("Test process did not exit successfully.");
      } else result.diagnostics.push("Typecheck did not exit successfully; tests were not run.");
    } catch {
      if (stage === "typecheck") result.typecheck = "failed";
      if (stage === "tests") result.tests = "failed";
      result.diagnostics.push(signal?.aborted ? "Acceptance was cancelled." : stage === "summary" ? "Vitest summary is missing, invalid, oversized, empty or not fully passed." : `${stage === "typecheck" ? "Typecheck" : "Test"} process could not complete.`);
    }
    const persist = async () => {
      await writeFile(path.join(reportRoot, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
      await writeFile(path.join(reportRoot, "result.md"), [
        "# Blender gateway technical acceptance", "", `Result: ${result.passed ? "PASSED" : "FAILED"}`, "",
        "Scope: simulated_gateway", "Real gateway: not_run", "Visual acceptance: not_assessed",
        "Scene fingerprint: unavailable", "Installed or started: false", "",
        `Typecheck: ${result.typecheck}`, `Tests: ${result.tests}`,
        ...(result.counts ? [`Tests passed: ${result.counts.passed}/${result.counts.tests}; suites: ${result.counts.suites}; files: ${result.counts.files}`] : []),
        "", ...result.warnings, ...result.diagnostics, "",
      ].join("\n"));
    };
    await persist();
    // Cancellation may arrive during asynchronous report writes as well.
    if (signal?.aborted && result.passed) {
      result.passed = false;
      result.counts = null;
      result.diagnostics.push("Acceptance was cancelled.");
      await persist();
    }
    return result;
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    console.log("Usage: node tools/verify-blender-gateway.mjs\nRuns typecheck and simulated gateway tests only; does not install or start a backend.");
  } else if (args.length) {
    console.error("Unsupported arguments. Use --help.");
    process.exitCode = 1;
  } else {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    process.on("SIGINT", cancel);
    process.on("SIGTERM", cancel);
    try {
      const result = await runAcceptance({ signal: controller.signal });
      console.log(`Simulated gateway acceptance: ${result.passed ? "passed" : "failed"}. Reports: ${relativeOutput}/result.{json,md}`);
      process.exitCode = result.passed ? 0 : 1;
    } catch {
      console.error("Acceptance could not complete or write reports; check output permissions and whether another run is active.");
      process.exitCode = 1;
    } finally {
      process.removeListener("SIGINT", cancel);
      process.removeListener("SIGTERM", cancel);
    }
  }
}
