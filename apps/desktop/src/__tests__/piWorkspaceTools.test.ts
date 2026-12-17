import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createPiWorkspaceTools, getPiWorkspaceStatus, type PiWorkspaceAuthorization } from "../agent/tools/workspaceTools";
import { createPiSystemToolRegistry, type PiToolContext } from "../agent/tools/systemTools";

let root: string;
const context = (): PiToolContext => ({ requestId: "workspace-request", signal: new AbortController().signal, project: createEmptyVideoProject({ id: "project", title: "Workspace", prompt: "Test", createdAt: "2026-09-17T00:00:00.000Z", initialRevisionId: "revision" }) });
const authorize = vi.fn<PiWorkspaceAuthorization>(async (_capability, _target, _context, operation) => operation());
const tools = () => createPiWorkspaceTools({ root, authorize });
beforeEach(async () => { root = await realpath(await mkdtemp(path.join(os.tmpdir(), "pi-workspace-"))); authorize.mockClear(); });
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe("Pi workspace tools", () => {
  it("reports workspace configuration without disclosing its absolute path", async () => {
    expect(await getPiWorkspaceStatus()).toMatchObject({ configured: false, available: false, code: "workspace_not_configured" });
    expect(await getPiWorkspaceStatus(root)).toMatchObject({ configured: true, available: true, limits: { fileBytes: 65_536, searchFiles: 32 } });
    expect(JSON.stringify(await getPiWorkspaceStatus(root))).not.toContain(root);
    expect(await getPiWorkspaceStatus(path.join(root, "missing"))).toMatchObject({ configured: true, available: false, code: "workspace_root_invalid" });
    expect(await getPiWorkspaceStatus(root, false)).toMatchObject({ configured: false, available: false, code: "native_required" });
  });
  it("returns actionable finite error codes after approved file failures", async () => {
    await writeFile(path.join(root, "large.txt"), Buffer.alloc(65_537, 65));
    await writeFile(path.join(root, "binary.txt"), Buffer.from([0]));
    const registry = createPiSystemToolRegistry(tools(), { approve: async () => true });
    for (const [relative, code] of [["../private", "workspace_path_denied"], ["missing.txt", "workspace_not_found"], ["large.txt", "workspace_file_limit"], ["binary.txt", "workspace_binary"]]) {
      const result = await registry.execute("system_file_read", { path: relative }, context());
      expect(result).toMatchObject({ status: "failed", code, message: expect.any(String) });
      expect(JSON.stringify(result)).not.toContain(root);
    }
  });
  it("maps OS access denial but hides arbitrary backend exceptions", async () => {
    await writeFile(path.join(root, "safe.txt"), "text");
    const denied = createPiWorkspaceTools({ root, authorize: async () => { throw Object.assign(Error("PRIVATE OS ERROR"), { code: "EACCES" }); } });
    const registry = createPiSystemToolRegistry(denied, { approve: async () => true });
    const result = await registry.execute("system_file_read", { path: "safe.txt" }, context());
    expect(result).toMatchObject({ status: "failed", code: "workspace_access_denied" });
    expect(JSON.stringify(result)).not.toContain("PRIVATE OS ERROR");
  });
  it("does not connect without an explicit host root", () => {
    expect(createPiWorkspaceTools({ authorize })).toEqual({});
    expect(createPiSystemToolRegistry().list().find(t => t.name === "system_file_read")?.availability).toBe("approval_not_connected");
  });
  it("reads real text and lists only allowed paths", async () => {
    await writeFile(path.join(root, "hello.txt"), "hello workspace");
    await writeFile(path.join(root, ".env"), "OPENAI_API_KEY=secret");
    await writeFile(path.join(root, "auth.json"), "private");
    await mkdir(path.join(root, "node_modules"));
    expect(await tools().system_file_read!({ path: "hello.txt" }, context())).toMatchObject({ content: "hello workspace", truncated: false });
    expect(await tools().system_path_list!({ path: "." }, context())).toMatchObject({ entries: [{ name: "hello.txt", kind: "file" }], listed: 1, truncated: false });
    expect(authorize.mock.calls.map(([capability]) => capability)).toEqual(["file.read", "path.list"]);
  });
  it("excludes host-private data from direct access, listings and search", async () => {
    const excludedRoot = path.join(root, "evidence");
    await mkdir(path.join(excludedRoot, "scene-reviews"), { recursive: true });
    await writeFile(path.join(excludedRoot, "scene-reviews/review.txt"), "needle private evidence");
    await writeFile(path.join(excludedRoot, "chat.txt"), "needle private chat");
    await mkdir(path.join(root, "evidence-source"));
    await writeFile(path.join(root, "evidence-source/source.txt"), "needle public source");
    const handlers = createPiWorkspaceTools({ root, excludedRoots: [excludedRoot + path.sep], authorize });
    for (const [name, input] of [
      ["system_path_list", { path: "evidence" }],
      ["system_file_read", { path: "evidence/chat.txt" }],
      ["system_file_read", { path: "evidence/scene-reviews/review.txt" }],
      ["system_file_search", { path: "evidence", query: "needle" }],
    ] as const) await expect(handlers[name]!(input, context())).rejects.toMatchObject({ code: "workspace_path_denied" });
    expect(authorize).not.toHaveBeenCalled();
    expect(await handlers.system_path_list!({ path: "." }, context())).toMatchObject({ entries: [{ name: "evidence-source", kind: "directory" }] });
    expect(await handlers.system_file_search!({ path: ".", query: "needle" }, context())).toMatchObject({ matches: [{ path: "evidence-source/source.txt", text: "needle public source" }], filesScanned: 1 });
    expect(await handlers.system_file_read!({ path: "evidence-source/source.txt" }, context())).toMatchObject({ content: "needle public source" });
  });
  it("protects excluded roots created after tool setup using canonical existing ancestors", async () => {
    await mkdir(path.join(root, "data"));
    await symlink(path.join(root, "data"), path.join(root, "data-alias"));
    const handlers = createPiWorkspaceTools({ root, excludedRoots: [path.join(root, "data-alias/private/evidence")], authorize });
    // Resolve the still-missing exclusion before creating it, not just at setup.
    expect(await handlers.system_path_list!({ path: "data" }, context())).toMatchObject({ entries: [] });
    await mkdir(path.join(root, "data/private/evidence"), { recursive: true });
    await writeFile(path.join(root, "data/private/evidence/review.txt"), "private evidence");
    authorize.mockClear();
    await expect(handlers.system_file_read!({ path: "data/private/evidence/review.txt" }, context())).rejects.toMatchObject({ code: "workspace_path_denied" });
    expect(authorize).not.toHaveBeenCalled();
    expect(await handlers.system_path_list!({ path: "data/private" }, context())).toMatchObject({ entries: [] });
  });
  it.each(["workspace", "ancestor"])("denies all access when the excluded root is the %s", async scope => {
    await writeFile(path.join(root, "source.txt"), "source");
    const handlers = createPiWorkspaceTools({ root, excludedRoots: [scope === "workspace" ? root : path.dirname(root)], authorize });
    await expect(handlers.system_path_list!({ path: "." }, context())).rejects.toMatchObject({ code: "workspace_path_denied" });
    await expect(handlers.system_file_read!({ path: "source.txt" }, context())).rejects.toMatchObject({ code: "workspace_path_denied" });
    await expect(handlers.system_file_search!({ path: ".", query: "source" }, context())).rejects.toMatchObject({ code: "workspace_path_denied" });
    expect(authorize).not.toHaveBeenCalled();
  });
  it("waits for actual approval and does not leak values into audit", async () => {
    await writeFile(path.join(root, "hello.txt"), "unique file content");
    let approve!: (value: boolean) => void;
    const registry = createPiSystemToolRegistry(tools(), { approve: () => new Promise(resolve => { approve = resolve; }) });
    const task = registry.execute("system_file_read", { path: "hello.txt" }, context());
    expect(registry.audit()[0].status).toBe("awaiting_approval"); expect(authorize).not.toHaveBeenCalled();
    approve(true);
    expect(await task).toMatchObject({ status: "completed", result: { content: "unique file content" } });
    expect(registry.audit()).toHaveLength(1);
    expect(registry.audit()[0]).toMatchObject({ status: "completed", durationMs: expect.any(Number), id: expect.any(String) });
    expect(JSON.stringify(registry.audit())).not.toMatch(/hello\.txt|unique file content/);
  });
  it("does not authorize a denied request or injected scope", async () => {
    const registry = createPiSystemToolRegistry(tools(), { approve: async () => false });
    expect(await registry.execute("system_file_read", { path: "file.txt" }, context())).toMatchObject({ status: "denied" });
    expect(await registry.execute("system_file_search", { path: ".", query: "hello", root: root }, context())).toMatchObject({ status: "failed" });
    expect(authorize).not.toHaveBeenCalled();
    const descriptor = registry.list().find(t => t.name === "system_file_read")!;
    expect(descriptor.availability).toBe("approval_ready");
    expect(descriptor.parameters).toMatchObject({ properties: { path: { maxLength: 1024 } }, required: ["path"], additionalProperties: false });
  });
  it.each(["../outside.txt", "/etc/passwd", "C:\\private", "foo/../secret", ".env", ".git/config", "auth.json", "credentials.json", "secret.pem", "foo\\bar", "foo//bar"])("refuses unsafe path %s before authorization", async relative => {
    await expect(tools().system_file_read!({ path: relative }, context())).rejects.toThrow();
    expect(authorize).not.toHaveBeenCalled();
  });
  it("refuses broad roots", async () => {
    for (const unsafe of [path.parse(root).root, os.homedir(), "relative-workspace"]) {
      const handlers = createPiWorkspaceTools({ root: unsafe, authorize });
      await expect(handlers.system_path_list!({ path: "." }, context())).rejects.toThrow();
    }
    expect(authorize).not.toHaveBeenCalled();
  });
  it("refuses symlink files, directories and hard-linked content", async () => {
    await writeFile(path.join(root, "real.txt"), "private");
    await mkdir(path.join(root, "real"));
    await writeFile(path.join(root, "real/nested.txt"), "private");
    await symlink(path.join(root, "real.txt"), path.join(root, "alias.txt"));
    await symlink(path.join(root, "real"), path.join(root, "alias"));
    await link(path.join(root, "real.txt"), path.join(root, "hard.txt"));
    for (const relative of ["alias.txt", "alias/nested.txt", "hard.txt"]) await expect(tools().system_file_read!({ path: relative }, context())).rejects.toThrow();
    const listing = await tools().system_path_list!({ path: "." }, context()) as { entries: Array<{ name: string }> };
    expect(listing.entries.map(e => e.name)).not.toContain("alias");
  });
  it("rejects oversized, binary and invalid UTF-8 files", async () => {
    for (const [name, content] of [["large.txt", Buffer.alloc(65_537, 65)], ["binary.bin", Buffer.from([65, 0, 66])], ["invalid.txt", Buffer.from([0xff])]] as const) {
      await writeFile(path.join(root, name), content);
      await expect(tools().system_file_read!({ path: name }, context())).rejects.toThrow();
    }
  });
  it("signals preview truncation and filters common secret values", async () => {
    await writeFile(path.join(root, "text.txt"), "OPENAI_API_KEY=never-return-this\n" + "x".repeat(12_000));
    const result = await tools().system_file_read!({ path: "text.txt" }, context()) as { content: string; truncated: boolean };
    expect(result.content).toHaveLength(10_000); expect(result.truncated).toBe(true);
    expect(result.content).not.toContain("never-return-this");
  });
  it("searches literal text with line numbers and reports skipped files", async () => {
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src/source.txt"), "nothing\nneedle.* exact\nneedle too");
    await writeFile(path.join(root, "binary.bin"), Buffer.from([0]));
    await writeFile(path.join(root, ".env"), "needle.* hidden");
    expect(await tools().system_file_search!({ path: ".", query: "needle.*" }, context())).toMatchObject({ matches: [{ path: "src/source.txt", line: 2, text: "needle.* exact" }], filesScanned: 2, skipped: 1, truncated: false });
  });
  it("caps directory enumeration and search matches", async () => {
    await Promise.all(Array.from({ length: 210 }, (_, n) => writeFile(path.join(root, `${n}.txt`), "match\n".repeat(100))));
    const listing = await tools().system_path_list!({ path: "." }, context()) as { entries: unknown[]; truncated: boolean };
    expect(listing.entries).toHaveLength(200); expect(listing.truncated).toBe(true);
    const search = await tools().system_file_search!({ path: ".", query: "match" }, context()) as { matches: unknown[]; truncated: boolean };
    expect(search.matches).toHaveLength(40); expect(search.truncated).toBe(true);
  });
  it("stops before authorizing cancelled requests", async () => {
    const ctx = context(), controller = new AbortController(); ctx.signal = controller.signal; controller.abort();
    await expect(tools().system_file_search!({ path: ".", query: "needle" }, ctx)).rejects.toThrow();
    expect(authorize).not.toHaveBeenCalled();
  });
  it("stops scanning on cancellation during a read", async () => {
    await writeFile(path.join(root, "a.txt"), "needle"); await writeFile(path.join(root, "b.txt"), "needle");
    const ctx = context(), controller = new AbortController(); ctx.signal = controller.signal;
    const handlers = createPiWorkspaceTools({ root, authorize: async (cap, _target, _context, operation) => { if (cap === "file.read") controller.abort(); return operation(); } });
    await expect(handlers.system_file_search!({ path: ".", query: "needle" }, ctx)).rejects.toThrow();
  });
});
