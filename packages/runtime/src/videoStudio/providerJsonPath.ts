const PROPERTY_SEGMENT = /^[A-Za-z0-9_-]+$/;
const MAX_SEGMENTS = 20;
const MAX_VALUES = 10_000;

function parseSegments(path: string): string[] {
  const segments = path.split(".");
  if (!path || segments.length > MAX_SEGMENTS) {
    throw new Error("Provider JSON path is empty or too deep.");
  }
  for (const segment of segments) {
    if (segment !== "*" && !PROPERTY_SEGMENT.test(segment)) {
      throw new Error(`Unsupported provider JSON path segment: ${segment}.`);
    }
    if (["__proto__", "prototype", "constructor"].includes(segment)) {
      throw new Error(`Unsupported provider JSON path segment: ${segment}.`);
    }
  }
  return segments;
}

function appendBounded(target: unknown[], values: unknown[]): void {
  if (target.length + values.length > MAX_VALUES) {
    throw new Error(`Provider JSON path produced more than ${MAX_VALUES} values.`);
  }
  target.push(...values);
}

export function getJsonPathValues(value: unknown, path: string): unknown[] {
  let current: unknown[] = [value];
  for (const segment of parseSegments(path)) {
    const next: unknown[] = [];
    for (const item of current) {
      if (segment === "*") {
        if (Array.isArray(item)) appendBounded(next, item);
        continue;
      }
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      if (Object.prototype.hasOwnProperty.call(item, segment)) {
        appendBounded(next, [(item as Record<string, unknown>)[segment]]);
      }
    }
    current = next;
  }
  const flattened: unknown[] = [];
  for (const item of current) appendBounded(flattened, Array.isArray(item) ? item : [item]);
  return flattened;
}

export function getFirstJsonPathValue(value: unknown, path: string): unknown {
  return getJsonPathValues(value, path)[0];
}
