import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import type { PiToolContext, PiToolHandler } from "./systemTools";
import { PiToolError } from "./errors";

export type PiWorkspaceAuthorization = (capability: "file.read" | "path.list", target: string, context: PiToolContext, operation: () => Promise<unknown>) => Promise<unknown>;
const MAX_BYTES = 65_536, MAX_TEXT = 10_000, MAX_ENTRIES = 200, MAX_FILES = 32, MAX_DIRS = 16, MAX_MATCHES = 40;
export type PiWorkspaceStatus = { configured: boolean; available: boolean; code?: string; message: string; limits: { fileBytes: number; previewCharacters: number; directoryEntries: number; searchFiles: number; searchDirectories: number; searchMatches: number }; };
const limits = { fileBytes: MAX_BYTES, previewCharacters: MAX_TEXT, directoryEntries: MAX_ENTRIES, searchFiles: MAX_FILES, searchDirectories: MAX_DIRS, searchMatches: MAX_MATCHES };
async function validateWorkspaceRoot(configured: string) {
  if (!path.isAbsolute(configured) || path.resolve(configured) !== configured) throw new PiToolError("workspace_root_invalid");
  const canonical = await realpath(configured);
  if (canonical !== configured || canonical === path.parse(canonical).root || canonical === await realpath(os.homedir()) || !(await lstat(canonical)).isDirectory()) throw new PiToolError("workspace_root_invalid");
  return canonical;
}
export async function getPiWorkspaceStatus(root?: string, native = true): Promise<PiWorkspaceStatus> {
  if (!native) return { configured: false, available: false, code: "native_required", message: "当前宿主未开放项目源码工作区。", limits: { ...limits } };
  if (!root?.trim()) return { configured: false, available: false, code: "workspace_not_configured", message: new PiToolError("workspace_not_configured").message, limits: { ...limits } };
  try { await validateWorkspaceRoot(root.trim()); return { configured: true, available: true, message: "工作区可用。仅提供有范围上限的读取、目录列表和字面搜索，每次仍需用户审批；文件内容会发送给所选模型。", limits: { ...limits } }; }
  catch { return { configured: true, available: false, code: "workspace_root_invalid", message: new PiToolError("workspace_root_invalid").message, limits: { ...limits } }; }
}
const safeFileFailure = (error: unknown) => {
  if (error instanceof PiToolError) return error;
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return code === "ENOENT" || code === "ENOTDIR" ? new PiToolError("workspace_not_found") : code === "EACCES" || code === "EPERM" ? new PiToolError("workspace_access_denied") : error;
};
const excluded = /^(?:node_modules|dist|build|target|coverage|output|codex-main|claude-code-sourcemap-main|credentials?(?:\..*)?|auth\.json|id_(?:rsa|ed25519)|.*\.(?:pem|key|p12|pfx|keystore|sqlite|sqlite3|db))$/i;
const allowedName = (name: string) => !!name && !name.startsWith(".") && !excluded.test(name);
const scrub = (text: string) => text.replace(/\bsk-[A-Za-z0-9_-]{10,}\b/g, "[API凭据已隐藏]").replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "[私钥已隐藏]")
  .replace(/((?:[A-Z_]*API[_-]?KEY|[A-Z_]*ACCESS[_-]?TOKEN|[A-Z_]*REFRESH[_-]?TOKEN|PASSWORD|SECRET)\s*[:=]\s*)[^\r\n]+/gi, "$1[敏感值已隐藏]");

// Resolve existing ancestors too: host evidence directories may not exist at startup.
async function canonicalExcludedRoot(target: string): Promise<string> {
  try { return await realpath(target); }
  catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) throw error;
    const parent = path.dirname(target);
    if (parent === target) throw error;
    return path.join(await canonicalExcludedRoot(parent), path.basename(target));
  }
}
const withinRoot = (target: string, root: string) => {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
};

