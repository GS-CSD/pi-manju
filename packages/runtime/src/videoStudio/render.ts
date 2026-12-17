import { z } from "zod";
import { visualTransformSchema, visualMotionSchema } from "./visualTransform";
import type {
  AssetKind,
  StudioAsset,
  TimelineClip,
  TimelineTrackKind,
  TimelineTransition,
  VideoProject
} from "./model";
import { parseVideoProject, dissolveSchema } from "./schema";
import { isDissolveOverlap, validateTimelineDissolves } from "./dissolve";
import { timelineTrackAudible, validateStudioTimeline } from "./timeline";

export const VIDEO_RENDER_MANIFEST_SCHEMA_VERSION = "jarvis.video-render-manifest.v1" as const;

export type RenderManifestAsset = {
  id: string;
  kind: AssetKind;
  name: string;
  uri: string;
  checksum: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
};

export type RenderManifestClip = {
  id: string;
  assetId: string;
  startSeconds: number;
  sourceInSeconds: number;
  sourceOutSeconds: number;
  transition?: TimelineTransition;
  visualTransform?: TimelineClip["visualTransform"];
  visualMotion?: TimelineClip["visualMotion"];
  visualFadeInSeconds?: number;
  visualFadeOutSeconds?: number;
  dissolveTo?: TimelineClip["dissolveTo"];
  volume?: number;
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  captionText?: string;
};

export type RenderManifestTrack = {
  id: string;
  kind: TimelineTrackKind;
  title: string;
  exclusive: boolean;
  clips: RenderManifestClip[];
};

export type VideoRenderManifest = {
  schemaVersion: typeof VIDEO_RENDER_MANIFEST_SCHEMA_VERSION;
  projectId: string;
  projectRevision: string;
  projectUpdatedAt: string;
  durationSeconds: number;
  timelineFps: number;
  renderSettings: VideoProject["renderSettings"];
  assets: RenderManifestAsset[];
  tracks: RenderManifestTrack[];
};

const idSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const textSchema = z.string().trim().min(1).max(2_000);
const nonNegativeSchema = z.number().finite().min(0);
const positiveSchema = z.number().finite().positive();
const transitionSchema = z.object({
  type: z.enum(["cut", "fade", "dissolve"]),
  durationSeconds: nonNegativeSchema
}).strict();
const renderAssetSchema = z.object({
  id: idSchema,
  kind: z.enum(["image", "video", "audio", "caption", "text", "document", "brand"]),
  name: textSchema,
  uri: z.string().trim().min(1).max(20_000).refine(uri => !/^data:/i.test(uri), "Render asset URI must not embed data."),
  checksum: z.string().trim().min(1).max(500),
  mimeType: z.string().trim().min(1).max(500).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  durationSeconds: positiveSchema.optional()
}).strict();
const renderClipSchema = z.object({
  id: idSchema,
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
  volume: nonNegativeSchema.optional(),
  fadeInSeconds: nonNegativeSchema.optional(),
  fadeOutSeconds: nonNegativeSchema.optional(),
  captionText: z.string().max(100_000).optional()
}).strict();
const renderTrackSchema = z.object({
  id: idSchema,
  kind: z.enum(["video", "voice", "caption", "music"]),
  title: textSchema,
  exclusive: z.boolean(),
  clips: z.array(renderClipSchema).max(100_000)
}).strict();
const ALLOWED_ASSET_KINDS: Record<TimelineTrackKind, AssetKind[]> = {
  video: ["video", "image"],
  voice: ["audio"],
  caption: ["caption", "text"],
  music: ["audio"]
};
const renderManifestSchema: z.ZodType<VideoRenderManifest> = z.object({
  schemaVersion: z.literal(VIDEO_RENDER_MANIFEST_SCHEMA_VERSION),
  projectId: idSchema,
  projectRevision: idSchema,
  projectUpdatedAt: z.string().datetime(),
  durationSeconds: nonNegativeSchema,
  timelineFps: positiveSchema,
  renderSettings: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    fps: positiveSchema,
    format: z.literal("mp4")
  }).strict(),
  assets: z.array(renderAssetSchema).max(100_000),
  tracks: z.array(renderTrackSchema).max(100_000)
}).strict().superRefine((manifest, context) => {
  const assets = new Map<string, RenderManifestAsset>();
  for (const [index, asset] of manifest.assets.entries()) {
    if (assets.has(asset.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["assets", index, "id"],
        message: `Render manifest contains duplicate asset ${asset.id}.`
      });
    }
    assets.set(asset.id, asset);
    const uriError = renderUriError(asset.id, asset.uri);
    if (uriError) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["assets", index, "uri"],
        message: uriError
      });
    }
  }
  const tracks = new Set<string>();
  const clips = new Set<string>();
  const referencedAssets = new Set<string>();
  let duration = 0;
  for (const [trackIndex, track] of manifest.tracks.entries()) {
    if (tracks.has(track.id)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["tracks", trackIndex, "id"],
        message: `Render manifest contains duplicate track ${track.id}.`
      });
    }
    tracks.add(track.id);
    for (const [clipIndex, clip] of track.clips.entries()) {
      if (clips.has(clip.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex, "id"],
          message: `Render manifest contains duplicate clip ${clip.id}.`
        });
      }
      clips.add(clip.id);
      referencedAssets.add(clip.assetId);
      const asset = assets.get(clip.assetId);
      if (!asset) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex, "assetId"],
          message: `Render clip ${clip.id} references missing asset ${clip.assetId}.`
        });
      } else {
        if (clip.visualMotion && (!["image", "video"].includes(asset.kind) || clip.captionText)) {
          context.addIssue({ code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips", clipIndex, "visualMotion"],
            message: "Visual motion requires an image or video without mixed caption text." });
        }
        if (clip.visualTransform && !["image", "video"].includes(asset.kind)) {
          context.addIssue({ code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips", clipIndex, "visualTransform"],
            message: "Visual transforms require an image or video asset." });
        }
        if ((clip.visualFadeInSeconds !== undefined || clip.visualFadeOutSeconds !== undefined) && !["image", "video"].includes(asset.kind)) {
          context.addIssue({ code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips", clipIndex], message: "Visual fades require an image or video asset." });
        }
        if (!ALLOWED_ASSET_KINDS[track.kind].includes(asset.kind)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips", clipIndex, "assetId"],
            message: `Render clip ${clip.id} asset ${asset.id} is incompatible with ${track.kind} track ${track.id}.`
          });
        }
        if (asset.durationSeconds !== undefined && clip.sourceOutSeconds > asset.durationSeconds) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips", clipIndex, "sourceOutSeconds"],
            message: `Render clip ${clip.id} exceeds asset ${asset.id} duration.`
          });
        }
      }
      const clipDuration = clip.sourceOutSeconds - clip.sourceInSeconds;
      if ((clip.visualFadeInSeconds ?? 0) + (clip.visualFadeOutSeconds ?? 0) > clipDuration + 1e-9) {
        context.addIssue({ code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex], message: `Render clip ${clip.id} visual fades exceed clip duration.` });
      }
      if (clipDuration <= 0) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex, "sourceOutSeconds"],
          message: `Render clip ${clip.id} must have a positive source range.`
        });
      }
      if (clip.transition && clip.transition.durationSeconds > clipDuration) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex, "transition"],
          message: `Render clip ${clip.id} transition exceeds clip duration.`
        });
      }
      if ((clip.fadeInSeconds ?? 0) + (clip.fadeOutSeconds ?? 0) > clipDuration) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["tracks", trackIndex, "clips", clipIndex],
          message: `Render clip ${clip.id} fades exceed clip duration.`
        });
      }
      duration = Math.max(duration, clip.startSeconds + clipDuration);
    }
    if (track.exclusive) {
      const ordered = [...track.clips].sort(
        (left, right) => left.startSeconds - right.startSeconds || left.id.localeCompare(right.id)
      );
      for (let index = 1; index < ordered.length; index += 1) {
        const previous = ordered[index - 1];
        const current = ordered[index];
        const previousEnd = previous.startSeconds + previous.sourceOutSeconds - previous.sourceInSeconds;
        if (current.startSeconds < previousEnd && !isDissolveOverlap(previous, current)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["tracks", trackIndex, "clips"],
            message: `Exclusive render track ${track.id} contains overlapping clips ${previous.id} and ${current.id}.`
          });
        }
      }
    }
  }
  for (const message of validateTimelineDissolves(manifest.tracks,
    manifest.tracks.flatMap(track => track.clips.map(clip => ({ ...clip, trackId: track.id }))),
    Object.fromEntries(assets), manifest.timelineFps)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["tracks"], message });
  }
  for (const assetId of assets.keys()) {
    if (!referencedAssets.has(assetId)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["assets"],
        message: `Render asset ${assetId} is not referenced by a clip.`
      });
    }
  }
  if (Math.abs(duration - manifest.durationSeconds) > 1e-9) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["durationSeconds"],
      message: "Render manifest duration does not match its clips."
    });
  }
});

