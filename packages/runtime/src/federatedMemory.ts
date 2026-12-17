export const FEDERATED_MEMORY_BLOCK_SCHEMA = "jarvis.memory.block.v1";
export const FEDERATED_MEMORY_BUNDLE_SCHEMA = "jarvis.memory.bundle.v1";
export const FEDERATED_MEMORY_SNAPSHOT_SCHEMA = "jarvis.memory.snapshot.v1";

export type FederatedMemoryOperation = "upsert" | "delete";

export type FederatedMemoryBlockInput = {
  agentId: string;
  memoryId: string;
  operation: FederatedMemoryOperation;
  sourceNodeId: string;
  title?: string;
  content?: string;
  tags?: string[];
  reason?: string;
};

export type FederatedMemoryBlock = FederatedMemoryBlockInput & {
  schemaVersion: typeof FEDERATED_MEMORY_BLOCK_SCHEMA;
  createdAt: string;
  previousBlockHash: string | null;
  blockHash: string;
};

export type FederatedMemoryEntry = {
  memoryId: string;
  agentId: string;
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  sourceNodeId: string;
  sourceBlockHash: string;
};

export type FederatedMemoryTombstone = {
  memoryId: string;
  agentId: string;
  deletedAt: string;
  sourceNodeId: string;
  sourceBlockHash: string;
  reason?: string;
};

export type FederatedMemoryConflictReason = "same_timestamp";

export type FederatedMemoryConflict = {
  memoryId: string;
  reason: FederatedMemoryConflictReason;
  detectedAt: string;
  candidateBlockHashes: string[];
  winnerBlockHash: string;
};

export type FederatedMemoryBundle = {
  schemaVersion: typeof FEDERATED_MEMORY_BUNDLE_SCHEMA;
  sourceNodeId: string;
  exportedAt: string;
  blocks: FederatedMemoryBlock[];
};

export type CreateFederatedMemoryBundleOptions = {
  sourceNodeId: string;
  exportedAt?: string;
};

export type FederatedMemorySnapshot = {
  schemaVersion: typeof FEDERATED_MEMORY_SNAPSHOT_SCHEMA;
  blocks: FederatedMemoryBlock[];
  memories: FederatedMemoryEntry[];
  tombstones: FederatedMemoryTombstone[];
  conflicts: FederatedMemoryConflict[];
};

export type FederatedMemoryReconciliationError = {
  blockHash?: string;
  memoryId?: string;
  message: string;
};

export type FederatedMemoryReconciliationResult = {
  importedBlocks: number;
  skippedDuplicateBlocks: number;
  rejectedBlocks: number;
  updatedMemoryIds: string[];
  conflicts: FederatedMemoryConflict[];
  errors: FederatedMemoryReconciliationError[];
};

