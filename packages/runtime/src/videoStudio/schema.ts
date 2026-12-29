import { z } from "zod";
import { productionPlanSchema } from "./productionGovernance";
import { visualTransformSchema, visualMotionSchema } from "./visualTransform";
import {
  VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
  VIDEO_PROJECT_SCHEMA_VERSION,
  type JsonValue,
  type VideoProject,
  type VideoProjectRevision
} from "./model";

export const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(jsonValueSchema)])
);
export const jsonObjectSchema = z.record(jsonValueSchema);
export const idSchema = z.string().trim().min(1).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
export const nonNegativeSchema = z.number().finite().min(0);
export const positiveSchema = z.number().finite().positive();

const visualConsistencyCardSchema = z.object({
  id: idSchema,
  label: z.string().trim().min(1).max(200),
  description: z.string().trim().min(1).max(2_000),
  visualAnchors: z.array(z.string().trim().min(1).max(500)).max(50),
  referenceAssetIds: z.array(idSchema).max(50).optional()
}).strict();

export const videoProjectBriefSchema = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  objective: z.string().trim().min(1).max(2_000).optional(),
  audience: z.string().trim().min(1).max(500).optional(),
  durationSeconds: positiveSchema.optional(),
  aspectRatio: z.string().trim().min(1).max(100).optional(),
  style: z.string().trim().min(1).max(500).optional(),
  constraints: z.array(z.string().trim().min(1).max(500)).max(100).optional(),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).max(100).optional(),
  characterCards: z.array(visualConsistencyCardSchema).max(100).optional(),
  sceneCards: z.array(visualConsistencyCardSchema).max(200).optional()
}).strict();

export const structuredVideoProjectBriefSchema = videoProjectBriefSchema.extend({
  objective: z.string().trim().min(1).max(2_000),
  constraints: z.array(z.string().trim().min(1).max(500)).max(100),
  acceptanceCriteria: z.array(z.string().trim().min(1).max(500)).max(100),
  characterCards: z.array(visualConsistencyCardSchema).max(100),
  sceneCards: z.array(visualConsistencyCardSchema).max(200)
}).strict();

export const providerBindingSchema = z
  .object({
    connectionId: idSchema,
    modelId: z.string().trim().min(1).optional(),
    operationId: z.string().trim().min(1).optional()
  })
  .strict();

export const inputBindingSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("asset"), assetId: idSchema }).strict(),
  z.object({ kind: z.literal("literal"), value: jsonValueSchema }).strict()
]);

export const studioNodeSchema = z
  .object({
    id: idSchema,
    capabilityId: idSchema,
    capabilityVersion: z.string().trim().min(1),
    title: z.string().trim().min(1),
    description: z.string().trim().min(1).max(500).optional(),
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
    groupId: idSchema.optional(),
    canvasWidth: z.number().int().min(280).max(640).optional(),
    visualLocks:z.array(z.object({
      cardId:idSchema,text:z.string().min(1).max(2000),references:z.array(idSchema).max(6),positions:z.array(z.number().int().min(0).max(5)).max(6).optional()
    }).strict()).max(12).optional(),
    inputs: z.record(z.array(inputBindingSchema)),
    params: jsonObjectSchema,
    providerBinding: providerBindingSchema.optional(),
    approval: z.enum(["approved", "required", "rejected"]),
    status: z.enum([
      "draft", "blocked", "queued", "running", "retrying", "paused",
      "succeeded", "failed", "cancelled", "stale", "cached"
    ]),
    outputAssetIds: z.array(idSchema),
    lastSuccessfulHash: z.string().min(1).optional(),
    jobId: idSchema.optional()
  })
  .strict();

export const studioEdgeSchema = z
  .object({
    id: idSchema,
    sourceNodeId: idSchema,
    sourcePortId: idSchema,
    targetNodeId: idSchema,
    targetPortId: idSchema
  })
  .strict();

