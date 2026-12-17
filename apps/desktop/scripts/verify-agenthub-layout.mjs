import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "..", "..", "..");
const screenshotDirectory = path.join(repositoryRoot, ".tmp");
const baseUrl = process.env.JARVIS_PREVIEW_URL ?? "http://127.0.0.1:62673";
const tolerance = 1;

const viewports = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 720 }
];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function browserCandidates() {
  let playwrightExecutable;
  try {
    playwrightExecutable = chromium.executablePath();
  } catch {
    playwrightExecutable = undefined;
  }

  const programFiles = process.env.PROGRAMFILES;
  const programFilesX86 = process.env["PROGRAMFILES(X86)"];
  const localAppData = process.env.LOCALAPPDATA;
  const candidates = [
    { source: "Playwright Chromium", executablePath: playwrightExecutable },
    {
      source: "Chrome (Program Files)",
      executablePath: programFiles && path.join(programFiles, "Google", "Chrome", "Application", "chrome.exe")
    },
    {
      source: "Chrome (Program Files x86)",
      executablePath: programFilesX86 && path.join(programFilesX86, "Google", "Chrome", "Application", "chrome.exe")
    },
    {
      source: "Chrome (Local AppData)",
      executablePath: localAppData && path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe")
    },
    {
      source: "Edge (Program Files)",
      executablePath: programFiles && path.join(programFiles, "Microsoft", "Edge", "Application", "msedge.exe")
    },
    {
      source: "Edge (Program Files x86)",
      executablePath: programFilesX86 && path.join(programFilesX86, "Microsoft", "Edge", "Application", "msedge.exe")
    },
    { source: "Chrome (macOS)", executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
    { source: "Chrome (Linux)", executablePath: "/usr/bin/google-chrome" },
    { source: "Chromium (Linux)", executablePath: "/usr/bin/chromium" },
    { source: "Chromium (Linux alternative)", executablePath: "/usr/bin/chromium-browser" }
  ];

  return candidates.filter(
    (candidate, index) =>
      candidate.executablePath &&
      candidates.findIndex(other => other.executablePath === candidate.executablePath) === index
  );
}

function resolveBrowserExecutable() {
  const configuredPath = process.env.CHROME_PATH?.trim();
  if (configuredPath) {
    const resolvedPath = path.resolve(configuredPath);
    if (!existsSync(resolvedPath)) {
      throw new Error(`CHROME_PATH does not point to a browser executable: ${resolvedPath}`);
    }
    return { source: "CHROME_PATH", executablePath: resolvedPath };
  }

  const candidates = browserCandidates();
  const available = candidates.find(candidate => existsSync(candidate.executablePath));
  if (available) {
    return available;
  }

  const checked = candidates.map(candidate => `- ${candidate.source}: ${candidate.executablePath}`).join("\n");
  throw new Error(
    `No supported browser executable was found. Set CHROME_PATH to Chrome, Edge, or Chromium.\nChecked:\n${checked}`
  );
}

function screenshotPath(name) {
  return path.join(screenshotDirectory, `agenthub-${name}.png`);
}

async function settleLayout(page) {
  await page.evaluate(async () => {
    await document.fonts?.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function assertNoHorizontalOverflow(page, label) {
  const metrics = await page.evaluate(() => {
    const workspace = document.querySelector(".jarvis-agenthub-workspace");
    const measure = element => ({
      clientWidth: element?.clientWidth ?? 0,
      scrollWidth: element?.scrollWidth ?? 0,
      overflow: (element?.scrollWidth ?? 0) - (element?.clientWidth ?? 0)
    });

    return {
      body: measure(document.body),
      document: measure(document.documentElement),
      root: measure(document.querySelector("#root")),
      workspace: measure(workspace)
    };
  });

  for (const [name, value] of Object.entries(metrics)) {
    assert(value.overflow <= tolerance, `${label}: ${name} horizontal overflow is ${value.overflow}px`);
  }
  return metrics;
}

async function assertVisibleContentBounds(page, label) {
  const violations = await page.evaluate(({ tolerance }) => {
    const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const selectors = "button, input, textarea, h1, h2, h3, p, strong, small, span";
    const isRendered = element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.right > viewport.left &&
        rect.left < viewport.right &&
        rect.bottom > viewport.top &&
        rect.top < viewport.bottom
      );
    };
    const describe = element => {
      const text = element.getAttribute("aria-label") || element.textContent?.trim() || element.tagName;
      return `${element.tagName.toLowerCase()} "${text.slice(0, 60)}"`;
    };

    return [...document.querySelectorAll(selectors)].flatMap(element => {
      if (!isRendered(element)) {
        return [];
      }
      const rect = element.getBoundingClientRect();
      const issues = [];
      if (rect.left < viewport.left - tolerance || rect.right > viewport.right + tolerance) {
        issues.push(`${describe(element)} escapes viewport horizontally (${rect.left.toFixed(1)}..${rect.right.toFixed(1)})`);
      }

      if (element.matches("button, input, textarea")) {
        const container = element.closest('nav, header, footer, form, [role="dialog"], aside, section, main');
        if (container) {
          const containerRect = container.getBoundingClientRect();
          if (
            rect.left < containerRect.left - tolerance ||
            rect.right > containerRect.right + tolerance ||
            rect.top < containerRect.top - tolerance ||
            rect.bottom > containerRect.bottom + tolerance
          ) {
            issues.push(`${describe(element)} escapes its ${container.tagName.toLowerCase()} container`);
          }
        }
      }
      return issues;
    });
  }, { tolerance });

  assert(violations.length === 0, `${label}: visible content bounds failed\n${violations.join("\n")}`);
}

async function collectHomeMetrics(page, viewport) {
  const metrics = await page.evaluate(({ tolerance }) => {
    const root = document.querySelector(".jarvis-agenthub-workspace");
    const topbar = document.querySelector(".agenthub-topbar");
    const sidebar = document.querySelector(".agenthub-sidebar");
    const main = document.querySelector(".agenthub-main-region");
    const desktopIndex = document.querySelector(".agenthub-desktop-index");
    const mobileIndex = document.querySelector(".agenthub-mobile-index");
    const composer = document.querySelector(".agenthub-home-composer");
    const domainGrid = document.querySelector(".agenthub-domain-grid");
    const domains = [...document.querySelectorAll('[data-testid="agenthub-domain"]')];
    const required = { root, topbar, sidebar, main, desktopIndex, mobileIndex, composer, domainGrid };

    for (const [name, element] of Object.entries(required)) {
      if (!element) {
        throw new Error(`missing ${name}`);
      }
    }

    const rect = element => {
      const value = element.getBoundingClientRect();
      return {
        left: value.left,
        top: value.top,
        right: value.right,
        bottom: value.bottom,
        width: value.width,
        height: value.height
      };
    };
    const visible = element => {
      const style = getComputedStyle(element);
      const value = element.getBoundingClientRect();
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        style.contentVisibility !== "hidden" &&
        Number(style.opacity) > 0 &&
        value.width > 0 &&
        value.height > 0
      );
    };
    const contains = (container, child) =>
      child.left >= container.left - tolerance &&
      child.right <= container.right + tolerance &&
      child.top >= container.top - tolerance &&
      child.bottom <= container.bottom + tolerance;
    const overlapArea = (left, right) =>
      Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left)) *
      Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top));

    const topbarRect = rect(topbar);
    const sidebarRect = rect(sidebar);
    const mainRect = rect(main);
    const mobileIndexRect = rect(mobileIndex);
    const composerRect = rect(composer);
    const primary = [
      ["topbar/sidebar", topbarRect, sidebarRect],
      ["topbar/main", topbarRect, mainRect],
      ["sidebar/main", sidebarRect, mainRect]
    ];
    if (visible(mobileIndex)) {
      primary.push(["topbar/bottom navigation", topbarRect, mobileIndexRect]);
      primary.push(["main/bottom navigation", mainRect, mobileIndexRect]);
    }
    const overlaps = primary
      .filter(([, left, right]) => overlapArea(left, right) > tolerance)
      .map(([name]) => name);

    const interactiveSelector =
      'a, button, input, select, textarea, [role="button"], [tabindex]:not([tabindex="-1"])';
    const domainGridRect = rect(domainGrid);
    const domainVisibilityIssues = domains.flatMap((domain, index) => {
      const issues = [];
      const domainRect = rect(domain);
      if (!visible(domain)) {
        issues.push(`domain ${index + 1} is not layout-visible or has an empty box`);
      }
      if (!contains(domainGridRect, domainRect)) {
        issues.push(`domain ${index + 1} escapes the domain grid`);
      }

      const overflowElements = [domain, ...domain.querySelectorAll("span, strong, p")].filter(
        element => element.scrollWidth > element.clientWidth + tolerance
      );
      for (const element of overflowElements) {
        const text = element.textContent?.trim().slice(0, 60) || element.tagName.toLowerCase();
        issues.push(
          `domain ${index + 1} content \"${text}\" overflows horizontally by ${element.scrollWidth - element.clientWidth}px`
        );
      }
      return issues;
    });
    const domainIssues = domains.flatMap((domain, index) => {
      const issues = [];
      if (getComputedStyle(domain).cursor === "pointer") {
        issues.push(`domain ${index + 1} uses a pointer cursor`);
      }
      if (domain.matches(interactiveSelector) || domain.querySelector(interactiveSelector)) {
        issues.push(`domain ${index + 1} contains an interactive control`);
      }
      return issues;
    });

    const contextPanel = document.querySelector(".agenthub-context-panel");
    return {
      rootRect: rect(root),
      topbarRect,
      sidebarRect,
      mainRect,
      composerRect,
      mobileIndexRect,
      desktopIndexVisible: visible(desktopIndex),
      mobileIndexVisible: visible(mobileIndex),
      mobileCommandCount: [...mobileIndex.querySelectorAll("button")].filter(visible).length,
      domainCount: domains.length,
      visibleDomainCount: domains.filter(visible).length,
      domainColumns: getComputedStyle(domainGrid).gridTemplateColumns.split(/\s+/).filter(Boolean).length,
      domainVisibilityIssues,
      domainIssues,
      overlaps,
      contextPosition: contextPanel ? getComputedStyle(contextPanel).position : null,
      viewport: { width: innerWidth, height: innerHeight }
    };
  }, { tolerance });

  assert(metrics.domainCount === 8, `${viewport.name}: expected 8 domains, found ${metrics.domainCount}`);
  assert(
    metrics.visibleDomainCount === 8,
    `${viewport.name}: expected 8 visible domains, found ${metrics.visibleDomainCount}`
  );
  assert(
    metrics.domainVisibilityIssues.length === 0,
    `${viewport.name}: ${metrics.domainVisibilityIssues.join("; ")}`
  );
  assert(metrics.domainIssues.length === 0, `${viewport.name}: ${metrics.domainIssues.join("; ")}`);
  assert(metrics.overlaps.length === 0, `${viewport.name}: overlapping regions: ${metrics.overlaps.join(", ")}`);
  assert(
    metrics.rootRect.width <= viewport.width + tolerance && metrics.rootRect.height <= viewport.height + tolerance,
    `${viewport.name}: workspace exceeds viewport`
  );

  if (viewport.name === "desktop") {
    assert(Math.abs(metrics.sidebarRect.width - 176) <= 2, `desktop: sidebar is ${metrics.sidebarRect.width}px, expected 176px`);
    assert(metrics.domainColumns === 4, `desktop: expected 4 domain columns, found ${metrics.domainColumns}`);
    assert(metrics.desktopIndexVisible, "desktop: Workspace Index is hidden");
    assert(!metrics.mobileIndexVisible, "desktop: mobile navigation should be hidden");
  } else if (viewport.name === "tablet") {
    assert(Math.abs(metrics.sidebarRect.width - 56) <= 2, `tablet: sidebar is ${metrics.sidebarRect.width}px, expected 56px`);
    assert(metrics.desktopIndexVisible, "tablet: icon rail is hidden");
    assert(!metrics.mobileIndexVisible, "tablet: mobile navigation should be hidden");
    assert(metrics.composerRect.width > 0 && metrics.composerRect.height > 0, "tablet: composer is hidden");
    assert(
      metrics.composerRect.right <= metrics.mainRect.right + tolerance,
      "tablet: composer escapes the main workspace"
    );
    if (metrics.contextPosition !== null) {
      assert(metrics.contextPosition === "fixed", `tablet: opened context panel is ${metrics.contextPosition}, expected fixed`);
    }
  } else {
    assert(metrics.domainColumns === 2, `mobile: expected 2 domain columns, found ${metrics.domainColumns}`);
    assert(!metrics.desktopIndexVisible, "mobile: desktop index should be hidden");
    assert(metrics.mobileIndexVisible, "mobile: bottom navigation is hidden");
    assert(metrics.mobileCommandCount === 4, `mobile: expected 4 bottom commands, found ${metrics.mobileCommandCount}`);
    assert(
      metrics.composerRect.bottom <= metrics.mobileIndexRect.top + tolerance,
      `mobile: composer underlaps navigation by ${(metrics.composerRect.bottom - metrics.mobileIndexRect.top).toFixed(1)}px`
    );
    assert(
      metrics.mainRect.bottom <= metrics.mobileIndexRect.top + tolerance,
      "mobile: main content extends beneath bottom navigation"
    );
  }

  return metrics;
}

