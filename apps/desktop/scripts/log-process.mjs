import { mkdirSync, openSync, writeSync, closeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const workspaceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
let activeLogs;

// Mirror writes synchronously so final errors survive process.exit and signals.
// Keep stdout/stderr and signal handling available to terminals and containers.
export function captureProcessLogs(serviceName) {
  if (activeLogs) return activeLogs;
  if (!/^[a-z0-9-]+$/.test(serviceName)) throw new Error("Invalid log service name.");
  const directory = path.resolve(process.env.JARVIS_LOG_DIR || path.join(workspaceRoot, "logs"));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").replace(".", "-");
  const prefix = path.join(directory, `${timestamp}-${serviceName}-${process.pid}`);
  const stdoutPath = `${prefix}.stdout.log`;
  const stderrPath = `${prefix}.stderr.log`;
  const stdoutFd = openSync(stdoutPath, "wx", 0o600);
  let stderrFd;
  try { stderrFd = openSync(stderrPath, "wx", 0o600); }
  catch (error) { closeSync(stdoutFd); throw error; }
  const reportError = process.stderr.write.bind(process.stderr);
  for (const [stream, fd] of [[process.stdout, stdoutFd], [process.stderr, stderrFd]]) {
    const originalWrite = stream.write;
    let writable = true;
    stream.write = function (chunk, ...args) {
      if (writable) {
        try {
          const encoding = typeof args[0] === "string" ? args[0] : "utf8";
          const bytes = typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk;
          for (let offset = 0; offset < bytes.length;) offset += writeSync(fd, bytes, offset, bytes.length - offset);
        } catch (error) {
          writable = false;
          reportError(`File logging stopped: ${error.message}\n`);
        }
      }
      return originalWrite.call(this, chunk, ...args);
    };
  }
  activeLogs = { stdoutPath, stderrPath };
  console.log(`Logs: ${stdoutPath}\n      ${stderrPath}`);
  return activeLogs;
}
