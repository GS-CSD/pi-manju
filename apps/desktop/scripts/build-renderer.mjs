import path from "node:path";
import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, "..");
const rendererRoot = path.join(desktopRoot, "dist", "renderer");
// Explicit publication list: local recovered footage must never enter a build.
const publicAssets = [
  "runtime/three-sandbox.js",
  "architecture-overview.png",
  "architecture-overview.svg",
  "workflows/beast-city-episode-01.zip",
  "workflows/comic-rain-letter.zip"
];

await import("./build-three-sandbox.mjs");
await build({
  root: desktopRoot,
  configFile: false,
  base: "./",
  build: {
    outDir: path.join(desktopRoot, "dist", "renderer"),
    emptyOutDir: true,
    copyPublicDir: false
  }
});

for (const asset of publicAssets) {
  const destination = path.join(rendererRoot, asset);
  await mkdir(path.dirname(destination), { recursive: true });
  await copyFile(path.join(desktopRoot, "public", asset), destination);
}
