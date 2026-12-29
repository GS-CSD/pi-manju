import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../projectDatabase";
import { createImageBlasterService, imageBlasterRemoteArtifacts } from "../imageBlasterService";
import { createImageBlasterArtifactStore, validateBlasterArtifactUrl, validateBlasterArtifact } from "../imageBlasterArtifacts";
import type { ImageBlasterRemoteTask } from "../imageBlasterProvider";

let directory: string;
let db: ReturnType<typeof createProjectDatabase>;
beforeEach(async () => { directory = await mkdtemp(path.join(os.tmpdir(), "jarvis-blast-")); db = createProjectDatabase(path.join(directory, "projects.sqlite")); });
afterEach(async () => { await db.close(); await removeTestDatabase(directory); });
function png() { const bytes = Buffer.alloc(33); Buffer.from("89504e470d0a1a0a", "hex").copy(bytes); bytes.write("IHDR", 12); bytes.writeUInt32BE(1, 16); bytes.writeUInt32BE(1, 20); return bytes; }

describe("Image Blaster service boundary", () => {
  it("rejects retired object generation before reading source assets, writing jobs, or calling providers", async () => {
    const project = createEmptyVideoProject({ id: "p", title: "Room", prompt: "Room", createdAt: new Date().toISOString(), initialRevisionId: "r1" });
    project.assetIndex.source = { id: "source", kind: "image", name: "Room", uri: "local://source.png", createdAt: project.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
    await db.save({ project, expectedVersion: null });
    const submit = vi.fn(async (): Promise<ImageBlasterRemoteTask> => { throw new Error("should not submit"); });
    const readSourceImage = vi.fn(async () => "image");
    const artifacts = createImageBlasterArtifactStore({ root: path.join(directory, "outputs"), allowedHosts: [], transport: vi.fn() });
    const service = createImageBlasterService({ database: db, provider: { submit, poll: vi.fn(), cancel: vi.fn() }, artifacts, readSourceImage });
    await expect(service.start({ projectId: "p", sourceAssetId: "source", environmentPrompt: "Room", objects: [{ id: "chair", prompt: "Chair" }] }, "mesh:chair")).rejects.toThrow(/removed/);
    expect(readSourceImage).not.toHaveBeenCalled(); expect(submit).not.toHaveBeenCalled();
  });

  it("allows the configured world plan while reporting object and ambient outputs as removed", () => {
    const step = { id: "mesh", kind: "mesh" as const, provider: "fal" as const, model: "x", prompt: "x", params: {}, dependsOn: [] };
    expect(imageBlasterRemoteArtifacts(step, { model_glb: { url: "https://cdn.example/model.glb" }, unrelated: "https://private.example" })).toEqual([{ format: "glb", url: "https://cdn.example/model.glb" }]);
    expect(() => imageBlasterRemoteArtifacts(step, { url: "https://cdn.example/model.glb" })).toThrow();
  });

  it("rejects non-approved hosts, credentials, IP literals, ports and HTTP", () => {
    for (const url of ["http://cdn.example/a", "https://other.example/a", "https://127.0.0.1/a", "https://u:p@cdn.example/a", "https://cdn.example:123/a", "https://cdn.example/a#x"]) expect(() => validateBlasterArtifactUrl(url, ["cdn.example"])).toThrow();
    expect(validateBlasterArtifactUrl("https://cdn.example/a?signature=x", ["cdn.example"]).hostname).toBe("cdn.example");
  });

  it("validates PNG, GLB, SPZ and MP3 signatures before accepting artifacts", () => {
    for (const format of ["png", "glb", "spz", "mp3"] as const) expect(() => validateBlasterArtifact(Buffer.from("bad"), format)).toThrow();
    expect(() => validateBlasterArtifact(png(), "png")).not.toThrow();
    expect(() => validateBlasterArtifact(Buffer.from("ID3\0"), "mp3")).not.toThrow();
    const spz = Buffer.alloc(16); spz.write("NGSP"); expect(() => validateBlasterArtifact(spz, "spz")).not.toThrow();
  });

  it("rejects symlink output paths and validates the artifact host before network access", async () => {
    const root = path.join(directory, "out"), other = path.join(directory, "other");
    await mkdir(root); await mkdir(other); await symlink(other, path.join(root, "p"), "dir");
    const transport = vi.fn(async () => png());
    const store = createImageBlasterArtifactStore({ root, allowedHosts: ["cdn.example"], transport });
    await expect(store.download("p", "blast_abc", "step", [{ format: "png", url: "https://cdn.example/a" }])).rejects.toThrow("symlink");
    await expect(store.download("p", "blast_abc", "step", [{ format: "png", url: "https://evil.example/a" }])).rejects.toThrow("host");
    expect(transport).not.toHaveBeenCalled();
  });
});
