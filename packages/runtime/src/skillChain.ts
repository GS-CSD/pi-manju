import type { SkillRisk } from "./skills";

export type SkillChainStatus = "candidate" | "verified" | "deprecated" | "circuit_broken";

export type SkillChainEntryInput = {
  skillId: string;
  version: string;
  packageHash: string;
  creatorNodeId: string;
  reviewerNodeId?: string;
  status: SkillChainStatus;
  risk: SkillRisk;
  trustScore: number;
  dependencyHashes: string[];
};

export type SkillChainRecord = SkillChainEntryInput & {
  recordedAt: string;
  previousRecordHash: string | null;
  recordHash: string;
};

export type SkillChainLedger = {
  append(input: SkillChainEntryInput): Promise<SkillChainRecord>;
  markStatus(skillId: string, version: string, status: SkillChainStatus): Promise<SkillChainRecord>;
  latest(skillId: string): SkillChainRecord | undefined;
  find(skillId: string, version: string): SkillChainRecord | undefined;
  list(): SkillChainRecord[];
};

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(item => canonicalize(item));
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalize(item)])
    );
  }

  return value;
}

async function hashRecord(input: Omit<SkillChainRecord, "recordHash">): Promise<string> {
  const { createHash } = await import("node:crypto");
  const digest = createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
  return `sha256:${digest}`;
}

function createSkillChainLedgerFromRecords(
  seedRecords: SkillChainRecord[],
  now: () => string = () => new Date().toISOString()
): SkillChainLedger {
  const records: SkillChainRecord[] = seedRecords.map(record => ({
    ...record,
    dependencyHashes: [...record.dependencyHashes]
  }));

  function key(skillId: string, version: string): string {
    return `${skillId}@${version}`;
  }

  function latestFor(skillId: string): SkillChainRecord | undefined {
    return records.filter(record => record.skillId === skillId).at(-1);
  }

  return {
    async append(input) {
      const recordKey = key(input.skillId, input.version);
      if (records.some(record => key(record.skillId, record.version) === recordKey)) {
        throw new Error(`Skill chain already contains ${recordKey}.`);
      }

      const previousRecordHash = latestFor(input.skillId)?.recordHash ?? null;
      const unsignedRecord: Omit<SkillChainRecord, "recordHash"> = {
        ...input,
        recordedAt: now(),
        previousRecordHash
      };
      const record: SkillChainRecord = {
        ...unsignedRecord,
        recordHash: await hashRecord(unsignedRecord)
      };
      records.push(record);
      return record;
    },

    async markStatus(skillId, version, status) {
      const record = this.find(skillId, version);
      if (!record) {
        throw new Error(`Skill chain record ${key(skillId, version)} was not found.`);
      }

      record.status = status;
      const { recordHash: _recordHash, ...unsignedRecord } = record;
      record.recordHash = await hashRecord(unsignedRecord);
      return record;
    },

    latest(skillId) {
      return latestFor(skillId);
    },

    find(skillId, version) {
      return records.find(record => record.skillId === skillId && record.version === version);
    },

    list() {
      return records.map(record => ({
        ...record,
        dependencyHashes: [...record.dependencyHashes]
      }));
    }
  };
}

export function createSkillChainLedger(now: () => string = () => new Date().toISOString()): SkillChainLedger {
  return createSkillChainLedgerFromRecords([], now);
}

export function createSkillChainLedgerFromSnapshot(
  snapshot: SkillChainRecord[] = [],
  now: () => string = () => new Date().toISOString()
): SkillChainLedger {
  return createSkillChainLedgerFromRecords(snapshot, now);
}
