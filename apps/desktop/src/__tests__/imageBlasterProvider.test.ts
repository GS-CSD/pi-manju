import { describe, it, expect, vi } from "vitest";
import { createImageBlasterProvider, type ImageBlasterSubmit } from "../imageBlasterProvider";

const image = "data:image/png;base64,aGVsbG8=";
const worldInput: ImageBlasterSubmit = {
  projectId: "p", sourceAssetId: "img", image,
  step: { id: "world", kind: "world", provider: "worldlabs", model: "marble-1.1", prompt: "Room", dependsOn: [], params: {} }
};
function setup(responses: unknown[] = [], approved = true) {
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(responses.shift()), { status: 200 }));
  const get = vi.fn(async () => "test-secret");
  const approve = vi.fn(async (_input: ImageBlasterSubmit) => approved);
  const provider = createImageBlasterProvider({ secrets: { get, set: vi.fn(), delete: vi.fn() }, secretReferences: { fal: "secret:fal", worldlabs: "secret:world" }, approve, fetch: fetcher as typeof fetch });
  return { provider, fetcher, get, approve };
}

describe("Image Blaster network adapter", () => {
  it("requires approval before reading credentials or sending the supported world request", async () => {
    const denied = setup([], false);
    await expect(denied.provider.submit(worldInput)).rejects.toThrow("approval");
    expect(denied.get).not.toHaveBeenCalled(); expect(denied.fetcher).not.toHaveBeenCalled();
    const allowed = setup([{ operation_id: "op" }]);
    const task = await allowed.provider.submit(worldInput);
    expect(task).toMatchObject({ provider: "worldlabs", requestId: "op", statusUrl: "https://api.worldlabs.ai/marble/v1/operations/op" });
    expect(JSON.stringify(task)).not.toContain("test-secret");
    expect(JSON.stringify(task)).not.toContain(image);
    expect(JSON.parse(String(allowed.fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: "marble-1.1", world_prompt: { image_prompt: { data_base64: "aGVsbG8=", source: "data_base64" } }
    });
  });

  it("rejects retired FAL, mesh and sound routes before approval, secrets or network", async () => {
    const { provider, fetcher, get, approve } = setup();
    for (const step of [
      { id: "plate", kind: "clean-plate" as const, provider: "fal" as const, model: "nano-banana", prompt: "Room", dependsOn: [], params: {} },
      { id: "mesh", kind: "mesh" as const, provider: "fal" as const, model: "fal-ai/hunyuan3d-v3/image-to-3d", prompt: "Apple", dependsOn: [], params: {} },
      { id: "sound", kind: "sound" as const, provider: "fal" as const, model: "fal-ai/elevenlabs/sound-effects/v2", prompt: "Room", dependsOn: [], params: {} }
    ]) {
      await expect(provider.submit({ ...worldInput, step })).rejects.toThrow(/removed/);
    }
    expect(approve).not.toHaveBeenCalled(); expect(get).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects external image URLs and mismatched world models", async () => {
    const { provider, get } = setup();
    await expect(provider.submit({ ...worldInput, image: "https://127.0.0.1/private.png" })).rejects.toThrow("data URI");
    await expect(provider.submit({ ...worldInput, step: { ...worldInput.step, model: "arbitrary/model" } })).rejects.toThrow("removed");
    expect(get).not.toHaveBeenCalled();
  });

  it("polls only the checked World Labs operation URL and reports completion", async () => {
    const { provider, fetcher, get } = setup([{ done: true, response: { assets: { mesh: { collider_mesh_url: "https://cdn.example/model.glb" } } } }]);
    const task = { projectId: "p", stepId: "world", provider: "worldlabs" as const, requestId: "op", statusUrl: "https://api.worldlabs.ai/marble/v1/operations/op", resultUrl: "https://api.worldlabs.ai/marble/v1/operations/op" };
    await expect(provider.poll(task)).resolves.toMatchObject({ status: "succeeded", result: { assets: { mesh: { collider_mesh_url: "https://cdn.example/model.glb" } } } });
    expect(fetcher).toHaveBeenCalledOnce(); expect(get).toHaveBeenCalledOnce();
    for (const statusUrl of ["https://evil.example/op", "http://api.worldlabs.ai/op", "https://user@api.worldlabs.ai/op"]) {
      await expect(provider.poll({ ...task, statusUrl })).rejects.toThrow();
    }
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("redacts provider bodies and does not retry a lost submission", async () => {
    const { provider, fetcher } = setup();
    fetcher.mockImplementationOnce(async () => new Response("test-secret private data", { status: 401 }));
    await expect(provider.submit(worldInput)).rejects.toThrow("HTTP 401");
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects cancelled requests before reading credentials and never claims remote cancellation", async () => {
    const { provider, fetcher, get } = setup();
    const controller = new AbortController(); controller.abort();
    await expect(provider.submit(worldInput, controller.signal)).rejects.toThrow("cancelled");
    expect(get).not.toHaveBeenCalled(); expect(fetcher).not.toHaveBeenCalled();
    const task = { projectId: "p", stepId: "world", provider: "worldlabs" as const, requestId: "op", statusUrl: "https://api.worldlabs.ai/marble/v1/operations/op", resultUrl: "https://api.worldlabs.ai/marble/v1/operations/op" };
    await expect(provider.cancel(task)).rejects.toThrow("not available");
    expect(fetcher).not.toHaveBeenCalled();
  });
});
