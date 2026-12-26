import { existsSync } from "node:fs";
import path from "node:path";
import { captureProcessLogs } from "./log-process.mjs";

captureProcessLogs("web");
const desktopRoot = path.resolve(import.meta.dirname, "..");
process.env.JARVIS_DESKTOP_ROOT ??= desktopRoot;

// Production deployments ship dist without the source build scripts or Vite.
if (!existsSync(path.join(desktopRoot, "dist/renderer/index.html"))) {
  console.log("正在构建 Studio 前端…");
  await import("./build-renderer.mjs");
}
if (!existsSync(path.join(desktopRoot, "dist/server/preview-with-ai.mjs"))) {
  console.log("正在构建 Studio 宿主…");
  await import("./build-preview-gateway.mjs");
}
await import("../dist/server/preview-with-ai.mjs");
