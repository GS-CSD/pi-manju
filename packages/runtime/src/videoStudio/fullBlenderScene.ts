import {threeSceneSchema} from './threeScene';
import { z } from 'zod';
import { webModelingPlanSchema } from './webModeling';

/** Untrusted, review-only source. Execution requires explicit approval and OS isolation;
 * schema validation is not a sandbox and does not establish Python safety. */
export const fullBlenderSceneSchema = z.object({
  version: z.literal(2),
  kind: z.literal('blender-program'),
  title: z.string().trim().min(1).max(100),
  script: z.string().max(96_000).superRefine((source, ctx) => {
    if (!source.trim()) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Blender 程序不能为空白' });
    if (source.includes('\0')) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Blender 程序不能包含 NUL' });
    if (new TextEncoder().encode(source).byteLength > 192_000) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Blender 程序 UTF-8 长度不能超过 192000 字节' });
    }
  }),
  durationSeconds: z.number().int().min(1).max(120).default(8),
  fps: z.union([z.literal(24), z.literal(30)]).default(24),
  output: z.object({
    aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
    resolution: z.enum(['720p', '1080p']).default('720p')
  }).strict().default({ aspectRatio: '16:9', resolution: '720p' })
}).strict();

export type FullBlenderScenePlan = z.infer<typeof fullBlenderSceneSchema>;
export const modelingScenePlanSchema = z.union([webModelingPlanSchema, fullBlenderSceneSchema, threeSceneSchema]);
export type ModelingScenePlan = z.infer<typeof modelingScenePlanSchema>;
