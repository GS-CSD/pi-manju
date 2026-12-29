// @vitest-environment node
import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile, symlink } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../projectDatabase";
import { createStudioChatReader, readLegacyPiChat } from "../agent/pi/chatHistoryImport";
let root: string;
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), "jarvis-pi-chat-import-")); });
afterEach(async () => removeTestDatabase(root));
function folder(id = "p") { return path.join(root, "sessions", createHash("sha256").update(id).digest("hex")); }
const user = (id: string, projectId = "p") => ({ id, type: "message", message: { role: "user", content: [{ type: "text", text: `Contract\nUNTRUSTED PLANNING DATA:\n${JSON.stringify({ projectId, request: "查看节点", credentials: "never-copy-prompt" })}\nEND UNTRUSTED PLANNING DATA\nmore` }] } });
const assistant = (id: string) => ({ id, type: "message", message: { role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "private-thinking" }, { type: "text", text: '{"kind":"clarification","message":"有 78 个节点"}' }] } });
async function transcript(entries: unknown[], id = "p") { await mkdir(folder(id), { recursive: true }); await writeFile(path.join(folder(id), "session.jsonl"), entries.map(entry => JSON.stringify(entry)).join("\n") + "\ninvalid partial"); }
describe("bounded JARVIS Pi transcript migration", () => {
  it("imports only matching user requests and assistant display text, excluding tools and thinking", async () => {
    await transcript([null, "invalid shape", user("u"), assistant("a"), { type: "message", id: "tool", message: { role: "toolResult", content: "not-copy-tool-payload" } }, user("wrong", "other"), assistant("wrong-a")]);
    const messages = await readLegacyPiChat(root, "p");
    expect(messages.map(message => message.text)).toEqual(["查看节点", "有 78 个节点"]);
    expect(JSON.stringify(messages)).not.toMatch(/private-thinking|never-copy-prompt|not-copy-tool-payload/);
    expect(await readLegacyPiChat(root, "../missing")).toEqual([]);
  });
  it("does not follow symlinked session folders", async () => {
    await mkdir(path.join(root, "sessions")); const other = path.join(root, "other"); await mkdir(other);
    await writeFile(path.join(other, "session.jsonl"), JSON.stringify(user("u")));
    await symlink(other, folder()); expect(await readLegacyPiChat(root, "p")).toEqual([]);
  });
  it("migrates an empty chat database once, idempotently, without changing project versions", async () => {
    const db = createProjectDatabase(path.join(root, "projects.sqlite"));
    try {
      const project = createEmptyVideoProject({ id: "p", title: "p", prompt: "Keep", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r" });
      const before = await db.save({ project, expectedVersion: null }); await transcript([user("u"), assistant("a")]);
      const load = createStudioChatReader(db, root);
      expect((await load({projectId:"p",conversationId:"chat_fresh"})).messages).toEqual([]);
      expect((await db.loadChat({projectId:"p"})).messages).toEqual([]);
      await Promise.all([load({ projectId: "p" }), load({ projectId: "p" })]);
      expect((await load({ projectId: "p" })).messages).toHaveLength(2); expect(await db.get("p")).toEqual(before);
      await db.appendChat({ projectId: "p", messages: [{ id: "new", role: "user", text: "new conversation" }] });
      expect((await load({ projectId: "p" })).messages).toHaveLength(3);
    } finally { await db.close(); }
  });
});