const provenanceSchema = z
  .object({
    source: z.enum(["upload", "url", "generated", "derived"]),
    sourceUrl: z.string().url().optional(),
    nodeId: idSchema.optional(),
    revisionId: idSchema.optional(),
    providerConnectionId: idSchema.optional(),
    modelId: z.string().trim().min(1).optional(),
    providerTaskId: z.string().trim().min(1).optional(),
    prompt: z.string().optional(),
    params: jsonObjectSchema.optional(),
    parentAssetIds: z.array(idSchema)
  })
  .strict();

export const assetSchema = z
  .object({
    localVideoUri: z.string().regex(/^\/api\/jarvis\/studio-media\/[\w-]+\/playback\/[a-f0-9]{64}\.mp4$/).optional(),
    id: idSchema,
    kind: z.enum(["image", "video", "audio", "caption", "text", "document", "brand", "model"]),
    name: z.string().trim().min(1),
    text: z.string().min(1).max(200_000).optional(),
    uri: z.string().trim().min(1).refine(uri => !/^data:/i.test(uri), "Asset URI must not embed binary data."),
    checksum: z.string().trim().min(1).optional(),
    mimeType: z.string().trim().min(1).optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    durationSeconds: positiveSchema.optional(),
    candidateGroupId: idSchema.optional(),
    selected: z.boolean().optional(),
    provenance: provenanceSchema,
    createdAt: z.string().datetime()
  })
  .strict();

export const transitionSchema = z
  .object({ type: z.enum(["cut", "fade", "dissolve"]), durationSeconds: nonNegativeSchema })
  .strict();

export const dissolveSchema = z.object({ nextClipId: idSchema, durationSeconds: positiveSchema }).strict();

export const clipSchema = z
  .object({
    id: idSchema,
    trackId: idSchema,
    assetId: idSchema,
    startSeconds: nonNegativeSchema,
    sourceInSeconds: nonNegativeSchema,
    sourceOutSeconds: positiveSchema,
    transition: transitionSchema.optional(),
    visualTransform: visualTransformSchema.optional(),
    visualMotion: visualMotionSchema.optional(),
    visualFadeInSeconds: nonNegativeSchema.optional(),
    visualFadeOutSeconds: nonNegativeSchema.optional(),
    dissolveTo: dissolveSchema.optional(),
    volume: z.number().finite().min(0).optional(),
    fadeInSeconds: nonNegativeSchema.optional(),
    fadeOutSeconds: nonNegativeSchema.optional(),
    captionText: z.string().optional()
  })
  .strict();

export const timelineTrackSchema = z.object({
  id: idSchema,
  kind: z.enum(["video", "voice", "caption", "music"]),
  title: z.string().trim().min(1),
  exclusive: z.boolean(),
  muted: z.boolean().optional(),
  solo: z.boolean().optional(),
  locked: z.boolean().optional()
}).strict();

// Declarative draft factories only. Never deserialize an executor, operation or provider.
export const localRecipeSchema = z.object({
  id:z.string().regex(/^local\.[a-z][a-z0-9_-]{1,31}$/),
  title:z.string().trim().min(1).max(40),
  mode:z.enum(['image','video','sequence']),
  instruction:z.string().trim().min(1).max(400),
  proposedAt:z.string().datetime(), approvedAt:z.string().datetime().optional()
}).strict();

