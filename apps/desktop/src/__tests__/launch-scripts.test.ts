import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const workspaceRoot = path.resolve(__dirname, "..", "..", "..", "..");

function readToolScript(name: string): string {
  return readFileSync(path.join(workspaceRoot, "tools", name), "utf8").replace(/\r\n/g, "\n");
}

describe("launch scripts", () => {
  it("provides loopback-only container installation with a separate persistent key", () => {
    const compose = readFileSync(path.join(workspaceRoot, "config/docker/compose.yaml"), "utf8");
    const installShell = readFileSync(path.join(workspaceRoot, "tools", "install.sh"), "utf8");
    const installWindows = readFileSync(path.join(workspaceRoot, "tools", "install.ps1"), "utf8");
    const stopShell = readFileSync(path.join(workspaceRoot, "tools", "stop.sh"), "utf8");
    const stopWindows = readFileSync(path.join(workspaceRoot, "tools", "stop.ps1"), "utf8");
    const dockerfile = readFileSync(path.join(workspaceRoot, "config/docker/Dockerfile"), "utf8");

    expect(compose).toContain('127.0.0.1:${HOST_PORT:-60219}:60219');
    expect(compose).toContain('./data:/data/pi-manju');
    expect(compose).toContain('./.secrets/master.key:/run/secrets/master.key:ro');
    expect(compose).toContain("read_only: true");
    expect(installShell).toContain("openssl rand -hex 32");
    expect(installShell).toContain("mkdir -p data/home .secrets logs");
    expect(installShell).toContain("data/credentials.encrypted.json");
    expect(installWindows).toContain("RandomNumberGenerator");
    expect(installWindows).toContain('"data\\home"');
    expect(installWindows).toContain("data\\credentials.encrypted.json");
    for (const script of [installShell, installWindows, stopShell, stopWindows]) {
      expect(script).toContain("docker compose --project-directory");
      expect(script).toContain("config/docker/compose.yaml");
    }
    expect(stopShell + stopWindows).toContain('compose.yaml" stop');
    expect(stopShell + stopWindows).not.toMatch(/rm\s+-rf|Remove-Item/);
    expect(dockerfile).toContain("pnpm --filter @jarvis/desktop build");
    expect(dockerfile).toContain('JARVIS_SECRET_KEY_FILE=/run/secrets/master.key');

    for (const script of [installShell, installWindows]) {
      expect(script).toContain("/health");
      expect(script).toContain("ok:true");
      expect(script).toContain("mode:studio");
      expect(script).toContain("studioBridge:true");
      expect(script).toContain("logs --tail=200 pi-manju");
      expect(script).toContain("宿主 /health 返回 503");
    }
    expect(installShell).not.toMatch(/HEALTH_STATUS.*=\s*"200"[\s\S]{0,120}exit 0/);
    expect(installWindows).toContain('$Payload.ok -eq $true');
    expect(installWindows).toContain('$Payload.mode -eq "studio"');
    expect(installWindows).toContain('$Payload.studioBridge -eq $true');
  });
  it("documents the install path and protects existing encrypted credentials from key replacement", () => {
    const readme = readFileSync(path.join(workspaceRoot, "README.md"), "utf8");
    const skill = readFileSync(path.join(workspaceRoot, ".agents", "skills", "install-project", "SKILL.md"), "utf8");
    const installShell = readToolScript("install.sh");
    const installWindows = readToolScript("install.ps1");

    expect(readme).toContain("./tools/install.sh");
    expect(readme).toContain(".\\tools\\install.ps1");
    expect(readme).toContain(".agents/skills/install-project/SKILL.md");
    expect(skill).toContain("config/docker/compose.yaml ps");
    expect(skill).toContain("/health");
    expect(installShell).toContain("data/credentials.encrypted.json");
    expect(installWindows).toContain("data\\credentials.encrypted.json");
  });
  it("exposes the AgentHub layout verification script", () => {
    const pkg = JSON.parse(
      readFileSync(path.join(workspaceRoot, "apps", "desktop", "package.json"), "utf8")
    ) as { scripts: Record<string, string> };

    expect(pkg.scripts["verify:agenthub-layout"]).toBe("node scripts/verify-agenthub-layout.mjs");
  });

  it("keeps AgentHub layout verification portable and evidence based", () => {
    const verifier = readFileSync(
      path.join(workspaceRoot, "apps", "desktop", "scripts", "verify-agenthub-layout.mjs"),
      "utf8"
    );

    expect(verifier).toContain("chromium.executablePath()");
    expect(verifier).toContain('process.env["PROGRAMFILES(X86)"]');
    expect(verifier).toContain("process.env.LOCALAPPDATA");
    expect(verifier).toContain("Chrome (Program Files x86)");
    expect(verifier).toContain("Chrome (Local AppData)");
    expect(verifier).toContain('"Microsoft", "Edge"');
    expect(verifier).toContain("Edge (Program Files x86)");
    expect(verifier).toContain("CHROME_PATH does not point to a browser executable");
    expect(verifier).toContain("No supported browser executable was found");
    expect(verifier).toContain("domainVisibilityIssues");
    expect(verifier).toContain("visibleStageCount");
    expect(verifier).toContain("Designing workflow");
    expect(verifier).not.toContain("contentHeight < compactness.formHeight / 2");
    expect(verifier.match(/for \(const viewport of viewports\)/g)).toHaveLength(4);
    expect(verifier).not.toContain("for (const viewport of [viewports[0], viewports[2]])");
    expect(verifier).toContain("installModelDiscoveryBridge");
    expect(verifier).toContain('dialog.locator("#agenthub-model-name option")');
    expect(verifier).toContain("input instanceof HTMLSelectElement");
    expect(verifier).toContain("已读取 3 个模型");
    expect(verifier).toContain("刷新模型");
    expect(verifier).toContain("modelControlContained");
    expect(verifier).toContain("modelDiscoveryCallCount");
    expect(verifier).toContain("resolveModelDiscoveryRefresh");
    expect(verifier).toContain("modelDiscoveryCallCount === 2");
    expect(verifier).toContain("正在读取模型...");
    expect(verifier).toContain("refresh.isDisabled()");
    expect(verifier).toContain(
      'form.querySelectorAll(":scope > label, :scope > .agenthub-settings-model-field")'
    );
    expect(verifier).not.toContain('form.querySelectorAll("label")');
    expect(verifier).toContain("installArtifactBridge");
    expect(verifier).toContain("verifyArtifact");
    expect(verifier).toContain('getByRole("dialog", { name: "Artifact workspace" })');
    expect(verifier).toContain('panel.querySelector(".agenthub-artifact-content")');
    expect(verifier).toContain('footer?.querySelector(".canvas-metadata")');
    expect(verifier).toContain('getByRole("button", { name: "任务产物 / 1" })');
    expect(verifier).toContain("metadataScrollable");
    expect(verifier).toContain("artifact opener did not regain focus");
    expect(verifier).toContain("mobile artifact overlaps bottom navigation");
    expect(verifier).toContain('screenshot: `artifact-${viewport.name}`');
    expect(verifier).toContain('getByRole("button", { name: "返回任务" })');

    const artifactPanelSource = readFileSync(
      path.join(workspaceRoot, "apps", "desktop", "src", "renderer", "agentHub", "ArtifactPanel.tsx"),
      "utf8"
    );
    expect(artifactPanelSource).toContain("video[controls]");
    expect(artifactPanelSource).toContain("audio[controls]");
    expect(artifactPanelSource).toContain("getComputedStyle");
    expect(artifactPanelSource).toContain('getAttribute("aria-hidden")');
    expect(artifactPanelSource).toContain('matches(":disabled")');

    const productionFloorSource = readFileSync(
      path.join(workspaceRoot, "apps", "desktop", "src", "renderer", "agentHub", "ProductionFloor.tsx"),
      "utf8"
    );
    expect(productionFloorSource).toContain("ArrowLeft");
    expect(productionFloorSource).toContain('aria-label="返回任务"');
    expect(productionFloorSource).toContain('className="production-back-command"');

    const agentHubCss = readFileSync(
      path.join(workspaceRoot, "apps", "desktop", "src", "renderer", "agentHub", "agentHub.css"),
      "utf8"
    );
    expect(agentHubCss).toMatch(
      /@media \(max-width: 759px\)[\s\S]*?\.agenthub-artifact-panel\s*\{[^}]*top:\s*auto;[^}]*bottom:\s*54px;[^}]*height:\s*min\(68vh, 560px\);/
    );
    expect(agentHubCss).toMatch(
      /@media \(max-width: 759px\)[\s\S]*?\.production-floor\s*\{[^}]*inset:\s*0;[^}]*height:\s*auto;/
    );
    expect(agentHubCss).toMatch(/\.production-back-command\s*\{[^}]*display:\s*none;/);
    expect(agentHubCss).toMatch(
      /@media \(max-width: 759px\)[\s\S]*?\.production-close-command\s*\{[^}]*display:\s*none;[^}]*\}[\s\S]*?\.production-back-command\s*\{[^}]*display:\s*inline-flex;/
    );
  });

  it("keeps renderer imports on browser-safe runtime modules", () => {
    const appSource = readFileSync(path.join(workspaceRoot, "apps", "desktop", "src", "renderer", "App.tsx"), "utf8");
    const appTestSource = readFileSync(
      path.join(workspaceRoot, "apps", "desktop", "src", "renderer", "__tests__", "App.test.tsx"),
      "utf8"
    );

    expect(appSource).not.toContain('from "@jarvis/runtime"');
    expect(appTestSource).not.toContain('from "@jarvis/runtime"');
    expect(appSource).toContain('from "@jarvis/runtime/state"');
    expect(appSource).toContain('from "@jarvis/runtime/workspaces"');
  });

  it("keeps renderer helpers off the runtime barrel import", () => {
    const plannerSource = readFileSync(path.join(workspaceRoot, "apps", "desktop", "src", "agent", "core", "agentPlanner.ts"), "utf8");

    expect(plannerSource).not.toContain('from "@jarvis/runtime"');
    expect(plannerSource).toContain('from "@jarvis/runtime/scheduler"');
  });

  it("builds only missing Studio entries and runs a prebuilt deployment without build scripts", () => {
    const root = mkdtempSync(path.join(tmpdir(), "studio start-"));
    try {
      const scripts = path.join(root, "apps/desktop/scripts");
      const manifest = JSON.parse(readFileSync(path.join(workspaceRoot, "package.json"), "utf8"));
      expect(manifest.scripts.start).toBe("node apps/desktop/scripts/start-web.mjs");
      mkdirSync(scripts, { recursive: true });
      copyFileSync(path.join(workspaceRoot, "apps/desktop/scripts/start-web.mjs"), path.join(scripts, "start-web.mjs"));
      writeFileSync(path.join(scripts, "log-process.mjs"), "export function captureProcessLogs() {}");
      const entries = [
        ["build-renderer.mjs", "renderer/index.html", "ready"],
        ["build-preview-gateway.mjs", "server/preview-with-ai.mjs", 'console.log("host", process.argv.includes("--strict-port"))']
      ] as const;
      for (const [build, entry, content] of entries) {
        mkdirSync(path.dirname(path.join(scripts, "../dist", entry)), { recursive: true });
        writeFileSync(path.join(scripts, build), `
          import { writeFileSync } from "node:fs";
          writeFileSync(new URL("../dist/${entry}", import.meta.url), ${JSON.stringify(content)}, { flag: "wx" });
        `);
      }
      const start = () => execFileSync(process.execPath, ["apps/desktop/scripts/start-web.mjs", "--strict-port"], { cwd: root, encoding: "utf8" });
      expect(start()).toContain("host true");
      for (const [build, entry, content] of entries) {
        const output = path.join(scripts, "../dist", entry);
        rmSync(output);
        expect(start()).toContain("host true");
        expect(readFileSync(output, "utf8")).toBe(content);
        rmSync(path.join(scripts, build));
      }
      expect(start().trim()).toBe("host true");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("marks frontend development mode while keeping Vite dependency discovery enabled", () => {
    const dev = readFileSync(path.join(workspaceRoot, "apps/desktop/scripts/dev-with-ai.mjs"), "utf8");
    expect(dev).not.toContain("noDiscovery");
    expect(dev).toContain('process.env.NODE_ENV = "development"');
    expect(dev).toContain("transformIndexHtml");
    expect(dev).toContain('tag: "meta", attrs: { name: "pi-manju-mode", content: "frontend-dev" }');
    expect(dev).toContain("无数据库");
    expect(dev).toContain("corepack pnpm start");
  });

  it("starts the web API without Electron", () => {
    const manifest = JSON.parse(readFileSync(path.join(workspaceRoot, "apps", "desktop", "package.json"), "utf8"));
    expect(manifest.scripts.start).toBe("node scripts/start-web.mjs");
    expect(manifest.devDependencies.electron).toBeUndefined();
    expect(manifest.dependencies["@electron-toolkit/preload"]).toBeUndefined();
    expect(manifest.scripts.build).toContain("build-preview-gateway.mjs");
  });

  it("starts the preview server with the AI gateway", () => {
    const script = readToolScript("start-preview.cmd");

    expect(script).toContain("3000");
    expect(script).toContain("NODE_EXE");
    expect(script).toContain("build-preview-gateway.mjs");
    expect(script).toContain("dist\\server\\preview-with-ai.mjs");
    expect(script).toContain("JARVIS_DESKTOP_ROOT");
    expect(script).not.toContain('"%NODE_EXE%" scripts\\preview-with-ai.mjs');
    expect(script).not.toContain("--strict-port");
    expect(script).toContain("will use the next available port");
    expect(script).toContain('call "%ROOT%\\tools\\init-log-paths.cmd"');
    expect(script).toContain('type nul > "%PREVIEW_OUT_LOG%"');
    expect(script).toContain('type nul > "%PREVIEW_ERR_LOG%"');
    expect(script.toLowerCase()).toContain("pause");
    expect(script).not.toContain("serve-static.mjs");
  });

  it("starts the background preview with local API routes", () => {
    const script = readToolScript("start-preview-background.cmd");

    expect(script).toContain("build-preview-gateway.mjs");
    expect(script).toContain("dist\\server\\preview-with-ai.mjs");
    expect(script).toContain("JARVIS_DESKTOP_ROOT");
    expect(script).not.toContain("scripts\\preview-with-ai.mjs','--strict-port");
    expect(script).toContain('call "%ROOT%\\tools\\init-log-paths.cmd"');
    expect(script).toContain('type nul > "%PREVIEW_OUT_LOG%"');
    expect(script).toContain('type nul > "%PREVIEW_ERR_LOG%"');
  });

  it("starts the backend gateway from the bundled preview server", () => {
    const script = readToolScript("start-backend.cmd");

    expect(script).toContain("build-preview-gateway.mjs");
    expect(script).toContain("dist\\server\\preview-with-ai.mjs");
    expect(script).toContain("JARVIS_DESKTOP_ROOT");
    expect(script).not.toContain('"%NODE_EXE%" scripts\\preview-with-ai.mjs');
  });

  it("restarts the full Jarvis stack and frees occupied ports first", () => {
    const script = readToolScript("restart-jarvis-stack.cmd");

    expect(script).toContain("FRONTEND_PORT=3000");
    expect(script).toContain("FALLBACK_PREVIEW_PORT=60444");
    expect(script).toContain('call "%ROOT%\\tools\\init-log-paths.cmd"');
    expect(readToolScript("init-log-paths.cmd")).toContain("yyyyMMdd-HHmmss-fffZ");
    expect(script).toContain("PREVIEW_OUT_LOG");
    expect(script).toContain("stop-jarvis-ports.ps1");
    expect(script).toContain("start-jarvis-service.ps1");
    expect(script).toContain("JARVIS_SKIP_PAUSE");
    expect(script).not.toContain("timeout /t");
    expect(script).toContain("JARVIS_NODE_EXE=%NODE_EXE%");
    expect(script).toContain("-Executable");
    expect(script).toContain("-Arguments");
    expect(script).toContain("run-stack-preview.cmd");
    expect(script).toContain("start-jarvis-service.ps1");
    expect(script).not.toContain("start \"Jarvis Preview Gateway\"");
    expect(script).not.toContain("Start-Process -FilePath '%NODE_EXE%'");
    expect(script).not.toContain("vite.CMD");
    expect(script).toContain('"%NODE_EXE%" "%ROOT%\\node_modules\\vite\\bin\\vite.js" build --outDir dist/renderer --emptyOutDir --base ./');
    expect(script).toContain("build-preview-gateway.mjs");
    expect(script).toContain("preview-with-ai.mjs");
    expect(script).not.toContain("/api/jarvis/media-workflow/run");
    const logPaths = readToolScript("init-log-paths.cmd");
    expect(logPaths).toContain("%LOG_DIR%\\%RUN_ID%-preview.stderr.log");
  });

  it("starts stack services through a hidden PowerShell launcher", () => {
    const script = readFileSync(path.join(workspaceRoot, "tools", "start-jarvis-service.ps1"), "utf8");

    expect(script).toContain("Start-Process");
    expect(script).toContain("-WindowStyle Hidden");
    expect(script).toContain("-PassThru");
    expect(script).toContain("-RedirectStandardOutput");
    expect(script).toContain("-RedirectStandardError");
    expect(script).toContain("ProcessId");
    expect(script).toContain('[Environment]::SetEnvironmentVariable("PATH", $null, "Process")');
    expect(script).toContain('[Environment]::SetEnvironmentVariable("Path"');
    expect(script).toContain("[Parameter(ValueFromRemainingArguments = $true)]");
    expect(script).toContain("$Executable");
    expect(script).toContain("$Arguments");
    expect(script).not.toContain("$env:ComSpec");
    expect(script).not.toContain("cmd.exe");
    expect(script).toContain("$EnvEntries = @()");
  });

  it("stops occupied ports with a netstat fallback before one-click restart", () => {
    const script = readFileSync(path.join(workspaceRoot, "tools", "stop-jarvis-ports.ps1"), "utf8");

    expect(script).toContain("[string[]] $Ports");
    expect(script).toContain("Split(',')");
    expect(script).toContain("Get-NetTCPConnection");
    expect(script).toContain("netstat.exe");
    expect(script).toContain("LISTENING");
    expect(script).toContain("taskkill.exe");
    expect(script).toContain("Stop-Process -Id");
    expect(script).toContain("Wait-Process -Id");
  });

  it("starts the background preview through Node", () => {
    const previewRunner = readToolScript("run-stack-preview.cmd");

    expect(previewRunner).toContain("JARVIS_DESKTOP_ROOT=%ROOT%\\apps\\desktop");
    expect(previewRunner).toContain("Jarvis preview runner starting");
    expect(previewRunner).toContain("dist\\server\\preview-with-ai.mjs");
    expect(previewRunner).toContain("--strict-port");
    expect(previewRunner).not.toContain("Start-Process");
  });

  it("builds renderer through the configured modern Node instead of the pnpm Vite cmd shim", () => {
    for (const scriptName of [
      "start-preview.cmd",
      "start-preview-background.cmd",
      "start-backend.cmd",
      "restart-jarvis-stack.cmd"
    ]) {
      const script = readToolScript(scriptName);

      expect(script).not.toContain("vite.CMD");
      expect(script).toContain('"%NODE_EXE%" "%ROOT%\\node_modules\\vite\\bin\\vite.js" build --outDir dist/renderer --emptyOutDir --base ./');
    }
  });
});
