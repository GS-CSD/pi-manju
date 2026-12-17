import { z } from "zod";
import type { StudioCapabilityDefinition } from "./capabilityRegistry";
import type {
  AssetKind,
  JsonObject,
  JsonValue,
  StudioAsset,
  StudioGraph,
  StudioInputBinding,
  StudioNode,
  TimelineTrackKind,
  VideoProject
} from "./model";
import { parseVideoProject } from "./schema";

export const VIDEO_TEMPLATE_BLUEPRINT_SCHEMA_VERSION = "jarvis.video-template-blueprint.v1" as const;

export type TemplateCapabilityRole = {
  id: string;
  nodeId: string;
  title: string;
  capabilityId: string;
  capabilityVersion: string;
  required: boolean;
};
export type TemplateCapabilityRequirement = { capabilityId: string; capabilityVersion: string };
export type TemplateCreativeConstraints = {
  durationSeconds?: number;
  aspectRatio?: string;
  style?: string;
};
export type VideoTemplateBlueprint = {
  schemaVersion: typeof VIDEO_TEMPLATE_BLUEPRINT_SCHEMA_VERSION;
  id: string;
  name: string;
  intentTags: string[];
  sourceRevision: string;
  roles: TemplateCapabilityRole[];
  capabilityRequirements: TemplateCapabilityRequirement[];
  creativeConstraints: TemplateCreativeConstraints;
  timelineConstraints: { fps: number; trackKinds: TimelineTrackKind[] };
  seedGraph: StudioGraph;
};
export type PublishTemplateBlueprintOptions = {
  id: string;
  name: string;
  intentTags: string[];
};
export type TemplateAssetSummary = {
  id: string;
  kind: AssetKind;
  name: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
};
export type TemplateCapabilitySummary = Pick<
  StudioCapabilityDefinition,
  "id" | "version" | "title" | "manual" | "inputPorts" | "outputPorts" | "providerOperation"
>;
export type TemplateAdaptationContext = {
  instructions: string;
  template: VideoTemplateBlueprint;
  brief: VideoProject["brief"];
  capabilities: TemplateCapabilitySummary[];
  assets: TemplateAssetSummary[];
  budget: VideoProject["budget"];
};

const idSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const textSchema = z.string().trim().min(1).max(2_000);
const positiveSchema = z.number().finite().positive();
const nonNegativeSchema = z.number().finite().min(0);
const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() => z.union([
  z.string(), z.number().finite(), z.boolean(), z.null(), z.array(jsonValueSchema), z.record(jsonValueSchema)
]));
const literalBindingSchema = z.object({ kind: z.literal("literal"), value: jsonValueSchema }).strict();
const nodeSchema = z.object({
  id: idSchema,
  capabilityId: idSchema,
  capabilityVersion: idSchema,
  title: textSchema,
  position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict(),
  groupId: idSchema.optional(),
  inputs: z.record(z.array(literalBindingSchema)),
  params: z.record(jsonValueSchema),
  approval: z.literal("required"),
  status: z.literal("draft"),
  outputAssetIds: z.array(idSchema).max(0)
}).strict();
const edgeSchema = z.object({
  id: idSchema,
  sourceNodeId: idSchema,
  sourcePortId: idSchema,
  targetNodeId: idSchema,
  targetPortId: idSchema
}).strict();
const roleSchema = z.object({
  id: idSchema,
  nodeId: idSchema,
  title: textSchema,
  capabilityId: idSchema,
  capabilityVersion: idSchema,
  required: z.boolean()
}).strict();
const requirementSchema = z.object({ capabilityId: idSchema, capabilityVersion: idSchema }).strict();
const creativeConstraintsSchema = z.object({
  durationSeconds: positiveSchema.optional(),
  aspectRatio: textSchema.optional(),
  style: textSchema.optional()
}).strict();
const blueprintSchema = z.object({
  schemaVersion: z.literal(VIDEO_TEMPLATE_BLUEPRINT_SCHEMA_VERSION),
  id: idSchema,
  name: textSchema,
  intentTags: z.array(textSchema).min(1).max(50),
  sourceRevision: idSchema,
  roles: z.array(roleSchema).max(500),
  capabilityRequirements: z.array(requirementSchema).max(500),
  creativeConstraints: creativeConstraintsSchema,
  timelineConstraints: z.object({
    fps: positiveSchema,
    trackKinds: z.array(z.enum(["video", "voice", "caption", "music"])).max(4)
  }).strict(),
  seedGraph: z.object({
    nodes: z.array(nodeSchema).max(500),
    edges: z.array(edgeSchema).max(2_000),
    viewport: z.object({
      x: z.number().finite(), y: z.number().finite(), zoom: positiveSchema
    }).strict()
  }).strict()
}).strict().superRefine((blueprint, context) => {
  const nodeIds = new Set<string>();
  for (const [index, node] of blueprint.seedGraph.nodes.entries()) {
    if (nodeIds.has(node.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["seedGraph", "nodes", index, "id"],
        message: `Template contains duplicate seed node ${node.id}.`
      });
    }
    nodeIds.add(node.id);
  }
  const nodes = new Map(blueprint.seedGraph.nodes.map(node => [node.id, node]));
  const roleNodeIds = new Set<string>();
  for (const [index, role] of blueprint.roles.entries()) {
    const node = nodes.get(role.nodeId);
    if (!node) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["roles", index, "nodeId"],
        message: `Template role ${role.id} references a missing node ${role.nodeId}.`
      });
      continue;
    }
    if (roleNodeIds.has(role.nodeId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["roles", index, "nodeId"],
        message: `Template seed node ${role.nodeId} has more than one role.`
      });
    }
    roleNodeIds.add(role.nodeId);
    if (role.capabilityId !== node.capabilityId || role.capabilityVersion !== node.capabilityVersion) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["roles", index],
        message: `Template role ${role.id} does not match seed node ${role.nodeId}.`
      });
    }
  }
  for (const node of blueprint.seedGraph.nodes) {
    if (!roleNodeIds.has(node.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["roles"],
        message: `Template seed node ${node.id} is missing a role.`
      });
    }
  }
  const edgeIds = new Set<string>();
  for (const [index, edge] of blueprint.seedGraph.edges.entries()) {
    if (edgeIds.has(edge.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["seedGraph", "edges", index, "id"],
        message: `Template contains duplicate seed edge ${edge.id}.`
      });
    }
    edgeIds.add(edge.id);
    if (!nodes.has(edge.sourceNodeId) || !nodes.has(edge.targetNodeId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["seedGraph", "edges", index],
        message: `Template edge ${edge.id} references a missing node.`
      });
    }
  }
  const requirementKeys = new Set(
    blueprint.capabilityRequirements.map(item => `${item.capabilityId}@${item.capabilityVersion}`)
  );
  for (const node of blueprint.seedGraph.nodes) {
    if (!requirementKeys.has(`${node.capabilityId}@${node.capabilityVersion}`)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["capabilityRequirements"],
        message: `Template is missing capability requirement ${node.capabilityId}@${node.capabilityVersion}.`
      });
    }
  }
});
const optionsSchema = z.object({
  id: idSchema,
  name: textSchema,
  intentTags: z.array(textSchema).min(1).max(50)
}).strict();
const briefSchema = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  durationSeconds: positiveSchema.optional(),
  aspectRatio: textSchema.optional(),
  style: textSchema.optional()
}).strict();
const budgetSchema = z.object({
  limitCents: nonNegativeSchema.optional(),
  approvalThresholdCents: nonNegativeSchema.optional()
}).strict();

