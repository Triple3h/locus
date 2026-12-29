import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.js";
import { findSimilarDocs } from "./guardrails.js";
import { regenerateIndexMd, renderIndexMd } from "./indexer.js";
import { countRawFiles, listDocs } from "./store.js";
import type { DocKind, LintIssue, LintReport, WikiDoc } from "./types.js";

export function parseDateMs(dateStr?: string): number | null {
  if (!dateStr) {
    return null;
  }
  const match = dateStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) {
    return null;
  }
  const ms = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(ms) ? null : ms;
}

export function isWikiStale(
  doc: { kind: DocKind; verifiedAt?: string; updatedAt?: string },
  staleDays: number,
  now = new Date(),
): boolean {
  if (doc.kind !== "wiki") {
    return false;
  }
  const refMs = parseDateMs(doc.verifiedAt) ?? parseDateMs(doc.updatedAt);
  if (refMs === null) {
    return false;
  }
  const staleCutoffMs = now.getTime() - staleDays * 24 * 60 * 60 * 1000;
  return refMs < staleCutoffMs;
}

function stripCodeBlocks(markdown: string): string {
  // Remove fenced code blocks and inline code spans before scanning [[wikilinks]]
  return markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");
}

function extractWikiLinks(body: string): string[] {
  const cleaned = stripCodeBlocks(body);
  const links: string[] = [];
  const regex = /\[\[([^\]\n]+)\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(cleaned)) !== null) {
    const inner = match[1]!.trim();
    if (!inner) {
      continue;
    }
    const target = inner.split("|")[0]!.split("#")[0]!.trim();
    if (target) {
      links.push(target);
    }
  }
  return links;
}

function buildLinkResolutionMap(docs: WikiDoc[]): Map<string, string> {
  const map = new Map<string, string>();
  for (const doc of docs) {
    const keys = [
      doc.id.toLowerCase(),
      doc.path.toLowerCase(),
      doc.path.replace(/\.md$/i, "").toLowerCase(),
      path.basename(doc.path, ".md").toLowerCase(),
      doc.title.trim().toLowerCase(),
    ];
    for (const key of keys) {
      if (key && !map.has(key)) {
        map.set(key, doc.path);
      }
    }
  }
  return map;
}