async function runScenario(browser, { name, viewport, prepare, verify, screenshot }) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  await page.route("**/favicon.ico", route => route.fulfill({ status: 204, body: "" }));
  page.on("console", message => {
    if (message.type() === "error") {
      errors.push(`console: ${message.text()}`);
    }
  });
  page.on("pageerror", error => errors.push(`pageerror: ${error.message}`));

  try {
    if (prepare) {
      await prepare(page);
    }
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: "告诉 Jarvis 你的目标" }).waitFor();
    await settleLayout(page);
    const result = await verify(page);
    if (screenshot) {
      await page.screenshot({ path: screenshotPath(screenshot), fullPage: true });
    }
    assert(errors.length === 0, `${name}: browser errors\n${errors.join("\n")}`);
    return result;
  } finally {
    await page.close();
  }
}

async function verifyHome(browser, viewport) {
  return runScenario(browser, {
    name: `${viewport.name} home`,
    viewport,
    screenshot: viewport.name,
    verify: async page => {
      await assertNoHorizontalOverflow(page, `${viewport.name} home`);
      const metrics = await collectHomeMetrics(page, viewport);
      await assertVisibleContentBounds(page, `${viewport.name} home`);
      return metrics;
    }
  });
}

async function installModelDiscoveryBridge(page) {
  await page.addInitScript(() => {
    const discoveredModels = [
      { id: "gpt-5", name: "GPT 5" },
      { id: "gpt-image-2", name: "GPT Image 2" },
      { id: "video-pro", name: "Video Pro" }
    ];
    let resolveRefreshRequest;
    window.modelDiscoveryCallCount = 0;
    window.resolveModelDiscoveryRefresh = () => {
      resolveRefreshRequest?.(discoveredModels);
      resolveRefreshRequest = undefined;
    };
    window.jarvis = {
      getModelConfig: async () => ({
        baseUrl: "https://relay.example/v1",
        apiKey: "sk-layout",
        model: "missing-model"
      }),
      saveModelConfig: async () => undefined,
      discoverModels: async () => {
        window.modelDiscoveryCallCount += 1;
        if (window.modelDiscoveryCallCount === 2) {
          return new Promise(resolve => {
            resolveRefreshRequest = resolve;
          });
        }
        return discoveredModels;
      }
    };
  });
}

