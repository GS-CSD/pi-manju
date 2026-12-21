import { lstat, readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import type { StudioChatMessage, LoadStudioChatInput, createProjectDatabase } from "../../projectDatabase";

export function createStudioChatReader(projects: ReturnType<typeof createProjectDatabase>, directory: string) {
  const imports = new Map<string, Promise<void>>();
  return async (input: LoadStudioChatInput) => {
    const page = await projects.loadChat(input); // Validate before constructing any filesystem paths.
    if (input.conversationId || page.messages.length || input.before !== undefined || !(await projects.get(input.projectId))) return page;
    let pending = imports.get(input.projectId);
    if (!pending) {
      pending = (async () => {
        const messages = await readLegacyPiChat(directory, input.projectId);
        if (messages.length && !(await projects.loadChat({ projectId: input.projectId, limit: 1 })).messages.length) await projects.appendChat({ projectId: input.projectId, messages });
      })();
      imports.set(input.projectId, pending);
    }
    try { await pending; } finally { if (imports.get(input.projectId) === pending) imports.delete(input.projectId); }
    return projects.loadChat(input);
  };
}

/** Read only JARVIS's known per-project Pi session folder, never ~/.pi or arbitrary files. */
export async function readLegacyPiChat(directory: string, projectId: string): Promise<StudioChatMessage[]> {
  const folder = path.join(directory, "sessions", createHash("sha256").update(projectId).digest("hex"));
  try { const info = await lstat(folder); if (!info.isDirectory() || info.isSymbolicLink()) return []; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw new Error("PI_CHAT_IMPORT_FAILED"); }
  const files = (await readdir(folder, { withFileTypes: true })).filter(entry => entry.isFile() && entry.name.endsWith(".jsonl")).map(entry => entry.name).sort().slice(-10);
  const messages: StudioChatMessage[] = [];
  let bytes = 0;
  for (const file of files) {
    const filename = path.join(folder, file), info = await lstat(filename);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 8 * 1024 * 1024) continue;
    bytes += info.size; if (bytes > 16 * 1024 * 1024) break;
    let belongs = false;
    for (const line of (await readFile(filename, "utf8")).split("\n")) {
      let entry: any;
      try { entry = JSON.parse(line); } catch { continue; }
      if (!entry || typeof entry !== "object" || entry.type !== "message" || typeof entry.id !== "string" || !entry.message) continue;
      const role = entry.message.role;
      if (role !== "user" && role !== "assistant") continue;
      const content = entry.message.content;
      const text = typeof content === "string" ? content : Array.isArray(content) ? content.filter(part => part && part.type === "text" && typeof part.text === "string").map(part => part.text).join("\n") : "";
      let display = "";
      if (role === "user") {
        belongs = false;
        const start = text.indexOf("UNTRUSTED PLANNING DATA:\n"), end = text.indexOf("\nEND UNTRUSTED PLANNING DATA", start);
        if (start < 0 || end < 0) continue;
        try {
          const data = JSON.parse(text.slice(start + "UNTRUSTED PLANNING DATA:\n".length, end));
          if (data.projectId === projectId && typeof data.request === "string" && data.request.trim() && data.request.length <= 20_000) { display = data.request; belongs = true; }
        } catch { continue; }
      } else if (belongs && !["error", "aborted"].includes(entry.message.stopReason)) {
        display = text;
        try {
          const reply = JSON.parse(text);
          if (reply.kind === "clarification" && typeof reply.message === "string") display = reply.message;
          else if (typeof reply.summary === "string" && Array.isArray(reply.operations)) display = `历史方案摘要（未恢复审批或应用）：${reply.summary}`;
        } catch { /* Natural-language answers are already display text. */ }
      }
      if (!display.trim() || display.length > 64_000) continue;
      messages.push({ id: `pi_import_${createHash("sha256").update(file + "\0" + entry.id).digest("hex")}`, role, text: display });
    }
  }
  // Keep the most recent bounded transcript; never save prompts/tool payloads/thinking/auth.
  const bounded: StudioChatMessage[] = [];
  for (const message of messages.slice(-100).reverse()) {
    if (Buffer.byteLength(JSON.stringify([message, ...bounded])) > 240 * 1024) break;
    bounded.unshift(message);
  }
  return bounded;
}
