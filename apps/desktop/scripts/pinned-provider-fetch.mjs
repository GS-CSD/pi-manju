import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";

function ipv4Parts(address) {
  if (isIP(address) !== 4) return undefined;
  return address.split(".").map(Number);
}

function isLoopbackIpv4(parts) {
  return parts[0] === 127;
}

function isPublicIpv4(parts) {
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 192 && b === 88 && c === 99) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if (a === 198 && b === 51 && c === 100) return false;
  if (a === 203 && b === 0 && c === 113) return false;
  return true;
}

function ipv6Parts(address) {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(normalized) !== 6 || normalized.includes("%")) return undefined;
  const halves = normalized.split("::");
  if (halves.length > 2) return undefined;

  const parseHalf = half => {
    if (!half) return [];
    const tokens = half.split(":");
    const values = [];
    for (const [index, token] of tokens.entries()) {
      const ipv4 = ipv4Parts(token);
      if (ipv4) {
        if (index !== tokens.length - 1) return undefined;
        values.push((ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]);
      } else if (/^[0-9a-f]{1,4}$/.test(token)) {
        values.push(Number.parseInt(token, 16));
      } else {
        return undefined;
      }
    }
    return values;
  };

  const left = parseHalf(halves[0]);
  const right = parseHalf(halves[1] ?? "");
  if (!left || !right) return undefined;
  if (halves.length === 1) return left.length === 8 ? left : undefined;
  const omitted = 8 - left.length - right.length;
  return omitted >= 1 ? [...left, ...Array(omitted).fill(0), ...right] : undefined;
}

function mappedIpv4(parts) {
  if (!parts.slice(0, 5).every(part => part === 0) || parts[5] !== 0xffff) return undefined;
  return [parts[6] >> 8, parts[6] & 0xff, parts[7] >> 8, parts[7] & 0xff];
}

const SPECIAL_PURPOSE_IPV6_PREFIXES = [
  ["::", 128],
  ["::1", 128],
  ["::ffff:0:0", 96],
  ["64:ff9b::", 96],
  ["64:ff9b:1::", 48],
  ["100::", 64],
  ["100:0:0:1::", 64],
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3fff::", 20],
  ["5f00::", 16],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8]
].map(([prefix, length]) => [ipv6Parts(prefix), length]);

function isInIpv6Prefix(parts, prefix, length) {
  const fullParts = Math.floor(length / 16);
  for (let index = 0; index < fullParts; index += 1) {
    if (parts[index] !== prefix[index]) return false;
  }
  const remainingBits = length % 16;
  if (remainingBits === 0) return true;
  const mask = (0xffff << (16 - remainingBits)) & 0xffff;
  return (parts[fullParts] & mask) === (prefix[fullParts] & mask);
}

function addressKind(address) {
  const ipv4 = ipv4Parts(address);
  if (ipv4) {
    if (isLoopbackIpv4(ipv4)) return "loopback";
    return isPublicIpv4(ipv4) ? "public" : "blocked";
  }

  const ipv6 = ipv6Parts(address);
  if (!ipv6) return "blocked";
  if (ipv6.slice(0, 7).every(part => part === 0) && ipv6[7] === 1) return "loopback";
  const mapped = mappedIpv4(ipv6);
  if (mapped) return isLoopbackIpv4(mapped) ? "loopback" : "blocked";
  if (SPECIAL_PURPOSE_IPV6_PREFIXES.some(([prefix, length]) =>
    isInIpv6Prefix(ipv6, prefix, length)
  )) return "blocked";
  if ((ipv6[0] & 0xe000) !== 0x2000) return "blocked";
  return "public";
}