/** Host-only configuration. Never accept roots or an authorization token from the model. */
export function createPiWorkspaceTools(options: { root?: string; excludedRoots?: string[]; authorize: PiWorkspaceAuthorization }): Partial<Record<string, PiToolHandler>> {
  if (!options.root?.trim()) return {};
  const configured = options.root.trim();
  const configuredExclusions = [...(options.excludedRoots ?? [])];
  const excludedRoots = async () => Promise.all(configuredExclusions.map(async excludedRoot => {
    if (!path.isAbsolute(excludedRoot)) throw new PiToolError("workspace_path_denied");
    return canonicalExcludedRoot(path.resolve(excludedRoot));
  }));
  // Fail at use time, rather than breaking application startup for an invalid opt-in.
  const root = async () => { try { return await validateWorkspaceRoot(configured); } catch { throw new PiToolError("workspace_root_invalid"); } };
  const checkCancelled = (context: PiToolContext) => { if (context.signal.aborted) throw Error("Cancelled"); };
  const resolve = async (relative: string, context: PiToolContext) => {
    checkCancelled(context);
    if (!relative || relative.includes("\0") || relative.includes("\\") || path.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) throw new PiToolError("workspace_path_denied");
    const segments = relative === "." ? [] : relative.split("/");
    if (segments.some(segment => !allowedName(segment))) throw new PiToolError("workspace_path_denied");
    const base = await root(); let target = base;
    const deniedRoots = await excludedRoots();
    if (deniedRoots.some(denied => withinRoot(target, denied))) throw new PiToolError("workspace_path_denied");
    for (const segment of segments) {
      target = path.join(target, segment);
      if (deniedRoots.some(denied => withinRoot(target, denied))) throw new PiToolError("workspace_path_denied");
      if ((await lstat(target)).isSymbolicLink()) throw new PiToolError("workspace_path_denied");
    }
    if (await realpath(target) !== target) throw new PiToolError("workspace_changed");
    checkCancelled(context);
    return target;
  };
  const list = async (relative: string, context: PiToolContext) => {
    const target = await resolve(relative, context);
    return options.authorize("path.list", target, context, async () => {
      if (await resolve(relative, context) !== target) throw new PiToolError("workspace_changed");
      const deniedRoots = await excludedRoots();
      const entries: Array<{ name: string; kind: string }> = [];
      let visited = 0, truncated = false;
      for await (const entry of await opendir(target)) {
        checkCancelled(context);
        if (++visited > 512 || entries.length >= MAX_ENTRIES) { truncated = true; break; }
        if (allowedName(entry.name) && !entry.isSymbolicLink() && !deniedRoots.some(denied => withinRoot(path.join(target, entry.name), denied)) && (entry.isFile() || entry.isDirectory())) entries.push({ name: entry.name, kind: entry.isDirectory() ? "directory" : "file" });
      }
      return { entries: entries.sort((a, b) => a.name.localeCompare(b.name)), truncated };
    }) as Promise<{ entries: Array<{ name: string; kind: string }>; truncated: boolean }>;
  };
  const read = async (relative: string, context: PiToolContext) => {
    const target = await resolve(relative, context);
    return options.authorize("file.read", target, context, async () => {
      if (await resolve(relative, context) !== target) throw new PiToolError("workspace_changed");
      const before = await lstat(target);
      if (before.nlink > 1) throw new PiToolError("workspace_path_denied");
      if (!before.isFile() || before.size > MAX_BYTES) throw new PiToolError("workspace_file_limit");
      const file = await open(target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const actual = await file.stat();
        if (!actual.isFile() || actual.nlink > 1 || actual.dev !== before.dev || actual.ino !== before.ino || actual.size > MAX_BYTES) throw new PiToolError("workspace_changed");
        const buffer = Buffer.alloc(MAX_BYTES + 1);
        let length = 0;
        while (length < buffer.length) {
          checkCancelled(context);
          const { bytesRead } = await file.read(buffer, length, buffer.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > MAX_BYTES) throw new PiToolError("workspace_file_limit");
        if (buffer.subarray(0, length).includes(0)) throw new PiToolError("workspace_binary");
        checkCancelled(context);
        let text: string;
        try { text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length)); } catch { throw new PiToolError("workspace_binary"); }
        return { text: scrub(text), bytes: length };
      } finally { await file.close(); }
    }) as Promise<{ text: string; bytes: number }>;
  };
  const handlers: Partial<Record<string, PiToolHandler>> = {
    system_path_list: async (input, context) => {
      const { entries, truncated } = await list(input.path, context);
      return { path: input.path, entries, listed: entries.length, truncated, excludedSensitivePaths: true };
    },
    system_file_read: async (input, context) => {
      const result = await read(input.path, context);
      return { path: input.path, content: result.text.slice(0, MAX_TEXT), bytes: result.bytes, truncated: result.text.length > MAX_TEXT, sensitiveValueFiltering: "best_effort" };
    },
    system_file_search: async (input, context) => {
      const queue = [input.path], matches: Array<{ path: string; line: number; text: string }> = [];
      let filesScanned = 0, directoriesScanned = 0, skipped = 0, truncated = false;
      const deadline = Date.now() + 5000;
      while (queue.length && directoriesScanned < MAX_DIRS && filesScanned < MAX_FILES && matches.length < MAX_MATCHES && Date.now() < deadline) {
        checkCancelled(context);
        const directory = queue.shift()!;
        const listing = await list(directory, context); directoriesScanned++;
        if (listing.truncated) truncated = true;
        for (const entry of listing.entries) {
          checkCancelled(context);
          if (filesScanned >= MAX_FILES || matches.length >= MAX_MATCHES || Date.now() >= deadline) { truncated = true; break; }
          const relative = directory === "." ? entry.name : `${directory}/${entry.name}`;
          if (entry.kind === "directory") { if (queue.length < MAX_DIRS) queue.push(relative); else truncated = true; continue; }
          filesScanned++;
          try {
            const { text } = await read(relative, context);
            for (const [index, line] of text.split(/\r?\n/).entries()) {
              const column = line.indexOf(input.query);
              if (column >= 0) {
                matches.push({ path: relative, line: index + 1, text: line.slice(Math.max(0, column - 60), column + 160) });
                if (matches.length >= MAX_MATCHES) { truncated = true; break; }
              }
            }
          } catch { checkCancelled(context); skipped++; }
        }
      }
      checkCancelled(context);
      return { matches, filesScanned, directoriesScanned, skipped, truncated: truncated || queue.length > 0, excludedSensitivePaths: true, sensitiveValueFiltering: "best_effort" };
    },
  };
  return Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name, async (input: Record<string, string>, context: PiToolContext) => { try { return await handler!(input, context); } catch (error) { throw safeFileFailure(error); } }]));
}
