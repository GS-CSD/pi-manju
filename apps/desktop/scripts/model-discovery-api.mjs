import { isIP } from "node:net";
import { createPinnedProviderFetch } from "./pinned-provider-fetch.mjs";

const MODEL_DISCOVERY_ERROR_MESSAGE =
  "Unable to discover models. Check the provider URL and API key, then try again.";
const DISCOVERY_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_REQUEST_BYTES = 64 * 1024;
const MAX_MODELS = 10_000;

function ipv4Parts(hostname) {
  if (isIP(hostname) !== 4) return undefined;
  const parts = hostname.split(".").map(Number);
  return parts.length === 4 && parts.every(part => Number.isInteger(part) && part >= 0 && part <= 255)
    ? parts
    : undefined;
}

function isLoopbackIpv4(parts) {
  return parts[0] === 127;
}

function isPublicIpv4(parts) {
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && (b === 0 || b === 168)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  return a < 224;
}

function ipv6Parts(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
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
        continue;
      }
      if (!/^[0-9a-f]{1,4}$/.test(token)) return undefined;
      values.push(Number.parseInt(token, 16));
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
  if (!parts.slice(0, 5).every(part => part === 0) || parts[5] !== 0xffff) {
    return undefined;
  }
  return [parts[6] >> 8, parts[6] & 0xff, parts[7] >> 8, parts[7] & 0xff];
}

function isAllowedHostname(hostname) {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost")) return true;
  if (normalized === "local" || normalized.endsWith(".local")) return false;

  const ipv4 = ipv4Parts(normalized);
  if (ipv4) return isLoopbackIpv4(ipv4) || isPublicIpv4(ipv4);

  const ipv6 = ipv6Parts(normalized);
  if (ipv6) {
    if (ipv6.slice(0, 7).every(part => part === 0) && ipv6[7] === 1) return true;
    const mapped = mappedIpv4(ipv6);
    if (mapped) return isLoopbackIpv4(mapped) || isPublicIpv4(mapped);
    if ((ipv6[0] & 0xfe00) === 0xfc00 || (ipv6[0] & 0xffc0) === 0xfe80) return false;
    return (ipv6[0] & 0xe000) === 0x2000 && !(ipv6[0] === 0x2001 && ipv6[1] === 0x0db8);
  }

  return normalized.includes(".");
}

function parseBaseUrl(input) {
  if (!input || typeof input.baseUrl !== "string") throw new Error("invalid input");
  const value = input.baseUrl.trim();
  if (!value || value.includes("?") || value.includes("#")) throw new Error("invalid URL");

  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("invalid protocol");
  if (url.username || url.password || url.search || url.hash) throw new Error("invalid URL parts");
  if (!isAllowedHostname(url.hostname)) throw new Error("disallowed host");

  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url;
}

function appendCandidate(baseUrl, suffix) {
  const candidate = new URL(baseUrl.toString());
  const prefix = candidate.pathname === "/" ? "" : candidate.pathname;
  candidate.pathname = `${prefix}/${suffix}`;
  return candidate.toString();
}

function discoveryCandidates(baseUrl) {
  const pathname = baseUrl.pathname;
  if (pathname.endsWith("/models")) return [baseUrl.toString()];
  if (pathname.endsWith("/v1")) return [appendCandidate(baseUrl, "models")];
  return [appendCandidate(baseUrl, "models"), appendCandidate(baseUrl, "v1/models")];
}

async function readBoundedJson(response) {
  const mediaType = (response.headers.get("content-type") ?? "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (mediaType !== "application/json" && !mediaType.endsWith("+json")) {
    throw new Error("non-JSON response");
  }

  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new Error("response too large");
  }
  if (!response.body) throw new Error("empty response");

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("response too large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

async function cancelResponseBody(response) {
  if (!response.body) return;
  try {
    await response.body.cancel();
  } catch {
    // Cancellation is cleanup; discovery still returns the fixed safe failure.
  }
}

function normalizeModels(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || !Array.isArray(payload.data)) {
    throw new Error("invalid response shape");
  }
  if (payload.data.length > MAX_MODELS) throw new Error("too many models");

  const models = [];
  const seen = new Set();
  for (const entry of payload.data) {
    if (!entry || typeof entry !== "object" || typeof entry.id !== "string") continue;
    const id = entry.id.trim();
    if (!id || seen.has(id)) continue;
    if (entry.name !== undefined && typeof entry.name !== "string") continue;
    const name = entry.name?.trim() || id;
    seen.add(id);
    models.push({ id, name });
  }
  return models;
}

