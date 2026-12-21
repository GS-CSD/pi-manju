import { z } from "zod";
import {
  PROVIDER_CONNECTION_SCHEMA_VERSION,
  PROVIDER_MANIFEST_SCHEMA_VERSION,
  PROVIDER_PROFILE_SCHEMA_VERSION,
  type ProviderConnection,
  type ProviderConnectionProfile,
  type ProviderManifest
} from "./providerModel";
import { normalizeApprovedOrigin, normalizeProviderBaseUrl } from "./providerUrl";

export const OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID = "openai-compatible" as const;

const idSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const secretRefSchema = z.string().trim().min(1).max(500).regex(/^(?:secret|env):[A-Za-z0-9][A-Za-z0-9._-]*$/);
const capabilitySchema = z.enum([
  "chat.completions", "responses", "image.generate", "image.edit", "video.generate",
  "audio.tts", "audio.music", "embedding", "render.remote"
]);
const sensitiveHeaderNames = new Set([
  "authorization", "proxyauthorization", "cookie", "setcookie", "xapikey", "apikey",
  "host", "contentlength", "transferencoding", "connection", "origin", "referer"
]);
const sensitiveQueryNames = new Set([
  "key", "apikey", "token", "accesstoken", "refreshtoken", "idtoken", "bearertoken",
  "secret", "clientsecret", "privatekey", "password", "passphrase", "credential",
  "credentials", "authorization", "auth", "signature", "sig"
]);

function safeStringRecord(kind: "header" | "query") {
  return z.record(z.string().trim().max(2_000)).superRefine((record, context) => {
    const blocked = kind === "header" ? sensitiveHeaderNames : sensitiveQueryNames;
    for (const name of Object.keys(record)) {
      const normalized = name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
      if (!/^[A-Za-z0-9._-]+$/.test(name) || blocked.has(normalized)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          message: kind === "header"
            ? `Sensitive fixed header ${name} is not allowed.`
            : `Sensitive fixed query ${name} is not allowed.`
        });
      }
    }
  });
}

const connectionSchema = z.object({
  schemaVersion: z.literal(PROVIDER_CONNECTION_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().trim().min(1).max(160),
  baseUrl: z.string().trim().transform(normalizeProviderBaseUrl),
  templateId: idSchema.optional(),
  agentProtocol: z.enum(["openai-responses","openai-completions","anthropic-messages"]).optional(),
  secretRef: secretRefSchema.optional(),
  manifestId: idSchema,
  approvedOrigins: z.array(z.string().trim().transform(normalizeApprovedOrigin)).min(1).max(20),
  allowPrivateNetwork: z.boolean(),
  fixedHeaders: safeStringRecord("header"),
  fixedQuery: safeStringRecord("query"),
  discoveryMode: z.enum(["remote", "manual"])
}).strict().superRefine((connection, context) => {
  const baseOrigin = new URL(connection.baseUrl).origin;
  if (!connection.approvedOrigins.includes(baseOrigin)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["approvedOrigins"],
      message: `Provider base URL origin ${baseOrigin} must be approved.`
    });
  }
});

const credentialHealthSchema = z.object({
  status: z.enum(["unknown", "healthy", "degraded", "blocked"]),
  failureCount: z.number().int().min(0).max(1_000_000),
  lastCheckedAt: z.string().datetime().optional(),
  retryAfter: z.string().datetime().optional()
}).strict();

const providerCredentialSchema = z.object({
  alias: idSchema,
  secretRef: secretRefSchema,
  enabled: z.boolean(),
  health: credentialHealthSchema
}).strict();

