import type { DocFrontmatter, FactTriggers } from "./types.js";

export interface ParsedMarkdown {
  frontmatter: Record<string, unknown>;
  body: string;
  hasFrontmatter: boolean;
}

function unquoteScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string;
    } catch {
      return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function parseInlineArray(raw: string): string[] {
  const trimmed = raw.trim();
  if (trimmed === "[]") {
    return [];
  }
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
    return [];
  }
  // Try JSON parse first for standard double-quoted arrays
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item)).filter((s) => s.length > 0);
    }
  } catch {
    // Fall back to simple quote-aware comma splitting
  }

  const inner = trimmed.slice(1, -1);
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let escaped = false;

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === "\\" && quote === '"') {
      current += ch;
      escaped = true;
      continue;
    }
    if (quote) {
      current += ch;
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ",") {
      const value = unquoteScalar(current);
      if (value.length > 0) {
        items.push(value);
      }
      current = "";
      continue;
    }
    current += ch;
  }

  const tail = unquoteScalar(current);
  if (tail.length > 0) {
    items.push(tail);
  }
  return items;
}

function parseYamlSubset(yamlText: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const lines = yamlText.split("\n");

  let currentTopKey: string | null = null;
  let currentNestedKey: string | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith("#")) {
      continue;
    }

    const indent = line.length - line.trimStart().length;

    // Top-level key
    if (indent === 0) {
      currentNestedKey = null;
      const colonIdx = line.indexOf(":");
      if (colonIdx <= 0) {
        continue;
      }
      const key = line.slice(0, colonIdx).trim();
      const rest = line.slice(colonIdx + 1).trim();
      currentTopKey = key;

      if (rest.length === 0) {
        // Could be a block list or nested mapping; defer deciding until next line
        result[key] = undefined;
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        result[key] = parseInlineArray(rest);
      } else {
        result[key] = unquoteScalar(rest);
      }
      continue;
    }

    // Indented content under currentTopKey
    if (!currentTopKey) {
      continue;
    }

    // Block list item at indent > 0
    if (trimmed.startsWith("- ")) {
      const itemVal = unquoteScalar(trimmed.slice(2));
      if (currentNestedKey) {
        const parent =
          typeof result[currentTopKey] === "object" &&
          result[currentTopKey] !== null &&
          !Array.isArray(result[currentTopKey])
            ? (result[currentTopKey] as Record<string, unknown>)
            : {};
        const arr = Array.isArray(parent[currentNestedKey])
          ? (parent[currentNestedKey] as string[])
          : [];
        if (itemVal.length > 0) {
          arr.push(itemVal);
        }
        parent[currentNestedKey] = arr;
        result[currentTopKey] = parent;
      } else {
        const arr = Array.isArray(result[currentTopKey])
          ? (result[currentTopKey] as string[])
          : [];
        if (itemVal.length > 0) {
          arr.push(itemVal);
        }
        result[currentTopKey] = arr;
      }
      continue;
    }

    // Nested mapping key (e.g. triggers.files / triggers.errorPatterns)
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx > 0) {
      const nestedKey = trimmed.slice(0, colonIdx).trim();
      const rest = trimmed.slice(colonIdx + 1).trim();
      const parent =
        typeof result[currentTopKey] === "object" &&
        result[currentTopKey] !== null &&
        !Array.isArray(result[currentTopKey])
          ? (result[currentTopKey] as Record<string, unknown>)
          : {};
      currentNestedKey = nestedKey;

      if (rest.length === 0) {
        parent[nestedKey] = [];
      } else if (rest.startsWith("[") && rest.endsWith("]")) {
        parent[nestedKey] = parseInlineArray(rest);
      } else {
        parent[nestedKey] = unquoteScalar(rest);
      }
      result[currentTopKey] = parent;
    }
  }

  // Clean up any keys that stayed undefined (empty block)
  for (const key of Object.keys(result)) {
    if (result[key] === undefined) {
      delete result[key];
    }
  }

  return result;
}

export function extractFrontmatterRaw(raw: string): { yaml: string; body: string } | null {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return null;
  }
  const rest = normalized.slice(4);
  const lines = rest.split("\n");
  let closingIdx = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (trimmed === "---" || trimmed === "...") {
      closingIdx = i;
      break;
    }
  }
  if (closingIdx === -1) {
    return null;
  }
  const yaml = lines.slice(0, closingIdx).join("\n");
  const body = lines.slice(closingIdx + 1).join("\n").replace(/^\n+/, "");
  return { yaml, body };
}

