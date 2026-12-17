import { z } from "zod";
import type { ProjectStorage } from "./projects/projectHistory";
import {isBrowserProjectDeleted} from './projects/projectDeletionMarker';

const KEY = "jarvis.videoStudio.shotQuality.v1";
const resultSchema = z.object({ summary: z.string().min(1).max(1000), issues: z.array(z.object({ seconds: z.number().finite().min(0).max(600),
  category: z.string().min(1).max(80), severity: z.enum(["low", "medium", "high"]), detail: z.string().min(1).max(400), suggestion: z.string().min(1).max(400) }).strict()).max(8),
  totalTokens: z.number().int().nonnegative().optional() }).strict();
const preferenceSchema = z.object({ enabled: z.boolean(), connectionId: z.string().min(1).max(160).optional(), modelId: z.string().min(1).max(160).optional(),
  result: resultSchema.optional(), resultAssetId: z.string().min(1).max(160).optional(), analyzedAt: z.string().datetime().optional() }).strict();
export type ShotQualityPreference = z.infer<typeof preferenceSchema>;

function readMap(storage: ProjectStorage): Record<string, unknown> {
  try { const value: unknown = JSON.parse(storage.getItem(KEY) ?? "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
  catch { return {}; }
}

export function loadShotQualityPreference(storage: ProjectStorage, projectId: string, nodeId: string): ShotQualityPreference {
  const parsed = preferenceSchema.safeParse(readMap(storage)[JSON.stringify([projectId, nodeId])]);
  return parsed.success ? parsed.data : { enabled: false };
}

export function saveShotQualityPreference(storage: ProjectStorage, projectId: string, nodeId: string, preference: ShotQualityPreference): boolean {
  const parsed = preferenceSchema.safeParse(preference); if (!parsed.success) return false;
  try { if(isBrowserProjectDeleted(projectId))return false; storage.setItem(KEY, JSON.stringify({ ...readMap(storage), [JSON.stringify([projectId, nodeId])]: parsed.data })); return true; }
  catch { return false; }
}