export type FederatedMemoryLedger = {
  append(input: FederatedMemoryBlockInput): Promise<FederatedMemoryBlock>;
  reconcile(bundle: FederatedMemoryBundle | FederatedMemoryBlock[]): Promise<FederatedMemoryReconciliationResult>;
  createBundle(options: CreateFederatedMemoryBundleOptions): FederatedMemoryBundle;
  getActiveMemory(memoryId: string): FederatedMemoryEntry | undefined;
  listActiveMemories(): FederatedMemoryEntry[];
  listTombstones(): FederatedMemoryTombstone[];
  listConflicts(): FederatedMemoryConflict[];
  listBlocks(): FederatedMemoryBlock[];
  snapshot(): FederatedMemorySnapshot;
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

export async function hashFederatedMemoryBlock(input: Omit<FederatedMemoryBlock, "blockHash">): Promise<string> {
  const { createHash } = await import("node:crypto");
  const digest = createHash("sha256").update(JSON.stringify(canonicalize(input))).digest("hex");
  return `sha256:${digest}`;
}

function normalizeTags(tags: string[] | undefined): string[] {
  return Array.from(new Set((tags ?? []).map(tag => tag.trim()).filter(Boolean))).sort((left, right) =>
    left.localeCompare(right)
  );
}

function copyBlock(block: FederatedMemoryBlock): FederatedMemoryBlock {
  return {
    ...block,
    tags: normalizeTags(block.tags)
  };
}

function assertBlockInput(input: FederatedMemoryBlockInput): void {
  if (!input.agentId.trim()) {
    throw new Error("Federated memory block requires agentId.");
  }
  if (!input.memoryId.trim()) {
    throw new Error("Federated memory block requires memoryId.");
  }
  if (!input.sourceNodeId.trim()) {
    throw new Error("Federated memory block requires sourceNodeId.");
  }
  if (input.operation === "upsert" && !input.content?.trim()) {
    throw new Error("Federated memory upsert block requires content.");
  }
}

function compareBlockPriority(left: FederatedMemoryBlock, right: FederatedMemoryBlock): number {
  if (right.previousBlockHash === left.blockHash) {
    return -1;
  }

  if (left.previousBlockHash === right.blockHash) {
    return 1;
  }

  const timeComparison = left.createdAt.localeCompare(right.createdAt);
  if (timeComparison !== 0) {
    return timeComparison;
  }

  if (left.operation !== right.operation) {
    return left.operation === "delete" ? 1 : -1;
  }

  return left.blockHash.localeCompare(right.blockHash);
}

function chooseWinner(blocks: FederatedMemoryBlock[]): FederatedMemoryBlock {
  return blocks.reduce((winner, candidate) => (compareBlockPriority(winner, candidate) < 0 ? candidate : winner));
}

function hasDirectLineage(left: FederatedMemoryBlock, right: FederatedMemoryBlock): boolean {
  return left.previousBlockHash === right.blockHash || right.previousBlockHash === left.blockHash;
}

function sortByMemoryAndTime(left: FederatedMemoryBlock, right: FederatedMemoryBlock): number {
  const memoryComparison = left.memoryId.localeCompare(right.memoryId);
  if (memoryComparison !== 0) {
    return memoryComparison;
  }

  const priorityComparison = compareBlockPriority(left, right);
  if (priorityComparison !== 0) {
    return priorityComparison;
  }

  return left.blockHash.localeCompare(right.blockHash);
}

function computeState(blocks: FederatedMemoryBlock[]): Omit<FederatedMemorySnapshot, "schemaVersion" | "blocks"> {
  const byMemoryId = new Map<string, FederatedMemoryBlock[]>();
  for (const block of blocks) {
    const memoryBlocks = byMemoryId.get(block.memoryId) ?? [];
    memoryBlocks.push(block);
    byMemoryId.set(block.memoryId, memoryBlocks);
  }

  const memories: FederatedMemoryEntry[] = [];
  const tombstones: FederatedMemoryTombstone[] = [];
  const conflicts: FederatedMemoryConflict[] = [];

  for (const [memoryId, memoryBlocks] of byMemoryId) {
    const sortedBlocks = [...memoryBlocks].sort(sortByMemoryAndTime);
    const winner = chooseWinner(sortedBlocks);
    const firstUpsert = sortedBlocks.find(block => block.operation === "upsert");

    const byTimestamp = new Map<string, FederatedMemoryBlock[]>();
    for (const block of sortedBlocks) {
      const timestampBlocks = byTimestamp.get(block.createdAt) ?? [];
      timestampBlocks.push(block);
      byTimestamp.set(block.createdAt, timestampBlocks);
    }

    for (const [timestamp, timestampBlocks] of byTimestamp) {
      const candidateHashes = Array.from(new Set(timestampBlocks.map(block => block.blockHash))).sort();
      const hasBranch = timestampBlocks.some((block, index) =>
        timestampBlocks.slice(index + 1).some(candidate => !hasDirectLineage(block, candidate))
      );
      if (candidateHashes.length > 1 && hasBranch) {
        conflicts.push({
          memoryId,
          reason: "same_timestamp",
          detectedAt: timestamp,
          candidateBlockHashes: candidateHashes,
          winnerBlockHash: chooseWinner(timestampBlocks).blockHash
        });
      }
    }

    if (winner.operation === "delete") {
      tombstones.push({
        memoryId,
        agentId: winner.agentId,
        deletedAt: winner.createdAt,
        sourceNodeId: winner.sourceNodeId,
        sourceBlockHash: winner.blockHash,
        ...(winner.reason ? { reason: winner.reason } : {})
      });
      continue;
    }

    memories.push({
      memoryId,
      agentId: winner.agentId,
      title: winner.title?.trim() || memoryId,
      content: winner.content ?? "",
      tags: normalizeTags(winner.tags),
      createdAt: firstUpsert?.createdAt ?? winner.createdAt,
      updatedAt: winner.createdAt,
      sourceNodeId: winner.sourceNodeId,
      sourceBlockHash: winner.blockHash
    });
  }

  return {
    memories: memories.sort((left, right) => left.memoryId.localeCompare(right.memoryId)),
    tombstones: tombstones.sort((left, right) => left.memoryId.localeCompare(right.memoryId)),
    conflicts: conflicts.sort((left, right) => {
      const memoryComparison = left.memoryId.localeCompare(right.memoryId);
      if (memoryComparison !== 0) {
        return memoryComparison;
      }
      return left.detectedAt.localeCompare(right.detectedAt);
    })
  };
}

function stateIndex(snapshot: Omit<FederatedMemorySnapshot, "schemaVersion" | "blocks">): Map<string, string> {
  const index = new Map<string, string>();
  for (const memory of snapshot.memories) {
    index.set(memory.memoryId, `active:${memory.sourceBlockHash}`);
  }
  for (const tombstone of snapshot.tombstones) {
    index.set(tombstone.memoryId, `deleted:${tombstone.sourceBlockHash}`);
  }
  return index;
}

function changedMemoryIds(
  before: Omit<FederatedMemorySnapshot, "schemaVersion" | "blocks">,
  after: Omit<FederatedMemorySnapshot, "schemaVersion" | "blocks">
): string[] {
  const beforeIndex = stateIndex(before);
  const afterIndex = stateIndex(after);
  const ids = new Set([...beforeIndex.keys(), ...afterIndex.keys()]);
  return Array.from(ids)
    .filter(memoryId => beforeIndex.get(memoryId) !== afterIndex.get(memoryId))
    .sort((left, right) => left.localeCompare(right));
}

function createSnapshot(blocks: FederatedMemoryBlock[]): FederatedMemorySnapshot {
  return {
    schemaVersion: FEDERATED_MEMORY_SNAPSHOT_SCHEMA,
    blocks: blocks.map(copyBlock).sort(sortByMemoryAndTime),
    ...computeState(blocks)
  };
}

async function verifyRemoteBlock(block: FederatedMemoryBlock): Promise<string | null> {
  if (block.schemaVersion !== FEDERATED_MEMORY_BLOCK_SCHEMA) {
    return `Unsupported federated memory block schema: ${block.schemaVersion}.`;
  }

  const { blockHash: _blockHash, ...unsignedBlock } = block;
  const expectedHash = await hashFederatedMemoryBlock(unsignedBlock);
  if (expectedHash !== block.blockHash) {
    return `Federated memory block hash mismatch for ${block.memoryId}.`;
  }

  return null;
}

function normalizeBundleInput(bundle: FederatedMemoryBundle | FederatedMemoryBlock[]): FederatedMemoryBlock[] {
  if (Array.isArray(bundle)) {
    return bundle;
  }

  if (bundle.schemaVersion !== FEDERATED_MEMORY_BUNDLE_SCHEMA) {
    throw new Error(`Unsupported federated memory bundle schema: ${bundle.schemaVersion}.`);
  }

  return bundle.blocks;
}

function createFederatedMemoryLedgerFromBlocks(
  seedBlocks: FederatedMemoryBlock[],
  now: () => string = () => new Date().toISOString()
): FederatedMemoryLedger {
  const blocks = seedBlocks.map(copyBlock).sort(sortByMemoryAndTime);

  function latestForMemory(memoryId: string): FederatedMemoryBlock | undefined {
    const memoryBlocks = blocks.filter(block => block.memoryId === memoryId);
    return memoryBlocks.length > 0 ? chooseWinner(memoryBlocks) : undefined;
  }

  return {
    async append(input) {
      assertBlockInput(input);
      const previousBlockHash = latestForMemory(input.memoryId)?.blockHash ?? null;
      const unsignedBlock: Omit<FederatedMemoryBlock, "blockHash"> = {
        schemaVersion: FEDERATED_MEMORY_BLOCK_SCHEMA,
        agentId: input.agentId.trim(),
        memoryId: input.memoryId.trim(),
        operation: input.operation,
        sourceNodeId: input.sourceNodeId.trim(),
        title: input.title?.trim(),
        content: input.content,
        tags: normalizeTags(input.tags),
        reason: input.reason?.trim(),
        createdAt: now(),
        previousBlockHash
      };
      const block: FederatedMemoryBlock = {
        ...unsignedBlock,
        blockHash: await hashFederatedMemoryBlock(unsignedBlock)
      };
      blocks.push(block);
      return copyBlock(block);
    },

    async reconcile(bundle) {
      const before = computeState(blocks);
      const knownBlockHashes = new Set(blocks.map(block => block.blockHash));
      const errors: FederatedMemoryReconciliationError[] = [];
      let importedBlocks = 0;
      let skippedDuplicateBlocks = 0;
      let rejectedBlocks = 0;

      for (const remoteBlock of normalizeBundleInput(bundle)) {
        if (knownBlockHashes.has(remoteBlock.blockHash)) {
          skippedDuplicateBlocks += 1;
          continue;
        }

        const verificationError = await verifyRemoteBlock(remoteBlock);
        if (verificationError) {
          rejectedBlocks += 1;
          errors.push({
            blockHash: remoteBlock.blockHash,
            memoryId: remoteBlock.memoryId,
            message: verificationError
          });
          continue;
        }

        blocks.push(copyBlock(remoteBlock));
        knownBlockHashes.add(remoteBlock.blockHash);
        importedBlocks += 1;
      }

      blocks.sort(sortByMemoryAndTime);
      const after = computeState(blocks);

      return {
        importedBlocks,
        skippedDuplicateBlocks,
        rejectedBlocks,
        updatedMemoryIds: changedMemoryIds(before, after),
        conflicts: after.conflicts,
        errors
      };
    },

    createBundle(options) {
      return {
        schemaVersion: FEDERATED_MEMORY_BUNDLE_SCHEMA,
        sourceNodeId: options.sourceNodeId,
        exportedAt: options.exportedAt ?? now(),
        blocks: this.listBlocks()
      };
    },

    getActiveMemory(memoryId) {
      return computeState(blocks).memories.find(memory => memory.memoryId === memoryId);
    },

    listActiveMemories() {
      return computeState(blocks).memories;
    },

    listTombstones() {
      return computeState(blocks).tombstones;
    },

    listConflicts() {
      return computeState(blocks).conflicts;
    },

    listBlocks() {
      return blocks.map(copyBlock).sort(sortByMemoryAndTime);
    },

    snapshot() {
      return createSnapshot(blocks);
    }
  };
}

export function createFederatedMemoryLedger(now: () => string = () => new Date().toISOString()): FederatedMemoryLedger {
  return createFederatedMemoryLedgerFromBlocks([], now);
}

export function createFederatedMemoryLedgerFromSnapshot(
  snapshot?: FederatedMemorySnapshot,
  now: () => string = () => new Date().toISOString()
): FederatedMemoryLedger {
  if (!snapshot) {
    return createFederatedMemoryLedgerFromBlocks([], now);
  }

  if (snapshot.schemaVersion !== FEDERATED_MEMORY_SNAPSHOT_SCHEMA) {
    throw new Error(`Unsupported federated memory snapshot schema: ${snapshot.schemaVersion}.`);
  }

  return createFederatedMemoryLedgerFromBlocks(snapshot.blocks, now);
}