async function verifySettings(browser, viewport) {
  return runScenario(browser, {
    name: `${viewport.name} settings`,
    viewport,
    prepare: installModelDiscoveryBridge,
    screenshot: `settings-${viewport.name}`,
    verify: async page => {
      await page.getByRole("button", { name: "设置" }).click();
      const dialog = page.getByRole("dialog", { name: "模型配置" });
      await dialog.waitFor();
      const loadedStatus = dialog.getByText("已读取 3 个模型", { exact: true });
      await loadedStatus.waitFor();
      const initialDiscoveryCallCount = await page.evaluate(() => window.modelDiscoveryCallCount);
      assert(
        initialDiscoveryCallCount === 1,
        `${viewport.name} settings: expected one initial discovery call, found ${initialDiscoveryCallCount}`
      );
      const modelInput = dialog.getByLabel("模型名称");
      await page.waitForFunction(() => {
        const input = document.querySelector('#agenthub-model-name');
        return input instanceof HTMLSelectElement && input.value === "gpt-5";
      });
      assert((await modelInput.inputValue()) === "gpt-5", `${viewport.name} settings: first discovered model was not selected`);
      const options = dialog.locator("#agenthub-model-name option");
      assert((await options.count()) === 3, `${viewport.name} settings: expected 3 discovered models`);
      const refresh = dialog.getByRole("button", { name: "刷新模型" });
      await refresh.waitFor({ state: "visible" });
      assert((await refresh.getAttribute("title")) === "刷新模型", `${viewport.name} settings: refresh title is incorrect`);
      await refresh.click();
      await page.waitForFunction(() => window.modelDiscoveryCallCount === 2);
      await dialog.getByText("正在读取模型...", { exact: true }).waitFor();
      assert(await refresh.isDisabled(), `${viewport.name} settings: refresh remains enabled while loading`);
      await page.evaluate(() => window.resolveModelDiscoveryRefresh());
      await loadedStatus.waitFor();
      await settleLayout(page);
      await assertNoHorizontalOverflow(page, `${viewport.name} settings`);
      await assertVisibleContentBounds(page, `${viewport.name} settings`);
      const modelControl = dialog.locator(".agenthub-model-discovery-control");
      const modelControlContained = await modelControl.evaluate(control => {
        const dialog = control.closest('[role="dialog"]');
        if (!dialog) return false;
        const child = control.getBoundingClientRect();
        const parent = dialog.getBoundingClientRect();
        return child.left >= parent.left && child.right <= parent.right && child.top >= parent.top && child.bottom <= parent.bottom;
      });
      assert(modelControlContained, `${viewport.name} settings: model discovery control escapes dialog`);
      const modelControlOverflow = await modelControl.evaluate(control => control.scrollWidth - control.clientWidth);
      assert(
        modelControlOverflow <= tolerance,
        `${viewport.name} settings: model discovery control overflows horizontally by ${modelControlOverflow}px`
      );
      const bounds = await dialog.boundingBox();
      assert(bounds, `${viewport.name} settings: dialog has no bounds`);
      assert(bounds.x >= -tolerance, `${viewport.name} settings: dialog escapes left viewport edge`);
      assert(bounds.y >= -tolerance, `${viewport.name} settings: dialog escapes top viewport edge`);
      assert(
        bounds.x + bounds.width <= viewport.width + tolerance,
        `${viewport.name} settings: dialog escapes right viewport edge`
      );
      assert(
        bounds.y + bounds.height <= viewport.height + tolerance,
        `${viewport.name} settings: dialog escapes bottom viewport edge`
      );
      const compactness = await page.locator(".agenthub-settings-form").evaluate((form, { tolerance }) => {
        const dialog = form.closest('[role="dialog"]');
        if (!dialog) {
          throw new Error("settings form is missing its dialog");
        }
        const formBounds = form.getBoundingClientRect();
        const dialogBounds = dialog.getBoundingClientRect();
        const rect = value => ({
          left: value.left,
          top: value.top,
          right: value.right,
          bottom: value.bottom,
          width: value.width,
          height: value.height
        });
        const visible = element => {
          const style = getComputedStyle(element);
          const bounds = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            style.contentVisibility !== "hidden" &&
            Number(style.opacity) > 0 &&
            bounds.width > 0 &&
            bounds.height > 0
          );
        };
        const contains = (container, child) =>
          child.left >= container.left - tolerance &&
          child.right <= container.right + tolerance &&
          child.top >= container.top - tolerance &&
          child.bottom <= container.bottom + tolerance;
        const rows = [...form.querySelectorAll(":scope > label, :scope > .agenthub-settings-model-field")].map(label => {
          const input = label.querySelector("input, select");
          if (!input) {
            throw new Error("settings label is missing its input");
          }
          const labelBounds = rect(label.getBoundingClientRect());
          const inputBounds = rect(input.getBoundingClientRect());
          return {
            ...labelBounds,
            labelVisible: visible(label),
            inputVisible: visible(input),
            labelContainedByForm: contains(formBounds, labelBounds),
            labelContainedByDialog: contains(dialogBounds, labelBounds),
            inputContainedByLabel: contains(labelBounds, inputBounds),
            inputContainedByForm: contains(formBounds, inputBounds),
            inputContainedByDialog: contains(dialogBounds, inputBounds),
            labelOverflow: label.scrollWidth - label.clientWidth,
            inputOverflow: input.scrollWidth - input.clientWidth,
            inputHeight: inputBounds.height,
            isModelDiscoveryField: label.matches(".agenthub-settings-model-field")
          };
        });
        const contentHeight = rows.length ? rows.at(-1).bottom - rows[0].top : 0;
        return {
          formHeight: formBounds.height,
          formVisible: visible(form),
          formContainedByDialog: contains(dialogBounds, formBounds),
          formOverflow: form.scrollWidth - form.clientWidth,
          rows,
          gaps: rows.slice(1).map((row, index) => row.top - rows[index].bottom),
          contentHeight
        };
      }, { tolerance });

      assert(compactness.formVisible, `${viewport.name} settings: form is not visible or has an empty box`);
      assert(compactness.formContainedByDialog, `${viewport.name} settings: form escapes its dialog`);
      assert(
        compactness.formOverflow <= tolerance,
        `${viewport.name} settings: form overflows horizontally by ${compactness.formOverflow}px`
      );
      assert(
        compactness.rows.length === 3,
        `${viewport.name} settings: expected 3 rows, found ${compactness.rows.length}`
      );
      for (const [index, row] of compactness.rows.entries()) {
        assert(row.labelVisible, `${viewport.name} settings: label ${index + 1} is hidden or empty`);
        assert(row.inputVisible, `${viewport.name} settings: input ${index + 1} is hidden or empty`);
        assert(row.labelContainedByForm, `${viewport.name} settings: label ${index + 1} escapes the form`);
        assert(row.labelContainedByDialog, `${viewport.name} settings: label ${index + 1} escapes the dialog`);
        assert(row.inputContainedByLabel, `${viewport.name} settings: input ${index + 1} escapes its label`);
        assert(row.inputContainedByForm, `${viewport.name} settings: input ${index + 1} escapes the form`);
        assert(row.inputContainedByDialog, `${viewport.name} settings: input ${index + 1} escapes the dialog`);
        assert(
          row.labelOverflow <= tolerance && row.inputOverflow <= tolerance,
          `${viewport.name} settings: row ${index + 1} overflows horizontally`
        );
      }

      if (viewport.name === "mobile") {
        for (const [index, row] of compactness.rows.entries()) {
          assert(row.height <= 80, `mobile settings: row ${index + 1} is stretched to ${row.height}px`);
          const allowedExtraHeight = row.isModelDiscoveryField ? 36 : 30;
          assert(
            row.height <= row.inputHeight + allowedExtraHeight,
            `mobile settings: row ${index + 1} has ${row.height - row.inputHeight}px of excess vertical space`
          );
        }
        for (const [index, gap] of compactness.gaps.entries()) {
          assert(gap >= 8 && gap <= 24, `mobile settings: gap ${index + 1} is ${gap}px, expected 8-24px`);
        }
        assert(
          compactness.contentHeight > 0 && compactness.contentHeight <= 240,
          `mobile settings: rows consume ${compactness.contentHeight}px of a ${compactness.formHeight}px form`
        );
      }
      return { bounds, compactness };
    }
  });
}

