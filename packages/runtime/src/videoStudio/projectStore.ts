import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { VideoProject, VideoProjectRevision } from "./model";
import { parseVideoProject, parseVideoProjectRevision } from "./schema";

export type VideoProjectSummary = { id: string; title: string; updatedAt: string };
export type VideoProjectStore = {
  loadProject(projectId: string): Promise<VideoProject | null>;
  saveProject(project: VideoProject): Promise<void>;
  listProjects(): Promise<VideoProjectSummary[]>;
  loadRevision(projectId: string, revisionId: string): Promise<VideoProjectRevision | null>;
  saveRevision(revision: VideoProjectRevision): Promise<void>;
};

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const WINDOWS_RESERVED_ID = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function isSafeId(value: string): boolean {
  return SAFE_ID.test(value) && !WINDOWS_RESERVED_ID.test(value) && !/[. ]$/.test(value);
}

function assertSafeId(value: string): void {
  if (!isSafeId(value)) {
    throw new Error(`Unsafe video studio identifier: ${value}.`);
  }
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function isAlreadyExists(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "EEXIST");
}

async function exists(path: string): Promise<boolean> {
  try { await stat(path); return true; } catch (error) { if (isMissing(error)) return false; throw error; }
}

async function atomicWriteJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tempPath = `${path}.${suffix}.tmp`;
  const backupPath = `${path}.bak`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  try {
    await rm(backupPath, { force: true });
    if (await exists(path)) await rename(path, backupPath);
    await rename(tempPath, path);
    await rm(backupPath, { force: true });
  } catch (error) {
    if (!(await exists(path)) && (await exists(backupPath))) await rename(backupPath, path);
    throw error;
  } finally {
    await rm(tempPath, { force: true });
  }
}

async function atomicCreateJson(path: string, value: unknown): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const tempPath = `${path}.${suffix}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  try {
    await link(tempPath, path);
    return true;
  } catch (error) {
    if (isAlreadyExists(error)) return false;
    throw error;
  } finally {
    await rm(tempPath, { force: true });
  }
}

async function readOptionalJson(path: string): Promise<unknown | null> {
  let firstError: unknown;
  for (const candidate of [path, `${path}.bak`]) {
    try {
      return JSON.parse(await readFile(candidate, "utf8")) as unknown;
    } catch (error) {
      if (!isMissing(error) && firstError === undefined) firstError = error;
    }
  }
  if (firstError !== undefined) throw firstError;
  return null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createJsonVideoProjectStore(rootDir: string): VideoProjectStore {
  const projectsRoot = join(rootDir, "projects");
  const projectPath = (projectId: string): string => {
    assertSafeId(projectId);
    return join(projectsRoot, projectId, "project.json");
  };
  const revisionPath = (projectId: string, revisionId: string): string => {
    assertSafeId(projectId);
    assertSafeId(revisionId);
    return join(projectsRoot, projectId, "revisions", `${revisionId}.json`);
  };

  const loadProject = async (projectId: string): Promise<VideoProject | null> => {
    const path = projectPath(projectId);
    try {
      const value = await readOptionalJson(path);
      if (value === null) return null;
      const project = parseVideoProject(value);
      if (project.id !== projectId) {
        throw new Error(`Stored video project id ${project.id} does not match requested id ${projectId}.`);
      }
      return project;
    } catch (error) {
      throw new Error(`Failed to parse video project ${projectId}: ${errorMessage(error)}`);
    }
  };

  return {
    loadProject,

    async saveProject(project) {
      assertSafeId(project.id);
      const validated = parseVideoProject(project);
      await atomicWriteJson(projectPath(project.id), validated);
    },

    async listProjects() {
      let entries;
      try {
        entries = await readdir(projectsRoot, { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) return [];
        throw error;
      }
      const projects: VideoProjectSummary[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
        try {
          const project = await loadProject(entry.name);
          if (project) projects.push({ id: project.id, title: project.title, updatedAt: project.updatedAt });
        } catch {
          // Opening a corrupt project still reports its parse error; listing remains usable.
        }
      }
      return projects.sort(
        (left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id)
      );
    },

    async loadRevision(projectId, revisionId) {
      const path = revisionPath(projectId, revisionId);
      try {
        const value = await readOptionalJson(path);
        if (value === null) return null;
        const revision = parseVideoProjectRevision(value);
        if (revision.id !== revisionId) {
          throw new Error(`Stored video project revision ${revision.id} does not match requested revision ${revisionId}.`);
        }
        if (revision.projectId !== projectId) {
          throw new Error(
            `Stored video project revision ${revision.id} belongs to project ${revision.projectId}, not ${projectId}.`
          );
        }
        return revision;
      } catch (error) {
        throw new Error(`Failed to parse video project revision ${revisionId}: ${errorMessage(error)}`);
      }
    },

    async saveRevision(revision) {
      assertSafeId(revision.projectId);
      assertSafeId(revision.id);
      const validated = parseVideoProjectRevision(revision);
      const created = await atomicCreateJson(revisionPath(revision.projectId, revision.id), validated);
      if (!created) throw new Error(`Video project revision ${revision.id} already exists.`);
    }
  };
}
