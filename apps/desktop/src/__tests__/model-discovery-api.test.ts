import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
// @ts-expect-error The preview compatibility module is intentionally plain ESM.
import { discoverPreviewModels, handleModelDiscoveryRequest } from "../../scripts/model-discovery-api.mjs";

const SAFE_ERROR_MESSAGE =
  "Unable to discover models. Check the provider URL and API key, then try again.";

type RecordedCall = { url: string; init?: RequestInit };

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function cancellableResponse(
  body: string,
  status: number,
  headers: Record<string, string>,
  onCancel?: () => void
) {
  const cancel = vi.fn(() => onCancel?.());
  const response = new Response(new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(body));
    },
    cancel
  }), { status, headers });
  return { cancel, response };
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

const DISCOVERY_HOST = "127.0.0.1:60219";

function request(
  method: string,
  body = "",
  headers: Record<string, string> = {
    host: DISCOVERY_HOST,
    "content-type": "application/json"
  }
) {
  return {
    method,
    headers,
    async *[Symbol.asyncIterator]() {
      if (body) yield Buffer.from(body);
    }
  };
}

function responseRecorder() {
  let status = 0;
  let body = "";
  let headers: Record<string, string> = {};
  return {
    response: {
      writeHead(nextStatus: number, nextHeaders: Record<string, string>) {
        status = nextStatus;
        headers = nextHeaders;
      },
      end(nextBody = "") {
        body += String(nextBody);
      }
    },
    result: () => ({
      status,
      headers,
      payload: body ? JSON.parse(body) as unknown : undefined,
      rawBody: body
    })
  };
}

