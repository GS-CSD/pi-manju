# Domain Docs

This repository uses a multi-context domain-documentation layout.

## Before exploring

1. Read `doc/CONTEXT-MAP.md` when it exists.
2. Read only the relevant module documents under `doc/contexts/`.
3. Read applicable system-wide ADRs under `doc/adr/` and context-specific ADRs near the affected context.
4. Use the vocabulary defined by the relevant context glossary.
5. Surface conflicts with an existing ADR explicitly instead of silently overriding it.

If these files do not exist yet, proceed without inventing their contents. Create domain documents and ADRs only as real terminology and decisions are resolved.

## Expected contexts

- `apps/desktop`
- `packages/runtime`
- `packages/shared`

`doc/CONTEXT-MAP.md` routes readers to these contexts.
