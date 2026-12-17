import { describe, expect, it } from "vitest";
import {
  OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
  createOpenAiCompatibleProviderManifest,
  parseProviderConnection,
  parseProviderConnectionProfile,
  parseProviderManifest
} from "../videoStudio/providerSchema";

describe("video studio provider schemas", () => {
  it("normalizes an official connection with a template identity without accepting a raw key", () => {
    expect(parseProviderConnection({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1/",
      templateId: "deepseek-text",
      secretRef: "secret:relay",
      manifestId: OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: { "X-Tenant": "studio" },
      fixedQuery: {},
      discoveryMode: "remote"
    })).toMatchObject({
      baseUrl: "https://relay.example/v1",
      templateId: "deepseek-text",
      approvedOrigins: ["https://relay.example"]
    });
  });

  it("migrates one legacy secret reference into a versioned credential pool", () => {
    expect(parseProviderConnectionProfile({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1/",
      secretRef: "secret:relay",
      manifestId: OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote"
    })).toMatchObject({
      schemaVersion: "jarvis.provider-profile.v2",
      baseUrl: "https://relay.example/v1",
      credentials: [{
        alias: "primary",
        secretRef: "secret:relay",
        enabled: true,
        health: { status: "unknown", failureCount: 0 }
      }]
    });
  });

  it("accepts multiple credential aliases but never raw credential values", () => {
    const profile = parseProviderConnectionProfile({
      schemaVersion: "jarvis.provider-profile.v2",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      manifestId: OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote",
      credentials: [
        { alias: "chat-primary", secretRef: "secret:relay-chat", enabled: true, health: { status: "healthy", failureCount: 0 } },
        { alias: "image-backup", secretRef: "secret:relay-image", enabled: false, health: { status: "unknown", failureCount: 1 } }
      ]
    });
    expect(profile.credentials.map(item => item.alias)).toEqual(["chat-primary", "image-backup"]);

    expect(() => parseProviderConnectionProfile({
      ...profile,
      credentials: [{ alias: "unsafe", secretRef: "sk-plaintext", enabled: true, health: { status: "unknown", failureCount: 0 } }]
    })).toThrow();
  });

  it("rejects raw keys and secret-shaped fixed fields", () => {
    expect(() => parseProviderConnection({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      apiKey: "plaintext",
      manifestId: "openai-compatible",
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote"
    })).toThrow();
    expect(() => parseProviderConnection({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      secretRef: "secret:relay",
      manifestId: "openai-compatible",
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: { Authorization: "Bearer plaintext" },
      fixedQuery: {},
      discoveryMode: "remote"
    })).toThrow("Sensitive fixed header Authorization is not allowed.");
    expect(() => parseProviderConnection({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      secretRef: "sk-plaintext",
      manifestId: "openai-compatible",
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: {},
      discoveryMode: "remote"
    })).toThrow();
  });

  it("creates a strict approved OpenAI-compatible manifest", () => {
    const manifest = createOpenAiCompatibleProviderManifest();
    expect(manifest).toMatchObject({
      schemaVersion: "jarvis.provider-manifest.v1",
      id: OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
      status: "approved",
      modelDiscovery: {
        method: "GET",
        pathCandidates: ["models", "v1/models"],
        resultPath: "data"
      }
    });
    expect(manifest.operations["image.generate"]).toMatchObject({
      capability: "image.generate",
      method: "POST",
      path: "images/generations",
      responseKind: "json",
      jobMapping: {
        outputPaths: ["data.*.url"],
        inlineOutputPaths: [{ path: "data.*.b64_json", mimeType: "image/png" }]
      }
    });
    expect(manifest.capabilityRules).toContainEqual(expect.objectContaining({
      capability: "image.generate",
      operationId: "image.generate"
    }));
    expect(parseProviderManifest(manifest)).toEqual(manifest);
  });

  it("rejects secret-shaped fixed query values", () => {
    expect(() => parseProviderConnection({
      schemaVersion: "jarvis.provider-connection.v1",
      id: "relay",
      name: "Relay",
      baseUrl: "https://relay.example/v1",
      secretRef: "secret:relay",
      manifestId: "openai-compatible",
      approvedOrigins: ["https://relay.example"],
      allowPrivateNetwork: false,
      fixedHeaders: {},
      fixedQuery: { password: "plaintext" },
      discoveryMode: "remote"
    })).toThrow("Sensitive fixed query password is not allowed.");
  });

  it("rejects unsafe operation paths", () => {
    const manifest = createOpenAiCompatibleProviderManifest();
    for (const path of ["https://other.example/images", "%252e%252e/images"]) {
      expect(() => parseProviderManifest({
        ...manifest,
        operations: {
          generate: {
            id: "generate",
            capability: "image.generate",
            method: "POST",
            path,
            requestKind: "json",
            responseKind: "json"
          }
        }
      })).toThrow("Provider operation path must be safe and relative.");
    }
  });
});
