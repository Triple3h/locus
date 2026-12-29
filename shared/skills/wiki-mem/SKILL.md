---
name: wiki-mem
description: Access and curate the local WikiMem Vault (~/.wiki-mem/) — deterministic Fact Cards (internal Maven/npm/Docker mirrors, proxies, test hosts) and verified cross-project Wiki Pages. Use when looking up environment config or cross-project pitfalls, when the user asks to save/update/forget memory, or when auditing and pruning the Vault with Lint. Do NOT use for temporary session handoffs (use the handoff skill) or routine single-repo coding.
---

# WikiMem Operating Discipline

**WikiMem (`wiki-mem`)** is a local-first, anti-bloat Markdown memory layer shared across harnesses via 5 deterministic MCP tools: `mem_index`, `mem_search`, `mem_get`, `mem_upsert`, and `mem_delete`.

## 1. Vault Model & Boundaries

| Content | Canonical Home |
| :--- | :--- |
| Deterministic local environment config (internal Maven/npm/Docker mirrors, proxies, certs, test hosts) | **Fact Card** → `facts/*.md` (with `triggers`) |
| Verified cross-project pitfalls (passes the 2-times rule, with expiry condition) | **Wiki Page** → `wiki/*.md` (with `invalidate_when`) |
| Project-specific build commands or architecture rules | That repository's `AGENTS.md` (not WikiMem) |
| Temporary mid-task context when switching harnesses | Separate `handoff` skill (never store in WikiMem) |

## 2. Recall Discipline (Silent Until Needed)

- If a `SessionStart` or `PostToolUse` hook surfaces a specific Fact Card (e.g. `facts/maven.md`), call `mem_get` on that exact path only when the current task actually needs it.
- When troubleshooting environment failures, internal registries, or cross-project quirks, call `mem_index` or `mem_search` first, then `mem_get` only the 1–2 relevant pages.
- Do **not** query `wiki/` during routine coding, greenfield design, or creative brainstorming—avoid anchoring on stale workarounds.

## 3. Curate Discipline (Merge Over Fragment)

- Only call `mem_upsert` when:
  1. The user explicitly asks to remember, save, or update something in WikiMem, **or**
  2. You confirm a reusable cross-project pitfall (2-times rule) and the user agrees to save it.
- **Always check first**: call `mem_index` or `mem_search` before writing. Prefer updating and merging an existing card/page over creating a new fragment.
- **Required contract**:
  - **Fact Cards (`facts/*.md`)**: concise `summary` + deterministic `meta.triggers` (`files`, `deps`, and/or `errorPatterns`) so hooks route with minimal overhead.
  - **Wiki Pages (`wiki/*.md`)**: concise `summary`, focused `tags`, a concrete `meta.invalidate_when` condition, and optional `meta.triggers` (`deps` / `files` / `errorPatterns`) when tied to a specific stack or library.
  - Keep pages concise (`<= 120` lines). If `mem_upsert` returns guardrail `warnings`, surface them to the user and suggest merging or running a Lint pass.

## 4. Maintain Discipline (Lint & Prune)

- When the user asks to audit, clean, or organize memory:
  1. Review `wiki-mem lint` (or inspect `mem_index` and verification dates) for stale Wiki Pages (`> 90` days), missing `invalidate_when`, oversized pages, broken `[[wikilink]]` references, and suspected duplicates.
  2. Present a concise checklist of proposed merges, updates, and deletions.
  3. Execute `mem_upsert` / `mem_delete` only after user confirmation (`mem_delete` soft-deletes into `.trash/` for 30 days).