const FORBIDDEN_TEMPLATE_KEYS = new Set([
  "apikey", "apitoken", "accesstoken", "refreshtoken", "bearertoken", "authorization",
  "password", "passphrase", "clientsecret", "secret", "secretkey", "privatekey",
  "credential", "credentials", "connection", "connectionid", "provider", "providerid",
  "providerbinding", "providerconnectionid", "model", "modelid", "operation", "operationid",
  "task", "taskid", "providertaskid", "job", "jobid", "endpoint", "baseurl"
]);

function normalizedKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function forbiddenKey(value: string): boolean {
  const normalized = normalizedKey(value);
  return FORBIDDEN_TEMPLATE_KEYS.has(normalized) || normalized.endsWith("url") || normalized.endsWith("uri");
}

function sanitizeJsonValue(value: JsonValue): JsonValue | undefined {
  if (typeof value === "string") {
    return /^(?:https?:|data:)/i.test(value.trim()) ? undefined : value;
  }
  if (value === null || typeof value === "boolean" || typeof value === "number") return value;
  if (Array.isArray(value)) {
    return value.map(sanitizeJsonValue).filter((item): item is JsonValue => item !== undefined);
  }
  const result: Record<string, JsonValue> = {};
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenKey(key)) continue;
    const safe = sanitizeJsonValue(child);
    if (safe !== undefined) result[key] = safe;
  }
  return result;
}

function safeInputs(inputs: StudioNode["inputs"]): StudioNode["inputs"] {
  const result: StudioNode["inputs"] = {};
  for (const [portId, bindings] of Object.entries(inputs)) {
    const safeBindings: StudioInputBinding[] = [];
    for (const binding of bindings) {
      if (binding.kind !== "literal") continue;
      const value = sanitizeJsonValue(binding.value);
      if (value !== undefined) safeBindings.push({ kind: "literal", value });
    }
    if (safeBindings.length) result[portId] = safeBindings;
  }
  return result;
}

function safeParams(params: JsonObject): JsonObject {
  return (sanitizeJsonValue(params) ?? {}) as JsonObject;
}

function seedNode(node: StudioNode): StudioNode {
  return {
    id: node.id,
    capabilityId: node.capabilityId,
    capabilityVersion: node.capabilityVersion,
    title: node.title,
    position: { ...node.position },
    ...(node.groupId ? { groupId: node.groupId } : {}),
    inputs: safeInputs(node.inputs),
    params: safeParams(node.params),
    approval: "required",
    status: "draft",
    outputAssetIds: []
  };
}