const providerProfileSchema = z.object({
  schemaVersion: z.literal(PROVIDER_PROFILE_SCHEMA_VERSION),
  id: idSchema,
  name: z.string().trim().min(1).max(160),
  baseUrl: z.string().trim().transform(normalizeProviderBaseUrl),
  templateId: idSchema.optional(),
  agentProtocol: z.enum(["openai-responses","openai-completions","anthropic-messages"]).optional(),
  manifestId: idSchema,
  approvedOrigins: z.array(z.string().trim().transform(normalizeApprovedOrigin)).min(1).max(20),
  allowPrivateNetwork: z.boolean(),
  fixedHeaders: safeStringRecord("header"),
  fixedQuery: safeStringRecord("query"),
  discoveryMode: z.enum(["remote", "manual"]),
  credentials: z.array(providerCredentialSchema).max(32)
}).strict().superRefine((profile, context) => {
  const baseOrigin = new URL(profile.baseUrl).origin;
  if (!profile.approvedOrigins.includes(baseOrigin)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["approvedOrigins"],
      message: `Provider base URL origin ${baseOrigin} must be approved.`
    });
  }

  const aliases = new Set<string>();
  const secretRefs = new Set<string>();
  for (const [index, credential] of profile.credentials.entries()) {
    if (aliases.has(credential.alias)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["credentials", index, "alias"], message: `Duplicate credential alias ${credential.alias}.` });
    }
    if (secretRefs.has(credential.secretRef)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["credentials", index, "secretRef"], message: "Credential secret references must be unique." });
    }
    aliases.add(credential.alias);
    secretRefs.add(credential.secretRef);
  }
});

const paginationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("next-url"), nextPath: z.string().trim().min(1).max(500),
    maxPages: z.number().int().min(1).max(20)
  }).strict(),
  z.object({
    type: z.literal("cursor"), cursorPath: z.string().trim().min(1).max(500),
    queryParam: z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9._-]+$/),
    maxPages: z.number().int().min(1).max(20)
  }).strict()
]);
const discoverySchema = z.object({
  method: z.enum(["GET", "POST"]),
  pathCandidates: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
  resultPath: z.string().trim().min(1).max(500),
  idPath: z.string().trim().min(1).max(500),
  namePath: z.string().trim().min(1).max(500).optional(),
  pagination: paginationSchema.optional()
}).strict();
const safeOperationPathSchema = z.string().trim().min(1).max(500).superRefine((path, context) => {
  let decoded = path;
  let invalidEncoding = false;
  try {
    for (let depth = 0; depth < 5; depth += 1) {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
      if (depth === 4) invalidEncoding = true;
    }
  } catch {
    invalidEncoding = true;
  }
  if (invalidEncoding || path.startsWith("//") || /^[A-Za-z][A-Za-z0-9+.-]*:/.test(path) || path.includes("?") || path.includes("#") ||
      decoded.split(/[\\/]/).some(segment => segment === "." || segment === "..")) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Provider operation path must be safe and relative." });
  }
});
const metadataMapSchema = z.object({
  path: safeOperationPathSchema,
  values: z.record(capabilitySchema),
  operationIds: z.record(capabilitySchema, idSchema).optional()
}).strict();
const capabilityRuleSchema = z.object({
  capability: capabilitySchema,
  remoteIdIncludes: z.array(z.string().trim().min(1).max(160)).min(1).max(20),
  operationId: idSchema.optional()
}).strict();

