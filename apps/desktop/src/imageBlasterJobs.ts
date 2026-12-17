import { z } from "zod";
import { imageBlasterInputSchema } from "@jarvis/runtime/videoStudio/browser";
export type ImageBlasterDraft = { config: z.output<typeof imageBlasterInputSchema>; version: number };
export type SaveImageBlasterDraftInput = { config: z.input<typeof imageBlasterInputSchema>; expectedVersion: number | null };
import type { Transaction } from "@libsql/client";
import { imageBlasterStepSchema, imageBlasterTaskSchema } from "./imageBlasterProvider";

export const imageBlasterJobSchema = z.object({
  id: z.string().regex(/^blast_[a-f0-9-]+$/), projectId: z.string().min(1).max(200),
  sourceAssetId: z.string().min(1), sourceRevision: z.string().min(1),
  workKey: z.string().regex(/^[a-f0-9]{64}$/), step: imageBlasterStepSchema,
  status: z.enum(["submitting", "unknown", "queued", "running", "downloading", "succeeded", "failed", "rejected", "cancel-requested"]),
  task: imageBlasterTaskSchema.optional(),
  artifacts: z.array(z.object({ stepId: z.string(), format: z.enum(["png", "glb", "obj", "spz", "mp3"]), localPath: z.string().min(1), checksum: z.string().regex(/^[a-f0-9]{64}$/) }).strict()).max(20),
  createdAt: z.string(), updatedAt: z.string(), version: z.number().int().positive()
}).strict();
export type ImageBlasterJob = z.infer<typeof imageBlasterJobSchema>;
type Transact = <T>(fn: (tx: Transaction) => Promise<T>) => Promise<T>;

/** Uses the project database's transaction queue and active-project boundary. */
export function imageBlasterJobRepository(transaction: Transact) {
  async function active(tx: Transaction, projectId: string) {
    if (!(await tx.execute({ sql: "SELECT id FROM projects WHERE id=? AND archived_at IS NULL", args: [projectId] })).rows.length) throw new Error("Image Blaster project is missing or archived.");
  }
  function encode(job: ImageBlasterJob) {
    const json = JSON.stringify(job);
    if (Buffer.byteLength(json) > 128 * 1024) throw new Error("Image Blaster job metadata too large.");
    if (job.task && (job.task.projectId !== job.projectId || job.task.stepId !== job.step.id || job.task.provider !== job.step.provider)) throw new Error("Image Blaster task mismatch.");
    if (job.artifacts.some(artifact => artifact.stepId !== job.step.id) || job.status === "succeeded" && !job.artifacts.length) throw new Error("Image Blaster artifact mismatch.");
    if (!["submitting", "unknown", "failed", "rejected"].includes(job.status) && !job.task) throw new Error("Image Blaster task handle required.");
    return json;
  }
  return {
    createImageBlasterJob(input: ImageBlasterJob): Promise<ImageBlasterJob> {
      const job = imageBlasterJobSchema.parse(input);
      if (job.version !== 1 || job.status !== "submitting" || job.task || job.artifacts.length) throw new Error("Invalid new Image Blaster job.");
      const json = encode(job);
      return transaction(async tx => {
        await active(tx, job.projectId);
        const existing = (await tx.execute({ sql: "SELECT id,snapshot FROM image_blaster_jobs WHERE project_id=? AND work_key=?", args: [job.projectId, job.workKey] })).rows[0];
        if (existing) {
          const previous = imageBlasterJobSchema.parse(JSON.parse(String(existing.snapshot)));
          // Only a proven pre-POST denial may be explicitly reviewed again.
          if (previous.status !== "rejected" || previous.task) throw new Error(`Image Blaster work already exists as ${existing.id}; inspect it instead of resubmitting.`);
          const retry = { ...job, id: previous.id, createdAt: previous.createdAt, version: previous.version + 1 };
          await tx.execute({ sql: "UPDATE image_blaster_jobs SET version=?,snapshot=? WHERE id=? AND version=?", args: [retry.version, encode(retry), previous.id, previous.version] });
          return retry;
        }
        await tx.execute({ sql: "INSERT INTO image_blaster_jobs(id,project_id,work_key,version,snapshot) VALUES(?,?,?,?,?)", args: [job.id, job.projectId, job.workKey, 1, json] });
        return job;
      });
    },
    getImageBlasterJob(projectId: string, id: string): Promise<ImageBlasterJob | undefined> {
      return transaction(async tx => {
        await active(tx, projectId);
        const row = (await tx.execute({ sql: "SELECT snapshot FROM image_blaster_jobs WHERE project_id=? AND id=?", args: [projectId, id] })).rows[0];
        return row ? imageBlasterJobSchema.parse(JSON.parse(String(row.snapshot))) : undefined;
      });
    },
    getImageBlasterDraft(projectId: string): Promise<ImageBlasterDraft | undefined> {
      return transaction(async tx => {
        await active(tx, projectId);
        const row = (await tx.execute({ sql: "SELECT snapshot,version FROM image_blaster_drafts WHERE project_id=?", args: [projectId] })).rows[0];
        return row ? { config: imageBlasterInputSchema.parse(JSON.parse(String(row.snapshot))), version: Number(row.version) } : undefined;
      });
    },
    saveImageBlasterDraft(input: SaveImageBlasterDraftInput): Promise<ImageBlasterDraft> {
      const value = z.object({ config: imageBlasterInputSchema, expectedVersion: z.number().int().positive().nullable() }).strict().parse(input);
      const snapshot = JSON.stringify(value.config);
      if (Buffer.byteLength(snapshot) > 128 * 1024) throw new Error("Image Blaster draft too large.");
      return transaction(async tx => {
        await active(tx, value.config.projectId);
        const row = (await tx.execute({ sql: "SELECT version FROM image_blaster_drafts WHERE project_id=?", args: [value.config.projectId] })).rows[0];
        if (row ? Number(row.version) !== value.expectedVersion : value.expectedVersion !== null) throw new Error("Image Blaster draft conflict; reopen the panel before saving.");
        const version = row ? Number(row.version) + 1 : 1;
        await tx.execute({ sql: "INSERT INTO image_blaster_drafts(project_id,version,snapshot) VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET version=excluded.version,snapshot=excluded.snapshot", args: [value.config.projectId, version, snapshot] });
        return { config: value.config, version };
      });
    },
    listImageBlasterJobs(projectId: string): Promise<ImageBlasterJob[]> {
      return transaction(async tx => {
        await active(tx, projectId);
        const rows = (await tx.execute({ sql: "SELECT snapshot FROM image_blaster_jobs WHERE project_id=? ORDER BY rowid DESC LIMIT 100", args: [projectId] })).rows;
        return rows.map(row => imageBlasterJobSchema.parse(JSON.parse(String(row.snapshot))));
      });
    },
    updateImageBlasterJob(input: ImageBlasterJob): Promise<ImageBlasterJob> {
      const job = imageBlasterJobSchema.parse(input);
      const next = { ...job, version: job.version + 1 };
      const json = encode(next);
      return transaction(async tx => {
        await active(tx, job.projectId);
        const changed = await tx.execute({ sql: "UPDATE image_blaster_jobs SET version=?,snapshot=? WHERE id=? AND project_id=? AND work_key=? AND version=?", args: [next.version, json, job.id, job.projectId, job.workKey, job.version] });
        if (changed.rowsAffected !== 1) throw new Error("Image Blaster job conflict; reload before retrying.");
        return next;
      });
    }
  };
}
