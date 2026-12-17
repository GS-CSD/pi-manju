import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createEmptyVideoProject, VIDEO_PROJECT_REVISION_SCHEMA_VERSION } from "../videoStudio/model";
import { createJsonVideoProjectStore } from "../videoStudio/projectStore";

const tmpRoot = join(process.cwd(), ".tmp-tests", "video-studio-project-store");

describe("video studio project store", () => {
  it("returns null for a missing project", async () => {
    const store = createJsonVideoProjectStore(join(tmpRoot, "missing"));
    await expect(store.loadProject("project_missing")).resolves.toBeNull();
  });

  it("round trips projects and revisions atomically", async () => {
    const store = createJsonVideoProjectStore(join(tmpRoot, "round-trip"));
    const project = createEmptyVideoProject({ id: "project_a", title: "Project A", prompt: "A", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    await store.saveProject(project);
    expect(await store.loadProject(project.id)).toEqual(project);

    project.title = "Project A2";
    project.updatedAt = "2026-07-10T00:01:00.000Z";
    await store.saveProject(project);
    expect((await store.loadProject(project.id))?.title).toBe("Project A2");
    expect((await readdir(join(tmpRoot, "round-trip", "projects", project.id))).some(name => name.endsWith(".tmp"))).toBe(false);

    const revision = { schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION, id: "r1", projectId: project.id, parentRevision: "r0", createdAt: project.updatedAt, operations: [] };
    await store.saveRevision(revision);
    expect(await store.loadRevision(project.id, revision.id)).toEqual(revision);
  });

  it("never overwrites an existing immutable revision", async () => {
    const store = createJsonVideoProjectStore(join(tmpRoot, "immutable-revision"));
    const revision = {
      schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
      id: "r1",
      projectId: "project_a",
      parentRevision: "r0",
      createdAt: "2026-07-10T00:01:00.000Z",
      operations: []
    };
    await store.saveRevision(revision);

    await expect(store.saveRevision({
      ...revision,
      createdAt: "2026-07-10T00:02:00.000Z"
    })).rejects.toThrow("Video project revision r1 already exists.");
    await expect(store.loadRevision(revision.projectId, revision.id)).resolves.toEqual(revision);
  });

  it("recovers from the backup when the current snapshot is missing", async () => {
    const root = join(tmpRoot, "backup");
    const project = createEmptyVideoProject({ id: "project_backup", title: "Backup", prompt: "Backup", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const dir = join(root, "projects", project.id);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "project.json.bak"), `${JSON.stringify(project)}\n`, "utf8");

    const store = createJsonVideoProjectStore(root);
    await expect(store.loadProject(project.id)).resolves.toEqual(project);
  });

  it("returns a readable error for malformed project JSON", async () => {
    const root = join(tmpRoot, "invalid");
    const dir = join(root, "projects", "project_invalid");
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "project.json"), "{not-json", "utf8");

    const store = createJsonVideoProjectStore(root);
    await expect(store.loadProject("project_invalid")).rejects.toThrow(
      "Failed to parse video project project_invalid"
    );
  });

  it("rejects snapshots whose internal identifiers do not match their paths", async () => {
    const root = join(tmpRoot, "mismatched-identifiers");
    const project = createEmptyVideoProject({
      id: "project_actual",
      title: "Mismatch",
      prompt: "Mismatch",
      createdAt: "2026-07-10T00:00:00.000Z",
      initialRevisionId: "r0"
    });
    const projectDir = join(root, "projects", "project_requested");
    await mkdir(join(projectDir, "revisions"), { recursive: true });
    await writeFile(join(projectDir, "project.json"), `${JSON.stringify(project)}\n`, "utf8");
    await writeFile(join(projectDir, "revisions", "r_requested.json"), `${JSON.stringify({
      schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
      id: "r_actual",
      projectId: "project_actual",
      parentRevision: "r0",
      createdAt: "2026-07-10T00:01:00.000Z",
      operations: []
    })}\n`, "utf8");
    await writeFile(join(projectDir, "revisions", "r_wrong_project.json"), `${JSON.stringify({
      schemaVersion: VIDEO_PROJECT_REVISION_SCHEMA_VERSION,
      id: "r_wrong_project",
      projectId: "project_actual",
      parentRevision: "r0",
      createdAt: "2026-07-10T00:01:00.000Z",
      operations: []
    })}\n`, "utf8");

    const store = createJsonVideoProjectStore(root);
    await expect(store.loadProject("project_requested")).rejects.toThrow(
      "Stored video project id project_actual does not match requested id project_requested."
    );
    await expect(store.loadRevision("project_requested", "r_requested")).rejects.toThrow(
      "Stored video project revision r_actual does not match requested revision r_requested."
    );
    await expect(store.loadRevision("project_requested", "r_wrong_project")).rejects.toThrow(
      "Stored video project revision r_wrong_project belongs to project project_actual, not project_requested."
    );
  });

  it("rejects unsafe identifiers", async () => {
    const store = createJsonVideoProjectStore(join(tmpRoot, "unsafe"));
    await expect(store.loadProject("../outside")).rejects.toThrow("Unsafe video studio identifier");
    await expect(store.loadProject("nested/project")).rejects.toThrow("Unsafe video studio identifier");
    await expect(store.loadRevision("project", "nested\\revision")).rejects.toThrow("Unsafe video studio identifier");
    await expect(store.loadProject("CON")).rejects.toThrow("Unsafe video studio identifier");
    await expect(store.loadProject("project.")).rejects.toThrow("Unsafe video studio identifier");
  });

  it("lists valid projects newest first and ignores invalid directories", async () => {
    const root = join(tmpRoot, "list");
    const store = createJsonVideoProjectStore(root);
    const older = createEmptyVideoProject({ id: "older", title: "Older", prompt: "Older", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    const newer = createEmptyVideoProject({ id: "newer", title: "Newer", prompt: "Newer", createdAt: "2026-07-10T00:00:00.000Z", initialRevisionId: "r0" });
    newer.updatedAt = "2026-07-10T01:00:00.000Z";
    await store.saveProject(older);
    await store.saveProject(newer);
    const invalidDir = join(root, "projects", "invalid!");
    await mkdir(invalidDir, { recursive: true });
    await writeFile(join(invalidDir, "project.json"), "{}", "utf8");

    await expect(store.listProjects()).resolves.toEqual([
      { id: "newer", title: "Newer", updatedAt: "2026-07-10T01:00:00.000Z" },
      { id: "older", title: "Older", updatedAt: "2026-07-10T00:00:00.000Z" }
    ]);
  });
});

afterAll(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});