describe("discoverPreviewModels", () => {
  it("builds a v1 endpoint with trimmed Bearer auth and bounded request options", async () => {
    const runtime = recordingFetch(() => json({ data: [{ id: "gpt-5", name: "GPT 5" }] }));
    const setTimeoutImpl = vi.fn(() => 42);
    const clearTimeoutImpl = vi.fn();

    const models = await discoverPreviewModels({
      baseUrl: "  https://relay.example/v1/  ",
      apiKey: "  sk-preview-sensitive  "
    }, {
      fetchImpl: runtime.fetchImpl,
      setTimeoutImpl,
      clearTimeoutImpl
    });

    expect(models).toEqual([{ id: "gpt-5", name: "GPT 5" }]);
    expect(runtime.calls.map(call => call.url)).toEqual(["https://relay.example/v1/models"]);
    expect(runtime.calls[0].init?.method).toBe("GET");
    expect(runtime.calls[0].init?.redirect).toBe("error");
    expect(runtime.calls[0].init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(runtime.calls[0].init?.headers).get("Accept")).toBe("application/json");
    expect(new Headers(runtime.calls[0].init?.headers).get("Authorization"))
      .toBe("Bearer sk-preview-sensitive");
    expect(setTimeoutImpl).toHaveBeenCalledWith(expect.any(Function), 15_000);
    expect(clearTimeoutImpl).toHaveBeenCalledWith(42);
  });

  it.each([404, 405])("falls back from base-path models on %s and omits empty auth", async status => {
    const clearTimeoutImpl = vi.fn();
    let canceledBeforeTimerCleared = false;
    const unsupported = cancellableResponse("unsupported endpoint", status, {
      "content-type": "text/plain"
    }, () => {
      canceledBeforeTimerCleared = clearTimeoutImpl.mock.calls.length === 0;
    });
    const runtime = recordingFetch(url => {
      const pathname = new URL(url).pathname;
      return pathname === "/openai/models"
        ? unsupported.response
        : json({ data: [{ id: "fallback-model" }] });
    });

    const models = await discoverPreviewModels({
      baseUrl: "https://relay.example/openai/",
      apiKey: "   "
    }, {
      fetchImpl: runtime.fetchImpl,
      setTimeoutImpl: vi.fn(() => runtime.calls.length),
      clearTimeoutImpl
    });

    expect(runtime.calls.map(call => new URL(call.url).pathname)).toEqual([
      "/openai/models",
      "/openai/v1/models"
    ]);
    expect(unsupported.cancel).toHaveBeenCalledTimes(1);
    expect(canceledBeforeTimerCleared).toBe(true);
    expect(clearTimeoutImpl).toHaveBeenCalledTimes(2);
    expect(new Headers(runtime.calls[0].init?.headers).has("Authorization")).toBe(false);
    expect(models).toEqual([{ id: "fallback-model", name: "fallback-model" }]);
  });

  it("rejects a redirected response with only the fixed safe error", async () => {
    const apiKey = "sk-redirect-sensitive";
    const clearTimeoutImpl = vi.fn();
    let canceledBeforeTimerCleared = false;
    const redirected = cancellableResponse(JSON.stringify({
      data: [{ id: "redirected-provider-detail", name: apiKey }]
    }), 200, { "content-type": "application/json" }, () => {
      canceledBeforeTimerCleared = clearTimeoutImpl.mock.calls.length === 0;
    });
    Object.defineProperty(redirected.response, "redirected", { value: true });
    const runtime = recordingFetch(() => redirected.response);

    const error = await discoverPreviewModels({
      baseUrl: "https://redirect-sensitive.example/v1",
      apiKey
    }, {
      fetchImpl: runtime.fetchImpl,
      setTimeoutImpl: vi.fn(() => 81),
      clearTimeoutImpl
    }).then(
      () => undefined,
      (reason: unknown) => reason as Error
    );

    expect(error?.message).toBe(SAFE_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/redirect-sensitive|redirected-provider-detail|sk-redirect-sensitive/);
    expect(redirected.cancel).toHaveBeenCalledTimes(1);
    expect(canceledBeforeTimerCleared).toBe(true);
    expect(clearTimeoutImpl).toHaveBeenCalledWith(81);
    expect(runtime.calls).toHaveLength(1);
  });

  it("aborts discovery after the 15-second timeout and clears the timer", async () => {
    const apiKey = "sk-timeout-sensitive";
    let timeoutCallback: (() => void) | undefined;
    let requestSignal: AbortSignal | undefined;
    const setTimeoutImpl = vi.fn((callback: () => void) => {
      timeoutCallback = callback;
      return 73;
    });
    const clearTimeoutImpl = vi.fn();
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      requestSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => {
          reject(new Error(`timeout from https://timeout-sensitive.example with ${apiKey}`));
        }, { once: true });
      });
    }) as typeof fetch;

    const discovery = discoverPreviewModels({
      baseUrl: "https://timeout-sensitive.example/v1",
      apiKey
    }, {
      fetchImpl,
      setTimeoutImpl,
      clearTimeoutImpl
    });

    expect(setTimeoutImpl).toHaveBeenCalledWith(expect.any(Function), 15_000);
    expect(timeoutCallback).toBeTypeOf("function");
    timeoutCallback?.();
    const error = await discovery.then(
      () => undefined,
      (reason: unknown) => reason as Error
    );

    expect(error?.message).toBe(SAFE_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/timeout-sensitive|sk-timeout-sensitive/);
    expect(requestSignal?.aborted).toBe(true);
    expect(clearTimeoutImpl).toHaveBeenCalledWith(73);
  });

  it.each([
    ["non-JSON response", { "content-type": "text/plain" }],
    ["oversized Content-Length", {
      "content-type": "application/json",
      "content-length": String(2 * 1024 * 1024 + 1)
    }]
  ])("cancels a %s before clearing its timer", async (_label, headers) => {
    const clearTimeoutImpl = vi.fn();
    let canceledBeforeTimerCleared = false;
    const tracked = cancellableResponse("provider response detail", 200, headers, () => {
      canceledBeforeTimerCleared = clearTimeoutImpl.mock.calls.length === 0;
    });
    const runtime = recordingFetch(() => tracked.response);

    await expect(discoverPreviewModels({
      baseUrl: "https://cleanup-sensitive.example/v1",
      apiKey: "sk-cleanup-sensitive"
    }, {
      fetchImpl: runtime.fetchImpl,
      setTimeoutImpl: vi.fn(() => 91),
      clearTimeoutImpl
    })).rejects.toThrow(SAFE_ERROR_MESSAGE);

    expect(tracked.cancel).toHaveBeenCalledTimes(1);
    expect(canceledBeforeTimerCleared).toBe(true);
    expect(clearTimeoutImpl).toHaveBeenCalledWith(91);
  });

  it("uses an existing models endpoint without appending another candidate", async () => {
    const runtime = recordingFetch(() => json({ data: [] }));

    await discoverPreviewModels({
      baseUrl: "https://relay.example/custom/models/"
    }, { fetchImpl: runtime.fetchImpl });

    expect(runtime.calls.map(call => call.url)).toEqual([
      "https://relay.example/custom/models"
    ]);
  });

  it("normalizes valid entries and deduplicates IDs in provider order", async () => {
    const runtime = recordingFetch(() => json({
      data: [
        { id: "  first-model  ", name: "  First Model  ", secret: "not-returned" },
        { id: "second-model", name: "   " },
        { id: "first-model", name: "Duplicate" },
        { id: "", name: "Empty" },
        { id: 42, name: "Wrong id" },
        { id: "wrong-name", name: 42 },
        null
      ]
    }));

    await expect(discoverPreviewModels({
      baseUrl: "https://relay.example/v1"
    }, { fetchImpl: runtime.fetchImpl })).resolves.toEqual([
      { id: "first-model", name: "First Model" },
      { id: "second-model", name: "second-model" }
    ]);
  });

  it.each([
    "http://localhost:11434/v1",
    "http://studio.localhost:11434/v1",
    "http://127.42.0.1:11434/v1",
    "http://[::1]:11434/v1",
    "http://[::ffff:127.0.0.1]:11434/v1"
  ])("allows an explicitly entered loopback provider at %s", async baseUrl => {
    const runtime = recordingFetch(() => json({ data: [{ id: "local-model" }] }));

    await expect(discoverPreviewModels({ baseUrl }, {
      fetchImpl: runtime.fetchImpl
    })).resolves.toEqual([{ id: "local-model", name: "local-model" }]);
    expect(runtime.calls).toHaveLength(1);
  });

  it.each([
    ["RFC1918", "http://10.0.0.8/v1"],
    ["RFC1918", "http://172.20.1.8/v1"],
    ["RFC1918", "http://192.168.1.8/v1"],
    ["IPv4 link-local", "http://169.254.169.254/latest"],
    ["local hostname", "http://provider.local/v1"],
    ["IPv6 ULA", "http://[fd00::8]/v1"],
    ["IPv6 link-local", "http://[fe80::8]/v1"]
  ])("rejects an explicit %s target before fetch", async (_kind, baseUrl) => {
    const fetchImpl = vi.fn<typeof fetch>();

    await expect(discoverPreviewModels({ baseUrl }, { fetchImpl }))
      .rejects.toThrow(SAFE_ERROR_MESSAGE);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    "ftp://relay.example/v1",
    "https://user:password@relay.example/v1",
    "https://relay.example/v1?api_key=secret",
    "https://relay.example/v1#models"
  ])("rejects malformed or unsafe base URL %s without leaking it", async baseUrl => {
    const fetchImpl = vi.fn<typeof fetch>();

    const error = await discoverPreviewModels({
      baseUrl,
      apiKey: "sk-invalid-url-sensitive"
    }, { fetchImpl }).then(() => undefined, (reason: unknown) => reason as Error);

    expect(error?.message).toBe(SAFE_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/relay\.example|password|api_key|sk-invalid-url-sensitive/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ["non-JSON", new Response("provider leaked sk-response-sensitive", {
      status: 200,
      headers: { "content-type": "text/plain" }
    })],
    ["malformed JSON", new Response("{not-json", {
      status: 200,
      headers: { "content-type": "application/json" }
    })],
    ["wrong shape", json({ data: "not-an-array" })],
    ["oversized JSON", new Response(JSON.stringify({
      data: [],
      padding: "x".repeat(2 * 1024 * 1024)
    }), {
      status: 200,
      headers: { "content-type": "application/json" }
    })],
    ["too many models", json({
      data: Array.from({ length: 10_001 }, (_, index) => ({ id: `model-${index}` }))
    })]
  ])("returns only the fixed safe error for a %s response", async (_label, response) => {
    const runtime = recordingFetch(() => response);

    const error = await discoverPreviewModels({
      baseUrl: "https://relay.example/v1",
      apiKey: "sk-response-sensitive"
    }, { fetchImpl: runtime.fetchImpl }).then(() => undefined, (reason: unknown) => reason as Error);

    expect(error?.message).toBe(SAFE_ERROR_MESSAGE);
    expect(error?.message).not.toMatch(/relay\.example|sk-response-sensitive|provider leaked/);
  });

  it("stops fallback on provider failures and returns only the fixed safe error", async () => {
    const clearTimeoutImpl = vi.fn();
    let canceledBeforeTimerCleared = false;
    const failed = cancellableResponse("upstream leaked sk-failure", 500, {
      "content-type": "text/plain"
    }, () => {
      canceledBeforeTimerCleared = clearTimeoutImpl.mock.calls.length === 0;
    });
    const runtime = recordingFetch(() => failed.response);

    await expect(discoverPreviewModels({
      baseUrl: "https://relay.example/openai",
      apiKey: "sk-failure"
    }, {
      fetchImpl: runtime.fetchImpl,
      setTimeoutImpl: vi.fn(() => 101),
      clearTimeoutImpl
    })).rejects.toThrow(SAFE_ERROR_MESSAGE);
    expect(failed.cancel).toHaveBeenCalledTimes(1);
    expect(canceledBeforeTimerCleared).toBe(true);
    expect(clearTimeoutImpl).toHaveBeenCalledWith(101);
    expect(runtime.calls).toHaveLength(1);
  });

  it("uses the DNS-pinned transport when no preview fetch implementation is injected", async () => {
    const lookupImpl = vi.fn().mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ]);
    const requestImpl = vi.fn((_url: URL, _options: unknown, onResponse: (value: Readable) => void) => {
      const upstream = Object.assign(Readable.from([Buffer.from(JSON.stringify({
        data: [{ id: "preview-default-pinned", name: "Preview Default Pinned" }]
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
      await expect(discoverPreviewModels({
        baseUrl: "https://preview-default-pinned.example/v1"
      }, {
        pinnedFetchDependencies: { lookupImpl, requestImpl }
      })).resolves.toEqual([
        { id: "preview-default-pinned", name: "Preview Default Pinned" }
      ]);
    } finally {
      globalFetch.mockRestore();
    }

    expect(lookupImpl).toHaveBeenCalledTimes(1);
    expect(requestImpl).toHaveBeenCalledTimes(1);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});

describe("handleModelDiscoveryRequest", () => {
  it("returns sanitized models for a bounded POST request", async () => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn().mockResolvedValue([{ id: "gpt-5", name: "GPT 5" }]);
    const input = { baseUrl: "https://relay.example/v1", apiKey: "sk-handler-sensitive" };

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify(input), {
        host: DISCOVERY_HOST,
        origin: `http://${DISCOVERY_HOST}`,
        "sec-fetch-site": "same-origin",
        "content-type": "application/json; charset=utf-8"
      }),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 200,
      payload: { models: [{ id: "gpt-5", name: "GPT 5" }] }
    });
    expect(recorder.result().headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(discoverModels).toHaveBeenCalledWith(input);
    expect(recorder.result().rawBody).not.toContain("sk-handler-sensitive");
  });

  it("rejects non-POST methods with 405 without invoking discovery", async () => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn();

    await handleModelDiscoveryRequest(request("GET"), recorder.response, {
      discoverModels,
      expectedHost: DISCOVERY_HOST
    });

    expect(recorder.result()).toMatchObject({
      status: 405,
      payload: { error: "method_not_allowed" }
    });
    expect(discoverModels).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", "{not-json"],
    ["oversized body", JSON.stringify({
      baseUrl: "https://relay.example/v1",
      apiKey: `sk-${"x".repeat(64 * 1024)}`
    })],
    ["invalid input", JSON.stringify({ baseUrl: 42, apiKey: ["secret"] })]
  ])("returns a fixed 400 response for %s", async (_label, body) => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn();

    await handleModelDiscoveryRequest(request("POST", body), recorder.response, {
      discoverModels,
      expectedHost: DISCOVERY_HOST
    });

    expect(recorder.result()).toMatchObject({
      status: 400,
      payload: {
        error: "model_discovery_failed",
        message: SAFE_ERROR_MESSAGE
      }
    });
    expect(recorder.result().rawBody).not.toMatch(/relay\.example|secret|not-json/);
    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("returns a fixed 502 response when discovery fails without leaking credentials", async () => {
    const recorder = responseRecorder();
    const apiKey = "sk-upstream-sensitive";
    const discoverModels = vi.fn().mockRejectedValue(
      new Error(`https://relay.example rejected ${apiKey}`)
    );

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify({ baseUrl: "https://relay.example/v1", apiKey })),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 502,
      payload: {
        error: "model_discovery_failed",
        message: SAFE_ERROR_MESSAGE
      }
    });
    expect(recorder.result().rawBody).not.toMatch(/relay\.example|sk-upstream-sensitive/);
  });

  it("accepts a JSON native POST without Origin when Host matches the listener", async () => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn().mockResolvedValue([{ id: "native-model", name: "Native Model" }]);

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify({ baseUrl: "https://relay.example/v1" })),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 200,
      payload: { models: [{ id: "native-model", name: "Native Model" }] }
    });
    expect(discoverModels).toHaveBeenCalledTimes(1);
  });

  it.each(["text/plain", "application/x-www-form-urlencoded"])(
    "rejects Content-Type %s with a fixed 415 response",
    async contentType => {
      const recorder = responseRecorder();
      const discoverModels = vi.fn();

      await handleModelDiscoveryRequest(
        request("POST", JSON.stringify({
          baseUrl: "http://127.0.0.1:11434/v1",
          apiKey: "sk-content-type-sensitive"
        }), {
          host: DISCOVERY_HOST,
          "content-type": contentType
        }),
        recorder.response,
        { discoverModels, expectedHost: DISCOVERY_HOST }
      );

      expect(recorder.result()).toMatchObject({
        status: 415,
        payload: {
          error: "model_discovery_failed",
          message: SAFE_ERROR_MESSAGE
        }
      });
      expect(recorder.result().rawBody).not.toMatch(/127\.0\.0\.1:11434|sk-content-type-sensitive/);
      expect(discoverModels).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["cross-origin", "https://attacker.example"],
    ["null", "null"]
  ])("rejects a %s Origin with a fixed 403 response", async (_label, origin) => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn();

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify({
        baseUrl: "http://127.0.0.1:11434/v1",
        apiKey: "sk-origin-sensitive"
      }), {
        host: DISCOVERY_HOST,
        origin,
        "content-type": "application/json"
      }),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 403,
      payload: {
        error: "model_discovery_failed",
        message: SAFE_ERROR_MESSAGE
      }
    });
    expect(recorder.result().rawBody).not.toMatch(/attacker\.example|127\.0\.0\.1:11434|sk-origin-sensitive/);
    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("rejects Sec-Fetch-Site cross-site with a fixed 403 response", async () => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn();

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify({ baseUrl: "http://127.0.0.1:11434/v1" }), {
        host: DISCOVERY_HOST,
        "sec-fetch-site": "cross-site",
        "content-type": "application/json"
      }),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 403,
      payload: {
        error: "model_discovery_failed",
        message: SAFE_ERROR_MESSAGE
      }
    });
    expect(recorder.result().rawBody).not.toContain("127.0.0.1:11434");
    expect(discoverModels).not.toHaveBeenCalled();
  });

  it("rejects a Host that does not match the listener with a fixed 403 response", async () => {
    const recorder = responseRecorder();
    const discoverModels = vi.fn();

    await handleModelDiscoveryRequest(
      request("POST", JSON.stringify({ baseUrl: "http://127.0.0.1:11434/v1" }), {
        host: "attacker.example:60219",
        "content-type": "application/json"
      }),
      recorder.response,
      { discoverModels, expectedHost: DISCOVERY_HOST }
    );

    expect(recorder.result()).toMatchObject({
      status: 403,
      payload: {
        error: "model_discovery_failed",
        message: SAFE_ERROR_MESSAGE
      }
    });
    expect(recorder.result().rawBody).not.toMatch(/attacker\.example|127\.0\.0\.1:11434/);
    expect(discoverModels).not.toHaveBeenCalled();
  });
});
