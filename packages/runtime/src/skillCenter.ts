import { importSkillFederationBundle, type SkillFederationBundle } from "./skillFederation";
import { createSkillRegistry } from "./skills";
import type { SkillRisk } from "./skills";

export type SkillCenterEntry = {
  skillId: string;
  version: string;
  name: string;
  sourceNodeId: string;
  packageHash: string;
  risk: SkillRisk;
  trustScore: number;
  publishedAt: string;
};

export type SkillCenterSnapshot = {
  entries: SkillCenterEntry[];
  bundles: SkillFederationBundle[];
};

export type SkillCenterPublishResult = {
  status: "published" | "already_present";
  entry: SkillCenterEntry;
};

export type SkillCenter = {
  publish(bundle: SkillFederationBundle): Promise<SkillCenterPublishResult>;
  list(): SkillCenterEntry[];
  get(packageHash: string): SkillFederationBundle | undefined;
  snapshot(): SkillCenterSnapshot;
};

function cloneBundle(bundle: SkillFederationBundle): SkillFederationBundle {
  return {
    ...bundle,
    package: {
      ...bundle.package,
      permissions: [...bundle.package.permissions],
      inputs: bundle.package.inputs.map(input => ({ ...input })),
      outputs: bundle.package.outputs.map(output => ({ ...output })),
      workflow: bundle.package.workflow.map(step => ({ ...step })),
      verification: bundle.package.verification.map(rule => ({ ...rule })),
      metadata: { ...bundle.package.metadata },
      secrets: bundle.package.secrets ? { ...bundle.package.secrets } : undefined
    },
    chain: {
      ...bundle.chain,
      dependencyHashes: [...bundle.chain.dependencyHashes]
    }
  };
}

function cloneEntry(entry: SkillCenterEntry): SkillCenterEntry {
  return { ...entry };
}

function createEntry(bundle: SkillFederationBundle, publishedAt: string): SkillCenterEntry {
  return {
    skillId: bundle.package.id,
    version: bundle.package.version,
    name: bundle.package.name,
    sourceNodeId: bundle.sourceNodeId,
    packageHash: bundle.packageHash,
    risk: bundle.package.risk,
    trustScore: 0,
    publishedAt
  };
}

function createSkillCenterWithSeed(
  now: () => string,
  seedEntries: SkillCenterEntry[],
  seedBundles: SkillFederationBundle[]
): SkillCenter {
  const entriesByHash = new Map(seedEntries.map(entry => [entry.packageHash, cloneEntry(entry)]));
  const bundlesByHash = new Map(seedBundles.map(bundle => [bundle.packageHash, cloneBundle(bundle)]));

  return {
    async publish(bundle) {
      await importSkillFederationBundle(bundle, {
        registry: createSkillRegistry()
      });

      const existing = entriesByHash.get(bundle.packageHash);
      if (existing) {
        return {
          status: "already_present",
          entry: cloneEntry(existing)
        };
      }

      const safeBundle = cloneBundle(bundle);
      const entry = createEntry(safeBundle, now());
      entriesByHash.set(entry.packageHash, entry);
      bundlesByHash.set(entry.packageHash, safeBundle);

      return {
        status: "published",
        entry: cloneEntry(entry)
      };
    },

    list() {
      return [...entriesByHash.values()].map(cloneEntry);
    },

    get(packageHash) {
      const bundle = bundlesByHash.get(packageHash);
      return bundle ? cloneBundle(bundle) : undefined;
    },

    snapshot() {
      return {
        entries: [...entriesByHash.values()].map(cloneEntry),
        bundles: [...bundlesByHash.values()].map(cloneBundle)
      };
    }
  };
}

export function createSkillCenter(now: () => string = () => new Date().toISOString()): SkillCenter {
  return createSkillCenterWithSeed(now, [], []);
}

export function createSkillCenterFromSnapshot(snapshot: SkillCenterSnapshot): SkillCenter {
  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
  const bundles = Array.isArray(snapshot.bundles) ? snapshot.bundles : [];
  return createSkillCenterWithSeed(() => new Date().toISOString(), entries, bundles);
}
