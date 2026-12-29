// @vitest-environment node
import { removeTestDatabase } from "./removeTestDatabase";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp } from "node:fs/promises";
import os from "node:os"; import path from "node:path";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { createProjectDatabase } from "../projectDatabase";
import { applyProjectInfo, readProjectInfo } from "../studioProjectInfo";
let root: string, db: ReturnType<typeof createProjectDatabase>;
const project = (id: string) => createEmptyVideoProject({ id, title: id, prompt: "original brief", createdAt: "2026-09-15T00:00:00Z", initialRevisionId: "r1" });
beforeEach(async () => { root = await mkdtemp(path.join(os.tmpdir(), "jarvis-catalog-")); db = createProjectDatabase(path.join(root, "projects.sqlite")); });
afterEach(async () => { await db.close(); await removeTestDatabase(root); });
describe("project center database catalog", () => {
  it("paginates all projects beyond recent20, excludes archives, and treats search wildcards literally", async () => {
    for (let i = 0; i < 26; i++) await db.save({ project: project(`p${String(i).padStart(2, "0")}`), expectedVersion: null });
    const special = project("special"); special.title = "literal_%"; await db.save({ project: special, expectedVersion: null });
    const first = await db.catalog({ limit: 12 }), second = await db.catalog({ offset: 12, limit: 12 }), last = await db.catalog({ offset: 24, limit: 12 });
    expect(first.total).toBe(27); expect(new Set([...first.projects, ...second.projects, ...last.projects].map(p => p.id)).size).toBe(27);
    expect(first.projects[0]).not.toHaveProperty("graph"); expect(first.projects[0]).not.toHaveProperty("assetIndex");
    expect((await db.catalog({ query: "_%" })).projects.map(p => p.id)).toEqual([special.id]);
    await db.remove({ id: "p25", expectedVersion: 1 }); expect((await db.catalog()).total).toBe(26);
    await expect(db.catalog({ limit: 51 })).rejects.toMatchObject({ code: "PROJECT_INVALID" }); await expect(db.catalog({ offset: -1 })).rejects.toMatchObject({ code: "PROJECT_INVALID" });
  });
  it.each([24, 60])("roundtrips %i FPS without changing nodes, assets, clips or Pi identity", async fps => {
    const p = project("a"); p.assetIndex.image = { id: "image", kind: "image", name: "Cover", uri: "file:///local/.jarvis-video-studio-preview/outputs/a/j/cover.png", createdAt: p.createdAt, selected: false, provenance: { source: "generated", parentAssetIds: [] } };
    p.graph.nodes = [{ id: "n", title: "Keep", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, params: {}, inputs: {}, status: "draft", approval: "required", outputAssetIds: ["image"] }];
    await db.save({ project: p, expectedVersion: null }); const instance = await db.getProjectPiInstance(p.id);
    const edited = applyProjectInfo(p, { title: "Edited", prompt: "new brief", width: 720, height: 1280, fps, coverAssetId: "image" }, "2026-10-12T10:00:00Z", "r2");
    await db.save({ project: edited, expectedVersion: 1 }); const stored = (await db.get(p.id))!;
    expect(readProjectInfo(stored.project)).toMatchObject({ title: "Edited", width: 720, fps, coverAssetId: "image" }); expect(stored.project.brief.aspectRatio).toBe("9:16"); expect(stored.project.timeline.fps).toBe(fps); expect((await db.catalog()).projects[0].fps).toBe(fps);
    expect(stored.project.graph).toEqual(p.graph); expect(stored.project.assetIndex).toEqual(p.assetIndex); expect(stored.project.timeline.clips).toEqual(p.timeline.clips); expect(await db.getProjectPiInstance(p.id)).toEqual(instance);
    expect((await db.catalog()).projects[0].coverUri).toBe(p.assetIndex.image.uri);
    await expect(db.save({ project: { ...edited, title: "stale overwrite" }, expectedVersion: 1 })).rejects.toMatchObject({ code: "PROJECT_CONFLICT" });
  });
  it("rejects invalid info or a foreign cover and never prefetches remote cover URLs", async () => {
    const p = project("a"); const info = { title: "ok", prompt: "", width: 1920, height: 1080, fps: 30 };
    expect(() => applyProjectInfo(p, { ...info, width: 721 }, p.updatedAt, "r2")).toThrow(/偶数/); expect(() => applyProjectInfo(p, { ...info, coverAssetId: "foreign" }, p.updatedAt, "r2")).toThrow(/现有图片/);
    p.assetIndex.remote = { id: "remote", kind: "image", name: "Remote", uri: "https://untrusted.example/image?Signature=private", createdAt: p.createdAt, provenance: { source: "generated", parentAssetIds: [] } }; p.coverAssetId = "remote";
    await db.save({ project: p, expectedVersion: null }); expect((await db.catalog()).projects[0].coverUri).toBeUndefined();
  });
});
