import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createJsonSkillStore, EMPTY_SKILL_STORE_SNAPSHOT } from "../skillStore";

const tmpRoot = join(process.cwd(), ".tmp-tests", "skill-store");

describe("json skill store", () => {
  it("loads an empty snapshot when the store file is missing", async () => {
    const store = createJsonSkillStore(join(tmpRoot, "missing", "skills.json"));

    await expect(store.load()).resolves.toEqual(EMPTY_SKILL_STORE_SNAPSHOT);
  });

  it("saves and loads registry and chain snapshots", async () => {
    const filePath = join(tmpRoot, "round-trip", "skills.json");
    const store = createJsonSkillStore(filePath);
    const snapshot = {
      registry: {
        records: []
      },
      chain: [
        {
          skillId: "media.storyboard.video",
          version: "1.0.0",
          packageHash: "sha256:first",
          creatorNodeId: "node_a",
          status: "verified" as const,
          risk: "medium" as const,
          trustScore: 80,
          dependencyHashes: [],
          recordedAt: "2026-05-19T00:00:00.000Z",
          previousRecordHash: null,
          recordHash: "sha256:record"
        }
      ]
    };

    await store.save(snapshot);

    await expect(store.load()).resolves.toEqual(snapshot);
  });

  it("returns a readable error for invalid JSON", async () => {
    const dir = join(tmpRoot, "invalid");
    const filePath = join(dir, "skills.json");
    await mkdir(dir, { recursive: true });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(filePath, "{not-json", "utf8");
    const store = createJsonSkillStore(filePath);

    await expect(store.load()).rejects.toThrow("Failed to parse skill store JSON");
  });
});

afterAll(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});
