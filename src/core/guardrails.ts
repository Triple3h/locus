import type { GuardrailWarning, WikiConfig, WikiDoc } from "./types.js";

const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "that",
  "this",
  "into",
  "config",
  "guide",
  "note",
  "notes",
  "配置",
  "说明",
  "问题",
  "记录",
]);

export function tokenizeTitleForSimilarity(text: string): Set<string> {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();

  // ASCII words
  const asciiMatches = lower.match(/[a-z0-9]{2,}/g) ?? [];
  for (const word of asciiMatches) {
    if (!STOP_WORDS.has(word)) {
      tokens.add(word);
    }
  }

  // CJK bigrams (and single char fallback for 1-char segments)
  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i += 1) {
        const bg = run.slice(i, i + 2);
        if (!STOP_WORDS.has(bg)) {
          tokens.add(bg);
        }
      }
    }
  }

  return tokens;
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function findSimilarDocs(target: WikiDoc, candidates: WikiDoc[]): WikiDoc[] {
  const targetTokens = tokenizeTitleForSimilarity(target.title);
  const targetTags = new Set(target.tags.map((t) => t.toLowerCase()));
  const similar: WikiDoc[] = [];

  for (const other of candidates) {
    if (other.path === target.path || other.kind !== target.kind) {
      continue;
    }
    const normalizedSame =
      other.title.trim().toLowerCase() === target.title.trim().toLowerCase();
    if (normalizedSame) {
      similar.push(other);
      continue;
    }

    const otherTokens = tokenizeTitleForSimilarity(other.title);
    const titleSim = jaccardSimilarity(targetTokens, otherTokens);
    if (titleSim >= 0.6) {
      similar.push(other);
      continue;
    }

    if (titleSim >= 0.35 && targetTags.size >= 2 && other.tags.length >= 2) {
      const otherTags = new Set(other.tags.map((t) => t.toLowerCase()));
      const tagSim = jaccardSimilarity(targetTags, otherTags);
      if (tagSim >= 0.6) {
        similar.push(other);
      }
    }
  }

  return similar;
}

function countBodyLines(body: string): number {
  const trimmed = body.trim();
  if (!trimmed) {
    return 0;
  }
  return trimmed.replace(/\r\n/g, "\n").split("\n").length;
}

export function evaluateUpsertGuardrails(
  doc: WikiDoc,
  allDocs: WikiDoc[],
  config: WikiConfig,
  action: "created" | "updated",
  previousDoc?: WikiDoc | null,
): GuardrailWarning[] {
  const warnings: GuardrailWarning[] = [];

  const factCount = allDocs.filter((d) => d.kind === "fact").length;
  const wikiCount = allDocs.filter((d) => d.kind === "wiki").length;

  if (doc.kind === "fact" && factCount > config.maxFacts) {
    warnings.push({
      code: "MAX_FACTS_EXCEEDED",
      message: `facts/ count (${factCount}) exceeds soft limit (${config.maxFacts}). Consider merging overlapping environment facts or running 'wiki-mem lint'.`,
    });
  }

  if (doc.kind === "wiki" && wikiCount > config.maxWiki) {
    warnings.push({
      code: "MAX_WIKI_EXCEEDED",
      message: `wiki/ count (${wikiCount}) exceeds soft limit (${config.maxWiki}). Prefer merging into existing pages or pruning stale entries via 'wiki-mem lint'.`,
    });
  }

  if (doc.lineCount > config.maxLinesPerDoc) {
    warnings.push({
      code: "DOC_TOO_LONG",
      message: `${doc.path} has ${doc.lineCount} lines (recommended <= ${config.maxLinesPerDoc}). Keep pages concise to prevent context bloat.`,
    });
  }

  if (!doc.summary.trim()) {
    warnings.push({
      code: "MISSING_SUMMARY",
      message: `${doc.path} is missing a concise 'summary' in frontmatter.`,
    });
  }

  if (doc.kind === "wiki" && !doc.invalidateWhen?.trim()) {
    warnings.push({
      code: "MISSING_INVALIDATE_WHEN",
      message: `${doc.path} is missing 'invalidate_when'. Specify when this experience becomes obsolete so future lint runs can prune it.`,
    });
  }

  if (action === "created") {
    const similar = findSimilarDocs(doc, allDocs);
    if (similar.length > 0) {
      warnings.push({
        code: "POSSIBLE_DUPLICATE",
        message: `${doc.path} closely overlaps with existing page(s): ${similar.map((s) => s.path).join(", ")}. Consider merging instead of creating a separate fragment.`,
        relatedPaths: similar.map((s) => s.path),
      });
    }
  }

  if (action === "updated" && previousDoc) {
    const prevBodyLines = countBodyLines(previousDoc.body);
    const nextBodyLines = countBodyLines(doc.body);
    if (prevBodyLines >= 10 && nextBodyLines < prevBodyLines * 0.6) {
      warnings.push({
        code: "SIGNIFICANT_CONTENT_REMOVAL",
        message: `${doc.path} shrank from ${prevBodyLines} to ${nextBodyLines} body lines. Confirm no valid sections were accidentally overwritten; merge from mem_get instead of replacing.`,
      });
    }
  }

  return warnings;
}
