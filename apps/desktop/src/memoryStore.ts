export const MEMORY_STORE_SCHEMA_VERSION = 2;

export type MemoryRelationKind = "related";

export type MemoryEntry = {
  id: string;
  title: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  version: number;
};

export type MemoryRelation = {
  id: string;
  sourceId: string;
  targetId: string;
  kind: MemoryRelationKind;
  weight: number;
  reason: string;
  createdAt: string;
};

export type MemoryStore = {
  schemaVersion: typeof MEMORY_STORE_SCHEMA_VERSION;
  persistedAt: string;
  memories: MemoryEntry[];
  relations: MemoryRelation[];
};

export type MemoryMutation = {
  kind: "remember" | "update";
  title?: string;
  content: string;
  timestamp: string;
  tags?: string[];
};

export type MemoryMutationResult = {
  store: MemoryStore;
  changedMemory: MemoryEntry;
  created: boolean;
};

export type MemoryGraphNode = {
  id: string;
  label: string;
  summary: string;
  tags: string[];
  version: number;
  updatedAt: string;
};

export type MemoryGraphEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  kind: MemoryRelationKind;
  weight: number;
  reason: string;
};

export type MemoryGraph = {
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
};

type UnknownRecord = Record<string, unknown>;

function recordFromUnknown(value: unknown): UnknownRecord {
  return value && typeof value === "object" ? (value as UnknownRecord) : {};
}

function normalizeTags(tags: unknown): string[] {
  if (!Array.isArray(tags)) {
    return [];
  }

  return Array.from(new Set(tags.filter((tag): tag is string => typeof tag === "string").map(tag => tag.trim()).filter(Boolean))).sort(
    (left, right) => left.localeCompare(right)
  );
}

function isIsoLike(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeMemoryEntry(value: unknown): MemoryEntry | undefined {
  const source = recordFromUnknown(value);
  if (
    typeof source.id !== "string" ||
    typeof source.title !== "string" ||
    typeof source.content !== "string" ||
    !isIsoLike(source.createdAt) ||
    !isIsoLike(source.updatedAt)
  ) {
    return undefined;
  }

  return {
    id: source.id,
    title: source.title,
    content: source.content,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    tags: normalizeTags(source.tags),
    version: typeof source.version === "number" && Number.isFinite(source.version) && source.version > 0 ? Math.floor(source.version) : 1
  };
}

function relationId(sourceId: string, targetId: string, kind: MemoryRelationKind): string {
  return `memory_relation_${kind}_${sourceId}_${targetId}`;
}

function normalizeRelation(value: unknown, memoryIds: Set<string>): MemoryRelation | undefined {
  const source = recordFromUnknown(value);
  if (
    typeof source.sourceId !== "string" ||
    typeof source.targetId !== "string" ||
    source.sourceId === source.targetId ||
    !memoryIds.has(source.sourceId) ||
    !memoryIds.has(source.targetId) ||
    source.kind !== "related"
  ) {
    return undefined;
  }

  const weight = typeof source.weight === "number" && Number.isFinite(source.weight) ? source.weight : 0.5;
  return {
    id: typeof source.id === "string" && source.id.trim() ? source.id : relationId(source.sourceId, source.targetId, "related"),
    sourceId: source.sourceId,
    targetId: source.targetId,
    kind: "related",
    weight: Math.max(0.1, Math.min(1, weight)),
    reason: typeof source.reason === "string" && source.reason.trim() ? source.reason : "Shared memory context.",
    createdAt: isIsoLike(source.createdAt) ? source.createdAt : new Date().toISOString()
  };
}

function uniqueMemories(memories: MemoryEntry[]): MemoryEntry[] {
  const byId = new Map<string, MemoryEntry>();
  for (const memory of memories) {
    const previous = byId.get(memory.id);
    if (!previous || previous.updatedAt.localeCompare(memory.updatedAt) <= 0) {
      byId.set(memory.id, memory);
    }
  }
  return Array.from(byId.values()).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function createEmptyMemoryStore(timestamp: string = new Date().toISOString()): MemoryStore {
  return {
    schemaVersion: MEMORY_STORE_SCHEMA_VERSION,
    persistedAt: timestamp,
    memories: [],
    relations: []
  };
}

export function normalizeMemoryStore(value: unknown): MemoryStore {
  const source = recordFromUnknown(value);
  const memories = uniqueMemories(
    Array.isArray(source.memories)
      ? source.memories.map(normalizeMemoryEntry).filter((memory): memory is MemoryEntry => Boolean(memory))
      : []
  );
  const memoryIds = new Set(memories.map(memory => memory.id));
  const relations = Array.isArray(source.relations)
    ? source.relations
        .map(relation => normalizeRelation(relation, memoryIds))
        .filter((relation): relation is MemoryRelation => Boolean(relation))
    : [];
  const latestMemoryUpdate = memories[0]?.updatedAt;

  return {
    schemaVersion: MEMORY_STORE_SCHEMA_VERSION,
    persistedAt: isIsoLike(source.persistedAt) ? source.persistedAt : latestMemoryUpdate ?? new Date().toISOString(),
    memories,
    relations: relations.sort((left, right) => left.id.localeCompare(right.id))
  };
}

function normalizeTitle(input: string | undefined, content: string): string {
  const title = input?.trim() || content.trim();
  return title.length > 80 ? `${title.slice(0, 77)}...` : title;
}

function slugForMemoryId(value: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return slug || "memory";
}

function createMemoryId(title: string, timestamp: string, existingIds: Set<string>): string {
  const time = timestamp.replace(/\D/g, "").slice(0, 14) || "now";
  const base = `memory_${time}_${slugForMemoryId(title)}`;
  let id = base;
  let index = 2;
  while (existingIds.has(id)) {
    id = `${base}_${index}`;
    index += 1;
  }
  return id;
}

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "this",
  "that",
  "用户",
  "希望",
  "需要",
  "进行",
  "对应",
  "现在"
]);

