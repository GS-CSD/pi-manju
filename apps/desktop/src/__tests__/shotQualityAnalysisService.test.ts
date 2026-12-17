import { describe, expect, it, vi } from "vitest";
import { PROVIDER_CONNECTION_SCHEMA_VERSION, createOpenAiCompatibleProviderManifest } from "@jarvis/runtime/videoStudio/providerHub";
import { createMemorySecretStore } from "../videoStudioSecrets";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createShotQualityAnalysisService, type ShotAnalysisRequest } from "../shotQualityAnalysisService";

const request: ShotAnalysisRequest = { connectionId: "vision", modelId: "deepseek-flash", shotPrompt: "蓝衣女子右手递信", durationSeconds: 5,
  frames: [{ seconds: 0.5, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }, { seconds: 2.5, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }, { seconds: 4.5, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }], confirmedImageInput: true };

async function setup(fetchImpl: typeof fetch) {
  const manifest = createOpenAiCompatibleProviderManifest(); const secrets = createMemorySecretStore();
  const secretRef = await secrets.set("sensitive-test-key", "vision");
  const providers = createMemoryVideoStudioProviderStore({ version: 1, manifests: [manifest], connections: [{ schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    id: "vision", name: "Vision", baseUrl: "https://vision.example/v1", secretRef, manifestId: manifest.id, approvedOrigins: ["https://vision.example"],
    allowPrivateNetwork: false, fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote" }], models: [{ connectionId: "vision", remoteId: "deepseek-flash", displayName: "DeepSeek V4.1 Flash", rawMetadata: {}, discoveredAt: "2026-11-15T00:00:00Z",
    capabilities: [{ id: "chat.completions", verified: true, source: "manual" }] }] });
  return { providers, secrets, analyze: createShotQualityAnalysisService({ providers, secrets, fetchImpl }) };
}

describe("shot quality analysis", () => {
  it("sends only the explicitly approved bounded keyframes to the selected model", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ summary: "服装稳定", issues: [{ seconds: 2.4, category: "手部", severity: "medium", detail: "拿信的手与描述不符", suggestion: "重做时固定右手递信" }] }) } }], usage: { total_tokens: 240 } }), { headers: { "content-type": "application/json" } }));
    const fixture = await setup(fetchImpl); const result = await fixture.analyze(request);
    expect(result).toMatchObject({ summary: "服装稳定", totalTokens: 240, issues: [{ seconds: 2.5, severity: "medium" }] });
    const body = String(fetchImpl.mock.calls[0][1]?.body);
    const messages = JSON.parse(body).messages;
    expect(messages[1].content.filter((item: { type: string }) => item.type === "image_url")).toHaveLength(3); expect(body).toContain("data:image/jpeg;base64,/9j/2Q==");
    expect(body).not.toContain("sensitive-test-key"); expect(body).not.toContain("file://");
    expect(fetchImpl.mock.calls[0][1]?.redirect).toBe("error");
  });
  it("describes transferable style when the style node sends approved frames", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify({ summary: "低饱和冷色，侧光和粗线条", issues: [] })
    } }] }));
    const fixture = await setup(fetchImpl);
    expect((await fixture.analyze({ ...request, purpose: "style" })).summary).toContain("粗线条");
    const body = JSON.parse(String(fetchImpl.mock.calls[0][1]?.body));
    expect(body.messages[0].content).toContain("画风");
    expect(body.messages[1].content.filter((part: {type:string}) => part.type === "image_url")).toHaveLength(3);
  });
  it("rejects unconfirmed, oversized, or out-of-duration frame input", async () => {
    const fixture = await setup(vi.fn());
    await expect(fixture.analyze({ ...request, confirmedImageInput: false } as never)).rejects.toThrow();
    await expect(fixture.analyze({ ...request, frames: [...request.frames, request.frames[0]] })).rejects.toThrow();
    await expect(fixture.analyze({ ...request, frames: [{ ...request.frames[0], seconds: 6 }] })).rejects.toThrow("超出视频时长");
  });
  it("reports when the selected chat API rejects image input", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response("unsupported", { status: 400, headers: { "content-type": "application/json" } }));
    const fixture = await setup(fetchImpl);
    await expect(fixture.analyze(request)).rejects.toThrow("请确认此模型和 API 支持图像输入");
  });
});
