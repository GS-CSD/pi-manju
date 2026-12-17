import { describe, expect, it, vi } from "vitest";
import { discoverProviderModels } from "../videoStudio/providerDiscovery";
import type {
  ProviderConnection,
  ProviderManifest,
  ProviderRuntimeDependencies
} from "../videoStudio/providerModel";
import { createOpenAiCompatibleProviderManifest } from "../videoStudio/providerSchema";

type RecordedCall = { url: string; init?: RequestInit };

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
    fixedHeaders: { "X-Tenant": "studio" },
    fixedQuery: {},
    discoveryMode: "remote",
    ...overrides
  };
}

function manifest(overrides: Partial<ProviderManifest> = {}): ProviderManifest {
  return { ...createOpenAiCompatibleProviderManifest(), ...overrides };
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers }
  });
}

function dependencies(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
  overrides: Partial<ProviderRuntimeDependencies> = {}
): { dependencies: ProviderRuntimeDependencies; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return {
    calls,
    dependencies: {
      fetchImpl,
      resolveSecret: vi.fn(async () => "resolved-key"),
      now: () => "2026-07-10T00:00:00.000Z",
      ...overrides
    }
  };
}

describe("video studio provider discovery", () => {
  it("discovers every model and verifies only approved built-in rules", async () => {
    const runtime = dependencies(() => json({
      data: [
        {
          id: "gpt-image-2",
          name: "GPT Image 2",
          apiKey: "echoed-secret",
          preview: "data:image/png;base64,abc",
          credentials: { clientSecret: "nested-secret" },
          details: { refresh_token: "refresh-secret", label: "keep-me" }
        },
        { id: "video-x" }
      ]
    }));
    const models = await discoverProviderModels(connection(), manifest(), runtime.dependencies);

    expect(models.map(model => model.remoteId)).toEqual(["gpt-image-2", "video-x"]);
    expect(models[0].capabilities).toEqual([
      {
        id: "image.generate",
        verified: false,
        status: "suggested",
        source: "manifest",
        operationId: "image.generate"
      },
      { id: "image.edit", verified: false, status: "suggested", source: "name-hint" }
    ]);
    expect(models[0].rawMetadata).not.toHaveProperty("apiKey");
    expect(models[0].rawMetadata).not.toHaveProperty("preview");
    expect(models[0].rawMetadata).not.toHaveProperty("credentials");
    expect(models[0].rawMetadata).toHaveProperty("details", { label: "keep-me" });
    expect(runtime.calls[0].url).toBe("https://relay.example/v1/models");
    expect(new Headers(runtime.calls[0].init?.headers).get("Authorization")).toBe("Bearer resolved-key");
    expect(JSON.stringify(models)).not.toContain("resolved-key");
  });

  it("falls back on 404, follows same-origin next URLs, and deduplicates models", async () => {
    const runtime = dependencies(url => {
      const parsed = new URL(url);
      if (parsed.pathname === "/models") return json({}, 404);
      if (parsed.searchParams.get("page") === "2") {
        return json({ data: [{ id: "a" }, { id: "b" }], next: null });
      }
      return json({ data: [{ id: "a" }], next: "/v1/models?page=2" });
    });
    const customManifest = manifest({
      modelDiscovery: {
        method: "GET",
        pathCandidates: ["models", "v1/models"],
        resultPath: "data",
        idPath: "id",
        pagination: { type: "next-url", nextPath: "next", maxPages: 3 }
      }
    });
    const models = await discoverProviderModels(
      connection({ baseUrl: "https://relay.example" }),
      customManifest,
      runtime.dependencies
    );
    expect(models.map(model => model.remoteId)).toEqual(["a", "b"]);
    expect(runtime.calls.map(call => new URL(call.url).pathname)).toEqual(["/models", "/v1/models", "/v1/models"]);
  });

  it("uses bounded cursor pagination", async () => {
    const runtime = dependencies(url => {
      const after = new URL(url).searchParams.get("after");
      return after
        ? json({ data: [{ id: "b" }], next_cursor: null })
        : json({ data: [{ id: "a" }], next_cursor: "cursor-1" });
    });
    const models = await discoverProviderModels(connection(), manifest({
      modelDiscovery: {
        method: "GET",
        pathCandidates: ["models"],
        resultPath: "data",
        idPath: "id",
        pagination: { type: "cursor", cursorPath: "next_cursor", queryParam: "after", maxPages: 3 }
      }
    }), runtime.dependencies);
    expect(models.map(model => model.remoteId)).toEqual(["a", "b"]);
    expect(new URL(runtime.calls[1].url).searchParams.get("after")).toBe("cursor-1");
  });

  it("rejects manual mode, drafts, and unresolved secrets before fetch", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const baseDependencies: ProviderRuntimeDependencies = {
      fetchImpl,
      resolveSecret: vi.fn(async () => undefined)
    };
    await expect(discoverProviderModels(
      connection({ discoveryMode: "manual" }), manifest(), baseDependencies
    )).rejects.toThrow("manual model discovery");
    await expect(discoverProviderModels(
      connection(), manifest({ status: "draft" }), baseDependencies
    )).rejects.toThrow("Draft provider manifests cannot perform discovery.");
    await expect(discoverProviderModels(
      connection(), manifest(), baseDependencies
    )).rejects.toThrow("secret reference secret:relay could not be resolved");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("supports unauthenticated endpoints without constructing Authorization", async () => {
    const runtime = dependencies(() => json({ data: [{ id: "public-model" }] }));
    await discoverProviderModels(connection({ secretRef: undefined }), manifest(), runtime.dependencies);
    expect(new Headers(runtime.calls[0].init?.headers).has("Authorization")).toBe(false);
  });

  it("rejects a mismatched manifest and cursor query conflicts before secret resolution", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const resolveSecret = vi.fn(async () => "resolved-key");
    const runtime: ProviderRuntimeDependencies = { fetchImpl, resolveSecret };

    await expect(discoverProviderModels(connection(), manifest({ id: "other" }), runtime))
      .rejects.toThrow("Provider connection manifest openai-compatible does not match other.");
    await expect(discoverProviderModels(connection({ fixedQuery: { after: "locked" } }), manifest({
      modelDiscovery: {
        method: "GET",
        pathCandidates: ["models"],
        resultPath: "data",
        idPath: "id",
        pagination: { type: "cursor", cursorPath: "next_cursor", queryParam: "after", maxPages: 2 }
      }
    }), runtime)).rejects.toThrow("Provider cursor query after conflicts with fixedQuery.");
    expect(resolveSecret).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not expose secret resolver failures", async () => {
    const runtime = dependencies(() => {
      throw new Error("fetch should not run");
    }, {
      resolveSecret: vi.fn(async () => {
        throw new Error("resolved-key from vault failure");
      })
    });
    const error = await discoverProviderModels(connection(), manifest(), runtime.dependencies)
      .then(() => undefined, reason => reason as Error);
    expect(error?.message).toBe("Provider secret resolution failed.");
    expect(error?.message).not.toContain("resolved-key");
    expect(runtime.calls).toHaveLength(0);
  });

  it("applies the discovery timeout while resolving secrets", async () => {
    const runtime = dependencies(() => {
      throw new Error("fetch should not run");
    }, {
      resolveSecret: vi.fn(() => new Promise<string>(() => undefined)),
      timeoutMs: 5
    });
    let guard: ReturnType<typeof setTimeout> | undefined;
    const outcome = await Promise.race([
      discoverProviderModels(connection(), manifest(), runtime.dependencies)
        .then(() => "unexpected success", reason => (reason as Error).message),
      new Promise<string>(resolve => {
        guard = setTimeout(() => resolve("test guard elapsed"), 100);
      })
    ]);
    if (guard) clearTimeout(guard);
    expect(outcome).toBe("Provider discovery was aborted or timed out.");
    expect(runtime.calls).toHaveLength(0);
  });

  it("honors an already-aborted signal before resolving secrets or fetching", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = vi.fn<typeof fetch>();
    const resolveSecret = vi.fn(async () => "resolved-key");
    await expect(discoverProviderModels(connection(), manifest(), {
      fetchImpl,
      resolveSecret
    }, { signal: controller.signal })).rejects.toThrow("Provider discovery was aborted or timed out.");
    expect(resolveSecret).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects cross-origin pagination and unsafe provider responses", async () => {
    const crossOrigin = dependencies(() => json({
      data: [{ id: "a" }],
      next: "https://other.example/models?page=2"
    }));
    await expect(discoverProviderModels(connection(), manifest({
      modelDiscovery: {
        method: "GET", pathCandidates: ["models"], resultPath: "data", idPath: "id",
        pagination: { type: "next-url", nextPath: "next", maxPages: 2 }
      }
    }), crossOrigin.dependencies)).rejects.toThrow("origin https://other.example is not approved");

    const nonJson = dependencies(() => new Response("html", {
      status: 200,
      headers: { "content-type": "text/html" }
    }));
    await expect(discoverProviderModels(connection(), manifest(), nonJson.dependencies))
      .rejects.toThrow("response must be JSON");

    const oversized = dependencies(() => json({ data: [{ id: "a" }] }, 200, { "content-length": "100" }), {
      maxResponseBytes: 10
    });
    await expect(discoverProviderModels(connection(), manifest(), oversized.dependencies))
      .rejects.toThrow("exceeds 10 bytes");

    const malformed = dependencies(() => json({ data: [1] }));
    await expect(discoverProviderModels(connection(), manifest(), malformed.dependencies))
      .rejects.toThrow("model entries must be JSON objects");
  });

  it("cancels successful responses with the wrong content type without hiding the parse error", async () => {
    const response = new Response("html", {
      status: 200,
      headers: { "content-type": "text/html" }
    });
    const cancel = vi.spyOn(response.body!, "cancel").mockRejectedValue(new Error("cancel failed"));
    const runtime = dependencies(() => response);

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .rejects.toThrow("response must be JSON");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels successful responses with an oversized declared content length", async () => {
    const response = json({ data: [{ id: "a" }] }, 200, { "content-length": "100" });
    const cancel = vi.spyOn(response.body!, "cancel");
    const runtime = dependencies(() => response, { maxResponseBytes: 10 });

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .rejects.toThrow("exceeds 10 bytes");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels successful responses containing malformed JSON", async () => {
    const response = new Response("{", {
      status: 200,
      headers: { "content-type": "application/json" }
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    const runtime = dependencies(() => response);

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .rejects.toThrow("returned malformed JSON");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("cancels successful responses when reading the body fails", async () => {
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error("stream failed"));
      }
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    const runtime = dependencies(() => response);

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .rejects.toThrow("Provider discovery request failed.");
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("does not cancel successful responses after parsing completes", async () => {
    const response = json({ data: [{ id: "a" }] });
    const cancel = vi.spyOn(response.body!, "cancel");
    const runtime = dependencies(() => response);

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .resolves.toHaveLength(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("preserves parse errors when a successful response has no body", async () => {
    const runtime = dependencies(() => new Response(null, {
      status: 200,
      headers: { "content-type": "text/html" }
    }));

    await expect(discoverProviderModels(connection(), manifest(), runtime.dependencies))
      .rejects.toThrow("response must be JSON");
  });

  it("enforces timeout, model count, page count, and safe HTTP errors", async () => {
    const timeout = dependencies((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new Error("resolved-key in fetch error")), { once: true });
    }), { timeoutMs: 5 });
    await expect(discoverProviderModels(connection(), manifest(), timeout.dependencies))
      .rejects.toThrow("aborted or timed out");

    const tooMany = dependencies(() => json({ data: [{ id: "a" }, { id: "b" }] }), { maxModels: 1 });
    await expect(discoverProviderModels(connection(), manifest(), tooMany.dependencies))
      .rejects.toThrow("more than 1 models");

    const tooManyPages = dependencies(() => json({ data: [{ id: "a" }], next: "/v1/models?page=2" }));
    await expect(discoverProviderModels(connection(), manifest({
      modelDiscovery: {
        method: "GET", pathCandidates: ["models"], resultPath: "data", idPath: "id",
        pagination: { type: "next-url", nextPath: "next", maxPages: 1 }
      }
    }), tooManyPages.dependencies)).rejects.toThrow("exceeded 1 pages");

    const unauthorized = dependencies(() => new Response("do not expose me", { status: 401 }));
    const error = await discoverProviderModels(connection(), manifest(), unauthorized.dependencies)
      .then(() => undefined, reason => reason as Error);
    expect(error?.message).toBe("Provider discovery failed with HTTP 401.");
    expect(error?.message).not.toContain("do not expose me");
    expect(error?.message).not.toContain("resolved-key");
  });
});