function keywordsForMemory(memory: Pick<MemoryEntry, "title" | "content" | "tags">): Set<string> {
  const text = `${memory.title} ${memory.content} ${memory.tags.join(" ")}`.toLowerCase();
  const words = text.match(/[a-z0-9][a-z0-9_-]{1,}|[\u4e00-\u9fff]{2,}/gi) ?? [];
  return new Set(words.map(word => word.toLowerCase()).filter(word => !STOP_WORDS.has(word)));
}

function relationForPair(left: MemoryEntry, right: MemoryEntry, timestamp: string): MemoryRelation | undefined {
  const leftKeywords = keywordsForMemory(left);
  const rightKeywords = keywordsForMemory(right);
  const shared = Array.from(leftKeywords).filter(keyword => rightKeywords.has(keyword)).sort((a, b) => a.localeCompare(b));
  if (shared.length === 0) {
    return undefined;
  }

  const source = left.createdAt.localeCompare(right.createdAt) <= 0 ? left : right;
  const target = source.id === left.id ? right : left;
  return {
    id: relationId(source.id, target.id, "related"),
    sourceId: source.id,
    targetId: target.id,
    kind: "related",
    weight: Math.min(1, 0.35 + shared.length * 0.15),
    reason: `shared: ${shared.slice(0, 4).join(", ")}`,
    createdAt: timestamp
  };
}

function deriveRelationsForMemory(memories: MemoryEntry[], changedMemory: MemoryEntry, timestamp: string): MemoryRelation[] {
  return memories
    .filter(memory => memory.id !== changedMemory.id)
    .map(memory => relationForPair(memory, changedMemory, timestamp))
    .filter((relation): relation is MemoryRelation => Boolean(relation));
}

function mergeRelations(existing: MemoryRelation[], derived: MemoryRelation[], changedMemoryId: string): MemoryRelation[] {
  const byId = new Map<string, MemoryRelation>();
  for (const relation of existing) {
    if (relation.sourceId !== changedMemoryId && relation.targetId !== changedMemoryId) {
      byId.set(relation.id, relation);
    }
  }
  for (const relation of derived) {
    byId.set(relation.id, relation);
  }
  return Array.from(byId.values()).sort((left, right) => left.id.localeCompare(right.id));
}

export function applyMemoryMutation(storeInput: MemoryStore, mutation: MemoryMutation): MemoryMutationResult {
  const store = normalizeMemoryStore(storeInput);
  const title = normalizeTitle(mutation.title, mutation.content);
  const tags = normalizeTags(mutation.tags);
  const existingIds = new Set(store.memories.map(memory => memory.id));
  const existing =
    mutation.kind === "update" ? store.memories.find(memory => memory.title.trim().toLowerCase() === title.toLowerCase()) : undefined;

  const changedMemory: MemoryEntry = existing
    ? {
        ...existing,
        title,
        content: mutation.content,
        tags: normalizeTags([...existing.tags, ...tags]),
        updatedAt: mutation.timestamp,
        version: existing.version + 1
      }
    : {
        id: createMemoryId(title, mutation.timestamp, existingIds),
        title,
        content: mutation.content,
        tags,
        createdAt: mutation.timestamp,
        updatedAt: mutation.timestamp,
        version: 1
      };

  const memories = existing
    ? store.memories.map(memory => (memory.id === existing.id ? changedMemory : memory))
    : [changedMemory, ...store.memories];
  const normalizedMemories = uniqueMemories(memories);
  const derivedRelations = deriveRelationsForMemory(normalizedMemories, changedMemory, mutation.timestamp);

  return {
    store: {
      schemaVersion: MEMORY_STORE_SCHEMA_VERSION,
      persistedAt: mutation.timestamp,
      memories: normalizedMemories,
      relations: mergeRelations(store.relations, derivedRelations, changedMemory.id)
    },
    changedMemory,
    created: !existing
  };
}

export function buildMemoryGraph(storeInput: MemoryStore): MemoryGraph {
  const store = normalizeMemoryStore(storeInput);
  const memoryIds = new Set(store.memories.map(memory => memory.id));

  return {
    nodes: store.memories.map(memory => ({
      id: memory.id,
      label: memory.title,
      summary: memory.content,
      tags: [...memory.tags],
      version: memory.version,
      updatedAt: memory.updatedAt
    })),
    edges: store.relations
      .filter(relation => memoryIds.has(relation.sourceId) && memoryIds.has(relation.targetId))
      .map(relation => ({
        id: relation.id,
        sourceId: relation.sourceId,
        targetId: relation.targetId,
        kind: relation.kind,
        weight: relation.weight,
        reason: relation.reason
      }))
  };
}
