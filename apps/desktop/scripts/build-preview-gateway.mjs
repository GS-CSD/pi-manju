import path from "node:path";
import { copyFile, mkdir, rm } from "node:fs/promises";
import { builtinModules } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const desktopRoot = path.resolve(__dirname, "..");
const outDir = "dist/server";
const bundledWorkspacePackages = ["@jarvis/runtime"];
// Node SDKs retain their package entrypoints and are included by the production deploy step.
const external = ["playwright-core", "@ffmpeg-installer/ffmpeg", "@libsql/client/sqlite3", "@volcengine/openapi/lib/base/sign.js", ...builtinModules, ...builtinModules.map(moduleName => `node:${moduleName}`)];

await import("./agent/build.mjs");
await rm(path.join(desktopRoot, outDir), { recursive: true, force: true });
await build({
  root: desktopRoot,
  configFile: false,
  publicDir: false,
  mode: "production",
  build: {
    emptyOutDir: false,
    outDir: path.join(desktopRoot, outDir),
    sourcemap: true,
    target: "node20",
    lib: {
      entry: path.join(desktopRoot, "scripts", "preview-with-ai.mjs"),
      formats: ["es"],
      fileName: () => "preview-with-ai.mjs"
    },
    rollupOptions: {
      external,
      output: {
        entryFileNames: "preview-with-ai.mjs"
      }
    }
  }
});
// Byte-pinned inventory adjacent to the bundled server module.
await mkdir(path.join(desktopRoot, outDir, 'blender'), { recursive: true });
await copyFile(path.resolve(desktopRoot, '../../tools/blender/official-inventory.json'),
  path.join(desktopRoot, outDir, 'blender/official-inventory.json'));
