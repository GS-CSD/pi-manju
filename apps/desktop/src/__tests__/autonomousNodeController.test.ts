import { describe, expect, it, vi } from "vitest";
import { createOpenAiCompatibleProviderManifest, PROVIDER_CONNECTION_SCHEMA_VERSION } from "@jarvis/runtime/videoStudio/providerHub";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createMemorySecretStore } from "../videoStudioSecrets";
import { createAutonomousController } from "../agent/autonomous/autonomousNodeController";

async function fixture() {
  const manifest = createOpenAiCompatibleProviderManifest(); const secrets = createMemorySecretStore();
  const secretRef = await secrets.set("fake-controller-key", "controller");
  const providers = createMemoryVideoStudioProviderStore({ version: 1, manifests: [manifest], connections: [{ schemaVersion: PROVIDER_CONNECTION_SCHEMA_VERSION,
    id: "relay", name: "relay", baseUrl: "https://relay.example/v1", secretRef, manifestId: manifest.id, approvedOrigins: ["https://relay.example"], allowPrivateNetwork: false,
    fixedHeaders: {}, fixedQuery: {}, discoveryMode: "remote" }], models: [{ connectionId: "relay", remoteId: "planner", displayName: "planner", rawMetadata: {}, discoveredAt: "2026-09-09T00:00:00Z",
      capabilities: [{ id: "chat.completions", verified: true, source: "manifest" }] }] });
  const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: '{"verdict":"review","feedback":"metadata only"}' } }], usage: { total_tokens: 30 } }), { headers: { "content-type": "application/json" } }));
  const input = { phase: "evaluating" as const, goal: "goal", tools: [], history: [], outputs: [{ uri: "https://untrusted.example/private?token=do-not-send" }] };
  return { providers, secrets, fetchImpl, secretRef, input };
}
describe("autonomous controller boundary", () => {
  it("sends only output metadata by default, no signed URLs, credentials in body or remote asset fetches", async () => {
    const f = await fixture(); const controller = await createAutonomousController({ ...f, connectionId: "relay", modelId: "planner" });
    expect((await controller(f.input, new AbortController().signal)).mediaEvidence).toBe(false);
    expect(f.fetchImpl).toHaveBeenCalledTimes(1);
    const request = f.fetchImpl.mock.calls[0][1]!;
    expect(String(request.body)).not.toContain("do-not-send"); expect(String(request.body)).not.toContain("fake-controller-key");
    expect(request.redirect).toBe("error");
    expect(JSON.parse(String(request.body)).max_completion_tokens).toBe(1024);
  });
  it("refuses local image paths outside the generated output root and UNC paths", async () => {
    const f = await fixture(); const controller = await createAutonomousController({ ...f, connectionId: "relay", modelId: "planner", evaluateImages: true, outputDirectory: "C:/generated-output" });
    for (const uri of ["file:///C:/private/secret.png", "file://server/share/secret.png"]) {
      expect((await controller({ ...f.input, outputs: [{ uri }] }, new AbortController().signal)).mediaEvidence).toBe(false);
    }
    expect(f.fetchImpl.mock.calls.every(([, init]) => typeof JSON.parse(String(init?.body)).messages[1].content === "string")).toBe(true);
  });
  it("rechecks credentials and verified capability before each request", async () => {
    const f = await fixture(); const controller = await createAutonomousController({ ...f, connectionId: "relay", modelId: "planner" });
    await f.secrets.delete(f.secretRef);
    await expect(controller(f.input, new AbortController().signal)).rejects.toThrow("重新审批");
    expect(f.fetchImpl).not.toHaveBeenCalled();
  });
  it("does not send oversized context or expose upstream HTML errors", async () => {
    const f = await fixture(); const controller = await createAutonomousController({ ...f, connectionId: "relay", modelId: "planner" });
    await expect(controller({ ...f.input, goal: "a".repeat(7000) }, new AbortController().signal)).rejects.toThrow("预算");
    expect(f.fetchImpl).not.toHaveBeenCalled();
    f.fetchImpl.mockResolvedValue(new Response("<html>secret upstream detail</html>", { status: 524 }));
    await expect(controller(f.input, new AbortController().signal)).rejects.toThrow("非 JSON");
  });
});
