import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { createEmptyVideoProject } from "@jarvis/runtime/videoStudio/browser";
import { exportProjectArchive, importProjectArchive } from "../videoStudio/projects/projectArchive";
import { readStudioAssetFile } from "../videoStudio/studioMediaFiles";
vi.mock("../videoStudio/studioMediaFiles", () => ({ MEDIA_BYTE_LIMIT: 128 * 1024 * 1024, readStudioAssetFile: vi.fn() }));
function fixture() {
  const p = createEmptyVideoProject({ id: "p", title: "Backup", prompt: "test", initialRevisionId: "r", createdAt: "2026-09-08T00:00:00.000Z" });
  p.assetIndex.image = { id: "image", name: "Image", kind: "image", uri: "blob:old", createdAt: p.createdAt, provenance: { source: "upload", parentAssetIds: [] } };
  p.timeline.tracks = [{ id: "v", title: "Video", kind: "video", exclusive: true }];
  p.timeline.clips = [{ id: "c", assetId: "image", trackId: "v", startSeconds: 0, sourceInSeconds: 0, sourceOutSeconds: 2 }];
  p.graph.nodes = [{ id: "node", title: "Image", capabilityId: "image.generate", capabilityVersion: "1", position: { x: 0, y: 0 }, inputs: {}, params: {}, approval: "approved", status: "running", jobId: "old-job", outputAssetIds: ["image"], providerBinding: { connectionId: "secret-config", modelId: "image" } }];
  p.providerBindings = { image: { connectionId: "secret-config" } };
  return p;
}
beforeEach(() => { vi.stubGlobal("Blob", NodeBlob); vi.stubGlobal("crypto", webcrypto); vi.mocked(readStudioAssetFile).mockResolvedValue(new Blob(["real bytes"], { type: "image/png" })); });
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
const signal = () => new AbortController().signal;
async function exported() { return new Uint8Array(await (await exportProjectArchive(fixture(), signal(), vi.fn())).arrayBuffer()); }
describe("portable project archive", () => {
  it("preserves dissolve links and their intentional overlaps", async () => {
    const source = fixture(); source.timeline.clips[0].dissolveTo = { nextClipId: "right", durationSeconds: 1 };
    source.timeline.clips.push({ id: "right", assetId: "image", trackId: "v", startSeconds: 1, sourceInSeconds: 0, sourceOutSeconds: 2 });
    source.timeline.clips[1].dissolveTo = { nextClipId: "third", durationSeconds: .5 };
    source.timeline.clips.push({ id: "third", assetId: "image", trackId: "v", startSeconds: 2.5, sourceInSeconds: 0, sourceOutSeconds: 2 });
    const bytes = new Uint8Array(await (await exportProjectArchive(source, signal(), vi.fn())).arrayBuffer());
    expect((await importProjectArchive(bytes, signal())).project.timeline).toEqual(source.timeline);
  });
  it("round trips visual transforms without dropping crop or offsets", async () => {
    const source = fixture(); source.timeline.clips[0].visualTransform = {
      offsetX: -.2, offsetY: .1, scale: 1.5, rotationDegrees: -45.5, crop: { left: .2, right: .1, top: .1, bottom: 0 }
    };
    source.timeline.clips[0].visualFadeInSeconds = .4;
    source.timeline.clips[0].visualMotion = { end: { offsetX: .2, offsetY: -.1, scale: 2, rotationDegrees: 90 },
      keyframes: [{ at: .25, value: { offsetX: -.3, offsetY: 0, scale: .75, rotationDegrees: -30 } }] };
    source.timeline.clips[0].visualFadeOutSeconds = .6;
    const bytes = new Uint8Array(await (await exportProjectArchive(source, signal(), vi.fn())).arrayBuffer());
    expect((await importProjectArchive(bytes, signal())).project.timeline).toEqual(source.timeline);
  });
  it("round trips exact media and graph/timeline with a new project ID and no active bindings/jobs", async () => {
    const source = fixture(); const result = await importProjectArchive(await exported(), signal());
    expect(result.project.id).not.toBe(source.id); expect(result.project.timeline).toEqual(source.timeline);
    expect(result.project.graph.nodes[0].providerBinding).toBeUndefined(); expect(result.project.graph.nodes[0].jobId).toBeUndefined();
    expect(result.project.graph.nodes[0].approval).toBe("required"); expect(result.project.providerBindings).toEqual({});
    expect(await result.files[0].file.text()).toBe("real bytes"); expect(result.project.assetIndex.image.uri).toMatch(/^blob:restore-/);
    expect(source.graph.nodes[0].status).toBe("running");
  });
  it("rejects a corrupted file digest", async () => {
    const files = unzipSync(await exported()); files["media/0.bin"] = strToU8("bad bytes!");
    await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("校验和");
  });
  it("rejects missing media, unknown files and traversal paths", async () => {
    const files = unzipSync(await exported()); delete files["media/0.bin"];
    await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("数量");
    files["../secret"] = strToU8("bad"); await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("未知路径");
  });
  it("rejects unsupported archive versions and invalid timeline references", async () => {
    const files = unzipSync(await exported()); const manifest = JSON.parse(strFromU8(files["manifest.json"]));
    manifest.format = "other"; files["manifest.json"] = strToU8(JSON.stringify(manifest));
    await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("格式");
    manifest.format = "jarvis.project-archive.v1"; manifest.project.timeline.clips[0].assetId = "missing";
    files["manifest.json"] = strToU8(JSON.stringify(manifest)); await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("校验失败");
  });
  it("does not silently produce partial backups or ignore cancellation", async () => {
    vi.mocked(readStudioAssetFile).mockRejectedValue(new Error("expired asset"));
    await expect(exportProjectArchive(fixture(), signal(), vi.fn())).rejects.toThrow("expired");
    const controller = new AbortController(); controller.abort();
    await expect(importProjectArchive(new Uint8Array(), controller.signal)).rejects.toThrow();
  });
  it.each(["__proto__", "constructor"])("rejects inherited asset keys: %s", async id => {
    const files = unzipSync(await exported()); const manifest = JSON.parse(strFromU8(files["manifest.json"]));
    manifest.assets[0].id = id; files["manifest.json"] = strToU8(JSON.stringify(manifest));
    await expect(importProjectArchive(zipSync(files), signal())).rejects.toThrow("素材引用");
    expect(Object.hasOwn(Object.prototype, "uri")).toBe(false);
  });
});
