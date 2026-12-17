import { describe, expect, it } from "vitest";
import {
  PROVIDER_CONNECTION_SCHEMA_VERSION,
  buildProviderUrl,
  classifyModelCapabilities,
  createOpenAiCompatibleProviderManifest,
  discoverProviderModels,
  parseProviderConnection
} from "@jarvis/runtime/videoStudio/providerHub";
import * as videoStudio from "@jarvis/runtime/videoStudio";

describe("video studio Provider Hub exports", () => {
  it("exposes the provider runtime through its dedicated subpath", () => {
    expect(PROVIDER_CONNECTION_SCHEMA_VERSION).toBe("jarvis.provider-connection.v1");
    expect(createOpenAiCompatibleProviderManifest).toBeTypeOf("function");
    expect(parseProviderConnection).toBeTypeOf("function");
    expect(buildProviderUrl).toBeTypeOf("function");
    expect(discoverProviderModels).toBeTypeOf("function");
    expect(classifyModelCapabilities).toBeTypeOf("function");
  });

  it("re-exports the same provider implementation from the Video Studio entry", () => {
    expect(videoStudio.discoverProviderModels).toBe(discoverProviderModels);
  });
});
