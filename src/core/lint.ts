import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.js";
import { findSimilarDocs } from "./guardrails.js";
import { regenerateIndexMd, renderIndexMd } from "./indexer.js";
import { countRawFiles, listDocs } from "./store.js";
import type { LintIssue, LintReport, WikiDoc } from "./types.js";

function parseDateMs(dateStr?: string): number | null {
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

function buildLinkResolutionSet(docs: WikiDoc[]): Set<string> {
  const targets = new Set<string>();
  for (const doc of docs) {
    targets.add(doc.id.toLowerCase());
    targets.add(doc.path.toLowerCase());
    targets.add(doc.path.replace(/\.md$/i, "").toLowerCase());
    targets.add(path.basename(doc.path, ".md").toLowerCase());
    targets.add(doc.title.trim().toLowerCase());
  }
  return targets;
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
  const linkSet = buildLinkResolutionSet(docs);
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

      const refDateStr = doc.verifiedAt ?? doc.updatedAt;
      const refMs = parseDateMs(refDateStr);
      if (refMs === null) {
        issues.push({
          code: "MISSING_VERIFIED_DATE",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: missing valid 'verified_at' or 'updated_at' (YYYY-MM-DD).`,
        });
      } else if (refMs < staleCutoffMs) {
        const ageDays = Math.floor((now.getTime() - refMs) / (24 * 60 * 60 * 1000));
        issues.push({
          code: "STALE_WIKI",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: last verified ${ageDays} days ago (${refDateStr}, threshold: ${config.staleDays}d). Verify or delete.`,
        });
      }
    }

    if (doc.kind === "fact" && doc.triggers?.errorPatterns) {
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

    // Check [[wikilinks]]
    const links = extractWikiLinks(doc.body);
    for (const target of links) {
      const normalized = target.replace(/\.md$/i, "").toLowerCase();
      if (!linkSet.has(target.toLowerCase()) && !linkSet.has(normalized)) {
        issues.push({
          code: "BROKEN_WIKILINK",
          severity: "warn",
          path: doc.path,
          message: `${doc.path}: broken wikilink '[[${target}]]'.`,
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
