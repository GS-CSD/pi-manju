import type { SkillChainEntryInput, SkillChainLedger } from "./skillChain";
import {
  hashSkillPackage,
  validateSkillPackage,
  type SkillPackage,
  type SkillRecord,
  type SkillRegistry
} from "./skills";

export const SKILL_FEDERATION_BUNDLE_SCHEMA = "jarvis.skill.bundle.v1";

export type SkillFederationBundle = {
  schemaVersion: typeof SKILL_FEDERATION_BUNDLE_SCHEMA;
  sourceNodeId: string;
  exportedAt: string;
  package: SkillPackage;
  packageHash: string;
  chain: SkillChainEntryInput;
};

export type CreateSkillFederationBundleInput = {
  skill: SkillPackage;
  sourceNodeId: string;
  exportedAt: string;
  dependencyHashes?: string[];
};

export type ImportSkillFederationBundleOptions = {
  registry: SkillRegistry;
  ledger?: SkillChainLedger;
};

export type ImportSkillFederationBundleResult = {
  status: "imported" | "already_present";
  record: SkillRecord;
};

export async function createSkillFederationBundle(
  input: CreateSkillFederationBundleInput
): Promise<SkillFederationBundle> {
  const validation = validateSkillPackage(input.skill);
  if (!validation.ok) {
    throw new Error(validation.errors.join(" "));
  }

  const packageHash = await hashSkillPackage(input.skill);
  return {
    schemaVersion: SKILL_FEDERATION_BUNDLE_SCHEMA,
    sourceNodeId: input.sourceNodeId,
    exportedAt: input.exportedAt,
    package: input.skill,
    packageHash,
    chain: {
      skillId: input.skill.id,
      version: input.skill.version,
      packageHash,
      creatorNodeId: input.sourceNodeId,
      status: "candidate",
      risk: input.skill.risk,
      trustScore: 0,
      dependencyHashes: input.dependencyHashes ?? []
    }
  };
}

export async function importSkillFederationBundle(
  bundle: SkillFederationBundle,
  options: ImportSkillFederationBundleOptions
): Promise<ImportSkillFederationBundleResult> {
  if (bundle.schemaVersion !== SKILL_FEDERATION_BUNDLE_SCHEMA) {
    throw new Error(`Unsupported skill federation bundle schema: ${bundle.schemaVersion}.`);
  }

  const validation = validateSkillPackage(bundle.package);
  if (!validation.ok) {
    throw new Error(validation.errors.join(" "));
  }

  const packageHash = await hashSkillPackage(bundle.package);
  if (packageHash !== bundle.packageHash || bundle.chain.packageHash !== bundle.packageHash) {
    throw new Error("Skill federation bundle hash does not match package content.");
  }

  const existing = options.registry
    .listVersions(bundle.package.id)
    .find(record => record.package.version === bundle.package.version);

  if (existing) {
    if (existing.hash !== bundle.packageHash) {
      throw new Error(`Local skill ${bundle.package.id}@${bundle.package.version} has a different hash.`);
    }
    return {
      status: "already_present",
      record: existing
    };
  }

  const record = await options.registry.register(bundle.package);

  if (options.ledger && !options.ledger.find(bundle.chain.skillId, bundle.chain.version)) {
    await options.ledger.append(bundle.chain);
  }

  return {
    status: "imported",
    record
  };
}