const artifactImageDataUri =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function installArtifactBridge(page) {
  await page.addInitScript(imageUrl => {
    window.jarvis = {
      getModelConfig: async () => ({}),
      saveModelConfig: async () => undefined,
      askAi: async () => ({
        text: `![Pixel artifact](${imageUrl})`,
        configured: true,
        toolResults: []
      })
    };
  }, artifactImageDataUri);
}

async function verifyArtifact(browser, viewport) {
  return runScenario(browser, {
    name: `${viewport.name} artifact`,
    viewport,
    prepare: installArtifactBridge,
    screenshot: `artifact-${viewport.name}`,
    verify: async page => {
      await page.getByLabel("Command input").fill("生成一张 1x1 像素图片");
      await page.getByRole("button", { name: "发送目标" }).click();

      let drawer = page.getByRole("dialog", { name: "Artifact workspace" });
      await drawer.waitFor();
      await drawer.getByRole("button", { name: "关闭产物面板" }).click();

      const opener = page.getByRole("button", { name: "任务产物 / 1" });
      await opener.waitFor();
      await opener.focus();
      await opener.click();

      drawer = page.getByRole("dialog", { name: "Artifact workspace" });
      await drawer.waitFor();
      const close = drawer.getByRole("button", { name: "关闭产物面板" });
      await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "关闭产物面板");
      const image = drawer.getByAltText("Jarvis artifact image");
      await image.waitFor();
      const imageHandle = await image.elementHandle();
      assert(imageHandle, `${viewport.name} artifact: image handle is unavailable`);
      await page.waitForFunction(
        element => element instanceof HTMLImageElement && element.complete && element.naturalWidth === 1 && element.naturalHeight === 1,
        imageHandle
      );
      await settleLayout(page);
      await assertNoHorizontalOverflow(page, `${viewport.name} artifact`);
      await assertVisibleContentBounds(page, `${viewport.name} artifact`);

      const metrics = await drawer.evaluate((panel, { tolerance }) => {
        const header = panel.querySelector(":scope > header");
        const content = panel.querySelector(".agenthub-artifact-content");
        const footer = panel.querySelector(":scope > footer");
        const metadata = footer?.querySelector(".canvas-metadata");
        const image = content?.querySelector("img");
        const bottomNavigation = document.querySelector(".agenthub-mobile-index");
        const required = { header, content, footer, metadata, image };
        for (const [name, element] of Object.entries(required)) {
          if (!element) {
            throw new Error(`artifact panel is missing ${name}`);
          }
        }

        const rect = element => {
          const value = element.getBoundingClientRect();
          return {
            left: value.left,
            top: value.top,
            right: value.right,
            bottom: value.bottom,
            width: value.width,
            height: value.height
          };
        };
        const visible = element => {
          const style = getComputedStyle(element);
          const bounds = element.getBoundingClientRect();
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            style.contentVisibility !== "hidden" &&
            Number(style.opacity) > 0 &&
            bounds.width > 0 &&
            bounds.height > 0
          );
        };
        const contains = (container, child) =>
          child.left >= container.left - tolerance &&
          child.right <= container.right + tolerance &&
          child.top >= container.top - tolerance &&
          child.bottom <= container.bottom + tolerance;
        const overlapArea = (left, right) =>
          Math.max(0, Math.min(left.right, right.right) - Math.max(left.left, right.left)) *
          Math.max(0, Math.min(left.bottom, right.bottom) - Math.max(left.top, right.top));

        const panelBounds = rect(panel);
        const childBounds = Object.fromEntries(
          Object.entries(required).map(([name, element]) => [name, rect(element)])
        );
        const footerStyle = getComputedStyle(footer);
        const metadataScrollable =
          footer.scrollHeight <= footer.clientHeight + tolerance ||
          footerStyle.overflowY === "auto" ||
          footerStyle.overflowY === "scroll";
        const navigationBounds = bottomNavigation && visible(bottomNavigation) ? rect(bottomNavigation) : undefined;

        return {
          panelBounds,
          childBounds,
          allVisible: Object.values(required).every(visible),
          allContained: Object.values(childBounds).every(bounds => contains(panelBounds, bounds)),
          metadataScrollable,
          metadataOverflow: footer.scrollHeight - footer.clientHeight,
          position: getComputedStyle(panel).position,
          navigationBounds,
          navigationOverlap: navigationBounds ? overlapArea(panelBounds, navigationBounds) : 0
        };
      }, { tolerance });

      assert(metrics.allVisible, `${viewport.name} artifact: dialog/header/content/footer metadata is hidden`);
      assert(metrics.allContained, `${viewport.name} artifact: panel content escapes the drawer`);
      assert(metrics.metadataScrollable, `${viewport.name} artifact: metadata cannot scroll when constrained`);
      assert(metrics.panelBounds.left >= -tolerance, `${viewport.name} artifact: drawer escapes left viewport edge`);
      assert(metrics.panelBounds.right <= viewport.width + tolerance, `${viewport.name} artifact: drawer escapes right viewport edge`);
      assert(metrics.panelBounds.top >= -tolerance, `${viewport.name} artifact: drawer escapes top viewport edge`);
      assert(metrics.panelBounds.bottom <= viewport.height + tolerance, `${viewport.name} artifact: drawer escapes bottom viewport edge`);

      if (viewport.name === "desktop") {
        assert(metrics.position === "static", `desktop artifact: expected side panel, found ${metrics.position}`);
        assert(metrics.panelBounds.left > viewport.width / 2, "desktop artifact: panel is not on the workspace side");
        assert(Math.abs(metrics.panelBounds.bottom - viewport.height) <= tolerance, "desktop artifact: side panel is not full height");
      } else if (viewport.name === "tablet") {
        assert(metrics.position === "fixed", `tablet artifact: expected fixed overlay, found ${metrics.position}`);
        assert(metrics.panelBounds.width < viewport.width, "tablet artifact: overlay unexpectedly fills the viewport width");
        assert(Math.abs(metrics.panelBounds.top - 44) <= tolerance, `tablet artifact: overlay starts at ${metrics.panelBounds.top}px`);
      } else {
        assert(metrics.position === "fixed", `mobile artifact: expected fixed bottom sheet, found ${metrics.position}`);
        assert(metrics.panelBounds.top > 0, "mobile artifact: bottom sheet is full-screen");
        assert(metrics.panelBounds.height < viewport.height, "mobile artifact: bottom sheet consumes the full viewport");
        assert(metrics.navigationBounds, "mobile artifact: bottom navigation is hidden");
        assert(metrics.navigationOverlap <= tolerance, "mobile artifact overlaps bottom navigation");
        assert(
          metrics.panelBounds.bottom <= metrics.navigationBounds.top + tolerance,
          "mobile artifact extends beneath bottom navigation"
        );
      }

      await close.click();
      const openerHandle = await opener.elementHandle();
      assert(openerHandle, `${viewport.name} artifact: opener handle is unavailable`);
      await page.waitForFunction(element => document.activeElement === element, openerHandle).catch(() => {
        throw new Error(`${viewport.name} artifact: artifact opener did not regain focus`);
      });
      await opener.click();
      await page.getByRole("dialog", { name: "Artifact workspace" }).waitFor();
      return metrics;
    }
  });
}