export function parseMarkdown(raw: string): ParsedMarkdown {
  const extracted = extractFrontmatterRaw(raw);
  if (!extracted) {
    return {
      frontmatter: {},
      body: raw.replace(/\r\n/g, "\n"),
      hasFrontmatter: false,
    };
  }
  return {
    frontmatter: parseYamlSubset(extracted.yaml),
    body: extracted.body,
    hasFrontmatter: true,
  };
}

export function parseFrontmatterHeaderOnly(raw: string): Record<string, unknown> {
  const extracted = extractFrontmatterRaw(raw);
  if (!extracted) {
    return {};
  }
  return parseYamlSubset(extracted.yaml);
}

const NEEDS_QUOTE_RE =
  /^[\s'"[\]{},&*!|>%@`?-]|[:#\n\r\t]|[\s]$|^(true|false|null|yes|no|on|off|~)$/i;

function formatYamlScalar(value: string): string {
  if (value.length === 0 || NEEDS_QUOTE_RE.test(value)) {
    return JSON.stringify(value);
  }
  return value;
}

function formatInlineStringArray(values: string[]): string {
  return `[${values.map((v) => JSON.stringify(v)).join(", ")}]`;
}

function normalizeTriggers(triggers?: FactTriggers): FactTriggers | undefined {
  if (!triggers) {
    return undefined;
  }
  const files = triggers.files?.map((s) => s.trim()).filter(Boolean) ?? [];
  const deps = triggers.deps?.map((s) => s.trim()).filter(Boolean) ?? [];
  const errorPatterns = triggers.errorPatterns?.map((s) => s.trim()).filter(Boolean) ?? [];
  if (files.length === 0 && deps.length === 0 && errorPatterns.length === 0) {
    return undefined;
  }
  const out: FactTriggers = {};
  if (files.length > 0) {
    out.files = files;
  }
  if (deps.length > 0) {
    out.deps = deps;
  }
  if (errorPatterns.length > 0) {
    out.errorPatterns = errorPatterns;
  }
  return out;
}

export function serializeFrontmatter(meta: DocFrontmatter): string {
  const lines: string[] = ["---"];
  lines.push(`id: ${formatYamlScalar(meta.id)}`);
  lines.push(`kind: ${formatYamlScalar(meta.kind)}`);
  lines.push(`title: ${formatYamlScalar(meta.title)}`);
  lines.push(`summary: ${formatYamlScalar(meta.summary)}`);

  if (meta.tags && meta.tags.length > 0) {
    const cleanTags = Array.from(new Set(meta.tags.map((t) => t.trim()).filter(Boolean)));
    if (cleanTags.length > 0) {
      lines.push(`tags: ${formatInlineStringArray(cleanTags)}`);
    }
  }

  const triggers = normalizeTriggers(meta.triggers);
  if (triggers) {
    lines.push("triggers:");
    if (triggers.files && triggers.files.length > 0) {
      lines.push(`  files: ${formatInlineStringArray(triggers.files)}`);
    }
    if (triggers.deps && triggers.deps.length > 0) {
      lines.push(`  deps: ${formatInlineStringArray(triggers.deps)}`);
    }
    if (triggers.errorPatterns && triggers.errorPatterns.length > 0) {
      lines.push(`  errorPatterns: ${formatInlineStringArray(triggers.errorPatterns)}`);
    }
  }

  if (meta.invalidate_when && meta.invalidate_when.trim().length > 0) {
    lines.push(`invalidate_when: ${formatYamlScalar(meta.invalidate_when.trim())}`);
  }
  if (meta.verified_at && meta.verified_at.trim().length > 0) {
    lines.push(`verified_at: ${formatYamlScalar(meta.verified_at.trim())}`);
  }
  if (meta.updated_at && meta.updated_at.trim().length > 0) {
    lines.push(`updated_at: ${formatYamlScalar(meta.updated_at.trim())}`);
  }

  if (meta.extra) {
    for (const key of Object.keys(meta.extra).sort()) {
      const value = meta.extra[key];
      if (typeof value === "string" && value.trim().length > 0) {
        lines.push(`${key}: ${formatYamlScalar(value)}`);
      } else if (Array.isArray(value) && value.length > 0) {
        lines.push(`${key}: ${formatInlineStringArray(value)}`);
      }
    }
  }

  lines.push("---");
  return lines.join("\n");
}

export function renderMarkdown(meta: DocFrontmatter, body: string): string {
  const fm = serializeFrontmatter(meta);
  const cleanBody = body.replace(/\r\n/g, "\n").replace(/^\n+/, "").replace(/\n+$/, "");
  if (cleanBody.length === 0) {
    return `${fm}\n`;
  }
  return `${fm}\n\n${cleanBody}\n`;
}