function normalizedHostname(hostname) {
  return hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

function isLoopbackHostname(hostname) {
  const normalized = normalizedHostname(hostname);
  return normalized === "localhost" || normalized.endsWith(".localhost");
}

function assertHostnameAllowed(hostname) {
  const normalized = normalizedHostname(hostname);
  if (normalized === "local" || normalized.endsWith(".local")) {
    throw new Error("Provider hostname is not public or explicit loopback.");
  }
  if (!isIP(normalized) && !isLoopbackHostname(normalized) && !normalized.includes(".")) {
    throw new Error("Provider hostname is not public or explicit loopback.");
  }
}

async function resolvePinnedAddress(hostname, lookupImpl, signal, failed) {
  const normalized = normalizedHostname(hostname);
  const literalFamily = isIP(normalized);
  if (literalFamily) {
    const kind = addressKind(normalized);
    if (kind !== "public" && kind !== "loopback") {
      throw new Error("Provider address is not public or explicit loopback.");
    }
    const ipv6 = literalFamily === 6 ? ipv6Parts(normalized) : undefined;
    const mapped = ipv6 ? mappedIpv4(ipv6) : undefined;
    if (mapped) return { address: mapped.join("."), family: 4 };
    return { address: normalized, family: literalFamily };
  }
  if (isLoopbackHostname(normalized)) {
    return { address: "127.0.0.1", family: 4 };
  }

  let onAbort;
  const abortPromise = new Promise((_, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
  let addresses;
  try {
    addresses = await Promise.race([
      lookupImpl(normalized, { all: true, verbatim: true }),
      abortPromise
    ]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new Error("Provider hostname did not resolve to an address.");
  }

  const loopbackHostname = isLoopbackHostname(normalized);
  for (const result of addresses) {
    const family = isIP(result.address);
    const kind = addressKind(result.address);
    const allowed = loopbackHostname ? kind === "loopback" : kind === "public";
    if (!family || !allowed) {
      throw new Error("Provider hostname resolved to a disallowed address.");
    }
  }

  const selected = addresses.find(item => !failed?.has(item.address)) ?? addresses[0];
  return { address: selected.address, family: isIP(selected.address) };
}

function pinnedLookup(expectedHostname, selected) {
  return (hostname, options, callback) => {
    let lookupOptions = options;
    let done = callback;
    if (typeof options === "function") {
      done = options;
      lookupOptions = {};
    }
    if (normalizedHostname(hostname) !== expectedHostname) {
      done(new Error("Transport requested an unexpected hostname."));
      return;
    }
    if (lookupOptions && typeof lookupOptions === "object" && lookupOptions.all) {
      done(null, [{ address: selected.address, family: selected.family }]);
      return;
    }
    done(null, selected.address, selected.family);
  };
}

function responseHeaders(headers) {
  const result = new Headers();
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (Array.isArray(value)) {
      for (const item of value) result.append(name, item);
    } else if (value !== undefined) {
      result.set(name, String(value));
    }
  }
  return result;
}

function responseBody(upstream, request, cleanup) {
  const reader = Readable.toWeb(upstream).getReader();
  return new ReadableStream({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          cleanup();
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        cleanup();
        controller.error(error);
      }
    },
    async cancel(reason) {
      try {
        await reader.cancel(reason);
      } finally {
        if (!upstream.destroyed) upstream.destroy();
        if (!request.destroyed) request.destroy();
        cleanup();
      }
    }
  });
}

function abortError() {
  return new DOMException("The operation was aborted.", "AbortError");
}

function defaultRequestImpl(url, options, onResponse) {
  return (url.protocol === "https:" ? httpsRequest : httpRequest)(url, options, onResponse);
}

export function createPinnedProviderFetch({
  publicMedia = false,
  connectTimeoutMs = 0,
  lookupImpl = dnsLookup,
  requestImpl = defaultRequestImpl
} = {}) {
  // Used by a single Codex turn. Re-resolve and validate the complete DNS
  // answer on every attempt, preferring an address not yet tried on failure.
  const failed = new Map();
  return async function pinnedProviderFetch(input, init = {}) {
    const fetchRequest = new Request(input, init);
    const url = new URL(fetchRequest.url);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new Error("Provider URL protocol is not supported.");
    }
    if (url.username || url.password || (!publicMedia && url.search) || url.hash) {
      throw new Error("Provider URL contains forbidden components.");
    }
    if (publicMedia && (url.protocol !== 'https:' || url.port || fetchRequest.method !== 'GET' ||
      isLoopbackHostname(url.hostname) || [...fetchRequest.headers].length)) throw new Error('Invalid media request.');
    assertHostnameAllowed(url.hostname);
    if (fetchRequest.signal.aborted) throw abortError();

    const timeout = connectTimeoutMs > 0 ? AbortSignal.timeout(connectTimeoutMs) : undefined;
    const connecting = timeout ? AbortSignal.any([timeout, fetchRequest.signal]) : fetchRequest.signal;
    const timeoutError = phase => Object.assign(new Error("Provider connection timed out"), {code:phase});
    let selected;
    try {
      selected = await resolvePinnedAddress(url.hostname, lookupImpl, connecting, failed.get(url.origin));
    } catch (error) {
      if (timeout?.aborted && !fetchRequest.signal.aborted) throw timeoutError("STUDIO_DNS_TIMEOUT");
      throw error;
    }
    if (publicMedia && addressKind(selected.address) !== 'public') throw new Error('Invalid media host.');
    if (fetchRequest.signal.aborted) throw abortError();
    const headers = Object.fromEntries(fetchRequest.headers.entries());
    const body = fetchRequest.body ? Buffer.from(await fetchRequest.arrayBuffer()) : undefined;
    const originalHostname = normalizedHostname(url.hostname);

    return new Promise((resolve, reject) => {
      let upstream;
      let settled = false;
      let request;
      let dispatched = false;
      const cleanup = () => {
        fetchRequest.signal.removeEventListener("abort", onAbort);
        timeout?.removeEventListener("abort", onTimeout);
      };
      const fail = error => {
        if (!settled) {
          settled = true;
          cleanup();
          if (timeout && !dispatched && !fetchRequest.signal.aborted) {
            const addresses = failed.get(url.origin) ?? new Set();
            addresses.add(selected.address);
            failed.set(url.origin, addresses);
            if (["ECONNRESET","EPIPE","ETIMEDOUT"].includes(error?.code)) {
              error = Object.assign(new Error("Connection failed before dispatch"), {code:"STUDIO_CONNECT_FAILED"});
            }
          }
          reject(error);
        }
      };
      const onTimeout = () => {
        if (settled || dispatched) return;
        const error = timeoutError("STUDIO_CONNECT_TIMEOUT");
        fail(error);
        request?.destroy(error);
      };
      const onAbort = () => {
        const error = abortError();
        upstream?.destroy(error);
        request?.destroy(error);
        fail(error);
      };

      try {
        request = requestImpl(url, {
          method: fetchRequest.method,
          headers,
          ...(publicMedia || timeout ? {agent:false} : {}),
          lookup: pinnedLookup(originalHostname, selected),
          ...(url.protocol === "https:" && !isIP(originalHostname)
            ? { servername: originalHostname }
            : {})
        }, incoming => {
          upstream = incoming;
          const status = incoming.statusCode ?? 502;
          const nullBody = fetchRequest.method === "HEAD" || [101, 204, 205, 304].includes(status);
          if (nullBody) {
            if (!incoming.destroyed) incoming.destroy();
            if (!request.destroyed) request.destroy();
            cleanup();
          }
          const result = new Response(
            nullBody ? null : responseBody(incoming, request, cleanup),
            {
              status,
              statusText: incoming.statusMessage ?? "",
              headers: responseHeaders(incoming.headers)
            }
          );
          Object.defineProperty(result, "url", { value: url.toString() });
          settled = true;
          resolve(result);
        });
        request.once("error", fail);
        fetchRequest.signal.addEventListener("abort", onAbort, { once: true });
        if (fetchRequest.signal.aborted) return onAbort();
        if (!timeout) { request.end(body); return; }
        // No body is queued before TCP/TLS succeeds. A later reset is
        // ambiguous and must not be labelled a pre-dispatch failure.
        const dispatch = () => {
          if (settled || dispatched || request.destroyed) return;
          timeout.removeEventListener("abort", onTimeout);
          dispatched = true;
          failed.delete(url.origin);
          request.end(body);
        };
        timeout.addEventListener("abort", onTimeout, {once:true});
        if (timeout.aborted) return onTimeout();
        request.once("socket", socket => {
          if (url.protocol === "https:") socket.once("secureConnect",dispatch);
          else if (socket.connecting) socket.once("connect",dispatch);
          else dispatch();
        });
      } catch (error) {
        fail(error);
      }
    });
  };
}
