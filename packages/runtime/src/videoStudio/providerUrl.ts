import type { ProviderConnection } from "./providerModel";

const PLACEHOLDER = /\{([A-Za-z0-9_-]+)\}/g;
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function parseProviderHttpUrl(value: string): URL {
  const url = new URL(value.trim());
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`Provider URL protocol ${url.protocol} is not supported.`);
  }
  if (url.username || url.password) throw new Error("Provider URL credentials are not allowed.");
  if (url.search) throw new Error("Provider URL query values must use fixedQuery.");
  if (url.hash) throw new Error("Provider URL fragments are not allowed.");
  return url;
}

export function normalizeProviderBaseUrl(value: string): string {
  const url = parseProviderHttpUrl(value);
  url.pathname = url.pathname === "/" ? "" : url.pathname.replace(/\/+$/, "");
  return url.toString().replace(/\/$/, "");
}

export function normalizeApprovedOrigin(value: string): string {
  const url = parseProviderHttpUrl(value);
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("Approved provider origins must not contain a path.");
  }
  return url.origin;
}

function assertSafeOperationPath(value: string): void {
  let decoded = value;
  for (let depth = 0; depth < 5; depth += 1) {
    const next = decodeURIComponent(decoded);
    if (next === decoded) break;
    decoded = next;
    if (depth === 4) throw new Error("Provider operation path encoding is too deep.");
  }
  if (!value.trim() || value.startsWith("//") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) {
    throw new Error("Provider operation path must be relative.");
  }
  if (decoded.split(/[\\/]/).some(segment => segment === ".." || segment === ".")) {
    throw new Error("Provider operation path traversal is not allowed.");
  }
  if (value.includes("?") || value.includes("#")) {
    throw new Error("Provider operation paths must not contain query values or fragments.");
  }
}

function substitutePathVariables(
  path: string,
  variables: Readonly<Record<string, string>>
): string {
  const required = new Set<string>();
  const replaced = path.replace(PLACEHOLDER, (_match, name: string) => {
    required.add(name);
    if (!(name in variables)) throw new Error(`Missing provider path variable: ${name}.`);
    const value = variables[name];
    if (value.split(/[\\/]/).some(segment => segment === "." || segment === "..")) {
      throw new Error(`Provider path variable ${name} contains a traversal segment.`);
    }
    return encodeURIComponent(value);
  });
  for (const key of Object.keys(variables)) {
    if (!required.has(key)) throw new Error(`Unused provider path variable: ${key}.`);
  }
  return replaced;
}

function joinProviderPath(basePath: string, operationPath: string): string {
  const base = basePath.split("/").filter(Boolean);
  const operation = operationPath.split("/").filter(Boolean);
  if (base.at(-1) === "v1" && operation[0] === "v1") operation.shift();
  return `/${[...base, ...operation].join("/")}`;
}

export function buildProviderUrl(
  baseUrl: string,
  operationPath: string,
  variables: Readonly<Record<string, string>> = {}
): string {
  assertSafeOperationPath(operationPath);
  const substituted = substitutePathVariables(operationPath.replace(/^\/+/, ""), variables);
  const url = new URL(normalizeProviderBaseUrl(baseUrl));
  url.pathname = joinProviderPath(url.pathname, substituted);
  return url.toString();
}

function privateIpv4(parts: number[]): boolean {
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export function isPrivateProviderHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized.endsWith(".local")) return true;
  const ipv4 = normalized.match(IPV4);
  if (ipv4) {
    const parts = ipv4.slice(1).map(Number);
    return parts.every(part => part >= 0 && part <= 255) && privateIpv4(parts);
  }
  const mappedHex = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const high = Number.parseInt(mappedHex[1], 16);
    const low = Number.parseInt(mappedHex[2], 16);
    return privateIpv4([high >>> 8, high & 0xff, low >>> 8, low & 0xff]);
  }
  const ipv6 = normalized.replace(/^::ffff:/, "");
  const mapped = ipv6.match(IPV4);
  if (mapped) return privateIpv4(mapped.slice(1).map(Number));
  return ipv6 === "::" || ipv6 === "::1" || ipv6.startsWith("fe8") || ipv6.startsWith("fe9") ||
    ipv6.startsWith("fea") || ipv6.startsWith("feb") || ipv6.startsWith("fc") || ipv6.startsWith("fd");
}

export function assertProviderUrlAllowed(url: URL, connection: ProviderConnection): void {
  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error(`Provider URL protocol ${url.protocol} is not supported.`);
  }
  if (url.username || url.password || url.hash) throw new Error("Provider URL contains forbidden components.");
  const approved = new Set(connection.approvedOrigins.map(normalizeApprovedOrigin));
  if (!approved.has(url.origin)) {
    throw new Error(`Provider URL origin ${url.origin} is not approved.`);
  }
  if (isPrivateProviderHostname(url.hostname) && !connection.allowPrivateNetwork) {
    throw new Error("Provider URL requires private-network permission.");
  }
}
