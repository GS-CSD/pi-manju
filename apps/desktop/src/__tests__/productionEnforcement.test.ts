import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEmptyVideoProject, enableProduction } from "@jarvis/runtime/videoStudio/browser";
import { createMemoryVideoStudioJobStore, createVideoStudioExecutionService } from "../videoStudioExecutionService";
import { createMemoryVideoStudioProviderStore } from "../videoStudioService";
import { createMemorySecretStore } from "../videoStudioSecrets";
import { validateBrowserExport } from "../renderer/videoStudio/editing/exportTimelineMp4";
const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(root => rm(root, { recursive: true, force: true }))); });
function project() {
  const p = enableProduction(createEmptyVideoProject({ id: "managed", title: "Managed", prompt: "Product video", createdAt: new Date().toISOString(), initialRevisionId: "initial" }));
  p.budget.limitCents = 100;
  p.graph.nodes.push({ id: "image", capabilityId: "image.generate", capabilityVersion: "1", title: "Image", inputs: {}, params: { prompt: "Product" }, providerBinding: { connectionId: "provider", modelId: "image-model" }, position: { x: 0, y: 0 }, status: "draft", approval: "approved", outputAssetIds: [] });
  p.production!.estimates.image = 50;
  return p;
}
describe("production gates at execution boundaries", () => {
  it("rejects single-node execution before any provider fetch even when node approval is forged", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "jarvis-production-")); directories.push(root);
    const fetchImpl = vi.fn();
    const service = createVideoStudioExecutionService({ fetchImpl, jobs: createMemoryVideoStudioJobStore(), outputDirectory: root, secrets: createMemorySecretStore(), providerStore: createMemoryVideoStudioProviderStore(), nodeAgentExecutor: (_project, _node, execute) => execute() });
    await expect(service.submitNode(project(), "image")).rejects.toThrow("生产看板");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it("enforces the delivery gate in the exporter, not just its button", () => {
    expect(() => validateBrowserExport(project())).toThrow("生产交付检查");
  });
});
