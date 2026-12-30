import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, updateConfig } from "../core/config.js";
import type { WikiEngine } from "../core/engine.js";
import { appendLog } from "../core/indexer.js";
import { assertReadablePath, listRawFiles, TrashConflictError } from "../core/store.js";
import type {
  DocKind,
  FactTriggers,
  QueryKind,
  RecallMode,
  UpsertMetaInput,
  WikiDoc,
} from "../core/types.js";
import {
  EMBEDDED_QODER_ICON_DARK_PNG_BASE64,
  EMBEDDED_QODER_ICON_LIGHT_PNG_BASE64,
} from "../installer/assets.generated.js";
import { VAULT_UI_HTML } from "./ui-bundle.generated.js";

export const VAULT_UI_URI = "ui://wiki-mem/vault.html";
export const VAULT_UI_MIME_TYPE = "text/html;profile=mcp-app";

export interface McpToolResultWithStructured {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

const VAULT_ICON_LIGHT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40" fill="none">
  <rect x="11" y="7" width="21" height="23" rx="4" stroke="#444746" stroke-width="2.2" fill="none"/>
  <rect x="7" y="11" width="21" height="23" rx="4" fill="#FFFFFF" stroke="#1F1F1F" stroke-width="2.2"/>
  <path d="M12 18h10M12 23h11M12 28h7" stroke="#1F1F1F" stroke-width="2" stroke-linecap="round"/>
  <circle cx="28" cy="12" r="4.5" fill="#188038" stroke="#FFFFFF" stroke-width="1.8"/>
</svg>`;

const VAULT_ICON_DARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40" width="40" height="40" fill="none">
  <rect x="11" y="7" width="21" height="23" rx="4" stroke="#9AA0A6" stroke-width="2.2" fill="none"/>
  <rect x="7" y="11" width="21" height="23" rx="4" fill="#1E1F20" stroke="#E3E3E3" stroke-width="2.2"/>
  <path d="M12 18h10M12 23h11M12 28h7" stroke="#E3E3E3" stroke-width="2" stroke-linecap="round"/>
  <circle cx="28" cy="12" r="4.5" fill="#81C995" stroke="#1E1F20" stroke-width="1.8"/>
</svg>`;

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;
}

export const VAULT_TOOL_ICONS = [
  { src: svgDataUrl(VAULT_ICON_LIGHT_SVG), mimeType: "image/svg+xml", sizes: ["40x40"], theme: "light" },
  { src: svgDataUrl(VAULT_ICON_DARK_SVG), mimeType: "image/svg+xml", sizes: ["40x40"], theme: "dark" },
] as const;

export const QODER_VAULT_TOOL_ICONS = [
  {
    src: `data:image/png;base64,${EMBEDDED_QODER_ICON_LIGHT_PNG_BASE64}`,
    mimeType: "image/png",
    sizes: ["40x40"],
    theme: "light",
  },
  {
    src: `data:image/png;base64,${EMBEDDED_QODER_ICON_DARK_PNG_BASE64}`,
    mimeType: "image/png",
    sizes: ["40x40"],
    theme: "dark",
  },
] as const;