export async function discoverPreviewModels(input, dependencies = {}) {
  try {
    const baseUrl = parseBaseUrl(input);
    const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
    const fetchImpl = dependencies.fetchImpl ?? createPinnedProviderFetch(dependencies.pinnedFetchDependencies);
    const setTimeoutImpl = dependencies.setTimeoutImpl ?? setTimeout;
    const clearTimeoutImpl = dependencies.clearTimeoutImpl ?? clearTimeout;
    const headers = {
      Accept: "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {})
    };

    for (const candidate of discoveryCandidates(baseUrl)) {
      const controller = new AbortController();
      const timeout = setTimeoutImpl(() => controller.abort(), DISCOVERY_TIMEOUT_MS);
      try {
        const response = await fetchImpl(candidate, {
          method: "GET",
          headers,
          redirect: "error",
          signal: controller.signal
        });
        if (response.status === 404 || response.status === 405) {
          await cancelResponseBody(response);
          continue;
        }
        if (!response.ok || response.redirected) {
          await cancelResponseBody(response);
          throw new Error("provider request failed");
        }
        try {
          return normalizeModels(await readBoundedJson(response));
        } catch (error) {
          await cancelResponseBody(response);
          throw error;
        }
      } finally {
        clearTimeoutImpl(timeout);
      }
    }
    throw new Error("model endpoint unavailable");
  } catch {
    throw new Error(MODEL_DISCOVERY_ERROR_MESSAGE);
  }
}

async function readRequestJson(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += bytes.byteLength;
    if (total > MAX_REQUEST_BYTES) throw new Error("request too large");
    chunks.push(bytes);
  }
  const body = Buffer.concat(chunks, total).toString("utf8");
  const payload = body ? JSON.parse(body) : {};
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid request");
  if (typeof payload.baseUrl !== "string" || !payload.baseUrl.trim()) throw new Error("invalid request");
  if (payload.apiKey !== undefined && typeof payload.apiKey !== "string") throw new Error("invalid request");
  return {
    baseUrl: payload.baseUrl,
    ...(payload.apiKey === undefined ? {} : { apiKey: payload.apiKey })
  };
}

function sendJson(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

function safeFailure(response, status) {
  sendJson(response, status, {
    error: "model_discovery_failed",
    message: MODEL_DISCOVERY_ERROR_MESSAGE
  });
}

function requestHeader(request, name) {
  const value = request.headers?.[name];
  return typeof value === "string" ? value : undefined;
}

function isJsonRequest(request) {
  const contentType = requestHeader(request, "content-type");
  return contentType?.split(";", 1)[0].trim().toLowerCase() === "application/json";
}

function isAuthorizedRequest(request, expectedHost) {
  if (!expectedHost || requestHeader(request, "host") !== expectedHost) return false;
  if (requestHeader(request, "sec-fetch-site")?.toLowerCase() === "cross-site") return false;

  const origin = requestHeader(request, "origin");
  return origin === undefined || origin === `http://${expectedHost}`;
}

export async function handleModelDiscoveryRequest(request, response, dependencies = {}) {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "method_not_allowed", message: "Method not allowed." });
    return;
  }

  if (!isAuthorizedRequest(request, dependencies.expectedHost)) {
    safeFailure(response, 403);
    return;
  }

  if (!isJsonRequest(request)) {
    safeFailure(response, 415);
    return;
  }

  let input;
  try {
    input = await readRequestJson(request);
  } catch {
    safeFailure(response, 400);
    return;
  }

  try {
    const discoverModels = dependencies.discoverModels ?? discoverPreviewModels;
    const models = await discoverModels(input);
    sendJson(response, 200, { models });
  } catch {
    safeFailure(response, 502);
  }
}
