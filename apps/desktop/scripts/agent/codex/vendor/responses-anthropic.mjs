// packages/responses-anthropic-bridge/src/anthropic-images.ts
import { Buffer } from "node:buffer";
var MANY_IMAGE_THRESHOLD = 20;
var MANY_IMAGE_MAX_DIMENSION = 2e3;
var ABSOLUTE_MAX_DIMENSION = 8e3;
var MAX_IMAGES_PER_REQUEST = 100;
var MAX_IMAGE_BASE64_LENGTH = 5 * 1024 * 1024;
var TOTAL_IMAGE_BASE64_BUDGET = 20 * 1024 * 1024;
var MAX_INPUT_BASE64_LENGTH = 20 * 1024 * 1024;
var IMAGE_NORMALIZE_CONCURRENCY = 1;
var codecNormalizeTails = /* @__PURE__ */ new WeakMap();
var ALLOWED_IMAGE_MEDIA_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp"
]);
var OMITTED_TEXT = "[image omitted: Anthropic request exceeded its image-count or dimension limits; older screenshots were dropped]";
var OVERSIZED_TEXT = "[image omitted: exceeds Anthropic's 8000px per-side limit]";
var PER_IMAGE_TOO_LARGE_TEXT = "[image omitted: exceeds Anthropic's 5MB per-image limit]";
var BYTE_BUDGET_TEXT = "[image omitted: total image payload exceeded the provider request budget; older screenshots were dropped]";
var UNDECODABLE_TEXT = "[image omitted: undecodable or corrupt image data]";
var BOMB_TEXT = "[image omitted: image too large to process safely]";
var TIER_SPECS = [
  { maxEdge: 2e3, qualities: [80, 60, 40, 30], hardCap: 2 * 1024 * 1024 },
  { maxEdge: 1024, qualities: [70, 50], hardCap: 512 * 1024 },
  { maxEdge: 700, qualities: [60, 40], hardCap: 192 * 1024 },
  { maxEdge: 500, qualities: [40], hardCap: 100 * 1024 },
  { maxEdge: 400, qualities: [30], hardCap: 100 * 1024 },
  { maxEdge: 320, qualities: [25], hardCap: Number.POSITIVE_INFINITY }
];
var TERMINAL_TIER = TIER_SPECS.length - 1;
function objectValue(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function u16be(bytes, offset) {
  return bytes[offset] << 8 | bytes[offset + 1];
}
function u32be(bytes, offset) {
  return (bytes[offset] << 24 | bytes[offset + 1] << 16 | bytes[offset + 2] << 8 | bytes[offset + 3]) >>> 0;
}
function u16le(bytes, offset) {
  return bytes[offset] | bytes[offset + 1] << 8;
}
function u24le(bytes, offset) {
  return bytes[offset] | bytes[offset + 1] << 8 | bytes[offset + 2] << 16;
}
function pngDimensions(bytes) {
  if (bytes.length < 24 || bytes[0] !== 137 || bytes[1] !== 80 || bytes[2] !== 78 || bytes[3] !== 71) return null;
  return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
}
function jpegDimensions(bytes) {
  if (bytes.length < 4 || bytes[0] !== 255 || bytes[1] !== 216) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 255) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 255) {
      offset += 1;
      continue;
    }
    if (marker === 1 || marker >= 208 && marker <= 215) {
      offset += 2;
      continue;
    }
    if (marker >= 192 && marker <= 207 && marker !== 196 && marker !== 200 && marker !== 204) {
      return {
        height: u16be(bytes, offset + 5),
        width: u16be(bytes, offset + 7)
      };
    }
    if (marker === 217 || marker === 218) return null;
    const length = u16be(bytes, offset + 2);
    if (length < 2) return null;
    offset += 2 + length;
  }
  return null;
}
function gifDimensions(bytes) {
  if (bytes.length < 10 || bytes[0] !== 71 || bytes[1] !== 73 || bytes[2] !== 70) return null;
  return { width: u16le(bytes, 6), height: u16le(bytes, 8) };
}
function webpDimensions(bytes) {
  if (bytes.length < 30 || bytes[0] !== 82 || bytes[1] !== 73 || bytes[2] !== 70 || bytes[3] !== 70 || bytes[8] !== 87 || bytes[9] !== 69 || bytes[10] !== 66 || bytes[11] !== 80) return null;
  const fourcc = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (fourcc === "VP8X") {
    return { width: u24le(bytes, 24) + 1, height: u24le(bytes, 27) + 1 };
  }
  if (fourcc === "VP8 ") {
    if (bytes[23] !== 157 || bytes[24] !== 1 || bytes[25] !== 42) return null;
    return { width: u16le(bytes, 26) & 16383, height: u16le(bytes, 28) & 16383 };
  }
  if (fourcc === "VP8L") {
    if (bytes[20] !== 47) return null;
    const raw = bytes[21] | bytes[22] << 8 | bytes[23] << 16 | bytes[24] << 24;
    return {
      width: (raw & 16383) + 1,
      height: (raw >> 14 & 16383) + 1
    };
  }
  return null;
}
function sniffImageDimensions(base64) {
  const slice = base64.slice(0, 65536);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(slice)) return null;
  let bytes;
  try {
    bytes = Uint8Array.from(Buffer.from(slice, "base64"));
  } catch {
    return null;
  }
  return pngDimensions(bytes) ?? jpegDimensions(bytes) ?? gifDimensions(bytes) ?? webpDimensions(bytes) ?? null;
}
function collectImageRefs(messages) {
  const refs = [];
  const scan = (content) => {
    for (let index = 0; index < content.length; index += 1) {
      const block = objectValue(content[index]);
      if (!block) continue;
      if (block.type === "image") {
        const source = objectValue(block.source);
        refs.push({
          container: content,
          index,
          base64: source?.type === "base64" && typeof source.data === "string" ? source.data : null,
          mediaType: typeof source?.media_type === "string" ? source.media_type.toLowerCase() : ""
        });
      } else if (block.type === "tool_result" && Array.isArray(block.content)) {
        scan(block.content);
      }
    }
  };
  for (const message of messages) {
    const content = objectValue(message)?.content;
    if (Array.isArray(content)) scan(content);
  }
  return refs;
}
function textify(ref, text2) {
  ref.container[ref.index] = { type: "text", text: text2 };
}
function replaceImage(ref, data, mediaType) {
  ref.container[ref.index] = {
    type: "image",
    source: { type: "base64", media_type: mediaType, data }
  };
  ref.base64 = data;
  ref.mediaType = mediaType;
}
function initialTier(newestFirstIndex, bias) {
  const base = newestFirstIndex < 6 ? 0 : newestFirstIndex < 20 ? 1 : 2;
  return Math.min(base + Math.max(0, bias), TERMINAL_TIER);
}
async function runCodecNormalization(codec, operation) {
  const previous = codecNormalizeTails.get(codec) ?? Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  codecNormalizeTails.set(codec, tail);
  await previous;
  try {
    return await operation();
  } finally {
    release();
    if (codecNormalizeTails.get(codec) === tail) codecNormalizeTails.delete(codec);
  }
}
async function normalizeAtTier(data, mediaType, startTier, codec) {
  if (!codec) {
    return ALLOWED_IMAGE_MEDIA_TYPES.has(mediaType) ? { data, mediaType, tier: startTier } : null;
  }
  for (let tier = startTier; tier <= TERMINAL_TIER; tier += 1) {
    const spec = TIER_SPECS[tier];
    const normalized = await runCodecNormalization(codec, () => codec.normalize({
      data,
      mediaType,
      maxEdge: spec.maxEdge,
      qualities: spec.qualities,
      hardCap: spec.hardCap
    }));
    if (normalized && (normalized.data.length <= spec.hardCap || tier === TERMINAL_TIER)) {
      return { ...normalized, tier };
    }
  }
  return null;
}
async function normalizeAnthropicImages(messages, options = {}) {
  const refs = collectImageRefs(messages);
  if (refs.length === 0) return;
  const entries = new Array(refs.length).fill(null);
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(IMAGE_NORMALIZE_CONCURRENCY, refs.length) },
    async () => {
      for (; ; ) {
        const index = cursor++;
        if (index >= refs.length) return;
        const ref = refs[index];
        if (!ref.base64) continue;
        if (ref.base64.length > MAX_INPUT_BASE64_LENGTH) {
          textify(ref, BOMB_TEXT);
          continue;
        }
        const originalData = ref.base64;
        const originalMediaType = ref.mediaType;
        const normalized = await normalizeAtTier(
          originalData,
          originalMediaType,
          initialTier(refs.length - 1 - index, options.tierBias ?? 0),
          options.codec
        );
        if (!normalized) {
          textify(ref, UNDECODABLE_TEXT);
          continue;
        }
        replaceImage(ref, normalized.data, normalized.mediaType);
        entries[index] = {
          ref,
          originalData,
          originalMediaType,
          tier: normalized.tier,
          size: normalized.data.length,
          live: true
        };
      }
    }
  );
  await Promise.all(workers);
  let total = entries.reduce((sum, entry) => sum + (entry?.live ? entry.size : 0), 0);
  while (total > TOTAL_IMAGE_BASE64_BUDGET) {
    const candidate = entries.find((entry) => entry?.live && entry.tier < TERMINAL_TIER);
    if (!candidate) break;
    const normalized = await normalizeAtTier(
      candidate.originalData,
      candidate.originalMediaType,
      candidate.tier + 1,
      options.codec
    );
    if (!normalized) {
      textify(candidate.ref, UNDECODABLE_TEXT);
      candidate.live = false;
      total -= candidate.size;
      continue;
    }
    total += normalized.data.length - candidate.size;
    candidate.size = normalized.data.length;
    candidate.tier = normalized.tier;
    replaceImage(candidate.ref, normalized.data, normalized.mediaType);
  }
  if (total > TOTAL_IMAGE_BASE64_BUDGET) {
    for (const entry of entries) {
      if (!entry?.live || total <= TOTAL_IMAGE_BASE64_BUDGET) continue;
      textify(entry.ref, BYTE_BUDGET_TEXT);
      entry.live = false;
      total -= entry.size;
    }
  }
  enforceAnthropicImageLimits(messages);
}
function enforceAnthropicImageLimits(messages) {
  const refs = collectImageRefs(messages);
  if (refs.length === 0) return;
  const dimensions = refs.map((ref) => ref.base64 ? sniffImageDimensions(ref.base64) : null);
  const live = new Set(refs.keys());
  for (let index = 0; index < refs.length; index += 1) {
    const dims = dimensions[index];
    if (dims && (dims.width > ABSOLUTE_MAX_DIMENSION || dims.height > ABSOLUTE_MAX_DIMENSION)) {
      textify(refs[index], OVERSIZED_TEXT);
      live.delete(index);
      continue;
    }
    const data = refs[index].base64;
    if (data && data.length > MAX_IMAGE_BASE64_LENGTH) {
      textify(refs[index], PER_IMAGE_TOO_LARGE_TEXT);
      live.delete(index);
    }
  }
  const riskyForMany = [...live].some((index) => {
    const dims = dimensions[index];
    return dims === null || dims.width > MANY_IMAGE_MAX_DIMENSION || dims.height > MANY_IMAGE_MAX_DIMENSION;
  });
  if (riskyForMany && live.size > MANY_IMAGE_THRESHOLD) {
    for (const index of [...live]) {
      if (live.size <= MANY_IMAGE_THRESHOLD) break;
      textify(refs[index], OMITTED_TEXT);
      live.delete(index);
    }
  }
  if (live.size > MAX_IMAGES_PER_REQUEST) {
    for (const index of [...live]) {
      if (live.size <= MAX_IMAGES_PER_REQUEST) break;
      textify(refs[index], OMITTED_TEXT);
      live.delete(index);
    }
  }
  let total = [...live].reduce(
    (sum, index) => sum + (refs[index].base64?.length ?? 0),
    0
  );
  for (const index of [...live]) {
    if (total <= TOTAL_IMAGE_BASE64_BUDGET) break;
    const data = refs[index].base64;
    if (!data) continue;
    textify(refs[index], BYTE_BUDGET_TEXT);
    total -= data.length;
  }
}
function requestHasInlineImage(messages) {
  return collectImageRefs(messages).some((ref) => ref.base64 !== null);
}