function assertSafeBlueprintValues(blueprint: VideoTemplateBlueprint): void {
  for (const node of blueprint.seedGraph.nodes) {
    if (JSON.stringify(sanitizeJsonValue(node.params)) !== JSON.stringify(node.params)) {
      throw new Error(`Template node ${node.id} contains provider, secret, or URL-shaped params.`);
    }
    for (const bindings of Object.values(node.inputs)) {
      for (const binding of bindings) {
        if (binding.kind !== "literal" || sanitizeJsonValue(binding.value) === undefined ||
            JSON.stringify(sanitizeJsonValue(binding.value)) !== JSON.stringify(binding.value)) {
          throw new Error(`Template node ${node.id} contains an unsafe input binding.`);
        }
      }
    }
  }
}

export function parseVideoTemplateBlueprint(value: unknown): VideoTemplateBlueprint {
  const blueprint = blueprintSchema.parse(value) as VideoTemplateBlueprint;
  assertSafeBlueprintValues(blueprint);
  return structuredClone(blueprint);
}

export function publishTemplateBlueprint(
  projectInput: VideoProject,
  optionsInput: PublishTemplateBlueprintOptions
): VideoTemplateBlueprint {
  const project = parseVideoProject(projectInput);
  const options = optionsSchema.parse(optionsInput);
  const sortedNodes = [...project.graph.nodes].sort((left, right) => left.id.localeCompare(right.id));
  const requirements = new Map<string, TemplateCapabilityRequirement>();
  for (const node of sortedNodes) {
    const key = `${node.capabilityId}@${node.capabilityVersion}`;
    requirements.set(key, {
      capabilityId: node.capabilityId,
      capabilityVersion: node.capabilityVersion
    });
  }
  const creativeConstraints: TemplateCreativeConstraints = {};
  if (project.brief.durationSeconds !== undefined) creativeConstraints.durationSeconds = project.brief.durationSeconds;
  if (project.brief.aspectRatio !== undefined) creativeConstraints.aspectRatio = project.brief.aspectRatio;
  if (project.brief.style !== undefined) creativeConstraints.style = project.brief.style;

  return parseVideoTemplateBlueprint({
    schemaVersion: VIDEO_TEMPLATE_BLUEPRINT_SCHEMA_VERSION,
    id: options.id,
    name: options.name,
    intentTags: [...new Set(options.intentTags)].sort(),
    sourceRevision: project.headRevision,
    roles: sortedNodes.map(node => ({
      id: `role.${node.id}`,
      nodeId: node.id,
      title: node.title,
      capabilityId: node.capabilityId,
      capabilityVersion: node.capabilityVersion,
      required: true
    })),
    capabilityRequirements: [...requirements.values()].sort((left, right) =>
      `${left.capabilityId}@${left.capabilityVersion}`.localeCompare(
        `${right.capabilityId}@${right.capabilityVersion}`
      )
    ),
    creativeConstraints,
    timelineConstraints: {
      fps: project.timeline.fps,
      trackKinds: [...new Set(project.timeline.tracks.map(track => track.kind))].sort()
    },
    seedGraph: {
      nodes: sortedNodes.map(seedNode),
      edges: project.graph.edges.map(edge => ({ ...edge })).sort((left, right) => left.id.localeCompare(right.id)),
      viewport: { ...project.graph.viewport }
    }
  });
}

function assetSummary(asset: StudioAsset): TemplateAssetSummary {
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
    ...(asset.durationSeconds !== undefined ? { durationSeconds: asset.durationSeconds } : {})
  };
}

export function createTemplateAdaptationContext(
  templateInput: VideoTemplateBlueprint,
  briefInput: VideoProject["brief"],
  capabilities: StudioCapabilityDefinition[],
  assets: StudioAsset[],
  budgetInput: VideoProject["budget"]
): TemplateAdaptationContext {
  const template = parseVideoTemplateBlueprint(templateInput);
  const brief = briefSchema.parse(briefInput) as VideoProject["brief"];
  const budget = budgetSchema.parse(budgetInput) as VideoProject["budget"];
  return {
    instructions: "Adapt this blueprint to the user brief; you may add, remove, and rewire nodes.",
    template,
    brief: structuredClone(brief),
    capabilities: capabilities.map(capability => ({
      id: capability.id,
      version: capability.version,
      title: capability.title,
      ...(capability.manual ? { manual: structuredClone(capability.manual) } : {}),
      inputPorts: structuredClone(capability.inputPorts),
      outputPorts: structuredClone(capability.outputPorts),
      ...(capability.providerOperation ? { providerOperation: capability.providerOperation } : {})
    })).sort((left, right) => `${left.id}@${left.version}`.localeCompare(`${right.id}@${right.version}`)),
    assets: assets.map(assetSummary).sort((left, right) => left.id.localeCompare(right.id)),
    budget: structuredClone(budget)
  };
}
