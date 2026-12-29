import { z } from 'zod';
import { webModelingPlanSchema } from './webModeling';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/);
export const blenderProductionActionSchema = z.enum(['build', 'preview', 'render']);
export const blenderProductionCommandSchema = z.object({
  projectId: id, nodeId: id, baseRevision: id, plan: webModelingPlanSchema,
  action: blenderProductionActionSchema, approved: z.literal(true), sampleFrames:z.boolean().optional(),
}).strict();
export type BlenderProductionCommand = z.infer<typeof blenderProductionCommandSchema>;
export function representativePreviewFrames(plan:{durationSeconds?:number}){const end=Math.max(1,Math.round((plan.durationSeconds??4)*24));return [...new Set([1,Math.round((1+end)/2),end])].sort((a,b)=>a-b)}
export const productionPreviewFrameSchema=z.object({frame:z.number().int().min(1).max(240),png:z.string().min(1),pngDigest:z.string().regex(/^[a-f0-9]{64}$/),cameraKey:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const blenderProductionTaskSchema = z.object({
  id, projectId: id, nodeId: id, planKey: z.string().min(1).max(512),
  status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled']),
  action: blenderProductionActionSchema, progress: z.number().finite().min(0).max(1),
  message: z.string().max(4000), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
  artifacts: z.object({ blend: z.string().min(1).optional(), png: z.string().min(1).optional(), video: z.string().min(1).optional(), frames:z.array(productionPreviewFrameSchema).min(1).max(3).optional() }).strict().optional(),
  error: z.string().max(4000).optional(),
}).strict();
export type BlenderProductionTask = z.infer<typeof blenderProductionTaskSchema>;
