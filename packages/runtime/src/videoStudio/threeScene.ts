import {z} from 'zod';

export const threeSceneSchema = z.object({
  version:z.literal(3),
  kind:z.literal('three-program'),
  title:z.string().trim().min(1).max(100),
  script:z.string().min(1).max(96000).superRefine((source,ctx)=>{
    if(!source.trim() || source.includes('\0') || /<\/script/i.test(source) || new TextEncoder().encode(source).byteLength>192000) {
      ctx.addIssue({code:z.ZodIssueCode.custom,message:'Three.js 源码为空、包含非法字符或超过长度限制'});
    }
  }),
  durationSeconds:z.number().int().min(1).max(120).default(8),
  fps:z.union([z.literal(24),z.literal(30),z.literal(60)]).default(24),
  output:z.object({
    aspectRatio:z.enum(['16:9','9:16','1:1']).default('16:9'),
    resolution:z.enum(['720p','1080p']).default('720p')
  }).strict().default({aspectRatio:'16:9',resolution:'720p'})
}).strict();

export type ThreeScenePlan = z.infer<typeof threeSceneSchema>;
