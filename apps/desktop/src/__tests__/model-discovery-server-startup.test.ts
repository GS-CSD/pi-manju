import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import path from "node:path";
import { describe, expect, it } from "vitest";

const desktopRoot = path.resolve(__dirname, "..", "..");
const scriptPath = (name: string) => path.join(desktopRoot, "scripts", name);

async function reserveFreePort(): Promise<number> {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  server.close();
  await once(server, "close");
  if (!port) throw new Error("Unable to reserve a startup-test port.");
  return port;
}

async function waitForHttp(
  child: ChildProcess,
  port: number,
  readyMarker: string,
  output: () => string
): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited with ${child.exitCode}.\n${output()}`);
    }
    if (output().includes(readyMarker)) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/`);
        if (response.status === 200) {
          await response.body?.cancel();
          return;
        }
      } catch {
        // The readiness line can precede the first accepted connection briefly.
      }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not return HTTP 200.\n${output()}`);
}

async function stopProcess(child: ChildProcess): Promise<void> {
  const waitForExit = (timeoutMs: number) => {
    if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
    return new Promise<boolean>(resolve => {
      const timer = setTimeout(() => {
        child.off("exit", onExit);
        resolve(false);
      }, timeoutMs);
      const onExit = () => {
        clearTimeout(timer);
        resolve(true);
      };
      child.once("exit", onExit);
      if (child.exitCode !== null || child.signalCode !== null) onExit();
    });
  };

  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill();
  if (!(await waitForExit(5_000))) {
    child.kill("SIGKILL");
    await waitForExit(5_000);
  }
}

async function expectServerStarts(
  scriptName: string,
  readyMarker: string,
  afterStarted?: (port: number) => void | Promise<void>
): Promise<void> {
  const port = await reserveFreePort();
  const childEnvironment: NodeJS.ProcessEnv = { ...process.env, PORT: String(port) };
  for (const name of Object.keys(childEnvironment)) {
    if (name.startsWith("VITEST")) delete childEnvironment[name];
  }
  if (process.env.VITEST === "true" && childEnvironment.NODE_ENV === "test") {
    delete childEnvironment.NODE_ENV;
  }
  const child = spawn(process.execPath, [scriptPath(scriptName)], {
    cwd: desktopRoot,
    env: childEnvironment,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true
  });
  const startedAt = Date.now();
  let output = "";
  child.stdout?.on("data", chunk => {
    output += `[+${Date.now() - startedAt}ms stdout] ${String(chunk)}`;
  });
  child.stderr?.on("data", chunk => {
    output += `[+${Date.now() - startedAt}ms stderr] ${String(chunk)}`;
  });

  try {
    await waitForHttp(child, port, readyMarker, () => output);
    await afterStarted?.(port);
    expect(child.pid).toBeTypeOf("number");
  } finally {
    await stopProcess(child);
  }
}

async function postJson(
  port: number,
  pathname: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({
      hostname: "127.0.0.1",
      port,
      path: pathname,
      method: "POST",
      headers: {
        Host: `127.0.0.1:${port}`,
        "Content-Type": "application/json",
        ...headers
      }
    }, response => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", chunk => {
        body += chunk;
      });
      response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
    });
    request.on("error", reject);
    request.end(JSON.stringify({
      baseUrl: 42,
      apiKey: "sk-startup-sensitive"
    }));
  });
}

async function expectDiscoveryRouteSecurity(port: number): Promise<void> {
  const exact = await postJson(port, "/api/jarvis/discover-models");
  expect(exact.status).toBe(400);
  expect(exact.body).toContain("model_discovery_failed");

  const crossOrigin = await postJson(port, "/api/jarvis/discover-models", {
    Origin: "https://attacker.example"
  });
  expect.soft(crossOrigin.status).toBe(403);
  expect.soft(crossOrigin.body).not.toMatch(/attacker\.example|sk-startup-sensitive/);

  const wrongHost = await postJson(port, "/api/jarvis/discover-models", {
    Host: `127.0.0.1:${port + 1}`
  });
  expect.soft(wrongHost.status).toBe(403);
  expect.soft(wrongHost.body).not.toMatch(/127\.0\.0\.1|sk-startup-sensitive/);

  const extraPath = await postJson(port, "/api/jarvis/discover-models/extra");
  expect.soft([200, 404]).toContain(extraPath.status);
  expect.soft(extraPath.body).not.toContain("model_discovery_failed");
}

describe.sequential("model discovery server startup", () => {
  it("wires import-safe development and build-before-preview entrypoints", () => {
    const packageJson = JSON.parse(readFileSync(path.join(desktopRoot, "package.json"), "utf8")) as {
      scripts?: Record<string, string>;
    };
    const dev = readFileSync(scriptPath("dev-with-ai.mjs"), "utf8");
    const runner = readFileSync(scriptPath("run-preview-with-ai.mjs"), "utf8");
    const rendererBuild = readFileSync(scriptPath("build-renderer.mjs"), "utf8");
    const build = readFileSync(scriptPath("build-preview-gateway.mjs"), "utf8");

    expect(dev).not.toContain('from "@jarvis/runtime/openHarnessAdapter"');
    expect(dev).toContain("PUBLIC_PORT");
    expect(dev).toContain("PUBLIC_HOST must be a loopback host");
    expect(dev).toContain("HOST must be a loopback address or 0.0.0.0");
    expect(build).toContain("await rm(path.join(desktopRoot, outDir)");
    expect(dev).not.toContain('from "@jarvis/runtime";');
    expect(packageJson.scripts?.preview).toBe("node scripts/run-preview-with-ai.mjs");
    expect(runner).toContain('await import("./build-renderer.mjs")');
    expect(runner).toContain('await import("./build-preview-gateway.mjs")');
    expect(runner).toContain('await import("../dist/server/preview-with-ai.mjs")');
    expect(runner).toContain("JARVIS_DESKTOP_ROOT");
    const preview = readFileSync(scriptPath("preview-with-ai.mjs"), "utf8");
    expect(preview).toContain("dataDirectory");
    expect(preview).toContain("PUBLIC_PORT");
    expect(runner).toContain('path.resolve(__dirname, "..")');
    expect(runner.indexOf("build-renderer.mjs"))
      .toBeLessThan(runner.indexOf("build-preview-gateway.mjs"));
    expect(runner.indexOf("build-preview-gateway.mjs"))
      .toBeLessThan(runner.indexOf("dist/server/preview-with-ai.mjs"));
    expect(rendererBuild).toContain("root: desktopRoot");
    expect(rendererBuild).toContain('outDir: path.join(desktopRoot, "dist", "renderer")');
    expect(rendererBuild).toContain("emptyOutDir: true");
    expect(rendererBuild).toContain('base: "./"');
    expect(build).toContain('entry: path.join(desktopRoot, "scripts", "preview-with-ai.mjs")');
  });

  it("starts the committed Vite development entrypoint and returns HTTP 200", async () => {
    await expectServerStarts("dev-with-ai.mjs", "Jarvis AI gateway:", expectDiscoveryRouteSecurity);
  }, 40_000);

  it("builds and starts the committed production preview entrypoint with HTTP 200", async () => {
    const rendererOutDir = path.resolve(desktopRoot, "dist", "renderer");
    const relativeOutDir = path.relative(desktopRoot, rendererOutDir);
    expect(relativeOutDir).not.toBe("");
    expect(relativeOutDir.startsWith("..")).toBe(false);
    expect(path.isAbsolute(relativeOutDir)).toBe(false);
    rmSync(rendererOutDir, { recursive: true, force: true });
    expect(existsSync(rendererOutDir)).toBe(false);

    await expectServerStarts("run-preview-with-ai.mjs", "pi-漫剧 preview:", async port => {
      expect(existsSync(path.join(rendererOutDir, "index.html"))).toBe(true);
      expect(readdirSync(path.join(rendererOutDir, "assets")).length).toBeGreaterThan(0);
      expect(existsSync(path.join(rendererOutDir, "workflows", "beast-city-episode-01.zip"))).toBe(true);
      expect(existsSync(path.join(rendererOutDir, "recovered-media"))).toBe(false);
      const serverOutDir = path.join(desktopRoot, "dist", "server");
      expect(existsSync(path.join(serverOutDir, "preview-with-ai.mjs"))).toBe(true);
      for (const publicAsset of ["workflows", "recovered-media"]) {
        expect(existsSync(path.join(serverOutDir, publicAsset))).toBe(false);
      }
      await expectDiscoveryRouteSecurity(port);
    });
  }, 40_000);
});