// packages/responses-anthropic-bridge/src/responses-sse-translator.ts
import { createHash as createHash2 } from "node:crypto";

// packages/responses-anthropic-bridge/src/translate-request.ts
import { Buffer as Buffer2 } from "node:buffer";
import { createHash } from "node:crypto";

// packages/responses-anthropic-bridge/src/types.ts
var UnsupportedResponsesFeatureError = class extends Error {
  feature;
  constructor(feature) {
    super(`Responses feature is not supported by the Anthropic bridge: ${feature}`);
    this.name = "UnsupportedResponsesFeatureError";
    this.feature = feature;
  }
};
var InvalidResponsesRequestError = class extends Error {
  constructor(message) {
    super(message);
    this.name = "InvalidResponsesRequestError";
  }
};

// packages/responses-anthropic-bridge/src/translate-request.ts
var THINKING_PREFIX = "cindy-anthropic-thinking-v1:";
var DEFAULT_MAX_TOKENS = 8192;
var MIN_THINKING_BUDGET = 1024;
var OUTPUT_HEADROOM = 4096;
var MAX_CACHE_BREAKPOINTS = 4;
var CONTINUE_TEXT = "(continue)";
var TOOL_NAME_MAX_LENGTH = 64;
var CLAUDE_CODE_SYSTEM_INSTRUCTION = "You are a Claude agent, built on Anthropic's Claude Agent SDK.";
var CLAUDE_OAUTH_TOOL_PREFIX = "custom_";
var ANTHROPIC_BUILTIN_TOOLS = /* @__PURE__ */ new Set([
  "web_search",
  "code_execution",
  "text_editor",
  "computer"
]);
var ANTHROPIC_IMAGE_MEDIA_TYPES = /* @__PURE__ */ new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp"
]);
var ANTHROPIC_BASE64_DOCUMENT_MEDIA_TYPES = /* @__PURE__ */ new Set([
  "application/pdf"
]);
var ANTHROPIC_TEXT_DOCUMENT_MEDIA_TYPES = /* @__PURE__ */ new Set([
  "text/plain"
]);
function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stringValue(value) {
  return typeof value === "string" ? value : void 0;
}
function numberValue(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : void 0;
}
function anthropicSamplingValue(field, value) {
  const sampling = numberValue(value);
  if (sampling === void 0) return void 0;
  if (sampling < 0 || sampling > 1) {
    throw new InvalidResponsesRequestError(
      `Responses ${field} must be between 0 and 1 for the Anthropic bridge`
    );
  }
  return sampling;
}
function textPart(text2) {
  return { type: "text", text: text2 };
}
function isMeaningfulText(value) {
  return value.trim().length > 0;
}
function instructionsText(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value.map((part, index) => {
    if (!isObject(part) || typeof part.type !== "string") {
      throw new UnsupportedResponsesFeatureError(`instructions[${index}]`);
    }
    if ((part.type === "input_text" || part.type === "output_text" || part.type === "text") && typeof part.text === "string") {
      return part.text;
    }
    if (part.type === "refusal" && typeof part.refusal === "string") {
      return part.refusal;
    }
    throw new UnsupportedResponsesFeatureError(`instructions[${index}].${part.type}`);
  }).join("");
}
function agentMessageText(item, itemIndex) {
  const normalizedAuthor = typeof item.author === "string" ? item.author.replace(/\s*[\r\n]+\s*/g, " ").trim() : "";
  const author = normalizedAuthor || "agent";
  let body = "";
  let omittedEncryptedContent = false;
  if (typeof item.content === "string") {
    body = item.content;
  } else if (Array.isArray(item.content)) {
    const parts = [];
    for (const part of item.content) {
      if (!isObject(part) || typeof part.type !== "string") {
        throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
      }
      if (part.type === "encrypted_content") {
        omittedEncryptedContent = true;
        continue;
      }
      if (part.type === "input_text" || part.type === "output_text" || part.type === "text") {
        if (typeof part.text !== "string") {
          throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content.${part.type}`);
        }
        parts.push(part.text);
        continue;
      }
      throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content.${part.type}`);
    }
    body = parts.join("\n");
  } else {
    throw new UnsupportedResponsesFeatureError(`input[${itemIndex}].content`);
  }
  return body.trim() ? `[collab ${author}]
${body}` : omittedEncryptedContent ? `[collab message from ${author}; encrypted payload omitted]` : `[collab message from ${author}; empty content]`;
}
function isStrictBase64Chars(value) {
  const pad = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const end = value.length - pad;
  for (let index = 0; index < end; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 65 && code <= 90 || code >= 97 && code <= 122 || code >= 48 && code <= 57 || code === 43 || code === 47) continue;
    return false;
  }
  return true;
}
function parseDataUrl(value) {
  if (value.length < 13 || value.slice(0, 5).toLowerCase() !== "data:") return null;
  const comma = value.indexOf(",");
  if (comma < 12) return null;
  const header = value.slice(5, comma);
  if (header.length < 8 || header.slice(-7).toLowerCase() !== ";base64") return null;
  const beforeBase64 = header.slice(0, -7);
  const firstSemi = beforeBase64.indexOf(";");
  const mediaType = (firstSemi >= 0 ? beforeBase64.slice(0, firstSemi) : beforeBase64).toLowerCase();
  if (!mediaType) return null;
  const data = value.slice(comma + 1).replace(/\s/g, "");
  if (data.length === 0 || data.length % 4 === 1 || !isStrictBase64Chars(data)) return null;
  return { mediaType, data };
}
function validatedHttpUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}
function imageUrlFromPart(part) {
  if (typeof part.image_url === "string") return part.image_url;
  if (isObject(part.image_url)) return stringValue(part.image_url.url);
  return void 0;
}
function imageBlockFromPart(part) {
  const imageUrl = imageUrlFromPart(part);
  if (imageUrl?.trim()) {
    const data = parseDataUrl(imageUrl);
    if (data && !ANTHROPIC_IMAGE_MEDIA_TYPES.has(data.mediaType)) {
      throw new UnsupportedResponsesFeatureError(`input_image media type '${data.mediaType}'`);
    }
    const remoteUrl = data ? null : validatedHttpUrl(imageUrl);
    if (!data && !remoteUrl) {
      throw new UnsupportedResponsesFeatureError("input_image.image_url scheme");
    }
    return {
      type: "image",
      source: data ? { type: "base64", media_type: data.mediaType, data: data.data } : { type: "url", url: remoteUrl }
    };
  }
  const fileId = stringValue(part.file_id);
  if (fileId) {
    throw new UnsupportedResponsesFeatureError("input_image.file_id");
  }
  throw new UnsupportedResponsesFeatureError("input_image.image_url");
}
function documentBlockFromPart(part) {
  const filename = stringValue(part.filename)?.trim();
  const fileUrl = stringValue(part.file_url);
  const fileData = stringValue(part.file_data);
  const remoteUrl = fileUrl ? validatedHttpUrl(fileUrl) : null;
  const data = fileData ? parseDataUrl(fileData) : null;
  if (fileUrl && !remoteUrl) {
    throw new UnsupportedResponsesFeatureError("input_file.file_url scheme");
  }
  if (fileData && !data) {
    throw new UnsupportedResponsesFeatureError("input_file.file_data");
  }
  if (!remoteUrl && !data) {
    if (stringValue(part.file_id)) {
      throw new UnsupportedResponsesFeatureError("input_file.file_id");
    }
    throw new UnsupportedResponsesFeatureError("input_file.file_url/file_data");
  }
  if (data && ANTHROPIC_TEXT_DOCUMENT_MEDIA_TYPES.has(data.mediaType)) {
    return {
      type: "document",
      source: {
        type: "text",
        media_type: "text/plain",
        data: Buffer2.from(data.data, "base64").toString("utf8")
      },
      ...filename ? { title: filename } : {}
    };
  }
  if (data && !ANTHROPIC_BASE64_DOCUMENT_MEDIA_TYPES.has(data.mediaType)) {
    throw new UnsupportedResponsesFeatureError(
      `input_file media type '${data.mediaType}'`
    );
  }
  return {
    type: "document",
    source: remoteUrl ? { type: "url", url: remoteUrl } : { type: "base64", media_type: data.mediaType, data: data.data },
    ...filename ? { title: filename } : {}
  };
}
function mediaBlockFromToolPart(part) {
  const type = stringValue(part.type);
  if (type === "input_image" || type === "output_image" || type === "image_url") {
    return imageBlockFromPart(part);
  }
  if (type === "image") {
    if (stringValue(part.data)) {
      return {
        type: "image",
        source: {
          type: "base64",
          media_type: stringValue(part.mimeType) ?? stringValue(part.media_type) ?? "image/png",
          data: part.data
        }
      };
    }
    const source = isObject(part.source) ? part.source : null;
    if (source?.type === "base64" && stringValue(source.data)) {
      return {
        type: "image",
        source: {
          type: "base64",
          media_type: stringValue(source.media_type) ?? "image/png",
          data: source.data
        }
      };
    }
    const sourceUrl = stringValue(source?.url);
    if (source?.type === "url" && sourceUrl) {
      const url = validatedHttpUrl(sourceUrl);
      if (!url) return null;
      return {
        type: "image",
        source: { type: "url", url }
      };
    }
  }
  if (type === "document" && isObject(part.source)) {
    const source = part.source;
    if (source.type === "base64" && stringValue(source.data) && stringValue(source.media_type)) {
      const mediaType = stringValue(source.media_type).toLowerCase();
      if (mediaType === "text/plain") {
        return {
          type: "document",
          source: {
            type: "text",
            media_type: "text/plain",
            data: Buffer2.from(stringValue(source.data), "base64").toString("utf8")
          },
          ...stringValue(part.title) ? { title: part.title } : {}
        };
      }
      if (!ANTHROPIC_BASE64_DOCUMENT_MEDIA_TYPES.has(mediaType)) return null;
      return {
        type: "document",
        source: {
          type: "base64",
          media_type: mediaType,
          data: source.data
        },
        ...stringValue(part.title) ? { title: part.title } : {}
      };
    }
    const sourceUrl = stringValue(source.url);
    if (source.type === "url" && sourceUrl) {
      const url = validatedHttpUrl(sourceUrl);
      if (!url) return null;
      return {
        type: "document",
        source: { type: "url", url },
        ...stringValue(part.title) ? { title: part.title } : {}
      };
    }
  }
  if (type === "input_file" || type === "file") {
    return documentBlockFromPart(part);
  }
  return null;
}
var MAX_TOOL_OUTPUT_JSON_DEPTH = 8;
var MAX_TOOL_OUTPUT_JSON_CHARS = 2 * 1024 * 1024;
function hasMediaBlocks(value) {
  return Array.isArray(value) && value.some((item) => isObject(item) && (item.type === "image" || item.type === "document"));
}
function toolOutputBlocks(output, depth = 0) {
  if (depth > MAX_TOOL_OUTPUT_JSON_DEPTH) {
    try {
      return JSON.stringify(output) ?? "(empty tool output)";
    } catch {
      return String(output);
    }
  }
  if (typeof output === "string") {
    if (depth < MAX_TOOL_OUTPUT_JSON_DEPTH && output.length <= MAX_TOOL_OUTPUT_JSON_CHARS && /^[\s]*(?:\{|\[)/.test(output)) {
      try {
        const parsed = JSON.parse(output);
        const parsedBlocks = toolOutputBlocks(parsed, depth + 1);
        if (hasMediaBlocks(parsedBlocks)) return parsedBlocks;
      } catch {
      }
    }
    return isMeaningfulText(output) ? output : "(empty tool output)";
  }
  if (!Array.isArray(output)) {
    if (isObject(output)) {
      const directMedia = mediaBlockFromToolPart(output);
      if (directMedia) return [directMedia];
      const nested = Array.isArray(output.content) ? toolOutputBlocks(output.content, depth + 1) : Array.isArray(output.output) ? toolOutputBlocks(output.output, depth + 1) : null;
      if (nested && hasMediaBlocks(nested)) return nested;
    }
    try {
      return JSON.stringify(output) ?? "(empty tool output)";
    } catch {
      return String(output);
    }
  }
  const blocks = [];
  for (const raw of output) {
    if (typeof raw === "string") {
      if (isMeaningfulText(raw)) blocks.push(textPart(raw));
      continue;
    }
    if (!isObject(raw)) {
      blocks.push(textPart(String(raw)));
      continue;
    }
    const media = mediaBlockFromToolPart(raw);
    if (media) {
      blocks.push(media);
      continue;
    }
    const nested = Array.isArray(raw.content) ? toolOutputBlocks(raw.content, depth + 1) : Array.isArray(raw.output) ? toolOutputBlocks(raw.output, depth + 1) : null;
    if (nested && hasMediaBlocks(nested)) {
      if (Array.isArray(nested)) blocks.push(...nested.filter(isObject));
      continue;
    }
    const type = stringValue(raw.type);
    if (type === "input_text" || type === "output_text" || type === "text" || type === "refusal") {
      const text2 = stringValue(raw.text) ?? stringValue(raw.refusal);
      if (text2 && isMeaningfulText(text2)) blocks.push(textPart(text2));
      continue;
    }
    if (type === "input_file" || type === "file") {
      blocks.push(documentBlockFromPart(raw));
      continue;
    }
    blocks.push(textPart(JSON.stringify(raw)));
  }
  return blocks.length > 0 ? blocks : "(empty tool output)";
}
function collectToolSearchTools(value) {
  if (!Array.isArray(value)) return [];
  const output = [];
  for (const item of value) {
    if (isObject(item) && (item.type === "tool_search_output" || item.type === "tool_search_call_output") && Array.isArray(item.tools)) {
      output.push(...item.tools);
    }
  }
  return output;
}
function containsTopLevelItemType(value, expected) {
  return Array.isArray(value) && value.some((item) => isObject(item) && item.type === expected);
}
var SCHEMA_NAME_BAGS = /* @__PURE__ */ new Set(["properties", "patternProperties", "$defs", "definitions"]);
var SCHEMA_LITERAL_VALUE_KEYS = /* @__PURE__ */ new Set(["const", "default", "enum", "examples"]);
function stripEncryptedSchemaMarker(value, inNameBag = false) {
  if (Array.isArray(value)) return value.map((item) => stripEncryptedSchemaMarker(item));
  if (!isObject(value)) return value;
  const output = {};
  for (const [key, child] of Object.entries(value)) {
    if (inNameBag) {
      output[key] = stripEncryptedSchemaMarker(child);
    } else if (key !== "encrypted") {
      output[key] = SCHEMA_LITERAL_VALUE_KEYS.has(key) ? child : stripEncryptedSchemaMarker(child, SCHEMA_NAME_BAGS.has(key));
    }
  }
  return output;
}
function schemaForAnthropic(value) {
  const stripped = stripEncryptedSchemaMarker(value);
  const source = isObject(stripped) ? stripped : {};
  return {
    ...source,
    type: "object",
    properties: isObject(source.properties) ? source.properties : {}
  };
}
function safeToolName(value, fallback) {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}
function shortHash(value) {
  return createHash("sha256").update(value, "utf8").digest("hex").slice(0, 12);
}
function clampToolName(value) {
  const normalized = value.replace(/[^A-Za-z0-9_-]/g, "_") || "tool";
  const changed = normalized !== value;
  const suffix = changed ? `__${shortHash(value)}` : "";
  if (!changed && normalized.length <= TOOL_NAME_MAX_LENGTH) return normalized;
  const hashSuffix = suffix || `__${shortHash(value)}`;
  return `${normalized.slice(0, TOOL_NAME_MAX_LENGTH - hashSuffix.length)}${hashSuffix}`;
}
function wireToolName(responseName, namespace, oauth) {
  const flat = namespace ? `${namespace}__${responseName}` : responseName;
  const prefixed = oauth && !ANTHROPIC_BUILTIN_TOOLS.has(responseName.toLowerCase()) && !flat.toLowerCase().startsWith(CLAUDE_OAUTH_TOOL_PREFIX) ? `${CLAUDE_OAUTH_TOOL_PREFIX}${flat}` : flat;
  return clampToolName(prefixed);
}
function responseToolIdentity(kind, name, namespace) {
  const identityKind = kind === "namespace" ? "function" : kind;
  return `${identityKind}\0${namespace ?? ""}\0${name}`;
}
function sameResponseToolKind(left, right) {
  const normalizedLeft = left === "namespace" ? "function" : left;
  const normalizedRight = right === "namespace" ? "function" : right;
  return normalizedLeft === normalizedRight;
}
function reserveWireToolName(preferred, mapping, existingByWireName) {
  const identity = responseToolIdentity(mapping.kind, mapping.name, mapping.namespace);
  const existing = existingByWireName.get(preferred);
  if (!existing || responseToolIdentity(existing.kind, existing.name, existing.namespace) === identity) {
    return preferred;
  }
  for (let attempt = 0; ; attempt += 1) {
    const suffix = `__${shortHash(attempt === 0 ? identity : `${identity}\0${attempt}`)}`;
    const candidate = `${preferred.slice(0, TOOL_NAME_MAX_LENGTH - suffix.length)}${suffix}`;
    const occupant = existingByWireName.get(candidate);
    if (!occupant || responseToolIdentity(occupant.kind, occupant.name, occupant.namespace) === identity) {
      return candidate;
    }
  }
}
function flattenTools(tools, oauth, strictTools) {
  if (!tools?.length) {
    return { context: { byWireName: /* @__PURE__ */ new Map(), byResponseName: /* @__PURE__ */ new Map() } };
  }
  const converted = [];
  const byWireName = /* @__PURE__ */ new Map();
  const byResponseName = /* @__PURE__ */ new Map();
  const add = (name, description, parameters, kind, namespace, strict) => {
    const responseName = safeToolName(name, "tool");
    const baseMapping = {
      wireName: "",
      name: responseName,
      ...namespace ? { namespace } : {},
      kind
    };
    const wireName = reserveWireToolName(
      wireToolName(responseName, namespace, oauth),
      baseMapping,
      byWireName
    );
    const mapping = { ...baseMapping, wireName };
    if (byWireName.has(wireName)) return;
    byWireName.set(wireName, mapping);
    byResponseName.set(responseToolIdentity(kind, responseName, namespace), mapping);
    const inputSchema = kind === "custom" ? {
      type: "object",
      properties: {
        input: {
          type: "string",
          description: "The free-form input for this custom tool."
        }
      },
      required: ["input"]
    } : schemaForAnthropic(parameters);
    converted.push({
      name: wireName,
      ...description ? { description } : {},
      input_schema: inputSchema,
      ...strictTools && strict !== void 0 ? { strict } : {}
    });
  };
  for (const raw of tools) {
    if (!isObject(raw)) continue;
    const type = stringValue(raw.type);
    if (type === "function" || type === "custom") {
      add(
        stringValue(raw.name) ?? (isObject(raw.function) ? stringValue(raw.function.name) : void 0) ?? "tool",
        stringValue(raw.description) ?? (isObject(raw.function) ? stringValue(raw.function.description) : void 0),
        raw.parameters ?? (isObject(raw.function) ? raw.function.parameters : void 0),
        type === "custom" ? "custom" : "function",
        void 0,
        typeof raw.strict === "boolean" ? raw.strict : isObject(raw.function) && typeof raw.function.strict === "boolean" ? raw.function.strict : void 0
      );
      continue;
    }
    if (type === "namespace") {
      const namespace = safeToolName(stringValue(raw.name) ?? "namespace", "namespace");
      const members = Array.isArray(raw.tools) ? raw.tools : Array.isArray(raw.functions) ? raw.functions : [];
      for (const member of members) {
        if (!isObject(member)) continue;
        const memberType = stringValue(member.type);
        if (memberType !== "function" && memberType !== "custom") continue;
        add(
          stringValue(member.name) ?? (isObject(member.function) ? stringValue(member.function.name) : void 0) ?? "tool",
          stringValue(member.description) ?? (isObject(member.function) ? stringValue(member.function.description) : void 0),
          member.parameters ?? (isObject(member.function) ? member.function.parameters : void 0),
          memberType === "custom" ? "custom" : "namespace",
          namespace,
          typeof member.strict === "boolean" ? member.strict : isObject(member.function) && typeof member.function.strict === "boolean" ? member.function.strict : void 0
        );
      }
      continue;
    }
    if (type === "tool_search" || type === "tool_search_call") {
      add("tool_search", stringValue(raw.description), raw.parameters, "tool_search");
      continue;
    }
  }
  return {
    tools: converted.length > 0 ? converted : void 0,
    context: { byWireName, byResponseName }
  };
}
function decodeBase64Url(value) {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    return Buffer2.from(normalized, "base64").toString("utf8");
  } catch {
    return null;
  }
}
function encodeThinkingBlock(block) {
  const type = stringValue(block.type);
  const valid = type === "thinking" && typeof block.signature === "string" && block.signature.length > 0 || type === "redacted_thinking" && typeof block.data === "string" && block.data.length > 0;
  if (!valid) return null;
  return `${THINKING_PREFIX}${Buffer2.from(JSON.stringify(block), "utf8").toString("base64url")}`;
}
function decodeThinkingBlock(value) {
  if (!value.startsWith(THINKING_PREFIX)) return null;
  const decoded = decodeBase64Url(value.slice(THINKING_PREFIX.length));
  if (!decoded) return null;
  try {
    const block = JSON.parse(decoded);
    return isObject(block) && encodeThinkingBlock(block) !== null ? block : null;
  } catch {
    return null;
  }
}
function responseNameForMapping(context, name, namespace, kind = "function", oauth = false) {
  const normalizedNamespace = namespace?.trim();
  const byIdentity = context.byResponseName.get(
    responseToolIdentity(kind, name, normalizedNamespace)
  );
  const byWireName = context.byWireName.get(
    normalizedNamespace ? `${normalizedNamespace}__${name}` : name
  );
  const exact = byIdentity ?? (byWireName && sameResponseToolKind(byWireName.kind, kind) ? byWireName : void 0);
  return exact ?? {
    wireName: wireToolName(name, normalizedNamespace, oauth),
    name,
    ...normalizedNamespace ? { namespace: normalizedNamespace } : {},
    kind: kind === "function" && normalizedNamespace ? "namespace" : kind
  };
}
function reasoningBlock(item) {
  const encrypted = stringValue(item.encrypted_content);
  return encrypted ? decodeThinkingBlock(encrypted) : null;
}
function inputContentToAnthropic(content, role) {
  if (typeof content === "string") return isMeaningfulText(content) ? [textPart(content)] : [];
  if (!Array.isArray(content)) throw new UnsupportedResponsesFeatureError("message.content");
  const blocks = [];
  for (const raw of content) {
    if (!isObject(raw)) throw new UnsupportedResponsesFeatureError("message.content");
    const type = stringValue(raw.type);
    if (type === "input_text" || type === "output_text" || type === "text") {
      const text2 = stringValue(raw.text);
      if (text2 && isMeaningfulText(text2)) blocks.push(textPart(text2));
      continue;
    }
    if (type === "refusal") {
      const refusal = stringValue(raw.refusal);
      if (refusal && isMeaningfulText(refusal)) blocks.push(textPart(refusal));
      continue;
    }
    if (type === "input_image") {
      const image = imageBlockFromPart(raw);
      blocks.push(image);
      continue;
    }
    if (type === "image_url") {
      blocks.push(imageBlockFromPart(raw));
      continue;
    }
    if (type === "input_file" || type === "file") {
      blocks.push(documentBlockFromPart(raw));
      continue;
    }
    throw new UnsupportedResponsesFeatureError(`message.content.${type ?? "unknown"}`);
  }
  if (role === "assistant" && blocks.some((block) => block.type === "image" || block.type === "document")) {
    throw new UnsupportedResponsesFeatureError("assistant image content");
  }
  return blocks;
}
function appendMessage(messages, role, content) {
  if (content.length === 0) return;
  const last = messages[messages.length - 1];
  if (last?.role === role) last.content.push(...content);
  else messages.push({ role, content });
}
function orphanToolResultBlock(block) {
  const id = typeof block.tool_use_id === "string" ? block.tool_use_id : "unknown";
  return textPart(`[orphan tool_result ${id} omitted from replay]`);
}
function repairToolHistory(messages) {
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i];
    if (message.role === "user") {
      const previous = messages[i - 1];
      const followsToolUse = previous?.role === "assistant" && previous.content.some((block) => block.type === "tool_use");
      if (!followsToolUse) {
        message.content = message.content.map((block) => block.type === "tool_result" ? orphanToolResultBlock(block) : block);
      }
      continue;
    }
    const thinking = message.content.filter((block) => block.type === "thinking" || block.type === "redacted_thinking");
    const nonThinking = message.content.filter((block) => block.type !== "thinking" && block.type !== "redacted_thinking");
    message.content = [...thinking, ...nonThinking];
    const calls = message.content.filter((block) => block.type === "tool_use" && typeof block.id === "string");
    if (calls.length === 0) continue;
    const next = messages[i + 1];
    if (!next || next.role !== "user") {
      messages.splice(i + 1, 0, {
        role: "user",
        content: calls.map((call) => ({
          type: "tool_result",
          tool_use_id: String(call.id),
          content: "[missing tool_result in history]",
          is_error: true
        }))
      });
      i += 1;
      continue;
    }
    const resultBlocks = next.content.filter((block) => block.type === "tool_result");
    const otherBlocks = next.content.filter((block) => block.type !== "tool_result");
    const consumed = /* @__PURE__ */ new Set();
    const ordered = [];
    for (const call of calls) {
      const id = String(call.id);
      const resultIndex = resultBlocks.findIndex((block, index) => !consumed.has(index) && block.tool_use_id === id);
      if (resultIndex >= 0) {
        consumed.add(resultIndex);
        ordered.push(resultBlocks[resultIndex]);
      } else {
        ordered.push({
          type: "tool_result",
          tool_use_id: id,
          content: "[missing tool_result in history]",
          is_error: true
        });
      }
    }
    const orphans = resultBlocks.filter((_, index) => !consumed.has(index)).map(orphanToolResultBlock);
    next.content = [...ordered, ...orphans, ...otherBlocks];
    i += 1;
  }
}
function normalizeMessages(messages) {
  const compacted = [];
  for (const message of messages) appendMessage(compacted, message.role, message.content);
  if (compacted.length === 0) {
    compacted.push({ role: "user", content: [textPart(CONTINUE_TEXT)] });
  } else if (compacted[0].role !== "user") {
    compacted.unshift({ role: "user", content: [textPart(CONTINUE_TEXT)] });
  }
  repairToolHistory(compacted);
  const last = compacted[compacted.length - 1];
  if (last.role === "assistant") compacted.push({ role: "user", content: [textPart(CONTINUE_TEXT)] });
  return compacted;
}
function trailingTurnSupportsThinking(messages) {
  const userIndex = messages.findLastIndex((message) => message.role === "user");
  if (userIndex < 0) return true;
  const results = messages[userIndex].content.filter((block) => block.type === "tool_result");
  if (results.length === 0) return true;
  const assistant = messages[userIndex - 1];
  if (!assistant || assistant.role !== "assistant") return false;
  const signedThinking = assistant.content.some((block) => block.type === "thinking" && typeof block.signature === "string" && block.signature.length > 0 || block.type === "redacted_thinking" && typeof block.data === "string" && block.data.length > 0);
  if (!signedThinking) return false;
  const callIds = new Set(
    assistant.content.filter((block) => block.type === "tool_use" && typeof block.id === "string").map((block) => String(block.id))
  );
  return results.every((block) => typeof block.tool_use_id === "string" && callIds.has(block.tool_use_id));
}
function effortBudget(effort) {
  switch ((effort ?? "").trim().toLowerCase()) {
    case "minimal":
      return 2048;
    case "low":
      return 4096;
    case "medium":
      return 8192;
    case "high":
      return 16384;
    case "xhigh":
    case "max":
    case "ultra":
      return 24576;
    default:
      return null;
  }
}
function normalizedEffort(effort, model) {
  switch ((effort ?? "").trim().toLowerCase()) {
    case "minimal":
    case "low":
      return "low";
    case "medium":
      return "medium";
    case "high":
      return "high";
    case "xhigh":
      return isOpus55(model) ? "xhigh" : "max";
    case "max":
    case "ultra":
      return "max";
    default:
      return null;
  }
}
function supportsAdaptiveThinkingByModel(model) {
  const normalized = model.trim().toLowerCase().replace(/[._]/g, "-");
  return thinkingCannotBeDisabled(model) || ["fable-5", "mythos-5", "mythos-preview", "sonnet-5"].some((needle) => normalized.includes(needle)) || /claude-opus-4-(?:7|8)(?:-|$)/.test(normalized) || /claude-sonnet-5(?:-|$)/.test(normalized);
}
function adaptiveThinkingByDefault(model) {
  const normalized = model.trim().toLowerCase().replace(/[._]/g, "-");
  return thinkingCannotBeDisabled(model) || ["fable-5", "mythos-5", "mythos-preview", "sonnet-5"].some((needle) => normalized.includes(needle));
}
function thinkingCannotBeDisabled(model) {
  const normalized = model.trim().toLowerCase().replace(/[._]/g, "-");
  return normalized.includes("fable-5") || normalized.includes("mythos-5") || isOpus55(model);
}
function isOpus55(model) {
  return /claude-opus-5-5(?:-|$)/.test(model.trim().toLowerCase().replace(/[._]/g, "-"));
}
function mapToolChoice(value, context, oauth) {
  if (typeof value === "string") {
    if (value === "required") return { type: "any" };
    if (value === "none") return { type: "none" };
    return { type: "auto" };
  }
  if (!isObject(value)) return { type: "auto" };
  if (value.type === "function" || value.type === "custom") {
    const nestedFunction = isObject(value.function) ? value.function : void 0;
    const name = stringValue(value.name) ?? stringValue(nestedFunction?.name) ?? "";
    const mapping = responseNameForMapping(
      context,
      name,
      stringValue(value.namespace),
      value.type === "custom" ? "custom" : "function",
      oauth
    );
    return { type: "tool", name: mapping.wireName };
  }
  if (value.type === "tool_search") {
    const mapping = responseNameForMapping(context, "tool_search", void 0, "tool_search", oauth);
    return { type: "tool", name: mapping.wireName };
  }
  if (value.type === "allowed_tools") {
    return { type: value.mode === "required" ? "any" : "auto" };
  }
  return { type: "auto" };
}
function assertSupportedToolChoice(value) {
  if (!isObject(value)) return;
  const type = stringValue(value.type);
  if (type === "function" || type === "custom" || type === "tool_search" || type === "allowed_tools" || type === "auto" || type === "none") {
    return;
  }
  throw new UnsupportedResponsesFeatureError(`tool_choice type '${type ?? "unknown"}'`);
}
function filterToolsForChoice(tools, choice, context, oauth) {
  if (!tools?.length || !isObject(choice) || choice.type !== "allowed_tools" || !Array.isArray(choice.tools)) {
    return tools;
  }
  const allowed = /* @__PURE__ */ new Set();
  for (const raw of choice.tools) {
    if (typeof raw === "string" && raw.trim()) {
      const name2 = raw.trim();
      const mapping = responseNameForMapping(context, name2, void 0, "function", oauth);
      allowed.add(mapping.wireName);
      continue;
    }
    if (!isObject(raw)) continue;
    const name = stringValue(raw.name) ?? (isObject(raw.function) ? stringValue(raw.function.name) : void 0);
    const namespace = stringValue(raw.namespace);
    if (name) {
      const kind = raw.type === "custom" ? "custom" : raw.type === "tool_search" ? "tool_search" : "function";
      const mapping = responseNameForMapping(context, name, namespace, kind, oauth);
      allowed.add(mapping.wireName);
    }
  }
  if (allowed.size === 0) return [];
  return tools.filter((tool) => isObject(tool) && typeof tool.name === "string" && allowed.has(tool.name));
}
function requiresToolCall(value) {
  if (value === "required") return true;
  if (!isObject(value)) return false;
  if (value.type === "allowed_tools") return value.mode === "required";
  if (value.type === "auto" || value.type === "none") return false;
  return true;
}
function forcedToolChoice(value) {
  if (!isObject(value)) return false;
  return value.type === "any" || value.type === "tool" || value.type === "allowed_tools" && value.mode === "required";
}
function stopSequences(value) {
  if (value === void 0 || value === null) return void 0;
  const values = typeof value === "string" ? [value] : value;
  if (!Array.isArray(values) || values.some((entry) => typeof entry !== "string")) {
    throw new InvalidResponsesRequestError("Responses stop must be a string or an array of strings");
  }
  const nonEmpty = values.filter((entry) => entry.length > 0);
  return nonEmpty.length > 0 ? nonEmpty : void 0;
}
function assertSupportedResponseFormat(raw) {
  const formats = [
    ["response_format", raw.response_format],
    ["text.format", isObject(raw.text) ? raw.text.format : void 0]
  ];
  for (const [field, value] of formats) {
    if (value === void 0) continue;
    if (isObject(value) && value.type === "text") continue;
    throw new UnsupportedResponsesFeatureError(field);
  }
}
function applyPromptCaching(body, enabled, automatic = false) {
  if (!enabled) return;
  const cc = { type: "ephemeral" };
  if (automatic) body.cache_control = cc;
  const explicitLimit = automatic ? MAX_CACHE_BREAKPOINTS - 1 : MAX_CACHE_BREAKPOINTS;
  let used = 0;
  const tools = body.tools;
  if (tools?.length) {
    tools[tools.length - 1] = { ...tools[tools.length - 1], cache_control: cc };
    used += 1;
  }
  if (used < explicitLimit && body.system?.length) {
    const last = body.system.length - 1;
    body.system[last] = { ...body.system[last], cache_control: cc };
    used += 1;
  }
  const userIndexes = body.messages.map((message, index) => message.role === "user" ? index : -1).filter((index) => index >= 0);
  const cacheableUserIndexes = automatic ? userIndexes.slice(-2, -1) : userIndexes.slice(-2);
  for (const index of cacheableUserIndexes) {
    if (used >= explicitLimit) break;
    const message = body.messages[index];
    if (!Array.isArray(message.content) || message.content.length === 0) continue;
    const textIndex = [...message.content].map((block, i) => block.type === "text" ? i : -1).filter((i) => i >= 0).pop();
    const target = textIndex ?? message.content.length - 1;
    message.content[target] = { ...message.content[target], cache_control: cc };
    used += 1;
  }
}
function isEmptyAssistantMessageWithSupportedMetadata(item) {
  if (item.role !== "assistant" || item.content !== null) return false;
  if (item.type !== void 0 && item.type !== "message") return false;
  if (["id", "status", "phase"].some((fieldName) => item[fieldName] !== void 0 && typeof item[fieldName] !== "string")) return false;
  return Object.keys(item).every((fieldName) => fieldName === "type" || fieldName === "id" || fieldName === "role" || fieldName === "content" || fieldName === "status" || fieldName === "phase");
}
function translateResponsesRequest(raw, options = {}) {
  if (!isObject(raw) || typeof raw.model !== "string" || raw.model.length === 0) {
    throw new UnsupportedResponsesFeatureError("model");
  }
  assertSupportedResponseFormat(raw);
  const model = options.model ?? raw.model;
  const systemParts = [];
  const instructions = instructionsText(raw.instructions);
  if (isMeaningfulText(instructions)) systemParts.push(instructions);
  const oauth = options.authMode === "oauth";
  if (oauth) systemParts.unshift(CLAUDE_CODE_SYSTEM_INSTRUCTION);
  const messages = [];
  const dynamicTools = collectToolSearchTools(raw.input);
  const needsToolSearch = containsTopLevelItemType(raw.input, "tool_search_call") || isObject(raw.tool_choice) && raw.tool_choice.type === "tool_search";
  const declaredTools = raw.tools?.length || dynamicTools.length || needsToolSearch ? [
    ...raw.tools ?? [],
    ...dynamicTools,
    ...needsToolSearch ? [{ type: "tool_search", name: "tool_search" }] : []
  ] : void 0;
  const context = flattenTools(declaredTools, oauth, options.strictTools === true);
  assertSupportedToolChoice(raw.tool_choice);
  const input = raw.input;
  const items = typeof input === "string" ? [{ role: "user", content: input }] : Array.isArray(input) ? input : [];
  let assistant = null;
  const incompleteCallIds = /* @__PURE__ */ new Set();
  const flushAssistant = () => {
    if (!assistant || assistant.content.length === 0) {
      assistant = null;
      return;
    }
    appendMessage(messages, "assistant", assistant.content);
    assistant = null;
  };
  for (let itemIndex = 0; itemIndex < items.length; itemIndex += 1) {
    const rawItem = items[itemIndex];
    if (!isObject(rawItem)) throw new UnsupportedResponsesFeatureError("input item");
    const type = stringValue(rawItem.type);
    if (type === "reasoning") {
      const block = reasoningBlock(rawItem);
      if (block) {
        assistant ??= { role: "assistant", content: [] };
        assistant.content.push(block);
      }
      continue;
    }
    if (type === "function_call" || type === "custom_tool_call" || type === "tool_search_call") {
      const callId = stringValue(rawItem.call_id) ?? stringValue(rawItem.id);
      const rawName = stringValue(rawItem.name) ?? (type === "tool_search_call" ? "tool_search" : "");
      if (!callId || !rawName) throw new UnsupportedResponsesFeatureError(`${type}.call_id/name`);
      if (rawItem.status === "incomplete") {
        incompleteCallIds.add(callId);
        continue;
      }
      const mapping = responseNameForMapping(
        context.context,
        rawName,
        stringValue(rawItem.namespace),
        type === "custom_tool_call" ? "custom" : type === "tool_search_call" ? "tool_search" : "function",
        oauth
      );
      assistant ??= { role: "assistant", content: [] };
      let inputValue = {};
      if (type === "custom_tool_call") {
        const customInput = rawItem.input;
        inputValue = isObject(customInput) && typeof customInput.input === "string" ? customInput : { input: typeof customInput === "string" ? customInput : JSON.stringify(customInput ?? "") };
      } else if (isObject(rawItem.arguments)) {
        inputValue = rawItem.arguments;
      } else if (typeof rawItem.arguments === "string" && rawItem.arguments.trim()) {
        try {
          const parsed = JSON.parse(rawItem.arguments);
          if (isObject(parsed)) inputValue = parsed;
        } catch {
        }
      }
      assistant.content.push({
        type: "tool_use",
        id: callId,
        name: mapping.wireName,
        input: inputValue
      });
      continue;
    }
    if (type === "agent_message") {
      assistant ??= { role: "assistant", content: [] };
      assistant.content.push(textPart(agentMessageText(rawItem, itemIndex)));
      continue;
    }
    if (type === "input_text" || type === "input_image" || type === "input_file") {
      flushAssistant();
      appendMessage(messages, "user", inputContentToAnthropic([rawItem], "user"));
      continue;
    }
    if (type === "tool_search_output" && !stringValue(rawItem.call_id) && !stringValue(rawItem.id) && Array.isArray(rawItem.tools)) {
      continue;
    }
    if (type === "function_call_output" || type === "custom_tool_call_output" || type === "tool_search_output" || type === "tool_search_call_output") {
      flushAssistant();
      const callId = stringValue(rawItem.call_id) ?? stringValue(rawItem.id);
      if (!callId) throw new UnsupportedResponsesFeatureError(`${type}.call_id`);
      if (incompleteCallIds.has(callId)) continue;
      const output = rawItem.output ?? rawItem.content ?? ((type === "tool_search_output" || type === "tool_search_call_output") && Array.isArray(rawItem.tools) ? JSON.stringify(rawItem.tools) : "");
      appendMessage(messages, "user", [{
        type: "tool_result",
        tool_use_id: callId,
        content: toolOutputBlocks(output),
        ...rawItem.is_error === true ? { is_error: true } : {}
      }]);
      continue;
    }
    if (typeof rawItem.role === "string") {
      const role = rawItem.role;
      if (role === "system" || role === "developer") {
        const parts2 = inputContentToAnthropic(rawItem.content, "user");
        for (const part of parts2) if (part.type === "text") systemParts.push(String(part.text));
        continue;
      }
      if (role !== "user" && role !== "assistant") throw new UnsupportedResponsesFeatureError(`input role '${role}'`);
      if (isEmptyAssistantMessageWithSupportedMetadata(rawItem)) continue;
      const parts = inputContentToAnthropic(rawItem.content, role);
      if (role === "assistant") {
        assistant ??= { role: "assistant", content: [] };
        assistant.content.push(...parts);
      } else {
        flushAssistant();
        appendMessage(messages, "user", parts);
      }
      continue;
    }
    throw new UnsupportedResponsesFeatureError(`input item '${type ?? "unknown"}'`);
  }
  flushAssistant();
  const normalizedMessages = normalizeMessages(messages);
  const maxTokens = Math.max(
    1,
    Math.floor(numberValue(raw.max_output_tokens) ?? options.defaultMaxTokens ?? DEFAULT_MAX_TOKENS)
  );
  const effort = stringValue(raw.reasoning?.effort);
  const explicitlyDisabled = ["none", "off", "disabled"].includes((effort ?? "").toLowerCase());
  const budget = effortBudget(effort);
  const thinkingSupported = options.supportsThinking?.(model) ?? true;
  const adaptiveSupported = options.supportsAdaptiveThinking?.(model) ?? supportsAdaptiveThinkingByModel(model);
  const adaptive = adaptiveSupported && (adaptiveThinkingByDefault(model) || budget !== null);
  const cannotDisableThinking = thinkingSupported && thinkingCannotBeDisabled(model);
  const anth = {
    model,
    messages: normalizedMessages,
    max_tokens: maxTokens,
    stream: raw.stream !== false
  };
  if (systemParts.length > 0) {
    anth.system = oauth ? systemParts.map((text2) => ({ type: "text", text: text2 })) : [{ type: "text", text: systemParts.join("\n\n") }];
  }
  const selectedTools = filterToolsForChoice(context.tools, raw.tool_choice, context.context, oauth);
  if ((!selectedTools || selectedTools.length === 0) && requiresToolCall(raw.tool_choice)) {
    throw new UnsupportedResponsesFeatureError(
      "tool_choice requires a bridge-compatible tool"
    );
  }
  if (selectedTools && selectedTools.length > 0) anth.tools = selectedTools;
  if (anth.tools && raw.tool_choice !== void 0 && raw.tool_choice !== "none") {
    anth.tool_choice = mapToolChoice(raw.tool_choice, context.context, oauth);
  } else if (raw.tool_choice === "none" && anth.tools) {
    anth.tool_choice = { type: "none" };
  }
  if (raw.parallel_tool_calls === false && anth.tools) {
    const choice = isObject(anth.tool_choice) ? anth.tool_choice : { type: "auto" };
    anth.tool_choice = { ...choice, disable_parallel_tool_use: true };
  }
  if (thinkingSupported) {
    if (explicitlyDisabled && cannotDisableThinking) {
      anth.thinking = { type: "adaptive" };
      anth.output_config = { effort: "low" };
    } else if (explicitlyDisabled) {
      anth.thinking = { type: "disabled" };
    } else if (adaptive) {
      anth.thinking = { type: "adaptive" };
      const normalized = normalizedEffort(effort, model);
      if (normalized) anth.output_config = { effort: normalized };
      if (numberValue(raw.max_output_tokens) === void 0) {
        anth.max_tokens = Math.max(anth.max_tokens, (budget ?? 8192) + OUTPUT_HEADROOM);
      }
    } else if (budget !== null) {
      const thinkingBudget = Math.max(MIN_THINKING_BUDGET, Math.min(budget, Math.max(MIN_THINKING_BUDGET, anth.max_tokens - OUTPUT_HEADROOM)));
      if (thinkingBudget >= MIN_THINKING_BUDGET && anth.max_tokens > thinkingBudget) {
        anth.thinking = { type: "enabled", budget_tokens: thinkingBudget };
      }
    }
  }
  if (thinkingSupported && budget !== null && !explicitlyDisabled && !anth.thinking) {
    throw new InvalidResponsesRequestError(
      "Responses reasoning effort cannot fit within max_output_tokens for the Anthropic bridge"
    );
  }
  if (anth.thinking && anth.thinking.type !== "disabled" && (!trailingTurnSupportsThinking(normalizedMessages) || forcedToolChoice(anth.tool_choice))) {
    if (cannotDisableThinking) {
      throw new InvalidResponsesRequestError(
        "This Anthropic model requires signed thinking history for tool continuation or forced tool choice"
      );
    }
    anth.thinking = { type: "disabled" };
    delete anth.output_config;
  }
  if (!anth.thinking || anth.thinking.type === "disabled") {
    const temperature = anthropicSamplingValue("temperature", raw.temperature);
    const topP = anthropicSamplingValue("top_p", raw.top_p);
    if (temperature !== void 0) anth.temperature = temperature;
    if (topP !== void 0) anth.top_p = topP;
  }
  const mappedStopSequences = stopSequences(raw.stop);
  if (mappedStopSequences) anth.stop_sequences = mappedStopSequences;
  applyPromptCaching(
    anth,
    options.promptCaching !== false && (Boolean(raw.prompt_cache_key) || options.automaticPromptCaching === true),
    options.automaticPromptCaching === true
  );
  return { request: anth, toolContext: context.context };
}