export function runLint(
  rootDir: string,
  options: { now?: Date; fixIndex?: boolean } = {},
): LintReport {
  const now = options.now ?? new Date();
  const config = loadConfig(rootDir);
  const docs = listDocs(rootDir, "all");
  const facts = docs.filter((d) => d.kind === "fact");
  const wikis = docs.filter((d) => d.kind === "wiki");
  const rawCount = countRawFiles(rootDir);

  const issues: LintIssue[] = [];

  // 1. Capacity guardrails
  if (facts.length > config.maxFacts) {
    issues.push({
      code: "CAPACITY_FACTS",
      severity: "warn",
      message: `facts/ has ${facts.length} pages (soft limit: ${config.maxFacts}). Merge or prune outdated environment facts.`,
    });
  }
  if (wikis.length > config.maxWiki) {
    issues.push({
      code: "CAPACITY_WIKI",
      severity: "warn",
      message: `wiki/ has ${wikis.length} pages (soft limit: ${config.maxWiki}). Consolidate or archive stale entries.`,
    });
  }

  // 2. Duplicate IDs
  const idMap = new Map<string, string[]>();
  for (const doc of docs) {
    const list = idMap.get(doc.id) ?? [];
    list.push(doc.path);
    idMap.set(doc.id, list);
  }
  for (const [id, paths] of idMap) {
    if (paths.length > 1) {
      issues.push({
        code: "DUPLICATE_ID",
        severity: "error",
        path: paths[0],
        relatedPaths: paths,
        message: `Duplicate document id '${id}' found in: ${paths.join(", ")}`,
      });
    }
  }

  // 3. Per-document hygiene, staleness, regex validation, and broken [[wikilinks]]
  const linkMap = buildLinkResolutionMap(docs);
  const inboundCount = new Map<string, number>();
  const outboundCount = new Map<string, number>();
  const staleCutoffMs = now.getTime() - config.staleDays * 24 * 60 * 60 * 1000;

  for (const doc of docs) {
    if (!doc.summary.trim()) {
      issues.push({
        code: "MISSING_SUMMARY",
        severity: "warn",
        path: doc.path,
        message: `${doc.path}: missing 'summary' in frontmatter.`,
      });
    }

    if (doc.lineCount > config.maxLinesPerDoc) {
      issues.push({
        code: "DOC_TOO_LONG",
        severity: "warn",
        path: doc.path,
        message: `${doc.path}: ${doc.lineCount} lines exceeds recommended ${config.maxLinesPerDoc} lines.`,
      });
    }

    if (doc.kind === "wiki") {
      if (!doc.invalidateWhen?.trim()) {
        issues.push({
          code: "MISSING_INVALIDATE_WHEN",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: missing 'invalidate_when' condition.`,
        });
      }

      const verifiedMs = parseDateMs(doc.verifiedAt);
      const updatedMs = parseDateMs(doc.updatedAt);
      if (verifiedMs === null) {
        issues.push({
          code: "MISSING_VERIFIED_DATE",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: missing valid 'verified_at' (YYYY-MM-DD).`,
        });
      }

      const refDateStr = verifiedMs !== null ? doc.verifiedAt : doc.updatedAt;
      const refMs = verifiedMs ?? updatedMs;
      if (refMs !== null && refMs < staleCutoffMs) {
        const ageDays = Math.floor((now.getTime() - refMs) / (24 * 60 * 60 * 1000));
        issues.push({
          code: "STALE_WIKI",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: last verified ${ageDays} days ago (${refDateStr}, threshold: ${config.staleDays}d). Verify or delete.`,
        });
      }
    }

    if (doc.triggers?.errorPatterns) {
      for (const pattern of doc.triggers.errorPatterns) {
        try {
          // Validate regex syntax so hooks never crash at runtime
          new RegExp(pattern, "i");
        } catch (err) {
          issues.push({
            code: "INVALID_ERROR_REGEX",
            severity: "error",
            path: doc.path,
            message: `${doc.path}: invalid regex in triggers.errorPatterns '${pattern}': ${(err as Error).message}`,
          });
        }
      }
    }

    // Check [[wikilinks]] and track graph connectivity
    const links = extractWikiLinks(doc.body);
    for (const target of links) {
      const normalized = target.replace(/\.md$/i, "").toLowerCase();
      const resolvedPath = linkMap.get(target.toLowerCase()) ?? linkMap.get(normalized);
      if (!resolvedPath) {
        issues.push({
          code: "BROKEN_WIKILINK",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: broken wikilink '[[${target}]]'.`,
        });
      } else if (resolvedPath !== doc.path) {
        outboundCount.set(doc.path, (outboundCount.get(doc.path) ?? 0) + 1);
        inboundCount.set(resolvedPath, (inboundCount.get(resolvedPath) ?? 0) + 1);
      }
    }
  }

  // 3b. Orphan wiki pages (info only when Vault has >= 5 wiki pages)
  if (wikis.length >= 5) {
    for (const doc of wikis) {
      const hasTriggers = Boolean(doc.triggers);
      const inbound = inboundCount.get(doc.path) ?? 0;
      const outbound = outboundCount.get(doc.path) ?? 0;
      if (!hasTriggers && inbound === 0 && outbound === 0) {
        issues.push({
          code: "ORPHAN_WIKI",
          severity: "info",
          path: doc.path,
          message: `${doc.path}: orphan wiki page (no triggers and no [[wikilink]] connections). Consider adding triggers or linking from related pages.`,
        });
      }
    }
  }

  // 4. Suspected duplicate pages (report each unordered pair once)
  const seenPairs = new Set<string>();
  for (const doc of docs) {
    const similar = findSimilarDocs(doc, docs);
    for (const other of similar) {
      const pairKey = [doc.path, other.path].sort().join("::");
      if (seenPairs.has(pairKey)) {
        continue;
      }
      seenPairs.add(pairKey);
      issues.push({
        code: "SUSPECTED_DUPLICATE",
        severity: "warn",
        path: doc.path,
        relatedPaths: [doc.path, other.path],
        message: `Possible duplicate pages: ${doc.path} ("${doc.title}") and ${other.path} ("${other.title}").`,
      });
    }
  }

  // 5. index.md consistency check
  const indexPath = path.join(rootDir, "index.md");
  const expectedIndex = renderIndexMd(docs);
  const actualIndex = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : null;
  if (actualIndex !== expectedIndex) {
    if (options.fixIndex) {
      regenerateIndexMd(rootDir, docs);
      issues.push({
        code: "INDEX_REBUILT",
        severity: "info",
        path: "index.md",
        message: "index.md was out of sync and has been regenerated.",
      });
    } else {
      issues.push({
        code: "INDEX_DRIFT",
        severity: "warn",
        path: "index.md",
        message: "index.md is out of sync with facts/ and wiki/. Run 'wiki-mem lint --fix-index' or 'wiki-mem index --rebuild'.",
      });
    }
  }

  return {
    rootDir,
    checkedAt: now.toISOString(),
    counts: {
      facts: facts.length,
      wiki: wikis.length,
      raw: rawCount,
    },
    limits: {
      maxFacts: config.maxFacts,
      maxWiki: config.maxWiki,
      maxLinesPerDoc: config.maxLinesPerDoc,
      staleDays: config.staleDays,
    },
    issues,
    ok: !issues.some((issue) => issue.severity === "error"),
  };
}
