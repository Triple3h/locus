---
name: wiki-mem
description: Access and curate the local WikiMem Vault (~/.wiki-mem/) — deterministic Fact Cards (internal Maven/npm/Docker mirrors, proxies, test hosts) and verified cross-project Wiki Pages. Use when looking up environment config or cross-project pitfalls, when a non-obvious cross-project pitfall or memory contradiction has just been verified, when the user asks to save/update/forget memory, or when auditing and pruning the Vault with Lint. Do NOT query old lessons during routine single-repo coding, and never use for temporary session handoffs (use the handoff skill).
---

# WikiMem Operating Discipline

**WikiMem (`wiki-mem`)** is a local-first, anti-bloat Markdown memory layer shared across harnesses via 5 deterministic MCP tools: `mem_index`, `mem_search`, `mem_get`, `mem_upsert`, and `mem_delete`.

## 1. Vault Model & Boundaries

| Content | Canonical Home |
| :--- | :--- |
| Deterministic local environment config (internal Maven/npm/Docker mirrors, proxies, certs, test hosts) | **Fact Card** → `facts/*.md` (with `triggers`) |
| Verified cross-project pitfalls & reusable engineering lessons (with expiry condition) | **Wiki Page** → `wiki/*.md` (with `invalidate_when`) |
| Project-specific build commands or architecture rules | That repository's `AGENTS.md` (not WikiMem) |
| Temporary mid-task context when switching harnesses | Separate `handoff` skill (never store in WikiMem) |

## 2. Recall Discipline (Silent Until Needed)

- If a `SessionStart` or `PostToolUse` hook surfaces a specific Fact Card or Wiki Page (e.g. `facts/maven.md`), call `mem_get` on that exact path only when the current task actually needs it.
- When troubleshooting environment failures, internal registries, or cross-project quirks, call `mem_index` or `mem_search` first, then `mem_get` only the 1–2 relevant pages.
- Do **not** query `wiki/` during routine coding, greenfield design, or creative brainstorming—avoid anchoring on stale workarounds.

## 3. Discover Discipline (Proactive, Low-Noise Suggestions)

After completing a task with concrete verification results, run a quick mental check (**no extra MCP calls before the user agrees**). Only suggest saving when **all four gates** pass (or when a stable local environment fact / contradiction with existing memory is uncovered):

1. **Cross-project reusable**: still applies in another repository using the same library, tool, or platform.
2. **Non-obvious**: skipping this lesson would likely cost significant debugging time again.
3. **Verified with evidence**: backed by a test, build, reproduction, controlled comparison, or runtime output—never a guess or lucky retry.
4. **Cleanly generalizable**: project-private paths, secrets, and business data can be stripped while keeping clear scope and `invalidate_when`.

| Situation | Action |
| :--- | :--- |
| Non-obvious root cause or framework/upgrade quirk verified by test or reproduction | Suggest once at the end of your reply (1–2 sentences) |
| User corrects a stable local environment assumption (mirror, proxy, certs, test host) | Suggest saving a Fact Card under `facts/` |
| Existing Wiki Page fails or behaves differently in a newer version / environment | Suggest updating that page to clarify version scope or revise the outdated claim |
| Routine CRUD, typo fixes, formatting, repo-specific business rules, unverified hypotheses, temporary workarounds | Stay silent—do not suggest or call memory tools |

- **Low-noise etiquette**: At most **1** suggestion per task, placed briefly at the end of your response (state the core lesson, scope, and proposed `facts/` or `wiki/` target). If the user ignores it or moves on, do **not** save and do **not** follow up.

## 4. Curate Discipline (Safe Merge Over Overwrite)

- Only call `mem_upsert` when:
  1. The user explicitly asks to remember, save, or update something in WikiMem, **or**
  2. The user approves your proactive suggestion.
- **Always check & read first**:
  - Call `mem_index` or `mem_search` before writing; prefer updating and merging an existing page over creating a fragment.
  - Before updating an existing page, **always call `mem_get` first** to read the full content and current `revision`. Merge new findings while preserving valid existing sections, historical version boundaries, and `[[wikilink]]` connections.
  - Pass `expected_revision` (the hash from `mem_get` for updates, or `"absent"` when creating a brand-new page) so stale overwrites are rejected safely.
- **Verification date discipline (`verified_at` vs `updated_at`)**:
  - New `wiki/*.md` pages default `verified_at` to today.
  - When updating an existing `wiki/*.md` page, **only pass `meta.verified_at` if you actually re-verified the technical claim** in this task. Omit `meta.verified_at` for wording, formatting, tag, or link-only edits so the original verification date is preserved for Lint.
- **Required contract**:
  - **Fact Cards (`facts/*.md`)**: concise `summary` + deterministic `meta.triggers` (`files`, `deps`, and/or `errorPatterns`) so hooks route with minimal overhead.
  - **Wiki Pages (`wiki/*.md`)**: concise `summary`, focused `tags`, a concrete `meta.invalidate_when` condition, optional `meta.triggers` (`deps` / `files` / `errorPatterns`), and `[[wikilink]]` cross-references to related pages when appropriate.
  - Keep pages concise (`<= 120` lines). If `mem_upsert` returns guardrail `warnings` (such as `SIGNIFICANT_CONTENT_REMOVAL`, `POSSIBLE_DUPLICATE`, or capacity warnings), surface them to the user immediately.

## 5. Maintain Discipline (Lint & Prune)

Because WikiMem favors low-friction capture backed by periodic curation (Karpathy LLM Wiki style), rely on Lint to keep the Vault sharp:

1. When the user asks to audit, clean, or organize memory, inspect `wiki-mem lint` (or `mem_index` and verification dates) for `STALE_WIKI` (`> 90` days), `MISSING_VERIFIED_DATE`, `MISSING_INVALIDATE_WHEN`, `DOC_TOO_LONG`, `SUSPECTED_DUPLICATE`, `BROKEN_WIKILINK`, and `ORPHAN_WIKI`.
2. Check whether `invalidate_when` conditions have already been met in the user's current toolchain.
3. Present a concise action checklist (re-verify & refresh `verified_at`, merge duplicates, add missing `triggers` / `[[wikilink]]`s, or soft-delete obsolete pages).
4. Execute `mem_upsert` / `mem_delete` only after user confirmation (`mem_delete` soft-deletes into `.trash/` for 30 days).