export const videoProjectSchema = z
  .object({
    production: productionPlanSchema.optional(),
    schemaVersion: z.literal(VIDEO_PROJECT_SCHEMA_VERSION),
    id: idSchema,
    title: z.string().trim().min(1),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    headRevision: idSchema,
    brief: videoProjectBriefSchema,
    coverAssetId: idSchema.optional(),
    graph: z
      .object({
        nodes: z.array(studioNodeSchema),
        edges: z.array(studioEdgeSchema),
        autoEditingHubDismissed: z.boolean().optional(),
        recipes:z.array(localRecipeSchema).max(24).refine(items=>new Set(items.map(r=>r.id)).size===items.length).optional(),
        styleCards:z.array(visualConsistencyCardSchema).max(50).optional(),
        mediaTemplates: z.array(z.object({
          id:idSchema, title:z.string().trim().min(1).max(40),
          capabilityId:z.enum(['image.generate','video.generate']),
          params:z.record(z.string().regex(/^(size|resolution|aspect_ratio|ratio|duration|fps)$/),
            z.union([z.string().regex(/^[a-z\d_:.×-]{1,32}$/i),z.number().finite().min(-1).max(600)]))
        }).strict()).max(12).optional(),
        viewport: z
          .object({ x: z.number().finite(), y: z.number().finite(), zoom: positiveSchema })
          .strict()
      })
      .strict(),
    timeline: z
      .object({
        fps: positiveSchema,
        tracks: z.array(timelineTrackSchema),
        clips: z.array(clipSchema)
      })
      .strict(),
    assetIndex: z.record(assetSchema),
    providerBindings: z.record(providerBindingSchema),
    renderSettings: z
      .object({
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        fps: positiveSchema,
        format: z.literal("mp4")
      })
      .strict(),
    budget: z
      .object({ limitCents: nonNegativeSchema.optional(), approvalThresholdCents: nonNegativeSchema.optional() })
      .strict()
  })
  .strict();

export const videoProjectRevisionSchema = z
  .object({
    schemaVersion: z.literal(VIDEO_PROJECT_REVISION_SCHEMA_VERSION),
    id: idSchema,
    projectId: idSchema,
    parentRevision: idSchema,
    createdAt: z.string().datetime(),
    operations: z.array(jsonObjectSchema)
  })
  .strict();

function schemaVersionOf(value: unknown): unknown {
  return value && typeof value === "object" ? (value as Record<string, unknown>).schemaVersion : undefined;
}

const FORBIDDEN_PROJECT_FIELD_NAMES = new Set([
  "apikey",
  "apitoken",
  "accesstoken",
  "refreshtoken",
  "bearertoken",
  "authorization",
  "password",
  "passphrase",
  "clientsecret",
  "secret",
  "secretkey",
  "privatekey",
  "credential",
  "credentials",
  "baseurl"
]);

function normalizedFieldName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function assertSafeVideoStudioJson(value: unknown, visited = new WeakSet<object>()): void {
  if (typeof value === "string" && /^data:/i.test(value.trim())) {
    throw new Error("Embedded data URI is not allowed in video project JSON.");
  }
  if (!value || typeof value !== "object" || visited.has(value)) return;
  visited.add(value);
  if (Array.isArray(value)) {
    for (const item of value) assertSafeVideoStudioJson(item, visited);
    return;
  }
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_PROJECT_FIELD_NAMES.has(normalizedFieldName(key))) {
      throw new Error(`Secret-shaped field ${key} is not allowed in video project JSON.`);
    }
    assertSafeVideoStudioJson(item, visited);
  }
}

export function parseVideoProject(value: unknown): VideoProject {
  const version = schemaVersionOf(value);
  if (version !== VIDEO_PROJECT_SCHEMA_VERSION) {
    throw new Error(`Unsupported video project schema version: ${String(version ?? "missing")}.`);
  }
  const project = videoProjectSchema.parse(value) as VideoProject;
  assertSafeVideoStudioJson(project);
  return project;
}

export function parseVideoProjectRevision(value: unknown): VideoProjectRevision {
  const version = schemaVersionOf(value);
  if (version !== VIDEO_PROJECT_REVISION_SCHEMA_VERSION) {
    throw new Error(`Unsupported video project revision schema version: ${String(version ?? "missing")}.`);
  }
  const revision = videoProjectRevisionSchema.parse(value) as VideoProjectRevision;
  assertSafeVideoStudioJson(revision);
  return revision;
}
