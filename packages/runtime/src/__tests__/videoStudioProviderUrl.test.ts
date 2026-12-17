import { describe, expect, it } from "vitest";
import type { ProviderConnection } from "../videoStudio/providerModel";
import {
  assertProviderUrlAllowed,
  buildProviderUrl,
  isPrivateProviderHostname
} from "../videoStudio/providerUrl";

function connection(overrides: Partial<ProviderConnection> = {}): ProviderConnection {
  return {
    schemaVersion: "jarvis.provider-connection.v1",
    id: "relay",
    name: "Relay",
    baseUrl: "https://relay.example/v1",
    secretRef: "secret:relay",
    manifestId: "openai-compatible",
    approvedOrigins: ["https://relay.example"],
    allowPrivateNetwork: false,
    fixedHeaders: {},
    fixedQuery: {},
    discoveryMode: "remote",
    ...overrides
  };
}

describe("video studio provider URL policy", () => {
  it("joins model paths without duplicating v1 and encodes variables", () => {
    expect(buildProviderUrl("https://relay.example/v1", "models"))
      .toBe("https://relay.example/v1/models");
    expect(buildProviderUrl("https://relay.example/v1", "/v1/models"))
      .toBe("https://relay.example/v1/models");
    expect(buildProviderUrl("https://relay.example", "v1/models"))
      .toBe("https://relay.example/v1/models");
    expect(buildProviderUrl("https://relay.example/v1", "models/{model}", { model: "image/a" }))
      .toBe("https://relay.example/v1/models/image%2Fa");
  });

  it("rejects unsafe operation paths and variables", () => {
    for (const path of [
      "//evil.example/models", "../models", "%2e%2e/models", "%252e%252e/models",
      "models?key=x", "models#x"
    ]) {
      expect(() => buildProviderUrl("https://relay.example/v1", path)).toThrow();
    }
    expect(() => buildProviderUrl("https://relay.example/v1", "models/{id}", { id: ".." }))
      .toThrow("Provider path variable id contains a traversal segment.");
    expect(() => buildProviderUrl("https://relay.example/v1", "models/{id}", {}))
      .toThrow("Missing provider path variable: id.");
  });

  it("requires exact approved origins", () => {
    const publicConnection = connection();
    expect(() => assertProviderUrlAllowed(
      new URL("https://relay.example/v1/models"),
      publicConnection
    )).not.toThrow();
    expect(() => assertProviderUrlAllowed(
      new URL("https://other.example/models"),
      publicConnection
    )).toThrow("Provider URL origin https://other.example is not approved.");
    expect(() => assertProviderUrlAllowed(
      new URL("https://relay.example.evil.test/models"),
      publicConnection
    )).toThrow("is not approved");
  });

  it("requires explicit permission for private and local hosts", () => {
    const privateHosts = [
      "localhost", "worker.local", "127.0.0.1", "10.0.0.1", "172.16.0.1",
      "192.168.1.1", "169.254.1.1", "100.64.0.1", "::1", "fe80::1", "fc00::1", "fd00::1",
      "::ffff:7f00:1"
    ];
    for (const host of privateHosts) expect(isPrivateProviderHostname(host)).toBe(true);
    expect(isPrivateProviderHostname("relay.example")).toBe(false);

    const blocked = connection({
      baseUrl: "http://127.0.0.1:8000/v1",
      approvedOrigins: ["http://127.0.0.1:8000"]
    });
    expect(() => assertProviderUrlAllowed(
      new URL("http://127.0.0.1:8000/v1/models"),
      blocked
    )).toThrow("Provider URL requires private-network permission.");
    expect(() => assertProviderUrlAllowed(
      new URL("http://127.0.0.1:8000/v1/models"),
      { ...blocked, allowPrivateNetwork: true }
    )).not.toThrow();
  });
});
