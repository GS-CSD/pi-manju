import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createEmptyVideoProject, parseVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createImageBlasterHost, imageBlasterAllowedHosts } from "../imageBlasterBridge";
import { createProjectDatabase } from "../projectDatabase";
import { createMemorySecretStore } from "../videoStudioSecrets";

let directory: string;
let db: ReturnType<typeof createProjectDatabase>;
let host: ReturnType<typeof createImageBlasterHost>;
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blast-host-")); db = createProjectDatabase(path.join(directory, "projects.sqlite")); });
afterEach(async () => { host?.dispose(); await db.close(); await removeTestDatabase(directory); });
function png() { const bytes = Buffer.alloc(33); Buffer.from("89504e470d0a1a0a", "hex").copy(bytes); bytes.write("IHDR", 12); bytes.writeUInt32BE(1, 16); bytes.writeUInt32BE(1, 20); return bytes; }
async function fixture(hosts = ["cdn.example"]) {
  const project = createEmptyVideoProject({ id: "p", title: "Room", prompt: "Room", createdAt: new Date().toISOString(), initialRevisionId: "r1" });
  await db.save({ project, expectedVersion: null });
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ operation_id: "req" })));
  host = createImageBlasterHost({ directory, secrets: createMemorySecretStore(), projects: db, allowedHosts: hosts, fetch: fetcher as typeof fetch });
  const asset = await host.api.importImageBlasterSource({ projectId: "p", image: `data:image/png;base64,${png().toString("base64")}` });
  project.assetIndex[asset.id] = asset; project.headRevision = "r2";
  await db.save({ project, expectedVersion: 1 });
  const start = { config: { projectId: "p", sourceAssetId: asset.id, environmentPrompt: "Room" }, expectedRevision: "r2", stepId: "world", dependencyJobIds: [] };
  return { project, asset, start, fetcher };
}
async function pending() {
  await expect.poll(async () => (await host.api.getImageBlasterApprovals("p")).length).toBe(1);
  return (await host.api.getImageBlasterApprovals("p"))[0];
}

