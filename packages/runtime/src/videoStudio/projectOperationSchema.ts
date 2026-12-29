import { z } from "zod";
import { visualTransformSchema, visualMotionSchema } from "./visualTransform";
import type { ProjectOperation, ProjectPatchProposal } from "./patch";
import {
  assertSafeVideoStudioJson,
  assetSchema,
  clipSchema,
  idSchema,
  inputBindingSchema,
  jsonObjectSchema,
  nonNegativeSchema,
  positiveSchema,
  providerBindingSchema,
  structuredVideoProjectBriefSchema,
  studioEdgeSchema,
  studioNodeSchema,
  timelineTrackSchema,
  transitionSchema
} from "./schema";

export const PROJECT_OPERATION_TYPES = [
  "setBrief", "addNode", "removeNode", "moveNode", "setNodeParams", "reviewImageInputs", "setNodeInput", "bindProvider",
  "connectPorts", "disconnectPorts", "upsertAsset", "selectAssetCandidate", "addTrack", "setTrackState", "reorderTracks", "removeTrack",
  "addClip", "moveClip", "trimClip", "removeClip", "setTransition", "setCaption",
  "setClipTransform", "setClipMotion", "setClipVisualFades", "setClipDissolve", "setRenderSettings"
] as const;

const aiAddedNodeSchema = studioNodeSchema.superRefine((node, context) => {
  if (node.status !== "draft" || node.approval !== "required" || node.outputAssetIds.length ||
      node.jobId || node.lastSuccessfulHash || node.providerBinding) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      message: "AI-added nodes must begin as unexecuted drafts without provider bindings."
    });
  }
});

export const projectOperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("setBrief"),
    sourceRequest: z.string().trim().min(1).max(20_000),
    brief: structuredVideoProjectBriefSchema
  }).strict(),
  z.object({ type: z.literal("addNode"), node: aiAddedNodeSchema }).strict(),
  z.object({ type: z.literal("removeNode"), nodeId: idSchema }).strict(),
  z.object({
    type: z.literal("moveNode"),
    nodeId: idSchema,
    position: z.object({ x: z.number().finite(), y: z.number().finite() }).strict()
  }).strict(),
  z.object({ type: z.literal("setNodeParams"), nodeId: idSchema, params: jsonObjectSchema }).strict(),
  z.object({type:z.literal('reviewImageInputs'),nodeId:idSchema,
    decisions:z.array(z.object({key:z.string().min(1).max(500),action:z.enum(['keep','remove'])}).strict()).max(1000),
    confirmations:z.array(z.object({assetId:idSchema,sourceVersion:z.string().min(1).max(20000),checksum:z.string().regex(/^[a-f0-9]{64}$/)}).strict()).max(30)
  }).strict(),
  z.object({
    type: z.literal("setNodeInput"), nodeId: idSchema, portId: idSchema,
    bindings: z.array(inputBindingSchema).max(500)
  }).strict(),
  z.object({
    type: z.literal("bindProvider"), nodeId: idSchema, binding: providerBindingSchema.optional()
  }).strict(),
  z.object({ type: z.literal("connectPorts"), edge: studioEdgeSchema }).strict(),
  z.object({ type: z.literal("disconnectPorts"), edgeId: idSchema }).strict(),
  z.object({ type: z.literal("upsertAsset"), asset: assetSchema }).strict(),
  z.object({
    type: z.literal("selectAssetCandidate"), candidateGroupId: idSchema, assetId: idSchema
  }).strict(),
  z.object({ type: z.literal("addTrack"), track: timelineTrackSchema }).strict(),
  z.object({ type: z.literal("setTrackState"), trackId: idSchema, state: z.object({
    muted: z.boolean().optional(), solo: z.boolean().optional(), locked: z.boolean().optional()
  }).strict() }).strict(),
  z.object({ type: z.literal("reorderTracks"), trackIds: z.array(idSchema).max(5000) }).strict(),
  z.object({ type: z.literal("removeTrack"), trackId: idSchema }).strict(),
  z.object({ type: z.literal("addClip"), clip: clipSchema }).strict(),
  z.object({
    type: z.literal("moveClip"), clipId: idSchema, trackId: idSchema, startSeconds: nonNegativeSchema
  }).strict(),
  z.object({
    type: z.literal("trimClip"), clipId: idSchema,
    sourceInSeconds: nonNegativeSchema, sourceOutSeconds: positiveSchema
  }).strict(),
  z.object({ type: z.literal("removeClip"), clipId: idSchema }).strict(),
  z.object({
    type: z.literal("setTransition"), clipId: idSchema, transition: transitionSchema.optional()
  }).strict(),
  z.object({ type: z.literal("setCaption"), clipId: idSchema, captionText: z.string().max(100_000) }).strict(),
  z.object({ type: z.literal("setClipTransform"), clipId: idSchema, transform: visualTransformSchema.optional() }).strict(),
  z.object({ type: z.literal("setClipMotion"), clipId: idSchema, motion: visualMotionSchema.optional() }).strict(),
  z.object({ type: z.literal("setClipVisualFades"), clipId: idSchema,
    fadeInSeconds: nonNegativeSchema, fadeOutSeconds: nonNegativeSchema }).strict(),
  z.object({ type: z.literal("setClipDissolve"), clipId: idSchema, nextClipId: idSchema.optional(), durationSeconds: nonNegativeSchema, moveLinkedTail: z.boolean().optional() }).strict(),
  z.object({
    type: z.literal("setRenderSettings"),
    settings: z.object({
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
      fps: positiveSchema.optional(),
      format: z.literal("mp4").optional()
    }).strict()
  }).strict()
]);

export const projectPatchProposalSchema = z.object({
  baseRevision: idSchema,
  summary: z.string().trim().min(1).max(2_000),
  operations: z.array(projectOperationSchema).max(200),
  affectedNodeIds: z.array(idSchema).max(500).default([]),
  missingInputs: z.array(z.string().trim().min(1).max(500)).max(100).default([]),
  estimatedCallCount: z.number().int().min(0).max(10_000).optional(),
  estimatedCostCents: z.number().int().min(0).optional()
}).strict();

export type ParsedProjectPatchProposal = ProjectPatchProposal & {
  summary: string;
  affectedNodeIds: string[];
  missingInputs: string[];
};

export function parseProjectOperation(value: unknown): ProjectOperation {
  const operation = projectOperationSchema.parse(value) as ProjectOperation;
  assertSafeVideoStudioJson(operation);
  return operation;
}

export function parseProjectPatchProposal(value: unknown): ParsedProjectPatchProposal {
  const proposal = projectPatchProposalSchema.parse(value) as ParsedProjectPatchProposal;
  assertSafeVideoStudioJson(proposal);
  return proposal;
}