const productionEvent = {
  toolCallId: "media_workflow_design",
  toolName: "ask_model",
  status: "running",
  summary: "Designing workflow"
};

async function installProductionBridge(page) {
  await page.addInitScript(eventEvidence => {
    const listeners = new Set();
    const wait = duration => new Promise(resolve => setTimeout(resolve, duration));
    window.jarvis = {
      getModelConfig: async () => ({}),
      saveModelConfig: async () => undefined,
      onAgentProgress(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async askAi(request) {
        const emit = eventPayload => {
          const timestamp = new Date().toISOString();
          const progress = {
            requestId: request.agentRequestId,
            event: {
              id: `layout-${eventPayload.toolCallId}-${eventPayload.status}`,
              type: "tool.status_changed",
              timestamp,
              source: "tool",
              payload: eventPayload
            }
          };
          for (const listener of listeners) {
            listener(progress);
          }
        };

        emit(eventEvidence);
        await wait(5_000);
        return { text: "视频生成任务已完成。", configured: true, toolResults: [] };
      }
    };
  }, productionEvent);
}

async function verifyProduction(browser, viewport) {
  return runScenario(browser, {
    name: `${viewport.name} production`,
    viewport,
    prepare: installProductionBridge,
    screenshot: `production-${viewport.name}`,
    verify: async page => {
      await page.getByLabel("Command input").fill("制作一个 15 秒产品发布视频");
      await page.getByRole("button", { name: "发送目标" }).click();
      const trigger = page.getByRole("button", { name: "查看生产过程" });
      await trigger.waitFor();
      await trigger.click();
      const floor = page.getByRole("dialog", { name: "生产车间" });
      await floor.waitFor();
      const runningStage = floor.locator(".production-stages li.status-running").first();
      await runningStage.waitFor({ state: "visible" });
      await runningStage.getByText(productionEvent.summary, { exact: true }).waitFor({ state: "visible" });
      await runningStage.getByText("运行中", { exact: false }).waitFor({ state: "visible" });
      await settleLayout(page);
      await assertNoHorizontalOverflow(page, `${viewport.name} production`);
      await assertVisibleContentBounds(page, `${viewport.name} production`);
      const visibleStageCount = await floor.locator(".production-stages li:visible").count();
      assert(visibleStageCount >= 1, `${viewport.name} production: no visible production stages`);
      const detail = floor.locator(".production-detail");
      const detailValue = async label =>
        (await detail.getByText(label, { exact: true }).locator("..").locator("dd").textContent())?.trim();
      const agentName = await detailValue("Agent");
      const operation = await detailValue("操作");
      assert(
        agentName === productionEvent.toolName,
        `${viewport.name} production: expected agent ${productionEvent.toolName}, found ${agentName}`
      );
      assert(
        operation === productionEvent.toolName,
        `${viewport.name} production: expected operation ${productionEvent.toolName}, found ${operation}`
      );
      const percentLabels = await floor.getByText(/%/).count();
      assert(percentLabels === 0, `${viewport.name} production: verifier injected percentage progress`);
      const providerProgressCount = await floor.locator(".production-provider-progress, progress").count();
      assert(
        providerProgressCount === 0,
        `${viewport.name} production: provider progress appeared without provider evidence`
      );
      const model = await detailValue("模型");
      const connection = await detailValue("连接");
      assert(model === "未提供", `${viewport.name} production: unexpected model detail ${model}`);
      assert(connection === "未提供", `${viewport.name} production: unexpected connection detail ${connection}`);
      const position = await floor.evaluate(element => getComputedStyle(element).position);
      const floorBounds = await floor.boundingBox();
      assert(floorBounds, `${viewport.name} production: floor has no bounds`);
      const closeCommand = floor.getByRole("button", { name: "关闭生产车间" });
      const backCommand = floor.getByRole("button", { name: "返回任务" });
      if (viewport.name === "desktop") {
        assert(position === "static", `desktop production: context panel is ${position}, expected static side panel`);
        assert(await closeCommand.isVisible(), "desktop production: close command is hidden");
        assert(!(await backCommand.isVisible()), "desktop production: mobile return command is visible");
        assert(Math.abs(floorBounds.y - 44) <= tolerance, `desktop production: floor starts at ${floorBounds.y}px`);
        assert(
          Math.abs(floorBounds.y + floorBounds.height - viewport.height) <= tolerance,
          "desktop production: side panel is not full height"
        );
      } else if (viewport.name === "tablet") {
        assert(position === "fixed", `tablet production: context panel is ${position}, expected fixed overlay`);
        assert(await closeCommand.isVisible(), "tablet production: close command is hidden");
        assert(!(await backCommand.isVisible()), "tablet production: mobile return command is visible");
        assert(Math.abs(floorBounds.y - 44) <= tolerance, `tablet production: overlay starts at ${floorBounds.y}px`);
        assert(
          Math.abs(floorBounds.y + floorBounds.height - viewport.height) <= tolerance,
          "tablet production: overlay is not full height"
        );
      } else {
        assert(position === "fixed", `mobile production: context panel is ${position}, expected fixed view`);
        assert(await backCommand.isVisible(), "mobile production: 返回 command is hidden");
        assert((await backCommand.textContent())?.includes("返回"), "mobile production: return command has no visible label");
        assert(!(await closeCommand.isVisible()), "mobile production: desktop close command is visible");
        assert(
          Math.abs(floorBounds.x) <= tolerance &&
            Math.abs(floorBounds.y) <= tolerance &&
            Math.abs(floorBounds.width - viewport.width) <= tolerance &&
            Math.abs(floorBounds.height - viewport.height) <= tolerance,
          "mobile production: floor is not full-screen"
        );
      }
      return { position, visibleStageCount, agentName, operation, command: viewport.name === "mobile" ? "返回" : "关闭" };
    }
  });
}

await mkdir(screenshotDirectory, { recursive: true });
const browserExecutable = resolveBrowserExecutable();
console.log(`browser: ${browserExecutable.source} (${browserExecutable.executablePath})`);
const browser = await chromium.launch({ headless: true, executablePath: browserExecutable.executablePath });

try {
  for (const viewport of viewports) {
    const metrics = await verifyHome(browser, viewport);
    console.log(
      `${viewport.name}: ${metrics.viewport.width}x${metrics.viewport.height}, sidebar ${metrics.sidebarRect.width.toFixed(0)}px, ${metrics.domainColumns} domain columns, 8 static domains`
    );
  }

  for (const viewport of viewports) {
    const { bounds, compactness } = await verifySettings(browser, viewport);
    const compactMetrics =
      viewport.name === "mobile"
        ? `, rows ${compactness.rows.map(row => row.height.toFixed(0)).join("/")}px, gaps ${compactness.gaps
            .map(gap => gap.toFixed(0))
            .join("/")}px`
        : "";
    console.log(
      `settings-${viewport.name}: ${bounds.width.toFixed(0)}x${bounds.height.toFixed(0)} within ${viewport.width}x${viewport.height}${compactMetrics}`
    );
  }

  for (const viewport of viewports) {
    const metrics = await verifyArtifact(browser, viewport);
    console.log(
      `artifact-${viewport.name}: ${metrics.panelBounds.width.toFixed(0)}x${metrics.panelBounds.height.toFixed(0)}, ${metrics.position} context, metadata overflow ${metrics.metadataOverflow}px, focus restored`
    );
  }

  for (const viewport of viewports) {
    const metrics = await verifyProduction(browser, viewport);
    console.log(
      `production-${viewport.name}: ${metrics.visibleStageCount} visible running stage, ${metrics.agentName}/${metrics.operation}, ${metrics.position} context, ${metrics.command} command, no synthetic provider progress`
    );
  }
} finally {
  await browser.close();
}
