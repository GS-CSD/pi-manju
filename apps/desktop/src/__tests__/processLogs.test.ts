import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");
const loggerUrl = pathToFileURL(path.join(root, "apps/desktop/scripts/log-process.mjs")).href;
const directories: string[] = [];
async function temporaryLogs() {
  const directory = await mkdtemp(path.join(tmpdir(), "pi-manju-logs-"));
  directories.push(directory);
  return directory;
}
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });

describe("timestamped process logs", () => {
  it("keeps console output and exit status, and saves the final error before an immediate exit", async () => {
    const directory = await temporaryLogs();
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import { captureProcessLogs } from ${JSON.stringify(loggerUrl)};
      captureProcessLogs('web');
      captureProcessLogs('web');
      console.log('剧本已读取');
      process.stdout.write('é', 'latin1');
      process.stdout.write(Buffer.from(' buffer\\n'));
      console.error('退出前的最后一条错误');
      process.exit(17);
    `], { cwd: directory, env: { ...process.env, JARVIS_LOG_DIR: directory }, encoding: "buffer", timeout: 10_000 });
    expect(child.error).toBeUndefined();
    expect(child.status).toBe(17);
    const names = await readdir(directory);
    expect(names).toHaveLength(2);
    for (const name of names) expect(name).toMatch(/^\d{8}-\d{6}-\d{3}Z-web-\d+\.(stdout|stderr)\.log$/);
    expect(await readFile(path.join(directory, names.find(name => name.endsWith('.stdout.log'))!))).toEqual(child.stdout);
    expect(await readFile(path.join(directory, names.find(name => name.endsWith('.stderr.log'))!))).toEqual(child.stderr);
    expect(child.stdout.toString()).toContain('剧本已读取');
    expect(child.stderr.toString()).toContain('退出前的最后一条错误');
  });

  it("preserves earlier logs when another process starts", async () => {
    const directory = await temporaryLogs();
    const source = `import { captureProcessLogs } from ${JSON.stringify(loggerUrl)}; captureProcessLogs('preview'); console.log(process.pid);`;
    const run = () => spawnSync(process.execPath, ["--input-type=module", "-e", source], { cwd: directory, env: { ...process.env, JARVIS_LOG_DIR: directory }, timeout: 10_000 });
    expect(run().status).toBe(0);
    const before = await readdir(directory);
    const contents = await Promise.all(before.map(name => readFile(path.join(directory, name))));
    expect(run().status).toBe(0);
    expect(await readdir(directory)).toHaveLength(4);
    for (let index = 0; index < before.length; index++) expect(await readFile(path.join(directory, before[index]))).toEqual(contents[index]);
  });

  it.skipIf(process.platform === "win32")("keeps normal SIGTERM shutdown behavior", async () => {
    const directory = await temporaryLogs();
    const child = spawn(process.execPath, ["--input-type=module", "-e", `
      import { captureProcessLogs } from ${JSON.stringify(loggerUrl)};
      captureProcessLogs('dev'); console.log('ready'); setInterval(() => {}, 1000);
    `], { cwd: directory, env: { ...process.env, JARVIS_LOG_DIR: directory }, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const result = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
        const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("SIGTERM did not stop the process")); }, 5000);
        let output = '';
        child.stdout.on("data", chunk => { output += chunk; if (output.includes('ready')) child.kill("SIGTERM"); });
        child.once("error", error => { clearTimeout(timer); reject(error); });
        child.once("close", (code, signal) => { clearTimeout(timer); resolve({ code, signal }); });
      });
      expect(result.signal).toBe("SIGTERM");
      const names = await readdir(directory);
      const stdout = names.find(name => name.endsWith('.stdout.log'))!;
      expect(await readFile(path.join(directory, stdout), 'utf8')).toContain('ready');
    } finally { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); }
  });

  it("ships the logging module and provides a writable log mount in production", async () => {
    const manifest = JSON.parse(await readFile(path.join(root, 'apps/desktop/package.json'), 'utf8'));
    expect(manifest.files).toContain('scripts/log-process.mjs');
    const dockerfile = await readFile(path.join(root, 'config/docker/Dockerfile'), 'utf8');
    const compose = await readFile(path.join(root, 'config/docker/compose.yaml'), 'utf8');
    expect(dockerfile).toContain('JARVIS_LOG_DIR=/logs');
    expect(compose).toContain('./logs:/logs');
    expect(compose).toContain('read_only: true');
    const windows = await readFile(path.join(root, 'tools/init-log-paths.cmd'), 'utf8');
    expect(windows).toContain('yyyyMMdd-HHmmss-fffZ');
    expect(windows).toContain('%ROOT%\\logs');
    for (const entry of ['start-preview.cmd', 'start-preview-background.cmd', 'start-backend.cmd', 'restart-jarvis-stack.cmd', 'system-launch-test.cmd']) {
      const launcher = await readFile(path.join(root, 'tools', entry), 'utf8');
      expect(launcher).toContain('init-log-paths.cmd');
      expect(launcher).not.toMatch(/%ROOT%\\jarvis-.*\.log/);
    }
  });
});
