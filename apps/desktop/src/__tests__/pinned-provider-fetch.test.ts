import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { transferableAbortController } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  createPinnedProviderFetch,
  type PinnedProviderRequest
} from "../../scripts/pinned-provider-fetch.mjs";

type LookupAddress = { address: string; family: 4 | 6 };
type RequestCall = {
  url: URL;
  options: {
    headers?: Record<string, string>;
    lookup?: (
      hostname: string,
      options: { all?: boolean },
      callback: (error: Error | null, value: unknown, family?: number) => void
    ) => void;
    method?: string;
    servername?: string;
  };
};

const SPECIAL_PURPOSE_IPV6 = [
  ["unspecified", "::"],
  ["IPv4-mapped private", "::ffff:192.168.1.1"],
  ["IPv4-mapped public", "::ffff:93.184.216.34"],
  ["NAT64 well-known", "64:ff9b::c000:201"],
  ["NAT64 local-use", "64:ff9b:1::1"],
  ["discard-only", "100::1"],
  ["dummy", "100:0:0:1::1"],
  ["Teredo", "2001::1"],
  ["benchmark", "2001:2::1"],
  ["deprecated ORCHID", "2001:10::1"],
  ["ORCHIDv2", "2001:20::1"],
  ["documentation", "2001:db8::1"],
  ["6to4 private embedding", "2002:c0a8:101::1"],
  ["Direct Delegation AS112", "2620:4f:8000::1"],
  ["documentation 3fff", "3fff::1"],
  ["SRv6 SID", "5f00::1"],
  ["unique-local", "fc00::1"],
  ["link-local", "fe80::1"],
  ["multicast", "ff02::1"]
] as const;

function upstreamResponse(
  body = JSON.stringify({ data: [{ id: "pinned-model" }] }),
  statusCode = 200,
  headers: Record<string, string> = { "content-type": "application/json" }
) {
  return Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode,
    statusMessage: statusCode === 200 ? "OK" : "Found",
    headers
  });
}

function requestHarness(makeResponse = () => upstreamResponse()) {
  const calls: RequestCall[] = [];
  const requests: Array<EventEmitter & {
    destroy: ReturnType<typeof vi.fn>;
    destroyed: boolean;
    end: ReturnType<typeof vi.fn>;
  }> = [];
  const streams: Readable[] = [];
  const requestImpl = vi.fn((url: URL, options: RequestCall["options"], onResponse: (value: Readable) => void) => {
    const stream = makeResponse();
    streams.push(stream);
    calls.push({ url, options });
    const request = Object.assign(new EventEmitter(), {
      destroyed: false,
      destroy: vi.fn((error?: Error) => {
        request.destroyed = true;
        if (error) queueMicrotask(() => request.emit("error", error));
        return request;
      }),
      end: vi.fn(() => queueMicrotask(() => onResponse(stream))),
      write: vi.fn()
    });
    requests.push(request);
    return request;
  }) as unknown as PinnedProviderRequest & ReturnType<typeof vi.fn>;
  return { calls, requestImpl, requests, streams };
}

function invokePinnedLookup(call: RequestCall, hostname: string) {
  return new Promise<unknown>((resolve, reject) => {
    call.options.lookup?.(hostname, { all: true }, (error, value) => {
      if (error) reject(error);
      else resolve(value);
    });
  });
}