describe("Image Blaster trusted bridge composition", () => {
  it("binds Agent upload approval to its request and cancels before provider POST", async () => {
    const { start, project, fetcher } = await fixture();
    await host.api.setImageBlasterKey({ provider: "worldlabs", key: "test-only" });
    const controller = new AbortController();
    const task = host.startAgentStep(start, { project, requestId: "agent-3d-request", signal: controller.signal });
    const approval = await pending();
    expect(approval.requestId).toBe("agent-3d-request");
    expect(fetcher).not.toHaveBeenCalled();
    controller.abort();
    await expect(task).resolves.toMatchObject({ status: "rejected" });
    expect(await host.api.getImageBlasterApprovals("p")).toHaveLength(0);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("allows one explicitly approved Agent step without automatic paid fan-out", async () => {
    const { start, project, fetcher } = await fixture();
    await host.api.setImageBlasterKey({ provider: "worldlabs", key: "test-only" });
    const task = host.startAgentStep(start, { project, requestId: "agent-3d-request", signal: new AbortController().signal });
    const approval = await pending();
    await expect(host.api.startImageBlaster(start)).rejects.toThrow("pending");
    await host.api.resolveImageBlasterApproval({ id: approval.id, projectId: "p", baseRevision: "r2", decision: "approve" });
    expect(await task).toMatchObject({ status: "queued" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await host.api.listImageBlasterJobs("p")).toHaveLength(1);
  });
  it("imports a local PNG sidecar and leaves the project schema free of embedded binary data", async () => {
    const { project, asset, fetcher } = await fixture();
    expect(asset.uri).toMatch(/^file:/);
    expect(asset.checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(() => parseVideoProject(project)).not.toThrow();
    expect(JSON.stringify(await db.get("p"))).not.toContain("data:image");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("stores keys independently and exposes only configuration booleans", async () => {
    await fixture();
    await host.api.setImageBlasterKey({ provider: "worldlabs", key: "test-private-key" });
    expect(await host.api.getImageBlasterStatus()).toEqual({ falConfigured: false, worldlabsConfigured: true, allowedHosts: ["cdn.example"] });
    expect(JSON.stringify(await host.api.getImageBlasterStatus())).not.toContain("test-private-key");
    await host.api.setImageBlasterKey({ provider: "worldlabs", key: "" });
    expect((await host.api.getImageBlasterStatus()).worldlabsConfigured).toBe(false);
  });
  it("requires content-bound UI approval before POST, and safely allows explicit re-review after denial", async () => {
    const { start, fetcher } = await fixture();
    await host.api.setImageBlasterKey({ provider: "worldlabs", key: "key" });
    const first = host.api.startImageBlaster(start);
    const approval = await pending();
    expect(fetcher).not.toHaveBeenCalled();
    expect(approval.input.destination).toContain("api.worldlabs.ai");
    expect(approval.input.image).toContain("SHA256");
    await host.api.resolveImageBlasterApproval({ id: approval.id, projectId: "p", baseRevision: "r2", decision: "reject" });
    const denied = await first;
    expect(denied.status).toBe("rejected"); expect(fetcher).not.toHaveBeenCalled();
    const second = host.api.startImageBlaster(start);
    const retryApproval = await pending();
    await host.api.resolveImageBlasterApproval({ id: retryApproval.id, projectId: "p", baseRevision: "r2", decision: "approve" });
    const submitted = await second;
    expect(submitted.id).toBe(denied.id); expect(submitted.status).toBe("queued");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(await host.api.listImageBlasterJobs("p")).toHaveLength(1);
  });
  it("rejects stale revisions and refuses approval after saved project changes", async () => {
    const { start, project, fetcher } = await fixture();
    await expect(host.api.startImageBlaster({ ...start, expectedRevision: "stale" })).rejects.toThrow("已变化");
    const starting = host.api.startImageBlaster(start);
    const approval = await pending();
    await db.save({ project: { ...project, headRevision: "r3" }, expectedVersion: 2 });
    await expect(host.api.resolveImageBlasterApproval({ id: approval.id, projectId: "p", baseRevision: "r2", decision: "approve" })).rejects.toThrow("已变化");
    await host.api.resolveImageBlasterApproval({ id: approval.id, projectId: "p", baseRevision: "r2", decision: "reject" });
    expect((await starting).status).toBe("rejected"); expect(fetcher).not.toHaveBeenCalled();
  });
  it("blocks paid submissions without an artifact allowlist and rejects arbitrary source URLs", async () => {
    const { start, fetcher } = await fixture([]);
    await expect(host.api.startImageBlaster(start)).rejects.toThrow("ASSET_HOSTS");
    await expect(host.api.importImageBlasterSource({ projectId: "p", image: "https://private.example/source.png" })).rejects.toThrow();
    await expect(host.api.importImageBlasterSource({ projectId: "missing", image: `data:image/png;base64,${png().toString("base64")}` })).rejects.toThrow("正式项目");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("persists project-owned plan drafts and rejects stale cross-window saves", async () => {
    const { start } = await fixture();
    const draft = await host.api.saveImageBlasterDraft({ config: start.config, expectedVersion: null });
    expect(draft.version).toBe(1);
    expect((await host.api.getImageBlasterDraft("p"))?.config.sourceAssetId).toBe(start.config.sourceAssetId);
    await expect(host.api.saveImageBlasterDraft({ config: start.config, expectedVersion: null })).rejects.toThrow("conflict");
    const next = await host.api.saveImageBlasterDraft({ config: { ...start.config, environmentPrompt: "Updated room" }, expectedVersion: 1 });
    expect(next.version).toBe(2);
    expect((await db.get("p"))?.project.headRevision).toBe("r2");
    await db.close();
    db = createProjectDatabase(path.join(directory, "projects.sqlite"));
    expect((await db.getImageBlasterDraft("p"))?.config.environmentPrompt).toBe("Updated room");
    await expect(db.getImageBlasterDraft("other")).rejects.toThrow();
  });
  it("parses exact host configuration without wildcards or URLs", () => {
    expect(imageBlasterAllowedHosts({})).toEqual([]);
    expect(imageBlasterAllowedHosts({ JARVIS_IMAGE_BLASTER_ASSET_HOSTS: "cdn.example, CDN.EXAMPLE" })).toEqual(["cdn.example"]);
    for (const value of ["*.example.com", "https://cdn.example", "localhost", "cdn.example:443"]) expect(() => imageBlasterAllowedHosts({ JARVIS_IMAGE_BLASTER_ASSET_HOSTS: value })).toThrow();
  });
});