const jsonValueSchema: z.ZodType<unknown> = z.lazy(() => z.union([
  z.string().max(100_000).refine(value => !/^data:/i.test(value.trim()), "Data URI literals are not allowed."),
  z.number().finite(), z.boolean(), z.null(), z.array(jsonValueSchema).max(1_000), z.record(jsonValueSchema)
]));
const blockedJsonPathSegments = new Set(["__proto__", "prototype", "constructor"]);
function jsonPathSchema(allowWildcard: boolean) {
  return z.string().trim().min(1).max(500).superRefine((path, context) => {
    const segments = path.split(".");
    if (segments.length > 20 || segments.some(segment =>
      (!allowWildcard || segment !== "*") && !/^[A-Za-z0-9_-]+$/.test(segment)
    ) || segments.some(segment => blockedJsonPathSegments.has(segment))) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "Provider JSON path is not supported." });
    }
  });
}
const requestTargetPathSchema = jsonPathSchema(false).superRefine((path, context) => {
  const leaf = path.split(".").at(-1)?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  if (sensitiveQueryNames.has(leaf) || sensitiveHeaderNames.has(leaf)) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Sensitive request body fields are not allowed." });
  }
});
const responsePathSchema = jsonPathSchema(true);
const requestFieldSchema = z.object({
  targetPath: requestTargetPathSchema,
  source: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("variable"),
      path: responsePathSchema,
      mode: z.enum(["first", "all"]).optional()
    }).strict(),
    z.object({ kind: z.literal("literal"), value: jsonValueSchema }).strict()
  ]),
  required: z.boolean().optional()
}).strict();
const statusMapSchema = z.object({
  queued: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  running: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  succeeded: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  failed: z.array(z.string().trim().min(1).max(160)).max(50).optional(),
  cancelled: z.array(z.string().trim().min(1).max(160)).max(50).optional()
}).strict();
const jobMappingSchema = z.object({
  taskIdPath: responsePathSchema.optional(),
  statusPath: responsePathSchema.optional(),
  progressPath: responsePathSchema.optional(),
  outputPaths: z.array(responsePathSchema).max(20),
  inlineOutputPaths: z.array(z.object({
    path: responsePathSchema,
    mimeType: z.string().trim().toLowerCase().regex(/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/)
  }).strict()).max(20).optional(),
  errorPath: responsePathSchema.optional(),
  pollOperationId: idSchema.optional(),
  cancelOperationId: idSchema.optional(),
  statusMap: statusMapSchema.optional()
}).strict().superRefine((mapping, context) => {
  if (mapping.statusMap && !mapping.statusPath) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Provider statusMap requires statusPath." });
  }
  const seen = new Set<string>();
  for (const values of Object.values(mapping.statusMap ?? {})) {
    for (const value of values ?? []) {
      const normalized = value.toLowerCase();
      if (seen.has(normalized)) {
        context.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate remote job status ${value}.` });
      }
      seen.add(normalized);
    }
  }
});
const operationSchema = z.object({
  id: idSchema,
  capability: capabilitySchema,
  method: z.enum(["GET", "POST"]),
  path: safeOperationPathSchema,
  requestKind: z.enum(["json", "multipart"]),
  responseKind: z.enum(["json", "binary"]),
  requestAdapter: z.enum(["ai778-media", "seedance-video", "seedream-image", "minimax-image", "minimax-h3", "minimax-hailuo", "minimax-tts", "wan27-t2v", "wan27-i2v", "jimeng-image", "jimeng-video", "liblib-image", "liblib-video", "libtv-video", "libtv-image", "liblib-poll", "jimeng-poll", "kling-video", "kling-flash", "kling-preview", "kling-image", "vidu-image", "vidu-video"]).optional(),
  responseAdapter: z.enum(["minimax-hailuo", "ai778-media", "jimeng-media", "liblib-media", "kling-media", "vidu-media"]).optional(),
  requestFields: z.array(requestFieldSchema).max(100).optional(),
  jobMapping: jobMappingSchema.optional()
}).strict().superRefine((operation, context) => {
  const adapterCapability = ["libtv-image", "liblib-image", "seedream-image", "minimax-image", "jimeng-image", "kling-image", "vidu-image"].includes(operation.requestAdapter ?? "") ? "image.generate" : operation.requestAdapter === "minimax-tts" ? "audio.tts" : "video.generate";
  if (operation.requestAdapter && (operation.method !== "POST" || (operation.requestAdapter === "ai778-media" ? !["image.generate", "video.generate", "audio.tts", "audio.music"].includes(operation.capability) : ["jimeng-poll","liblib-poll"].includes(operation.requestAdapter) ? !["image.generate", "video.generate"].includes(operation.capability) : operation.capability !== adapterCapability) || operation.requestKind !== "json")) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Media adapter requires a JSON POST operation with the matching capability." });
  }
  if (operation.method === "GET" && (operation.requestFields?.length ?? 0) > 0) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "GET provider operations cannot define request body fields." });
  }
  const targets = new Set<string>();
  for (const field of operation.requestFields ?? []) {
    if (targets.has(field.targetPath)) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: `Duplicate request target ${field.targetPath}.` });
    }
    targets.add(field.targetPath);
  }
});
const manifestSchema = z.object({
  schemaVersion: z.literal(PROVIDER_MANIFEST_SCHEMA_VERSION),
  id: idSchema,
  version: z.number().int().positive(),
  title: z.string().trim().min(1).max(160),
  status: z.enum(["draft", "approved"]),
  modelDiscovery: discoverySchema.optional(),
  operations: z.record(operationSchema),
  metadataCapabilityMaps: z.array(metadataMapSchema).max(100),
  capabilityRules: z.array(capabilityRuleSchema).max(100)
}).strict().superRefine((manifest, context) => {
  for (const [index, path] of (manifest.modelDiscovery?.pathCandidates ?? []).entries()) {
    const parsed = safeOperationPathSchema.safeParse(path);
    if (!parsed.success) context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["modelDiscovery", "pathCandidates", index],
      message: "Provider discovery path must be safe and relative."
    });
  }
  for (const [key, operation] of Object.entries(manifest.operations)) {
    if (key !== operation.id) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["operations", key],
        message: `Provider operation key ${key} must match id ${operation.id}.`
      });
    }
    for (const reference of [operation.jobMapping?.pollOperationId, operation.jobMapping?.cancelOperationId]) {
      if (!reference) continue;
      const referenced = manifest.operations[reference];
      if (!referenced) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["operations", key, "jobMapping"],
          message: `Provider operation ${key} references missing operation ${reference}.`
        });
      } else if (referenced.capability !== operation.capability) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["operations", key, "jobMapping"],
          message: `Provider operation ${reference} must use capability ${operation.capability}.`
        });
      }
    }
  }
});

export function parseProviderConnection(value: unknown): ProviderConnection {
  return connectionSchema.parse(value) as ProviderConnection;
}

export function parseProviderConnectionProfile(value: unknown): ProviderConnectionProfile {
  const source = value as { schemaVersion?: unknown };
  if (source?.schemaVersion === PROVIDER_CONNECTION_SCHEMA_VERSION) {
    const legacy = parseProviderConnection(value);
    const { schemaVersion: _legacyVersion, secretRef, ...connection } = legacy;
    return providerProfileSchema.parse({
      ...connection,
      schemaVersion: PROVIDER_PROFILE_SCHEMA_VERSION,
      credentials: secretRef
        ? [{
            alias: "primary",
            secretRef,
            enabled: true,
            health: { status: "unknown", failureCount: 0 }
          }]
        : []
    }) as ProviderConnectionProfile;
  }

  return providerProfileSchema.parse(value) as ProviderConnectionProfile;
}

export function parseProviderManifest(value: unknown): ProviderManifest {
  return manifestSchema.parse(value) as ProviderManifest;
}

export function createOpenAiCompatibleProviderManifest(): ProviderManifest {
  return parseProviderManifest({
    schemaVersion: PROVIDER_MANIFEST_SCHEMA_VERSION,
    id: OPENAI_COMPATIBLE_PROVIDER_MANIFEST_ID,
    version: 1,
    title: "OpenAI compatible",
    status: "approved",
    modelDiscovery: {
      method: "GET",
      pathCandidates: ["models", "v1/models"],
      resultPath: "data",
      idPath: "id",
      namePath: "name"
    },
    operations: {
      "image.generate": {
        id: "image.generate",
        capability: "image.generate",
        method: "POST",
        path: "images/generations",
        requestKind: "json",
        responseKind: "json",
        requestFields: [
          {
            targetPath: "model",
            source: { kind: "variable", path: "modelId" },
            required: true
          },
          {
            targetPath: "prompt",
            source: { kind: "variable", path: "prompt" },
            required: true
          }
        ],
        jobMapping: {
          outputPaths: ["data.*.url"],
          inlineOutputPaths: [{ path: "data.*.b64_json", mimeType: "image/png" }]
        }
      }
    },
    metadataCapabilityMaps: [],
    capabilityRules: [{
      capability: "image.generate",
      remoteIdIncludes: ["gpt-image", "dall-e"],
      operationId: "image.generate"
    }]
  });
}