describe("createPinnedProviderFetch", () => {
  it("aborts a hanging DNS lookup without opening a late request", async () => {
    let resolveLookup!: (addresses: LookupAddress[]) => void;
    const lookupImpl = vi.fn(() => new Promise<LookupAddress[]>(resolve => {
      resolveLookup = resolve;
    }));
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });
    const controller = transferableAbortController();
    const fetchPromise = fetchImpl("https://relay.example/v1/models", {
      signal: controller.signal
    });
    const timeout = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error("hanging DNS lookup ignored abort")), 250);
    });

    setTimeout(() => controller.abort(), 10);

    await expect(Promise.race([fetchPromise, timeout])).rejects.toMatchObject({
      name: "AbortError"
    });
    expect(transport.requestImpl).not.toHaveBeenCalled();

    resolveLookup([{ address: "93.184.216.34", family: 4 }]);
    await expect(fetchPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it("consumes a late DNS rejection after abort", async () => {
    let rejectLookup!: (error: Error) => void;
    const lookupImpl = vi.fn(() => new Promise<LookupAddress[]>((_resolve, reject) => {
      rejectLookup = reject;
    }));
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });
    const controller = transferableAbortController();
    const unhandledRejection = vi.fn();
    const processEvents = process as unknown as EventEmitter;
    processEvents.on("unhandledRejection", unhandledRejection);

    try {
      const fetchPromise = fetchImpl("https://relay.example/v1/models", {
        signal: controller.signal
      });
      controller.abort();

      await expect(fetchPromise).rejects.toMatchObject({ name: "AbortError" });
      rejectLookup(new Error("late DNS failure"));
      await new Promise<void>(resolve => setImmediate(resolve));

      expect(transport.requestImpl).not.toHaveBeenCalled();
      expect(unhandledRejection).not.toHaveBeenCalled();
    } finally {
      processEvents.off("unhandledRejection", unhandledRejection);
    }
  });

  it.each([
    ["private-only", [{ address: "10.0.0.8", family: 4 }]],
    ["mixed public/private", [
      { address: "93.184.216.34", family: 4 },
      { address: "192.168.1.8", family: 4 }
    ]],
    ["metadata link-local", [{ address: "169.254.169.254", family: 4 }]]
  ] as const)("rejects %s DNS results before opening a request", async (_label, addresses) => {
    const lookupImpl = vi.fn().mockResolvedValue(addresses);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    await expect(fetchImpl("https://relay.example/v1/models"))
      .rejects.toThrow();
    expect(lookupImpl).toHaveBeenCalledTimes(1);
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it("rejects an empty DNS result before opening a request", async () => {
    const lookupImpl = vi.fn().mockResolvedValue([]);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    await expect(fetchImpl("https://relay.example/v1/models"))
      .rejects.toThrow();
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it.each(SPECIAL_PURPOSE_IPV6)("rejects the %s IPv6 literal", async (_label, address) => {
    const lookupImpl = vi.fn();
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    await expect(fetchImpl(`https://[${address}]/v1/models`)).rejects.toThrow();
    expect(lookupImpl).not.toHaveBeenCalled();
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it.each([
    ...SPECIAL_PURPOSE_IPV6,
    ["loopback", "::1"],
    ["IPv4-mapped loopback", "::ffff:127.0.0.1"]
  ] as const)("rejects a DNS result containing the %s IPv6 address", async (_label, address) => {
    const lookupImpl = vi.fn().mockResolvedValue([{ address, family: 6 }]);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    await expect(fetchImpl("https://relay.example/v1/models")).rejects.toThrow();
    expect(lookupImpl).toHaveBeenCalledTimes(1);
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it("allows an explicit IPv4-mapped loopback and pins it to IPv4", async () => {
    const lookupImpl = vi.fn().mockRejectedValue(new Error("DNS should not be consulted"));
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl("http://[::ffff:127.0.0.1]:11434/v1/models");

    expect(response.status).toBe(200);
    expect(lookupImpl).not.toHaveBeenCalled();
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
    const call = transport.calls[0];
    expect(call.url.toString()).toBe("http://[::ffff:7f00:1]:11434/v1/models");
    expect(call.url.host).toBe("[::ffff:7f00:1]:11434");
    expect(call.options.servername).toBeUndefined();
    await expect(invokePinnedLookup(call, "::ffff:7f00:1")).resolves.toEqual([
      { address: "127.0.0.1", family: 4 }
    ]);
  });

  it.each([
    ["literal", "https://[2606:4700:4700::1111]/v1/models", []],
    ["DNS result", "https://relay.example/v1/models", [
      { address: "2606:4700:4700::1111", family: 6 }
    ]]
  ] as const)("allows a globally reachable IPv6 %s", async (_label, url, addresses) => {
    const lookupImpl = vi.fn().mockResolvedValue(addresses);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl(url);
    await response.arrayBuffer();

    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
  });

  it("pins a public hostname without exposing credentials outside headers or re-resolving DNS", async () => {
    const apiKey = "sk-pinned-sensitive";
    const lookupImpl = vi.fn().mockResolvedValue([
      { address: "93.184.216.34", family: 4 }
    ] satisfies LookupAddress[]);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl("https://relay.example/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` }
    });

    await expect(response.json()).resolves.toEqual({ data: [{ id: "pinned-model" }] });
    expect(transport.calls).toHaveLength(1);
    const call = transport.calls[0];
    expect(call.url.toString()).toBe("https://relay.example/v1/models");
    expect(call.options.servername).toBe("relay.example");
    expect(new Headers(call.options.headers).get("authorization")).toBe(`Bearer ${apiKey}`);
    expect(JSON.stringify({
      url: call.url.toString(),
      method: call.options.method,
      servername: call.options.servername
    })).not.toContain(apiKey);

    await expect(invokePinnedLookup(call, "relay.example")).resolves.toEqual([
      { address: "93.184.216.34", family: 4 }
    ]);
    await expect(invokePinnedLookup(call, "relay.example")).resolves.toEqual([
      { address: "93.184.216.34", family: 4 }
    ]);
    expect(lookupImpl).toHaveBeenCalledTimes(1);
  });

  it("pins localhost subdomains without consulting system DNS or changing URL host semantics", async () => {
    const lookupImpl = vi.fn().mockRejectedValue(new Error("DNS should not be consulted"));
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl("http://studio.localhost:11434/v1/models");

    expect(response.status).toBe(200);
    expect(lookupImpl).not.toHaveBeenCalled();
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
    const call = transport.calls[0];
    expect(call.url.toString()).toBe("http://studio.localhost:11434/v1/models");
    expect(call.url.host).toBe("studio.localhost:11434");
    await expect(invokePinnedLookup(call, "studio.localhost")).resolves.toEqual([
      { address: "127.0.0.1", family: 4 }
    ]);
  });

  it.each([
    ["loopback hostname", "http://localhost:11434/v1/models", [], 0],
    ["loopback IP", "http://127.42.0.1:11434/v1/models", [], 0],
    ["IPv6 loopback IP", "http://[::1]:11434/v1/models", [], 0],
    ["public IP", "https://93.184.216.34/v1/models", [], 0]
  ] as const)("allows an explicit %s", async (_label, url, addresses, expectedLookups) => {
    const lookupImpl = vi.fn().mockResolvedValue(addresses);
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl(url);

    expect(response.status).toBe(200);
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
    expect(lookupImpl).toHaveBeenCalledTimes(expectedLookups);
  });

  it.each([
    "http://provider.local/v1/models",
    "https://relay.example/v1/models?apiKey=sk-query-sensitive",
    "https://user:password@relay.example/v1/models"
  ])("rejects unsafe transport URL %s before DNS or request", async url => {
    const lookupImpl = vi.fn();
    const transport = requestHarness();
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    await expect(fetchImpl(url)).rejects.toThrow();
    expect(lookupImpl).not.toHaveBeenCalled();
    expect(transport.requestImpl).not.toHaveBeenCalled();
  });

  it("does not automatically follow redirects", async () => {
    const lookupImpl = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const transport = requestHarness(() => upstreamResponse("redirect body", 302, {
      location: "https://other.example/v1/models"
    }));
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl("https://relay.example/v1/models");

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://other.example/v1/models");
    expect(transport.requestImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["204", 204, "GET"],
    ["205", 205, "GET"],
    ["304", 304, "GET"],
    ["HEAD", 200, "HEAD"]
  ] as const)("cancels the upstream request for a %s null-body response", async (_label, status, method) => {
    const lookupImpl = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const upstream = upstreamResponse("must not be exposed", status);
    const upstreamDestroy = vi.spyOn(upstream, "destroy");
    const transport = requestHarness(() => upstream);
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });
    const controller = transferableAbortController();

    const response = await fetchImpl("https://relay.example/v1/models", {
      method,
      signal: controller.signal
    });

    expect(response.body).toBeNull();
    expect(upstreamDestroy).toHaveBeenCalledTimes(1);
    expect(transport.requests[0].destroy).toHaveBeenCalledTimes(1);

    controller.abort();
    await new Promise<void>(resolve => queueMicrotask(() => resolve()));

    expect(upstreamDestroy).toHaveBeenCalledTimes(1);
    expect(transport.requests[0].destroy).toHaveBeenCalledTimes(1);
  });

  it("destroys the upstream stream when the standard Response body is canceled", async () => {
    const lookupImpl = vi.fn().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
    const upstream = Object.assign(new Readable({ read() {} }), {
      statusCode: 200,
      statusMessage: "OK",
      headers: { "content-type": "application/json" }
    });
    const destroy = vi.spyOn(upstream, "destroy");
    const transport = requestHarness(() => upstream);
    const fetchImpl = createPinnedProviderFetch({ lookupImpl, requestImpl: transport.requestImpl });

    const response = await fetchImpl("https://relay.example/v1/models");
    await response.body?.cancel("caller stopped reading");

    expect(destroy).toHaveBeenCalled();
  });
});

it('allows signed media downloads without enabling private network, redirects or forwarding credentials',async()=>{
  const transport=requestHarness();
  const lookupImpl=async()=>[{address:'93.184.216.34',family:4}];
  const media=createPinnedProviderFetch({publicMedia:true,requestImpl:transport.requestImpl,lookupImpl});
  const url='https://media.example/result.mp4?expires=46700&sig=temporary';
  await expect(media(url,{headers:{Authorization:'test'}})).rejects.toThrow();
  await expect(media('http://media.example/result.mp4')).rejects.toThrow();
  await expect(media('https://127.0.0.1/')).rejects.toThrow();
  await expect(media('https://localhost/')).rejects.toThrow();
  await expect(media('https://10.0.0.10/')).rejects.toThrow();
  await expect(media('https://media.example:8443/')).rejects.toThrow();
  expect(transport.calls).toHaveLength(0);
  const response=await media(url);
  await response.text();
  expect(transport.calls[0].url.href).toBe(url);
  expect(transport.calls[0].options.headers).toEqual({});
});

describe("Codex connection-only timeout",()=>{
  it("never dispatches before TLS and tries a new validated address after a handshake timeout",async()=>{
    const lookupImpl=vi.fn(async()=>[{address:"93.184.216.34",family:4},{address:"93.184.216.35",family:4}] as LookupAddress[]);
    const h=requestHarness(),fetcher=createPinnedProviderFetch({lookupImpl,requestImpl:h.requestImpl,connectTimeoutMs:150});
    const url="https://relay.example/v1/responses",init={method:"POST",body:"payload"};
    const first=fetcher(url,init);
    const rejected=expect(first).rejects.toMatchObject({code:"STUDIO_CONNECT_TIMEOUT"});
    await vi.waitFor(()=>expect(h.requests).toHaveLength(1),{interval:2});
    const late=new EventEmitter();
    h.requests[0].emit("socket",late);
    await rejected;
    late.emit("secureConnect");
    expect(h.requests[0].end).not.toHaveBeenCalled();
    expect(h.requests[0].destroyed).toBe(true);
    const second=fetcher(url,init);
    await vi.waitFor(()=>expect(h.requests).toHaveLength(2),{interval:2});
    const socket=new EventEmitter();
    h.requests[1].emit("socket",socket);
    expect(h.requests[1].end).not.toHaveBeenCalled();
    socket.emit("secureConnect");
    expect(await (await second).json()).toMatchObject({data:[{id:"pinned-model"}]});
    expect(h.requests[1].end).toHaveBeenCalledOnce();
    expect(lookupImpl).toHaveBeenCalledTimes(2);
    expect(await invokePinnedLookup(h.calls[0],"relay.example")).toEqual([{address:"93.184.216.34",family:4}]);
    expect(await invokePinnedLookup(h.calls[1],"relay.example")).toEqual([{address:"93.184.216.35",family:4}]);
  });
  it("bounds DNS and rejects mixed private DNS answers without dispatching",async()=>{
    const h=requestHarness();
    const lookupImpl=vi.fn().mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValue([{address:'93.184.216.34',family:4},{address:'192.168.1.1',family:4}]);
    const fetcher=createPinnedProviderFetch({lookupImpl,requestImpl:h.requestImpl,connectTimeoutMs:35});
    await expect(fetcher("https://relay.example")).rejects.toMatchObject({code:"STUDIO_DNS_TIMEOUT"});
    await expect(fetcher("https://relay.example")).rejects.toThrow(/disallowed/);
    expect(h.requestImpl).not.toHaveBeenCalled();
  });
});