const SENSITIVE_QUERY_NAMES = new Set([
  "key", "apikey", "token", "accesstoken", "refreshtoken", "idtoken", "bearertoken",
  "secret", "clientsecret", "password", "credential", "authorization", "signature", "sig"
]);

function normalizedQueryName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function renderUriError(assetId: string, uri: string): string | undefined {
  if (/^[A-Za-z]:[\\/]/.test(uri) || uri.startsWith("/")) return undefined;
  let url: URL;
  try { url = new URL(uri); }
  catch { return undefined; }
  if (!["http:", "https:", "file:"].includes(url.protocol) || url.username || url.password) {
    return `Render asset ${assetId} uses an unsupported or credentialed URI.`;
  }
  if (url.hash) return `Render asset ${assetId} URI contains fragment data.`;
  for (const name of url.searchParams.keys()) {
    const normalized = normalizedQueryName(name);
    if ([...SENSITIVE_QUERY_NAMES].some(sensitive => normalized === sensitive || normalized.endsWith(sensitive))) {
      return `Render asset ${assetId} URI contains credential-shaped query data.`;
    }
  }
  return undefined;
}

function assertSafeRenderUri(asset: StudioAsset): void {
  const error = renderUriError(asset.id, asset.uri);
  if (error) throw new Error(error);
}

function assertRenderableAsset(project: VideoProject, asset: StudioAsset): void {
  if (!asset.checksum?.trim()) throw new Error(`Render asset ${asset.id} is missing a checksum.`);
  assertSafeRenderUri(asset);
  const nodeId = asset.provenance.nodeId;
  if (!nodeId && ["generated", "derived"].includes(asset.provenance.source)) {
    throw new Error(`Render ${asset.provenance.source} asset ${asset.id} requires a source node.`);
  }
  if (!nodeId) return;
  const node = project.graph.nodes.find(item => item.id === nodeId);
  if (!node) throw new Error(`Render asset ${asset.id} references missing source node ${nodeId}.`);
  if (!["succeeded", "cached"].includes(node.status) || !node.outputAssetIds.includes(asset.id)) {
    throw new Error(`Render asset ${asset.id} is stale or is not a successful node output.`);
  }
}

function manifestAsset(asset: StudioAsset): RenderManifestAsset {
  return {
    id: asset.id,
    kind: asset.kind,
    name: asset.name,
    uri: asset.uri,
    checksum: asset.checksum!,
    ...(asset.mimeType !== undefined ? { mimeType: asset.mimeType } : {}),
    ...(asset.width !== undefined ? { width: asset.width } : {}),
    ...(asset.height !== undefined ? { height: asset.height } : {}),
    ...(asset.durationSeconds !== undefined ? { durationSeconds: asset.durationSeconds } : {})
  };
}