export const MCP_UI_RESOURCES = [
  {
    uri: VAULT_UI_URI,
    name: "WikiMem Vault",
    description:
      "Local-first Markdown Memory Vault browser, editor, Lint console, and audit log viewer.",
    mimeType: VAULT_UI_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
] as const;

export function getUiResourceReadMeta(source: string): Record<string, unknown> {
  if (source === "qoder") {
    return {
      ui: {
        prefersBorder: false,
      },
      "qoder/ui": {
        availableDisplayModes: ["fullscreen"],
        preferredDisplayMode: "fullscreen",
      },
    };
  }
  if (source === "codex") {
    return {
      ui: {
        prefersBorder: false,
      },
      "openai/ui": {
        availableDisplayModes: ["inline", "fullscreen"],
        preferredDisplayMode: "fullscreen",
      },
    };
  }
  return {
    ui: {
      prefersBorder: false,
    },
  };
}

export function getUiToolsForSource(source: string): ReadonlyArray<Record<string, unknown>> {
  const [vaultTool, ...appOnlyTools] = MCP_UI_TOOLS;
  if (source === "qoder") {
    return [
      {
        ...vaultTool,
        icons: QODER_VAULT_TOOL_ICONS,
        _meta: {
          ui: {
            resourceUri: VAULT_UI_URI,
            visibility: ["app"],
          },
          "qoder/ui": {
            entrypoints: [{ type: "global" }],
          },
        },
      },
      ...appOnlyTools,
    ];
  }
  if (source === "antigravity") {
    return [
      {
        ...vaultTool,
        icons: VAULT_TOOL_ICONS,
      },
      ...appOnlyTools,
    ];
  }
  if (source === "codex") {
    return [
      {
        ...vaultTool,
        icons: VAULT_TOOL_ICONS,
        _meta: {
          ui: {
            resourceUri: VAULT_UI_URI,
          },
          "ui/resourceUri": VAULT_UI_URI,
          "openai/outputTemplate": VAULT_UI_URI,
          "openai/ui": {
            entrypoints: [{ type: "global" }],
          },
        },
      },
      ...appOnlyTools.map((tool) => ({
        ...tool,
        _meta: {
          ...tool._meta,
          "openai/visibility": "private",
        },
      })),
    ];
  }
  return [
    {
      ...vaultTool,
      icons: VAULT_TOOL_ICONS,
      _meta: {
        ui: {
          resourceUri: VAULT_UI_URI,
        },
      },
    },
    ...appOnlyTools,
  ];
}

export const MCP_UI_TOOLS = [
  {
    name: "mem_vault",
    title: "WikiMem",
    description:
      "Open the interactive WikiMem Vault UI to browse, search, edit, and lint Fact Cards and Wiki Pages.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Optional relative Vault path to open immediately (e.g. 'facts/maven.md').",
        },
        kind: {
          type: "string",
          enum: ["all", "fact", "wiki"],
          description: "Optional initial list filter.",
        },
        query: {
          type: "string",
          description: "Optional initial search query.",
        },
        tab: {
          type: "string",
          enum: ["browse", "lint", "log", "trash"],
          description: "Optional initial tab.",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        resourceUri: VAULT_UI_URI,
      },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "global", title: "WikiMem" },
          { type: "aux_pane", title: "WikiMem", hideFloatingComposer: true },
        ],
      },
    },
  },
  {
    name: "ui_vault_snapshot",
    title: "Refresh WikiMem Vault Snapshot",
    description: "App-only tool: fetch full Vault metadata, capacity, Lint report, and recent audit log.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_doc_get",
    title: "Get Vault Document",
    description: "App-only tool: load full content and metadata of a single Vault document or raw file.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_doc_save",
    title: "Save Vault Document",
    description: "App-only tool: create or update a Fact Card or Wiki Page from the Vault UI.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        title: { type: "string" },
        summary: { type: "string" },
        content: { type: "string" },
        expected_revision: { type: "string" },
        meta: {
          type: "object",
          properties: {
            id: { type: "string" },
            tags: { type: "array", items: { type: "string" } },
            triggers: {
              type: "object",
              properties: {
                files: { type: "array", items: { type: "string" } },
                deps: { type: "array", items: { type: "string" } },
                errorPatterns: { type: "array", items: { type: "string" } },
              },
              additionalProperties: false,
            },
            invalidate_when: { type: "string" },
            verified_at: { type: "string" },
            updated_at: { type: "string" },
          },
          additionalProperties: false,
        },
      },
      required: ["path", "title", "summary", "content"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_doc_delete",
    title: "Soft-Delete Vault Document",
    description: "App-only tool: soft-delete a Fact Card or Wiki Page into .trash/ with audit reason.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string" },
        reason: { type: "string" },
      },
      required: ["path", "reason"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_vault_search",
    title: "Search Vault (FTS5)",
    description: "App-only tool: full-text FTS5 search over the Vault.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        kind: { type: "string", enum: ["all", "fact", "wiki"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_vault_lint",
    title: "Run Vault Lint",
    description: "App-only tool: run Lint diagnostics and optionally rebuild index.md + FTS5.",
    inputSchema: {
      type: "object",
      properties: {
        fixIndex: { type: "boolean" },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_config_update",
    title: "Update Vault Config",
    description: "App-only tool: update recallMode ('balanced' or 'strict') in config.json.",
    inputSchema: {
      type: "object",
      properties: {
        recallMode: { type: "string", enum: ["balanced", "strict"] },
      },
      required: ["recallMode"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_trash_get",
    title: "Get Trash Item",
    description: "App-only tool: load full preview content and metadata of a soft-deleted item in .trash/.",
    inputSchema: {
      type: "object",
      properties: {
        trashPath: { type: "string" },
      },
      required: ["trashPath"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_trash_restore",
    title: "Restore Trash Item",
    description: "App-only tool: restore a soft-deleted item from .trash/ back into facts/ or wiki/ and sync index/FTS5/log.",
    inputSchema: {
      type: "object",
      properties: {
        trashPath: { type: "string" },
        targetPath: { type: "string" },
        overwrite: { type: "boolean" },
        renameOnConflict: { type: "boolean" },
      },
      required: ["trashPath"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_trash_delete",
    title: "Purge Trash Item",
    description: "App-only tool: permanently delete a single item from .trash/.",
    inputSchema: {
      type: "object",
      properties: {
        trashPath: { type: "string" },
      },
      required: ["trashPath"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
  {
    name: "ui_trash_empty",
    title: "Empty or Prune Trash",
    description: "App-only tool: permanently remove all or expired items from .trash/.",
    inputSchema: {
      type: "object",
      properties: {
        expiredOnly: { type: "boolean" },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
    _meta: {
      ui: {
        visibility: ["app"],
      },
    },
  },
] as const;

const UI_TOOL_NAMES = new Set<string>(MCP_UI_TOOLS.map((t) => t.name));

export function isUiToolName(name: string): boolean {
  return UI_TOOL_NAMES.has(name);
}

export function loadVaultUiHtml(): string {
  const overridePath = process.env.WIKI_MEM_APP_HTML?.trim();
  if (overridePath && fs.existsSync(overridePath)) {
    return fs.readFileSync(overridePath, "utf8");
  }
  return VAULT_UI_HTML;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function parseQueryKind(value: unknown): QueryKind {
  if (value === "fact" || value === "wiki") {
    return value;
  }
  return "all";
}

function summarizeDoc(doc: WikiDoc) {
  return {
    path: doc.path,
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    summary: doc.summary,
    tags: doc.tags,
    triggers: doc.triggers ?? null,
    invalidateWhen: doc.invalidateWhen ?? null,
    verifiedAt: doc.verifiedAt ?? null,
    updatedAt: doc.updatedAt ?? null,
    revision: doc.revision,
    lineCount: doc.lineCount,
    mtimeMs: doc.mtimeMs,
  };
}

interface ParsedLogEntry {
  raw: string;
  timestamp?: string;
  action?: string;
  source?: string;
  target?: string;
  detail?: string;
}

function readRecentLogEntries(rootDir: string, limit = 60): ParsedLogEntry[] {
  const logPath = path.join(rootDir, "log.md");
  if (!fs.existsSync(logPath)) {
    return [];
  }
  const lines = fs
    .readFileSync(logPath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("["));

  return lines
    .slice(-limit)
    .reverse()
    .map((raw) => {
      // Format: [2026-12-29 14:59] upsert | facts/maven.md | source=antigravity | action=created
      const m = raw.match(/^\[([^\]]+)\]\s+(\S+)\s+\|\s+([^|]+?)\s+\|\s+source=([^|\s]+)(?:\s+\|\s+(.*))?$/);
      if (!m) {
        return { raw };
      }
      return {
        raw,
        timestamp: m[1],
        action: m[2],
        target: m[3]?.trim(),
        source: m[4]?.trim(),
        detail: m[5]?.trim(),
      };
    });
}

function readTrashReasonMap(rootDir: string): Map<string, string> {
  const map = new Map<string, string>();
  const logPath = path.join(rootDir, "log.md");
  if (!fs.existsSync(logPath)) {
    return map;
  }
  const lines = fs.readFileSync(logPath, "utf8").split("\n");
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed.startsWith("[") || !trimmed.includes(" delete | ")) {
      continue;
    }
    const trashMatch = trimmed.match(/trash=(\.trash\/[^\s;|]+)/);
    const reasonMatch = trimmed.match(/reason=([^;|]+)/);
    if (trashMatch?.[1] && reasonMatch?.[1]) {
      map.set(trashMatch[1].trim(), reasonMatch[1].trim());
    }
  }
  return map;
}

export function buildVaultSnapshot(
  engine: WikiEngine,
  initialState?: {
    path?: string;
    kind?: QueryKind;
    query?: string;
    tab?: "browse" | "lint" | "log" | "trash";
  },
): Record<string, unknown> {
  const rootDir = engine.rootDir;
  const initialized = fs.existsSync(rootDir);
  const config = loadConfig(rootDir);
  const docs = initialized ? engine.list("all") : [];
  const rawFiles = initialized ? listRawFiles(rootDir) : [];
  const reasonMap = initialized ? readTrashReasonMap(rootDir) : new Map<string, string>();
  const trashItems = initialized
    ? engine.listTrash().map((item) => ({
        ...item,
        reason: reasonMap.get(item.trashPath),
      }))
    : [];
  const lint = initialized
    ? engine.lint()
    : {
        rootDir,
        checkedAt: new Date().toISOString(),
        counts: { facts: 0, wiki: 0, raw: 0 },
        limits: {
          maxFacts: config.maxFacts,
          maxWiki: config.maxWiki,
          maxLinesPerDoc: config.maxLinesPerDoc,
          staleDays: config.staleDays,
        },
        issues: [],
        ok: true,
      };
  const ftsReady = fs.existsSync(engine.fts.getDbPath());
  const recentLog = initialized ? readRecentLogEntries(rootDir, 60) : [];

  return {
    vault: rootDir,
    initialized,
    ftsReady,
    config,
    counts: lint.counts,
    limits: lint.limits,
    docs: docs.map(summarizeDoc),
    rawFiles,
    trashItems,
    lint,
    recentLog,
    initialState: initialState ?? {},
  };
}

function okStructured(
  textSummary: string,
  structuredContent: Record<string, unknown>,
): McpToolResultWithStructured {
  return {
    content: [{ type: "text", text: textSummary }],
    structuredContent,
  };
}

function errorResult(message: string): McpToolResultWithStructured {
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
  };
}

function parseUiUpsertMeta(raw: unknown, defaultSource: string): UpsertMetaInput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { source: defaultSource };
  }
  const obj = raw as Record<string, unknown>;
  let triggers: FactTriggers | undefined;
  if (obj.triggers && typeof obj.triggers === "object" && !Array.isArray(obj.triggers)) {
    const t = obj.triggers as Record<string, unknown>;
    const files = asStringArray(t.files);
    const deps = asStringArray(t.deps);
    const errorPatterns = asStringArray(t.errorPatterns);
    if (
      (files && files.length > 0) ||
      (deps && deps.length > 0) ||
      (errorPatterns && errorPatterns.length > 0)
    ) {
      triggers = {};
      if (files && files.length > 0) triggers.files = files;
      if (deps && deps.length > 0) triggers.deps = deps;
      if (errorPatterns && errorPatterns.length > 0) triggers.errorPatterns = errorPatterns;
    }
  }

  return {
    id: asString(obj.id),
    tags: asStringArray(obj.tags),
    triggers,
    invalidate_when: asString(obj.invalidate_when),
    verified_at: asString(obj.verified_at),
    updated_at: asString(obj.updated_at),
    source: defaultSource,
  };
}

export function callUiTool(
  engine: WikiEngine,
  defaultSource: string,
  name: string,
  args: Record<string, unknown>,
): McpToolResultWithStructured {
  try {
    switch (name) {
      case "mem_vault": {
        const tabRaw = asString(args.tab);
        const tab: "browse" | "lint" | "log" | "trash" | undefined =
          tabRaw === "browse" || tabRaw === "lint" || tabRaw === "log" || tabRaw === "trash"
            ? tabRaw
            : undefined;
        const snapshot = buildVaultSnapshot(engine, {
          path: asString(args.path),
          kind: args.kind !== undefined ? parseQueryKind(args.kind) : undefined,
          query: asString(args.query),
          tab,
        });
        const counts = snapshot.counts as { facts: number; wiki: number; raw: number };
        const summary = `Opened WikiMem Vault (${engine.rootDir}): ${counts.facts} Fact Cards, ${counts.wiki} Wiki Pages, ${counts.raw} Raw Sources.`;
        return okStructured(summary, snapshot);
      }

      case "ui_vault_snapshot": {
        const snapshot = buildVaultSnapshot(engine);
        return okStructured(JSON.stringify({ ok: true }), snapshot);
      }

      case "ui_doc_get": {
        const relPath = asString(args.path);
        if (!relPath) {
          return errorResult("Missing required argument 'path'.");
        }
        const normalized = assertReadablePath(relPath);
        const absPath = path.resolve(engine.rootDir, normalized);
        const fileUri = pathToFileURL(absPath).href;

        if (normalized.startsWith("facts/") || normalized.startsWith("wiki/")) {
          const doc = engine.get(normalized);
          if (!doc) {
            return errorResult(`Document not found: ${normalized}`);
          }
          const payload = {
            type: "doc",
            fileUri,
            absPath,
            ...summarizeDoc(doc),
            body: doc.body,
            raw: doc.raw,
          };
          return okStructured(doc.raw, payload);
        }

        const file = engine.readFile(normalized);
        if (!file) {
          return errorResult(`File not found: ${normalized}`);
        }
        const payload = {
          type: "raw",
          path: file.path,
          fileUri,
          absPath,
          kind: "raw" as const,
          title: path.basename(file.path),
          body: file.content,
          raw: file.content,
          lineCount: file.content.length === 0 ? 0 : file.content.split("\n").length,
        };
        return okStructured(file.content, payload);
      }

      case "ui_doc_save": {
        const relPath = asString(args.path);
        const title = asString(args.title);
        const summary = asString(args.summary);
        const content = asString(args.content);
        if (!relPath || !title || summary === undefined || content === undefined) {
          return errorResult(
            "Required arguments for ui_doc_save: 'path', 'title', 'summary', 'content'.",
          );
        }
        if (!fs.existsSync(engine.rootDir)) {
          engine.init({ source: `${defaultSource}-ui` });
        }
        const expectedRevision = asString(args.expected_revision);
        const meta = parseUiUpsertMeta(args.meta, `${defaultSource}-ui`);
        const result = engine.upsert({
          path: relPath,
          title,
          summary,
          content,
          expectedRevision,
          meta,
        });
        const absPath = path.resolve(engine.rootDir, result.doc.path);
        const payload = {
          action: result.action,
          doc: {
            ...summarizeDoc(result.doc),
            body: result.doc.body,
            raw: result.doc.raw,
            absPath,
            fileUri: pathToFileURL(absPath).href,
          },
          warnings: result.warnings,
          snapshot: buildVaultSnapshot(engine),
        };
        return okStructured(
          `${result.action === "created" ? "Created" : "Updated"} ${result.doc.path}`,
          payload,
        );
      }

      case "ui_doc_delete": {
        const relPath = asString(args.path);
        const reason = asString(args.reason);
        if (!relPath || !reason || !reason.trim()) {
          return errorResult("Required arguments for ui_doc_delete: 'path' and 'reason'.");
        }
        const deleted = engine.delete(relPath, reason, `${defaultSource}-ui`);
        const payload = {
          deleted,
          snapshot: buildVaultSnapshot(engine),
        };
        return okStructured(`Soft-deleted ${deleted.path} -> ${deleted.trashPath}`, payload);
      }

      case "ui_vault_search": {
        const query = asString(args.query);
        if (!query || !query.trim()) {
          return okStructured("Empty query", { query: "", results: [] });
        }
        const kind = parseQueryKind(args.kind);
        const limit = typeof args.limit === "number" ? args.limit : 25;
        const results = engine.search(query, kind, limit);
        return okStructured(`Found ${results.length} matches`, {
          query,
          kind,
          results,
        });
      }

      case "ui_vault_lint": {
        const fixIndex = args.fixIndex === true;
        const report = engine.lint({ fixIndex });
        if (fixIndex) {
          engine.rebuildIndex(`${defaultSource}-ui`);
        }
        const payload = {
          lint: report,
          snapshot: buildVaultSnapshot(engine),
        };
        return okStructured(
          `Lint complete: ${report.issues.length} issue(s)`,
          payload,
        );
      }

      case "ui_config_update": {
        const modeRaw = asString(args.recallMode);
        if (modeRaw !== "balanced" && modeRaw !== "strict") {
          return errorResult("recallMode must be 'balanced' or 'strict'.");
        }
        if (!fs.existsSync(engine.rootDir)) {
          engine.init({ source: `${defaultSource}-ui` });
        }
        const config = updateConfig(engine.rootDir, { recallMode: modeRaw as RecallMode });
        appendLog(
          engine.rootDir,
          "config",
          "config.json",
          `${defaultSource}-ui`,
          `recallMode=${config.recallMode}`,
        );
        return okStructured(`Updated recallMode to ${config.recallMode}`, {
          config,
          snapshot: buildVaultSnapshot(engine),
        });
      }

      case "ui_trash_get": {
        const trashPath = asString(args.trashPath);
        if (!trashPath) {
          return errorResult("Missing required argument 'trashPath'.");
        }
        const item = engine.getTrash(trashPath);
        if (!item) {
          return errorResult(`Trash item not found: ${trashPath}`);
        }
        const reasonMap = readTrashReasonMap(engine.rootDir);
        const payload = {
          ...item,
          reason: reasonMap.get(item.trashPath),
        };
        return okStructured(item.raw, payload);
      }

      case "ui_trash_restore": {
        const trashPath = asString(args.trashPath);
        if (!trashPath) {
          return errorResult("Missing required argument 'trashPath'.");
        }
        try {
          const restored = engine.restoreTrash(trashPath, {
            targetPath: asString(args.targetPath),
            overwrite: args.overwrite === true,
            renameOnConflict: args.renameOnConflict === true,
            source: `${defaultSource}-ui`,
          });
          const payload = {
            restored: {
              trashPath: restored.trashPath,
              restoredPath: restored.restoredPath,
              overwritten: restored.overwritten,
              doc: summarizeDoc(restored.doc),
            },
            snapshot: buildVaultSnapshot(engine),
          };
          return okStructured(
            `Restored ${restored.trashPath} -> ${restored.restoredPath}`,
            payload,
          );
        } catch (err) {
          if (err instanceof TrashConflictError) {
            return okStructured(`Restore conflict: ${err.targetPath} already exists`, {
              conflict: true,
              targetPath: err.targetPath,
              snapshot: buildVaultSnapshot(engine),
            });
          }
          throw err;
        }
      }

      case "ui_trash_delete": {
        const trashPath = asString(args.trashPath);
        if (!trashPath) {
          return errorResult("Missing required argument 'trashPath'.");
        }
        const purged = engine.purgeTrash(trashPath, `${defaultSource}-ui`);
        const payload = {
          purged,
          snapshot: buildVaultSnapshot(engine),
        };
        return okStructured(`Permanently deleted ${purged.trashPath}`, payload);
      }

      case "ui_trash_empty": {
        const expiredOnly = args.expiredOnly === true;
        const result = engine.emptyTrash({
          expiredOnly,
          source: `${defaultSource}-ui`,
        });
        const payload = {
          expiredOnly,
          removed: result.removed,
          paths: result.paths,
          snapshot: buildVaultSnapshot(engine),
        };
        return okStructured(
          `Removed ${result.removed} ${expiredOnly ? "expired " : ""}trash item(s)`,
          payload,
        );
      }

      default: {
        return errorResult(`Unknown UI tool: ${name}`);
      }
    }
  } catch (err) {
    return errorResult((err as Error).message);
  }
}

export function describeKindLabel(kind: DocKind): string {
  return kind === "fact" ? "Fact Card" : "Wiki Page";
}
