---
name: wiki-mem
description: Use the local wiki-mem Markdown knowledge base (~/.wiki-mem/) for deterministic environment facts (internal Maven/npm/Docker registries, proxies, test endpoints) and verified cross-project lessons. Trigger when looking up environment config or cross-project pitfalls, when the user asks to record/update/forget memory, or when linting/pruning the memory wiki. Do NOT use for temporary session handoffs (use the handoff skill) or routine single-repo coding.
---

# wiki-mem Discipline

`wiki-mem` is a lean, auditable, local-first Markdown memory store (`~/.wiki-mem/`) shared across harnesses via 5 deterministic MCP tools: `mem_index`, `mem_search`, `mem_get`, `mem_upsert`, and `mem_delete`.

## 1. Strict Boundaries (Anti-Bloat)

| Content | Destination |
| :--- | :--- |
| Deterministic local environment facts (internal Maven/npm/Docker mirrors, proxies, cert paths, test hosts) | `wiki-mem` → `facts/*.md` (with `triggers`) |
| Verified, non-obvious cross-project pitfalls (passes the 2-times rule, with `invalidate_when`) | `wiki-mem` → `wiki/*.md` |
| Repo-specific build/architecture conventions | That repo's `AGENTS.md` (NOT `wiki-mem`) |
| Temporary task state for switching harnesses mid-task | Separate `handoff` skill (NEVER store in `wiki-mem`) |

## 2. Query Discipline (Progressive Disclosure)

- When a `SessionStart` or `PostToolUse` hook points to a specific file (e.g. `facts/maven.md`), call `mem_get` on that exact path only if the current task actually needs it.
- When troubleshooting environment issues, internal registries, or cross-project quirks, call `mem_index` or `mem_search` first, then `mem_get` only the 1–2 relevant pages.
- Do **not** search `wiki/` during routine coding, greenfield design, or creative brainstorming—avoid anchoring on stale workarounds.

## 3. Ingest Discipline (Merge Over Fragment)

- Only call `mem_upsert` when:
  1. The user explicitly asks to remember, save, or update something in `wiki-mem`, **or**
  2. You confirm a reusable cross-project pitfall (2-times rule) and the user agrees to save it.
- **Before writing**: always call `mem_index` or `mem_search` to check for an existing page on the same topic. Prefer updating and consolidating an existing page over creating a new fragment.
- **Required quality**:
  - `facts/*.md`: include concise `summary` and deterministic `meta.triggers` (`files` and/or `errorPatterns`) so hooks can route it with zero token cost on unrelated repos.
  - `wiki/*.md`: include concise `summary`, relevant `tags`, and a concrete `meta.invalidate_when` condition stating when the lesson should be deleted.
  - Keep pages concise (`<= 120` lines). If `mem_upsert` returns `warnings` (capacity limit, length, or possible duplicate), surface them to the user and suggest merging or running a lint pass.

## 4. Lint & Pruning Discipline

- When the user asks to clean, audit, or organize memory:
  1. Run `wiki-mem lint` (or inspect `mem_index` and stale dates) to identify stale entries (`> 90` days), oversized pages, missing `invalidate_when`, broken `[[wikilink]]` references, and suspected duplicates.
  2. Present a concrete checklist of proposed merges, updates, and deletions to the user.
  3. Only execute `mem_upsert` / `mem_delete` after user confirmation (`mem_delete` soft-deletes into `.trash/` for 30 days).