function manifestClip(clip: TimelineClip): RenderManifestClip {
  return {
    id: clip.id,
    assetId: clip.assetId,
    startSeconds: clip.startSeconds,
    sourceInSeconds: clip.sourceInSeconds,
    sourceOutSeconds: clip.sourceOutSeconds,
    ...(clip.transition ? { transition: { ...clip.transition } } : {}),
    ...(clip.visualTransform ? { visualTransform: structuredClone(clip.visualTransform) } : {}),
    ...(clip.visualMotion ? { visualMotion: structuredClone(clip.visualMotion) } : {}),
    ...(clip.visualFadeInSeconds !== undefined ? { visualFadeInSeconds: clip.visualFadeInSeconds } : {}),
    ...(clip.visualFadeOutSeconds !== undefined ? { visualFadeOutSeconds: clip.visualFadeOutSeconds } : {}),
    ...(clip.dissolveTo ? { dissolveTo: { ...clip.dissolveTo } } : {}),
    ...(clip.volume !== undefined ? { volume: clip.volume } : {}),
    ...(clip.fadeInSeconds !== undefined ? { fadeInSeconds: clip.fadeInSeconds } : {}),
    ...(clip.fadeOutSeconds !== undefined ? { fadeOutSeconds: clip.fadeOutSeconds } : {}),
    ...(clip.captionText !== undefined ? { captionText: clip.captionText } : {})
  };
}

function clipEnd(clip: TimelineClip): number {
  return clip.startSeconds + clip.sourceOutSeconds - clip.sourceInSeconds;
}

export function parseVideoRenderManifest(value: unknown): VideoRenderManifest {
  return structuredClone(renderManifestSchema.parse(value));
}

export function compileRenderManifest(projectInput: VideoProject, revision: string): VideoRenderManifest {
  const project = parseVideoProject(projectInput);
  const requestedRevision = idSchema.parse(revision);
  if (project.headRevision !== requestedRevision) {
    throw new Error(
      `Render revision ${requestedRevision} does not match project head ${project.headRevision}.`
    );
  }
  const timeline = validateStudioTimeline(project);
  if (!timeline.ok) throw new Error(`Video project timeline is not renderable: ${timeline.errors.join(" ")}`);

  const assetIds = new Set(project.timeline.clips.map(clip => clip.assetId));
  const assets = [...assetIds].map(assetId => {
    const asset = project.assetIndex[assetId];
    if (!asset) throw new Error(`Render references missing asset ${assetId}.`);
    assertRenderableAsset(project, asset);
    return manifestAsset(asset);
  }).sort((left, right) => left.id.localeCompare(right.id));

  const tracks = project.timeline.tracks.map(track => ({
    id: track.id,
    kind: track.kind,
    title: track.title,
    exclusive: track.exclusive,
    clips: project.timeline.clips
      .filter(clip => clip.trackId === track.id)
      .sort((left, right) => left.startSeconds - right.startSeconds || left.id.localeCompare(right.id))
      .map(clip => manifestClip(!timelineTrackAudible(project.timeline.tracks, track.id)
        && ["audio", "video"].includes(project.assetIndex[clip.assetId].kind) ? { ...clip, volume: 0 } : clip))
  }));
  const durationSeconds = project.timeline.clips.reduce(
    (duration, clip) => Math.max(duration, clipEnd(clip)),
    0
  );

  return parseVideoRenderManifest({
    schemaVersion: VIDEO_RENDER_MANIFEST_SCHEMA_VERSION,
    projectId: project.id,
    projectRevision: requestedRevision,
    projectUpdatedAt: project.updatedAt,
    durationSeconds,
    timelineFps: project.timeline.fps,
    renderSettings: { ...project.renderSettings },
    assets,
    tracks
  });
}