// packages/responses-anthropic-bridge/src/responses-sse-translator.ts
function isObject2(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function text(value) {
  return typeof value === "string" ? value : "";
}
function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function deterministicId(prefix, responseId, index) {
  const digest = createHash2("sha256").update(`${responseId}\0${index}`).digest("hex").slice(0, 20);
  return `${prefix}_${digest}`;
}
function mapUsage(usage) {
  if (!usage) return void 0;
  const fresh = number(usage.input_tokens);
  const read = number(usage.cache_read_input_tokens);
  const write = number(usage.cache_creation_input_tokens);
  const output = number(usage.output_tokens);
  const reasoning = number(usage.output_tokens_details?.thinking_tokens) || number(usage.output_tokens_details?.reasoning_tokens);
  return {
    input_tokens: fresh + read + write,
    output_tokens: output,
    total_tokens: fresh + read + write + output,
    input_tokens_details: { cached_tokens: read, cache_write_tokens: write },
    output_tokens_details: { reasoning_tokens: reasoning }
  };
}
function mappingFor(context, wireName) {
  return context.byWireName.get(wireName) ?? {
    wireName,
    name: wireName,
    kind: "function"
  };
}
function customToolInputFromArguments(argumentsText) {
  if (argumentsText.trim().length === 0) return "";
  try {
    const parsed = JSON.parse(argumentsText);
    if (isObject2(parsed) && typeof parsed.input === "string") return parsed.input;
  } catch {
  }
  return argumentsText;
}
function toolSearchArgumentsFromText(argumentsText) {
  if (argumentsText.trim().length === 0) return {};
  try {
    const parsed = JSON.parse(argumentsText);
    if (isObject2(parsed)) return parsed;
  } catch {
  }
  return { query: argumentsText };
}
function sanitizeToolArguments(argumentsText, mapping) {
  const fallback = argumentsText.trim().length > 0 ? argumentsText : "{}";
  if (mapping.kind !== "function" || mapping.wireName !== "custom_Read") return fallback;
  try {
    const parsed = JSON.parse(fallback);
    if (!isObject2(parsed)) return fallback;
    if (parsed.pages === "") delete parsed.pages;
    return JSON.stringify(parsed);
  } catch {
    return fallback;
  }
}
function outputCallItem(state, context, status) {
  const mapping = mappingFor(context, state.wireName);
  if (mapping.kind === "custom") {
    return {
      id: state.itemId,
      type: "custom_tool_call",
      status,
      call_id: state.callId,
      name: mapping.name,
      input: customToolInputFromArguments(state.args),
      ...mapping.namespace ? { namespace: mapping.namespace } : {}
    };
  }
  if (mapping.kind === "tool_search") {
    return {
      id: state.itemId,
      type: "tool_search_call",
      status,
      call_id: state.callId,
      execution: "client",
      arguments: toolSearchArgumentsFromText(state.args)
    };
  }
  return {
    id: state.itemId,
    type: "function_call",
    status,
    call_id: state.callId,
    name: mapping.name,
    arguments: state.args,
    ...mapping.namespace ? { namespace: mapping.namespace } : {}
  };
}
function stopReasonToCompletion(reason) {
  if (reason === "max_tokens" || reason === "model_context_window_exceeded") {
    return { status: "incomplete", incomplete: "max_output_tokens" };
  }
  if (reason === "refusal" || reason === "content_filter") {
    return { status: "incomplete", incomplete: "content_filter" };
  }
  return { status: "completed" };
}
var AnthropicSseTranslator = class {
  constructor(wireModel, toolContext) {
    this.wireModel = wireModel;
    this.toolContext = toolContext;
    this.model = wireModel;
  }
  responseId = "";
  model = "";
  started = false;
  terminal = false;
  terminalMarker = false;
  nextOutputIndex = 0;
  stopReason = null;
  usage;
  blocks = /* @__PURE__ */ new Map();
  outputItems = /* @__PURE__ */ new Map();
  push(raw) {
    if (this.terminal || !isObject2(raw)) return [];
    const type = text(raw.type);
    if (type === "error") {
      return this.fail(this.errorMessage(raw));
    }
    if (type === "message_start") return this.messageStart(raw);
    if (type === "content_block_start") return this.blockStart(raw);
    if (type === "content_block_delta") return this.blockDelta(raw);
    if (type === "content_block_stop") return this.blockStop(raw);
    if (type === "message_delta") return this.messageDelta(raw);
    if (type === "message_stop") {
      this.terminalMarker = true;
      return this.complete();
    }
    return [];
  }
  pushJson(message) {
    if (!isObject2(message)) return this.fail("Anthropic returned an invalid JSON response");
    if (message.type === "error" || message.error) return this.fail(this.errorMessage(message));
    const output = [];
    const start = { type: "message_start", message: { ...message, content: [] } };
    output.push(...this.push(start));
    const content = Array.isArray(message.content) ? message.content : [];
    content.forEach((block, index) => {
      if (!isObject2(block)) return;
      const startBlock = { ...block };
      delete startBlock.text;
      delete startBlock.thinking;
      delete startBlock.reasoning;
      delete startBlock.signature;
      output.push(...this.push({
        type: "content_block_start",
        index,
        content_block: startBlock
      }));
      if (block.type === "text" && text(block.text)) {
        output.push(...this.push({
          type: "content_block_delta",
          index,
          delta: { type: "text_delta", text: block.text }
        }));
      } else if (block.type === "thinking" && text(block.thinking) || block.type === "reasoning" && text(block.reasoning)) {
        output.push(...this.push({
          type: "content_block_delta",
          index,
          delta: block.type === "reasoning" ? { type: "reasoning_delta", reasoning: block.reasoning } : { type: "thinking_delta", thinking: block.thinking }
        }));
      }
      if ((block.type === "thinking" || block.type === "reasoning") && text(block.signature)) {
        output.push(...this.push({
          type: "content_block_delta",
          index,
          delta: { type: "signature_delta", signature: block.signature }
        }));
      } else if (block.type === "tool_use") {
        const input = typeof block.input === "string" ? block.input : block.input === void 0 ? "" : JSON.stringify(block.input);
        if (input) {
          output.push(...this.push({
            type: "content_block_delta",
            index,
            delta: { type: "input_json_delta", partial_json: input }
          }));
        }
      }
      output.push(...this.push({ type: "content_block_stop", index }));
    });
    output.push(...this.push({
      type: "message_delta",
      delta: { stop_reason: text(message.stop_reason) },
      usage: message.usage
    }));
    output.push(...this.push({ type: "message_stop" }));
    return output;
  }
  finish() {
    if (this.terminal) return [];
    if (this.stopReason || this.terminalMarker) return this.complete();
    return this.fail("upstream stream ended before message_stop (stream_truncated)");
  }
  fail(message) {
    if (this.terminal) return [];
    const out = [];
    this.ensureStarted(out);
    out.push(...this.closeBlocks("incomplete"));
    this.terminal = true;
    out.push({
      type: "response.failed",
      response: this.responseObject("failed", {
        error: { code: "upstream_error", message }
      })
    });
    return out;
  }
  ensureStarted(out) {
    if (this.started) return;
    this.started = true;
    if (!this.responseId) this.responseId = deterministicId("resp", this.wireModel, 0);
    const response = this.responseObject("in_progress");
    out.push({ type: "response.created", response });
    out.push({ type: "response.in_progress", response });
  }
  messageStart(raw) {
    const message = isObject2(raw.message) ? raw.message : raw;
    const id = text(message.id);
    if (id) this.responseId = id.startsWith("resp_") ? id : `resp_${id}`;
    const model = text(message.model);
    if (model) this.model = model;
    if (isObject2(message.usage)) this.usage = message.usage;
    const out = [];
    this.ensureStarted(out);
    return out;
  }
  blockStart(raw) {
    const index = number(raw.index);
    const block = isObject2(raw.content_block) ? raw.content_block : {};
    const kind = text(block.type);
    const reasoning = kind === "thinking" || kind === "reasoning";
    const toolMapping = kind === "tool_use" ? mappingFor(this.toolContext, text(block.name)) : null;
    const outputIndex = this.nextOutputIndex++;
    const itemPrefix = toolMapping?.kind === "tool_search" ? "tsc" : toolMapping?.kind === "custom" ? "ctc" : kind === "tool_use" ? "fc" : reasoning || kind === "redacted_thinking" ? "rs" : "msg";
    const source = kind === "reasoning" ? {
      ...block,
      type: "thinking",
      thinking: text(block.reasoning)
    } : { ...block };
    const itemId = deterministicId(itemPrefix, this.responseId || this.wireModel, outputIndex);
    const state = {
      kind: kind === "tool_use" ? "tool_use" : reasoning ? "thinking" : kind === "redacted_thinking" ? "redacted_thinking" : "text",
      outputIndex,
      itemId,
      callId: text(block.id),
      wireName: text(block.name),
      text: text(block.text) || text(block.thinking) || text(block.reasoning),
      args: "",
      signature: text(block.signature),
      source,
      startInput: isObject2(block.input) ? JSON.stringify(block.input) : "",
      visibleSummary: reasoning,
      done: false
    };
    this.blocks.set(index, state);
    const out = [];
    this.ensureStarted(out);
    if (state.kind === "text") {
      out.push({
        type: "response.output_item.added",
        response_id: this.responseId,
        output_index: outputIndex,
        item: { id: itemId, type: "message", status: "in_progress", role: "assistant", content: [] }
      });
      out.push({
        type: "response.content_part.added",
        response_id: this.responseId,
        item_id: itemId,
        output_index: outputIndex,
        content_index: 0,
        part: { type: "output_text", text: "", annotations: [] }
      });
    } else if (state.kind === "tool_use") {
      out.push({
        type: "response.output_item.added",
        response_id: this.responseId,
        output_index: outputIndex,
        item: outputCallItem(state, this.toolContext, "in_progress")
      });
    } else {
      out.push({
        type: "response.output_item.added",
        response_id: this.responseId,
        output_index: outputIndex,
        item: { id: itemId, type: "reasoning", summary: [], status: "in_progress" }
      });
      if (state.visibleSummary) {
        out.push({
          type: "response.reasoning_summary_part.added",
          response_id: this.responseId,
          item_id: itemId,
          output_index: outputIndex,
          summary_index: 0,
          part: { type: "summary_text", text: "" }
        });
      }
    }
    return out;
  }
  blockDelta(raw) {
    const state = this.blocks.get(number(raw.index));
    if (!state) return [];
    const delta = isObject2(raw.delta) ? raw.delta : {};
    const type = text(delta.type);
    if (type === "text_delta") {
      const value = text(delta.text);
      state.text += value;
      return [{
        type: "response.output_text.delta",
        response_id: this.responseId,
        item_id: state.itemId,
        output_index: state.outputIndex,
        content_index: 0,
        delta: value
      }];
    }
    if (type === "thinking_delta" || type === "reasoning_delta") {
      const value = type === "reasoning_delta" ? text(delta.reasoning) : text(delta.thinking);
      state.text += value;
      state.source.thinking = state.text;
      return [{
        type: "response.reasoning_summary_text.delta",
        response_id: this.responseId,
        item_id: state.itemId,
        output_index: state.outputIndex,
        summary_index: 0,
        delta: value
      }];
    }
    if (type === "signature_delta") {
      state.signature = text(delta.signature);
      state.source.signature = state.signature;
      return [];
    }
    if (type === "input_json_delta") {
      const value = text(delta.partial_json);
      state.args += value;
      const mapping = mappingFor(this.toolContext, state.wireName);
      if (mapping.kind === "custom" || mapping.kind === "tool_search" || mapping.name === "Read") return [];
      return [{
        type: "response.function_call_arguments.delta",
        response_id: this.responseId,
        item_id: state.itemId,
        output_index: state.outputIndex,
        delta: value
      }];
    }
    return [];
  }
  blockStop(raw, terminalStatus = "completed") {
    const state = this.blocks.get(number(raw.index));
    if (!state || state.done) return [];
    state.done = true;
    if (state.kind === "tool_use" && state.args.length === 0) state.args = state.startInput || "{}";
    const out = [];
    if (state.kind === "text") {
      const content = [{ type: "output_text", text: state.text, annotations: [] }];
      out.push({
        type: "response.output_text.done",
        response_id: this.responseId,
        item_id: state.itemId,
        output_index: state.outputIndex,
        content_index: 0,
        text: state.text
      });
      out.push({
        type: "response.content_part.done",
        response_id: this.responseId,
        item_id: state.itemId,
        output_index: state.outputIndex,
        content_index: 0,
        part: content[0]
      });
      const item = {
        id: state.itemId,
        type: "message",
        status: terminalStatus,
        role: "assistant",
        content
      };
      this.outputItems.set(state.outputIndex, item);
      out.push({ type: "response.output_item.done", response_id: this.responseId, output_index: state.outputIndex, item });
    } else if (state.kind === "tool_use") {
      const mapping = mappingFor(this.toolContext, state.wireName);
      state.args = sanitizeToolArguments(state.args, mapping);
      const item = outputCallItem(state, this.toolContext, terminalStatus);
      if (terminalStatus === "completed" && mapping.kind !== "tool_search") {
        out.push({
          type: mapping.kind === "custom" ? "response.custom_tool_call_input.done" : "response.function_call_arguments.done",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          ...mapping.kind === "custom" ? { input: customToolInputFromArguments(state.args) } : { arguments: state.args }
        });
      }
      this.outputItems.set(state.outputIndex, item);
      out.push({ type: "response.output_item.done", response_id: this.responseId, output_index: state.outputIndex, item });
    } else {
      const source = {
        ...state.source,
        ...state.kind === "thinking" ? { thinking: state.text, signature: state.signature } : {}
      };
      const encryptedContent = encodeThinkingBlock(source);
      const item = {
        id: state.itemId,
        type: "reasoning",
        status: terminalStatus,
        summary: state.visibleSummary ? [{ type: "summary_text", text: state.text }] : [],
        ...encryptedContent ? { encrypted_content: encryptedContent } : {}
      };
      if (state.visibleSummary) {
        out.push({
          type: "response.reasoning_summary_text.done",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          summary_index: 0,
          text: state.text
        });
        out.push({
          type: "response.reasoning_summary_part.done",
          response_id: this.responseId,
          item_id: state.itemId,
          output_index: state.outputIndex,
          summary_index: 0,
          part: { type: "summary_text", text: state.text }
        });
      }
      this.outputItems.set(state.outputIndex, item);
      out.push({ type: "response.output_item.done", response_id: this.responseId, output_index: state.outputIndex, item });
    }
    return out;
  }
  messageDelta(raw) {
    const delta = isObject2(raw.delta) ? raw.delta : {};
    const reason = text(delta.stop_reason);
    if (reason) this.stopReason = reason;
    if (isObject2(raw.usage)) this.usage = { ...this.usage ?? {}, ...raw.usage };
    return [];
  }
  closeBlocks(terminalStatus = "completed") {
    const out = [];
    for (const [index, block] of this.blocks) {
      if (!block.done) out.push(...this.blockStop({ index }, terminalStatus));
    }
    return out;
  }
  complete() {
    if (this.terminal) return [];
    const out = this.closeBlocks();
    this.terminal = true;
    const result = stopReasonToCompletion(this.stopReason);
    const extra = result.incomplete ? { incomplete_details: { reason: result.incomplete } } : {};
    out.push({
      type: result.status === "completed" ? "response.completed" : "response.incomplete",
      response: this.responseObject(result.status, extra)
    });
    return out;
  }
  responseObject(status, extra = {}) {
    const output = [...this.outputItems.entries()].sort(([a], [b]) => a - b).map(([, item]) => item);
    return {
      id: this.responseId || deterministicId("resp", this.wireModel, 0),
      object: "response",
      created_at: Math.floor(Date.now() / 1e3),
      status,
      model: this.model || this.wireModel,
      output,
      ...mapUsage(this.usage) ? { usage: mapUsage(this.usage) } : {},
      ...extra
    };
  }
  errorMessage(raw) {
    const error = isObject2(raw.error) ? raw.error : raw;
    return text(error.message) || "Anthropic upstream error";
  }
};

// packages/responses-anthropic-bridge/src/handler.ts
var MAX_ERROR_BODY_BYTES = 16 * 1024;
var MAX_STREAM_BUFFER_BYTES = 1024 * 1024;
var UTF8_ENCODER = new TextEncoder();
function isObject3(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function utf8ByteLength(value) {
  return UTF8_ENCODER.encode(value).byteLength;
}
function trimTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}
function joinAnthropicMessagesUrl(base, requestPath) {
  const url = new URL(base);
  if (url.protocol !== "http:" && url.protocol !== "https:" || url.username || url.password) {
    throw new TypeError("invalid upstream base URL");
  }
  const path = requestPath.startsWith("/") ? requestPath : `/${requestPath}`;
  if (path.length > 2048 || path.startsWith("//") || path.includes("\\") || path.includes("#") || /[^\u0021-\u007e]/.test(path) || /%(?:2f|5c)/i.test(path) || /%(?![0-9A-Fa-f]{2})/.test(path) || path.split("/").some((segment) => segment.replace(/%2e/gi, ".") === "..")) {
    throw new TypeError("invalid Anthropic messages path");
  }
  const queryIndex = path.indexOf("?");
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const pathQuery = queryIndex === -1 ? "" : path.slice(queryIndex + 1);
  const baseQuery = url.search.slice(1);
  const basePath = pathname.startsWith("/v1/") || pathname === "/v1" ? url.pathname.replace(/\/v1\/?$/, "") : url.pathname;
  url.pathname = `${trimTrailingSlashes(basePath)}${pathname}`;
  url.search = [baseQuery, pathQuery].filter(Boolean).join("&");
  url.hash = "";
  return url.toString();
}
function responsesError(status, code, message) {
  return {
    error: {
      type: status === 401 || status === 403 ? "authentication_error" : status === 429 ? "rate_limit_error" : status >= 500 ? "server_error" : "invalid_request_error",
      code,
      message
    }
  };
}
function writeJson(res, status, body) {
  if (res.headersSent) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}
function writeSse(res, event, sequenceNumber) {
  if (!isObject3(event) || typeof event.type !== "string") return;
  const payload = { ...event, sequence_number: sequenceNumber };
  res.write(`event: ${event.type}
data: ${JSON.stringify(payload)}

`);
}
async function readBody(response) {
  try {
    return await readBodyWithLimit(response, MAX_ERROR_BODY_BYTES);
  } catch {
    return "";
  }
}
async function readBodyWithLimit(response, limitBytes, limitMessage) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let body = "";
  let bytesRead = 0;
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = limitBytes - bytesRead;
      if (value.byteLength > remaining) {
        if (limitMessage) throw new Error(limitMessage);
        if (remaining > 0) {
          body += decoder.decode(value.subarray(0, remaining), { stream: true });
        }
        await reader.cancel();
        body += decoder.decode();
        return body;
      }
      bytesRead += value.byteLength;
      body += decoder.decode(value, { stream: true });
    }
    body += decoder.decode();
    return body;
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}
function parseSseBlock(block) {
  const data = [];
  let eventName = "";
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    else if (line.startsWith("event:")) eventName = line.slice(6).trim();
  }
  if (data.length === 0) return null;
  const payload = data.join("\n").trim();
  if (!payload || payload === "[DONE]") return null;
  const parsed = JSON.parse(payload);
  if (eventName && isObject3(parsed) && typeof parsed.type !== "string") {
    return { ...parsed, type: eventName };
  }
  return parsed;
}
function upstreamRequestHeaders(providerHeaders) {
  const normalized = {};
  for (const [name, value] of Object.entries(providerHeaders)) {
    normalized[name.toLowerCase()] = value;
  }
  normalized["anthropic-version"] ??= "2023-06-01";
  normalized["content-type"] = "application/json";
  normalized.accept = "application/json";
  return normalized;
}
function createResponsesAnthropicHandler(provider, options = {}) {
  const log = options.logger ?? {};
  const fetchImpl = options.fetchImpl ?? fetch;
  const upstreamBase = trimTrailingSlashes(provider.upstreamBase);
  return {
    async handle({ parsedBody, res }) {
      if (!isObject3(parsedBody) || typeof parsedBody.model !== "string") {
        writeJson(res, 400, responsesError(400, "invalid_request", "invalid Responses request body"));
        return;
      }
      const incoming = parsedBody;
      const realModel = provider.rewriteModel?.(incoming.model) ?? incoming.model;
      let translated;
      try {
        translated = translateResponsesRequest(incoming, {
          model: realModel,
          defaultMaxTokens: provider.defaultMaxTokens,
          supportsAdaptiveThinking: provider.supportsAdaptiveThinking,
          supportsThinking: provider.supportsThinking,
          promptCaching: provider.promptCaching,
          automaticPromptCaching: provider.automaticPromptCaching,
          strictTools: provider.strictTools,
          authMode: provider.authMode
        });
      } catch (error) {
        if (error instanceof UnsupportedResponsesFeatureError || error instanceof InvalidResponsesRequestError) {
          log.warn?.("responses-anthropic bridge rejected unsupported feature", {
            model: incoming.model,
            feature: error instanceof UnsupportedResponsesFeatureError ? error.feature : "invalid_request"
          });
          writeJson(
            res,
            400,
            responsesError(
              400,
              error instanceof InvalidResponsesRequestError ? "invalid_request" : "unsupported_feature",
              error.message
            )
          );
          return;
        }
        throw error;
      }
      let upstreamUrl;
      try {
        upstreamUrl = joinAnthropicMessagesUrl(upstreamBase, provider.requestPath ?? "/v1/messages");
      } catch (error) {
        log.error?.("responses-anthropic bridge invalid upstream configuration", {
          model: incoming.model,
          error: error instanceof Error ? error.message : String(error)
        });
        writeJson(res, 502, responsesError(502, "invalid_upstream_config", "provider upstream configuration is invalid"));
        return;
      }
      const abort = new AbortController();
      const abortUpstream = () => abort.abort();
      res.once("close", abortUpstream);
      let providerHeaders = {};
      let upstream = null;
      let imageTierBias = 0;
      let imageRetried = false;
      let authRetried = false;
      let retryHeaders = null;
      const hasInlineImage = requestHasInlineImage(translated.request.messages);
      for (; ; ) {
        if (imageTierBias > 0) {
          translated = translateResponsesRequest(incoming, {
            model: realModel,
            defaultMaxTokens: provider.defaultMaxTokens,
            supportsAdaptiveThinking: provider.supportsAdaptiveThinking,
            supportsThinking: provider.supportsThinking,
            promptCaching: provider.promptCaching,
            automaticPromptCaching: provider.automaticPromptCaching,
            strictTools: provider.strictTools,
            authMode: provider.authMode
          });
        }
        await normalizeAnthropicImages(translated.request.messages, {
          codec: provider.imageCodec,
          tierBias: imageTierBias
        });
        try {
          providerHeaders = retryHeaders ?? await provider.buildHeaders();
        } catch (error) {
          res.off("close", abortUpstream);
          log.error?.("responses-anthropic bridge auth unavailable", {
            model: incoming.model,
            error: error instanceof Error ? error.message : String(error)
          });
          writeJson(res, 502, responsesError(502, "authentication_unavailable", "provider authentication is unavailable"));
          return;
        }
        try {
          upstream = await fetchImpl(upstreamUrl, {
            method: "POST",
            headers: upstreamRequestHeaders(providerHeaders),
            body: JSON.stringify(translated.request),
            signal: abort.signal
          });
        } catch (error) {
          res.off("close", abortUpstream);
          if (abort.signal.aborted) return;
          log.warn?.("responses-anthropic bridge upstream unreachable", {
            model: incoming.model,
            error: error instanceof Error ? error.message : String(error)
          });
          writeJson(res, 502, responsesError(502, "upstream_unreachable", "provider upstream is unreachable"));
          return;
        }
        if (upstream.status === 401 || upstream.status === 403) {
          const body = await readBody(upstream);
          if (!authRetried && provider.refreshHeaders) {
            authRetried = true;
            let refreshed = null;
            try {
              refreshed = await provider.refreshHeaders({
                status: upstream.status,
                body,
                requestHeaders: providerHeaders
              });
            } catch (error) {
              log.warn?.("responses-anthropic bridge auth refresh failed", {
                model: incoming.model,
                error: error instanceof Error ? error.message : String(error)
              });
            }
            if (refreshed) {
              retryHeaders = refreshed;
              continue;
            }
          }
          upstream = new Response(body, { status: upstream.status, headers: upstream.headers });
        } else if (upstream.status === 413 && !imageRetried && hasInlineImage && provider.imageCodec) {
          await readBody(upstream);
          imageRetried = true;
          imageTierBias = 1;
          continue;
        }
        break;
      }
      if (!upstream) {
        res.off("close", abortUpstream);
        writeJson(res, 502, responsesError(502, "upstream_unreachable", "provider request did not return a response"));
        return;
      }
      if (provider.onUpstreamResponse) {
        try {
          const result = provider.onUpstreamResponse({
            status: upstream.status,
            responseHeaders: upstream.headers,
            requestHeaders: providerHeaders
          });
          if (result && typeof result.catch === "function") {
            result.catch((error) => {
              log.warn?.("responses-anthropic bridge onUpstreamResponse failed", {
                model: incoming.model,
                error: error instanceof Error ? error.message : String(error)
              });
            });
          }
        } catch (error) {
          log.warn?.("responses-anthropic bridge onUpstreamResponse failed", {
            model: incoming.model,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      }
      const reportUpstreamError = async (status, body) => {
        if (!provider.onUpstreamError) return;
        try {
          await provider.onUpstreamError({ status, body, requestHeaders: providerHeaders });
        } catch (error) {
          log.warn?.("responses-anthropic bridge onUpstreamError failed", {
            model: incoming.model,
            status,
            error: error instanceof Error ? error.message : String(error)
          });
        }
      };
      if (!upstream.ok || !upstream.body) {
        const body = await readBody(upstream);
        await reportUpstreamError(upstream.status, body);
        res.off("close", abortUpstream);
        const status = upstream.ok ? 502 : upstream.status;
        writeJson(
          res,
          status,
          responsesError(
            status,
            upstream.ok ? "upstream_empty_response" : "upstream_error",
            body || (upstream.ok ? "provider returned a successful response without a body" : `provider returned HTTP ${upstream.status}`)
          )
        );
        return;
      }
      const translator = new AnthropicSseTranslator(incoming.model, translated.toolContext);
      let sequence = 0;
      const collected = [];
      const emit = (event) => {
        if (incoming.stream === false) collected.push(event);
        else writeSse(res, event, sequence++);
      };
      if (incoming.stream !== false) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache",
          connection: "keep-alive"
        });
      }
      const contentType = upstream.headers.get("content-type")?.toLowerCase() ?? "";
      try {
        if (contentType.includes("application/json")) {
          const body = await readBodyWithLimit(
            upstream,
            MAX_STREAM_BUFFER_BYTES,
            "upstream JSON response exceeds 1 MiB"
          );
          const json = JSON.parse(body);
          for (const event of translator.pushJson(json)) emit(event);
        } else if (incoming.stream === false) {
          const body = await readBodyWithLimit(
            upstream,
            MAX_STREAM_BUFFER_BYTES,
            "upstream response exceeds 1 MiB"
          );
          const trimmed = body.trimStart();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            const json = JSON.parse(body);
            for (const event of translator.pushJson(json)) emit(event);
          } else {
            let buffer = body;
            let terminal = false;
            const consume = (block) => {
              let event;
              try {
                event = parseSseBlock(block);
              } catch {
                throw new Error("upstream SSE frame is malformed");
              }
              if (!event) return;
              if (isObject3(event) && event.type === "message_stop") terminal = true;
              for (const output of translator.push(event)) emit(output);
            };
            let boundary;
            while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
              const block = buffer.slice(0, boundary);
              if (utf8ByteLength(block) > MAX_STREAM_BUFFER_BYTES) {
                throw new Error("upstream SSE frame exceeds 1 MiB");
              }
              const separator = buffer.slice(boundary).startsWith("\r\n\r\n") ? 4 : 2;
              buffer = buffer.slice(boundary + separator);
              consume(block);
            }
            if (utf8ByteLength(buffer) > MAX_STREAM_BUFFER_BYTES) {
              throw new Error("upstream SSE frame exceeds 1 MiB");
            }
            if (buffer.trim()) consume(buffer);
            if (!terminal) for (const output of translator.finish()) emit(output);
          }
        } else {
          const reader = upstream.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          let receivedBytes = 0;
          let terminal = false;
          let bodyKind = "unknown";
          const consume = (block) => {
            let event;
            try {
              event = parseSseBlock(block);
            } catch {
              throw new Error("upstream SSE frame is malformed");
            }
            if (!event) return;
            if (isObject3(event) && event.type === "message_stop") terminal = true;
            for (const output of translator.push(event)) emit(output);
          };
          try {
            for (; ; ) {
              const { done, value } = await reader.read();
              if (done) break;
              receivedBytes += value.byteLength;
              buffer += decoder.decode(value, { stream: true });
              if (bodyKind === "unknown") {
                const trimmed = buffer.trimStart();
                if (trimmed.startsWith("{") || trimmed.startsWith("[")) bodyKind = "json";
                else if (trimmed.length > 0) bodyKind = "sse";
              }
              if (bodyKind === "json") {
                if (receivedBytes > MAX_STREAM_BUFFER_BYTES) {
                  throw new Error("upstream JSON response exceeds 1 MiB");
                }
                continue;
              }
              let boundary;
              while ((boundary = buffer.search(/\r?\n\r?\n/)) >= 0) {
                const block = buffer.slice(0, boundary);
                if (utf8ByteLength(block) > MAX_STREAM_BUFFER_BYTES) {
                  throw new Error("upstream SSE frame exceeds 1 MiB");
                }
                const separator = buffer.slice(boundary).startsWith("\r\n\r\n") ? 4 : 2;
                buffer = buffer.slice(boundary + separator);
                consume(block);
              }
              if (utf8ByteLength(buffer) > MAX_STREAM_BUFFER_BYTES) {
                throw new Error("upstream SSE frame exceeds 1 MiB");
              }
            }
            buffer += decoder.decode();
          } catch (error) {
            try {
              await reader.cancel();
            } catch {
            }
            throw error;
          }
          if (bodyKind === "unknown") {
            const trimmed = buffer.trimStart();
            if (trimmed.startsWith("{") || trimmed.startsWith("[")) bodyKind = "json";
            else if (trimmed.length > 0) bodyKind = "sse";
          }
          if (bodyKind === "json") {
            if (receivedBytes > MAX_STREAM_BUFFER_BYTES) {
              throw new Error("upstream JSON response exceeds 1 MiB");
            }
            const json = JSON.parse(buffer);
            for (const output of translator.pushJson(json)) emit(output);
          } else {
            if (utf8ByteLength(buffer) > MAX_STREAM_BUFFER_BYTES) {
              throw new Error("upstream SSE frame exceeds 1 MiB");
            }
            if (buffer.trim()) consume(buffer);
            if (!terminal) for (const output of translator.finish()) emit(output);
          }
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          const message = error instanceof Error ? error.message : String(error);
          log.warn?.("responses-anthropic bridge stream failed", {
            model: incoming.model,
            error: message
          });
          if (incoming.stream === false && !res.headersSent) {
            writeJson(res, 502, responsesError(502, "upstream_stream_error", message));
            return;
          }
          for (const output of translator.fail(message)) emit(output);
        }
      } finally {
        res.off("close", abortUpstream);
        if (incoming.stream === false && !res.headersSent) {
          const terminal = [...collected].reverse().find((event) => isObject3(event) && (event.type === "response.completed" || event.type === "response.incomplete" || event.type === "response.failed"));
          if (isObject3(terminal) && terminal.response) {
            writeJson(res, 200, terminal.response);
          } else {
            writeJson(res, 502, responsesError(502, "upstream_empty_response", "provider returned no Responses result"));
          }
        }
        if (incoming.stream !== false || !res.headersSent) res.end();
      }
    }
  };
}
export {
  createResponsesAnthropicHandler,
  joinAnthropicMessagesUrl
};
