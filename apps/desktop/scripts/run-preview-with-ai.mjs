import path from "node:path";
import { fileURLToPath } from "node:url";
import { captureProcessLogs } from "./log-process.mjs";
captureProcessLogs("preview");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
process.env.JARVIS_DESKTOP_ROOT ??= path.resolve(__dirname, "..");

await import("./build-renderer.mjs");
await import("./build-preview-gateway.mjs");
await import("../dist/server/preview-with-ai.mjs");
