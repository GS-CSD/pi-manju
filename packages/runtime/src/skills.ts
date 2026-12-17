export type SkillRisk = "low" | "medium" | "high";

export type SkillPermission =
  | "model.text"
  | "model.image"
  | "model.video"
  | "model.vision"
  | "filesystem.read"
  | "filesystem.write"
  | "network.request"
  | "desktop.control"
  | "skill.publish";

export type SkillFieldType = "string" | "number" | "boolean" | "json" | "file" | "image" | "video";

export type SkillField = {
  name: string;
  type: SkillFieldType;
  required?: boolean;
  description: string;
};

export type SkillWorkflowStep = {
  id: string;
  title: string;
  capability: string;
  description: string;
};

export type SkillVerificationRule = {
  id: string;
  description: string;
};

export type SkillPackage = {
  id: string;
  name: string;
  version: string;
  description: string;
  risk: SkillRisk;
  permissions: SkillPermission[];
  inputs: SkillField[];
  outputs: SkillField[];
  workflow: SkillWorkflowStep[];
  verification: SkillVerificationRule[];
  metadata: {
    authorNodeId: string;
    createdAt: string;
    previousHash?: string;
  };
  secrets?: Record<string, string>;
};

export type SkillValidationResult = {
  ok: boolean;
  errors: string[];
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateSkillPackage(skill: SkillPackage): SkillValidationResult {
  const errors: string[] = [];

  if (!isNonEmptyString(skill.id)) {
    errors.push("Skill id is required.");
  }
  if (!isNonEmptyString(skill.name)) {
    errors.push("Skill name is required.");
  }
  if (!isNonEmptyString(skill.version)) {
    errors.push("Skill version is required.");
  }
  if (!isNonEmptyString(skill.description)) {
    errors.push("Skill description is required.");
  }
  if (!skill.metadata || !isNonEmptyString(skill.metadata.authorNodeId)) {
    errors.push("Skill author node id is required.");
  }
  if (!skill.metadata || !isNonEmptyString(skill.metadata.createdAt)) {
    errors.push("Skill createdAt timestamp is required.");
  }
  if (!Array.isArray(skill.workflow) || skill.workflow.length === 0) {
    errors.push("Skill workflow must contain at least one step.");
  }
  if (skill.secrets && Object.keys(skill.secrets).length > 0) {
    errors.push("Skill packages must not include secrets.");
  }

  return {
    ok: errors.length === 0,
    errors
  };
}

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

export function canonicalSkillJson(skill: SkillPackage): string {
  return JSON.stringify(canonicalize(skill));
}

export async function hashSkillPackage(skill: SkillPackage): Promise<string> {
  const { createHash } = await import("node:crypto");
  const digest = createHash("sha256").update(canonicalSkillJson(skill)).digest("hex");
  return `sha256:${digest}`;
}

export type SkillTrust = "low" | "verified" | "blocked";

export type SkillRecord = {
  package: SkillPackage;
  hash: string;
  active: boolean;
  trust: SkillTrust;
  registeredAt: string;
};

export type SkillRegistry = {
  register(skill: SkillPackage): Promise<SkillRecord>;
  activate(skillId: string): void;
  deactivate(skillId: string): void;
  setTrust(skillId: string, trust: SkillTrust): void;
  get(skillId: string): SkillRecord | undefined;
  list(): SkillRecord[];
  listVersions(skillId: string): SkillRecord[];
  snapshot(): SkillRegistrySnapshot;
};

export type SkillRegistrySnapshot = {
  records: SkillRecord[];
};

function createSkillRegistryFromRecords(
  seedRecords: SkillRecord[],
  now: () => string = () => new Date().toISOString()
): SkillRegistry {
  const recordsByKey = new Map<string, SkillRecord>();

  for (const record of seedRecords) {
    recordsByKey.set(`${record.package.id}@${record.package.version}`, {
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
    });
  }

  function key(skillId: string, version: string): string {
    return `${skillId}@${version}`;
  }

  function latest(skillId: string): SkillRecord | undefined {
    return [...recordsByKey.values()]
      .filter(record => record.package.id === skillId)
      .sort((left, right) => left.registeredAt.localeCompare(right.registeredAt))
      .at(-1);
  }

  return {
    async register(skill) {
      const validation = validateSkillPackage(skill);
      if (!validation.ok) {
        throw new Error(validation.errors.join(" "));
      }

      const recordKey = key(skill.id, skill.version);
      if (recordsByKey.has(recordKey)) {
        throw new Error(`Skill ${recordKey} is already registered.`);
      }

      const record: SkillRecord = {
        package: skill,
        hash: await hashSkillPackage(skill),
        active: false,
        trust: "low",
        registeredAt: now()
      };
      recordsByKey.set(recordKey, record);
      return record;
    },

    activate(skillId) {
      const record = latest(skillId);
      if (!record) {
        throw new Error(`Skill ${skillId} is not registered.`);
      }
      if (record.trust === "blocked") {
        throw new Error(`Skill ${skillId} is blocked.`);
      }
      record.active = true;
    },

    deactivate(skillId) {
      const record = latest(skillId);
      if (!record) {
        throw new Error(`Skill ${skillId} is not registered.`);
      }
      record.active = false;
    },

    setTrust(skillId, trust) {
      const record = latest(skillId);
      if (!record) {
        throw new Error(`Skill ${skillId} is not registered.`);
      }
      record.trust = trust;
      if (trust === "blocked") {
        record.active = false;
      }
    },

    get(skillId) {
      return latest(skillId);
    },

    list() {
      return [...recordsByKey.values()];
    },

    listVersions(skillId) {
      return [...recordsByKey.values()].filter(record => record.package.id === skillId);
    },

    snapshot() {
      return {
        records: [...recordsByKey.values()].map(record => ({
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
      };
    }
  };
}

export function createSkillRegistry(now: () => string = () => new Date().toISOString()): SkillRegistry {
  return createSkillRegistryFromRecords([], now);
}

export function createSkillRegistryFromSnapshot(
  snapshot: SkillRegistrySnapshot,
  now: () => string = () => new Date().toISOString()
): SkillRegistry {
  return createSkillRegistryFromRecords(snapshot.records, now);
}
