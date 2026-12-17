import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type { PinnedProviderRequest } from "../../scripts/pinned-provider-fetch.mjs";
import {
  MODEL_DISCOVERY_ERROR_MESSAGE,
  discoverAgentHubModels
} from "../modelDiscovery";

const NOW = "2026-07-14T00:00:00.000Z";

type RecordedCall = { url: string; init?: RequestInit };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function recordingFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>
): { calls: RecordedCall[]; fetchImpl: typeof fetch } {
  const calls: RecordedCall[] = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("AgentHub model discovery", () => {
  it("discovers a v1 relay with temporary bearer auth and returns only deduplicated display data", async () => {
    const apiKey = "sk-agenthub-sensitive";
    const runtime = recordingFetch(() => json({
      data: [
        {
          id: "video-pro",
          name: "Video Pro",
          apiKey,
          credentials: { authorization: `Bearer ${apiKey}` }
        },
        { id: "image-plus", name: "Image Plus" },
        { id: "video-pro", name: "Duplicate Video Pro" }
      ]
    }));

    const models = await discoverAgentHubModels({
      baseUrl: "https://relay.example/v1",
      apiKey: `  ${apiKey}  `
    }, {
      fetchImpl: runtime.fetchImpl,
      now: () => NOW
    });

    expect(runtime.calls.map(call => call.url)).toEqual([
      "https://relay.example/v1/models"
    ]);
    expect(new Headers(runtime.calls[0].init?.headers).get("Authorization"))
      .toBe(`Bearer ${apiKey}`);
    expect(models).toEqual([
      { id: "video-pro", name: "Video Pro" },
      { id: "image-plus", name: "Image Plus" }
    ]);
    expect(JSON.stringify(models)).not.toMatch(/apiKey|authorization|credentials|sk-agenthub-sensitive/i);
  });

  it("trims an origin URL and falls back from /models to /v1/models", async () => {
    const runtime = recordingFetch(url =>
      new URL(url).pathname === "/models"
        ? json({}, 404)
        : json({ data: [{ id: "fallback-model", name: "Fallback Model" }] })
    );

    const models = await discoverAgentHubModels({
      baseUrl: "  https://origin-relay.example///  "
    }, { fetchImpl: runtime.fetchImpl, now: () => NOW });

    expect(runtime.calls.map(call => new URL(call.url).pathname)).toEqual([
      "/models",
      "/v1/models"
    ]);
    expect(models).toEqual([{ id: "fallback-model", name: "Fallback Model" }]);
  });

  it.each([
    "http://localhost:11434/v1",
    "http://studio.localhost:11434/v1",
    "http://127.42.0.1:11434/v1",
    "http://[::1]:11434/v1",
    "http://[::ffff:127.0.0.1]:11434/v1"
  ])("allows an explicitly configured loopback provider at %s", async baseUrl => {
    const runtime = recordingFetch(() => json({ data: [{ id: "local-model" }] }));

    const models = await discoverAgentHubModels({ baseUrl }, {
      fetchImpl: runtime.fetchImpl,
      now: () => NOW
    });

    expect(new URL(runtime.calls[0].url).pathname).toBe("/v1/models");
    expect(models).toEqual([{ id: "local-model", name: "local-model" }]);
  });

  it.each([
    ["RFC1918", "http://192.168.1.20:11434/v1"],
    ["link-local", "http://169.254.169.254/latest"]
  ])("rejects an explicit %s endpoint before fetch", async (_kind, baseUrl) => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(discoverAgentHubModels({ baseUrl }, {
      fetchImpl,
      now: () => NOW
    })).rejects.toThrow(MODEL_DISCOVERY_ERROR_MESSAGE);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("omits Authorization when no API key is supplied", async () => {
    const runtime = recordingFetch(() => json({ data: [{ id: "public-model" }] }));

    await discoverAgentHubModels({ baseUrl: "https://public.example/v1" }, {
      fetchImpl: runtime.fetchImpl,
      now: () => NOW
    });

    expect(new Headers(runtime.calls[0].init?.headers).has("Authorization")).toBe(false);
  });

  it("replaces provider failures with one fixed safe error", async () => {
    const apiKey = "sk-provider-failure-secret";
    const providerUrl = "https://sensitive-provider.example/v1";
    const runtime = recordingFetch(() => {
      throw new Error(`${providerUrl} rejected ${apiKey}`);
    });

    const error = await discoverAgentHubModels({ baseUrl: providerUrl, apiKey }, {
      fetchImpl: runtime.fetchImpl,
      now: () => NOW
    }).then(() => undefined, reason => reason as Error);

    expect(error?.message).toBe(MODEL_DISCOVERY_ERROR_MESSAGE);
    expect(error?.message).not.toContain(providerUrl);
    expect(error?.message).not.toContain(apiKey);
  });

  it("replaces URL validation failures with the same fixed safe error", async () => {
    const apiKey = "sk-invalid-url-secret";
    const fetchImpl = vi.fn<typeof fetch>();

    const error = await discoverAgentHubModels({
      baseUrl: "https://provider-user:provider-password@relay.example/v1",
      apiKey
    }, {
      fetchImpl,
      now: () => NOW
    }).then(() => undefined, reason => reason as Error);

    expect(error?.message).toBe(MODEL_DISCOVERY_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/provider-user|provider-password|relay\.example|sk-invalid-url-secret/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses the DNS-pinned transport by default while preserving injected fetch tests", async () => {
    const lookupImpl = vi.fn().mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ]);
    const requestImpl = vi.fn((_url: URL, _options: unknown, onResponse: (value: Readable) => void) => {
      const upstream = Object.assign(Readable.from([Buffer.from(JSON.stringify({
        data: [{ id: "default-pinned-model", name: "Default Pinned Model" }]
      }))]), {
        statusCode: 200,
        statusMessage: "OK",
        headers: { "content-type": "application/json" }
      });
      const request = Object.assign(new EventEmitter(), {
        destroy: vi.fn((error?: Error) => {
          if (error) queueMicrotask(() => request.emit("error", error));
          return request;
        }),
        end: vi.fn(() => queueMicrotask(() => onResponse(upstream))),
        write: vi.fn()
      });
      return request;
    });
    const globalFetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("unpinned global fetch must not be used")
    );

    try {
      await expect(discoverAgentHubModels({
        baseUrl: "https://default-pinned.example/v1"
      }, {
        pinnedFetchDependencies: {
          lookupImpl,
          requestImpl: requestImpl as unknown as PinnedProviderRequest
        },
        now: () => NOW
      })).resolves.toEqual([
        { id: "default-pinned-model", name: "Default Pinned Model" }
      ]);
    } finally {
      globalFetch.mockRestore();
    }

    expect(lookupImpl).toHaveBeenCalledWith("default-pinned.example", {
      all: true,
      verbatim: true
    });
    expect(requestImpl).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
