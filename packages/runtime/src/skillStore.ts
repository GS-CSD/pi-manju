import type { SkillChainRecord } from "./skillChain";
import type { SkillRegistrySnapshot } from "./skills";

export type SkillStoreSnapshot = {
  registry: SkillRegistrySnapshot;
  chain: SkillChainRecord[];
};

export const EMPTY_SKILL_STORE_SNAPSHOT: SkillStoreSnapshot = {
  registry: {
    records: []
  },
  chain: []
};

export type SkillStore = {
  load(): Promise<SkillStoreSnapshot>;
  save(snapshot: SkillStoreSnapshot): Promise<void>;
};

function cloneSnapshot(snapshot: SkillStoreSnapshot): SkillStoreSnapshot {
  return {
    registry: {
      records: snapshot.registry.records.map(record => ({
        ...record,
        package: {
          ...record.package,
          permissions: [...record.package.permissions],
          inputs: record.package.inputs.map(input => ({ ...input })),
          outputs: record.package.outputs.map(output => ({ ...output })),
          workflow: record.package.workflow.map(step => ({ ...step })),
          verification: record.package.verification.map(rule => ({ ...rule })),
          metadata: { ...record.package.metadata },
          secrets: record.package.secrets ? { ...record.package.secrets } : undefined
        }
      }))
    },
    chain: snapshot.chain.map(record => ({
      ...record,
      dependencyHashes: [...record.dependencyHashes]
    }))
  };
}

function isMissingFileError(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

export function createJsonSkillStore(filePath: string): SkillStore {
  return {
    async load() {
      const { readFile } = await import("node:fs/promises");

      let raw: string;
      try {
        raw = await readFile(filePath, "utf8");
      } catch (error) {
        if (isMissingFileError(error)) {
          return cloneSnapshot(EMPTY_SKILL_STORE_SNAPSHOT);
        }
        throw error;
      }

      try {
        const parsed = JSON.parse(raw) as SkillStoreSnapshot;
        return cloneSnapshot({
          registry: parsed.registry ?? { records: [] },
          chain: parsed.chain ?? []
        });
      } catch (error) {
        throw new Error(`Failed to parse skill store JSON: ${error instanceof Error ? error.message : String(error)}`);
      }
    },

    async save(snapshot) {
      const { mkdir, writeFile } = await import("node:fs/promises");
      const { dirname } = await import("node:path");
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, `${JSON.stringify(cloneSnapshot(snapshot), null, 2)}\n`, "utf8");
    }
  };
}
