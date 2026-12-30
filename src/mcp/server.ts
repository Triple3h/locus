import readline from "node:readline";
import { loadConfig } from "../core/config.js";
import { WikiEngine } from "../core/engine.js";
import { isWikiStale } from "../core/lint.js";
import type { FactTriggers, QueryKind, UpsertMetaInput } from "../core/types.js";
import {
  callUiTool,
  getUiResourceReadMeta,
  getUiToolsForSource,
  isUiToolName,
  loadVaultUiHtml,
  MCP_UI_RESOURCES,
  VAULT_UI_MIME_TYPE,
  VAULT_UI_URI,
} from "./ui-app.js";

const SERVER_NAME = "locus";
const SERVER_VERSION = "0.2.1";
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

const SERVER_INSTRUCTIONS =
  "Locus (locus) is a local-first Markdown Memory Vault (~/.locus/) of Fact Cards (facts/) and Wiki Pages (wiki/). " +
  "Follow progressive disclosure: call mem_index or mem_search before mem_get, and skip memory lookups during routine single-repo coding. " +
  "Proactive discovery: before reporting a verified reusable step (even a simple check), a confirmed stable setting, or a meaningful correction or link in pages already read, end with one brief offer to save the useful change in Locus. " +
  "Skip routine progress, guesses, secrets and handoffs. Do not query just to suggest. If ignored or declined, stop. " +
  "Write only when requested or approved. Check the index or search first, read existing pages with mem_get, merge the complete body preserving scope and links, and pass expected_revision to mem_upsert. " +
  "Only refresh verified_at after re-verification. Verify destinations before moving references. Use mem_delete only for explicitly approved removals.";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

interface McpToolCallResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

export interface WikiMcpServerOptions {
  enableUi?: boolean;
}

export const MCP_TOOLS = [
  {
    name: "mem_index",
    description:
      "Browse the lightweight Vault Index of Fact Cards (facts/) and Wiki Pages (wiki/) — returns path, id, title, summary, tags, and freshness/invalidation metadata without loading full bodies.",
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["fact", "wiki", "all"],
          description: "Filter entries by kind: 'fact' (Fact Cards), 'wiki' (Wiki Pages), or 'all' (default).",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  {
    name: "mem_get",
    description:
      "Read a single Markdown document from the local Locus Vault (facts/, wiki/, raw/, index.md, or log.md) along with its current revision hash. Path traversal outside the Vault is blocked.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Relative Vault path, e.g. 'facts/maven.md' or 'wiki/grpc-arm64.md'.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  {
    name: "mem_search",
    description:
      "Search the local Locus Vault using SQLite FTS5 with BM25 ranking (supports English, Chinese, and mixed queries). Returns ranked paths, scores, snippets, and freshness/invalidation metadata so you can assess applicability before calling mem_get.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search keywords (English, Chinese, or mixed).",
        },
        kind: {
          type: "string",
          enum: ["fact", "wiki", "all"],
          description: "Optional kind filter (default 'all').",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Maximum results to return (default 10, max 50).",
        },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    },
  },
  {
    name: "mem_upsert",
    description:
      "Create or merge a Fact Card (facts/*.md) or Wiki Page (wiki/*.md). Normalizes frontmatter, syncs index.md, log.md, and FTS5, and returns guardrail warnings. Always check mem_index/mem_search first; before updating an existing page, call mem_get to merge cleanly and pass expected_revision.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description:
            "Target relative path under facts/ or wiki/ ending with .md (e.g. 'facts/maven.md').",
        },
        title: {
          type: "string",
          description: "Clear, concise document title.",
        },
        summary: {
          type: "string",
          description: "One-line summary shown in index.md and search results.",
        },
        content: {
          type: "string",
          description: "Markdown body content (without YAML frontmatter).",
        },
        expected_revision: {
          type: "string",
          description:
            "Optional optimistic-concurrency revision hash from mem_get (or 'absent' when creating a brand-new file). Rejects stale overwrites when provided.",
        },
        meta: {
          type: "object",
          description: "Optional structured metadata.",
          properties: {
            id: { type: "string" },
            tags: {
              type: "array",
              items: { type: "string" },
            },
            triggers: {
              type: "object",
              description:
                "Deterministic hook triggers (supported on both facts/ and wiki/): workspace files, project dependencies, and error regexes.",
              properties: {
                files: {
                  type: "array",
                  items: { type: "string" },
                },
                deps: {
                  type: "array",
                  items: { type: "string" },
                },
                errorPatterns: {
                  type: "array",
                  items: { type: "string" },
                },
              },
              additionalProperties: false,
            },
            invalidate_when: {
              type: "string",
              description: "Condition under which a wiki/ lesson becomes obsolete.",
            },
            verified_at: {
              type: "string",
              description:
                "ISO date YYYY-MM-DD when last verified. Defaults to today on new wiki/ pages; omit on formatting/wording edits to preserve the existing verified_at date.",
            },
            updated_at: {
              type: "string",
              description: "ISO date YYYY-MM-DD when last updated.",
            },
            source: {
              type: "string",
              description: "Caller/harness identifier for audit log.",
            },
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
  },
  {
    name: "mem_delete",
    description:
      "Retire an obsolete Fact Card or Wiki Page by soft-deleting it into .trash/ (recoverable for 30 days) and syncing index.md, log.md, and FTS5.",
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Relative path under facts/ or wiki/ ending with .md.",
        },
        reason: {
          type: "string",
          description: "Short audit reason for deleting this document.",
        },
        source: {
          type: "string",
          description: "Optional caller/harness identifier for audit log.",
        },
      },
      required: ["path", "reason"],
      additionalProperties: false,
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
    },
  },
] as const;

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
  if (value === undefined || value === null || value === "" || value === "all") {
    return "all";
  }
  if (value === "fact" || value === "wiki") {
    return value;
  }
  throw new Error(`Invalid kind '${String(value)}'. Expected 'fact', 'wiki', or 'all'.`);
}

function parseUpsertMeta(raw: unknown, defaultSource: string): UpsertMetaInput {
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
      if (files && files.length > 0) {
        triggers.files = files;
      }
      if (deps && deps.length > 0) {
        triggers.deps = deps;
      }
      if (errorPatterns && errorPatterns.length > 0) {
        triggers.errorPatterns = errorPatterns;
      }
    }
  }

  return {
    id: asString(obj.id),
    tags: asStringArray(obj.tags),
    triggers,
    invalidate_when: asString(obj.invalidate_when),
    verified_at: asString(obj.verified_at),
    updated_at: asString(obj.updated_at),
    source: asString(obj.source)?.trim() || defaultSource,
  };
}

function okToolResult(payload: unknown): McpToolCallResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
  };
}

function errorToolResult(message: string): McpToolCallResult {
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
  };
}

function clientSupportsMcpApps(initParams: Record<string, unknown>): boolean {
  const caps = initParams.capabilities;
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) {
    return false;
  }
  const exts = (caps as Record<string, unknown>).extensions;
  if (!exts || typeof exts !== "object" || Array.isArray(exts)) {
    return false;
  }
  const uiExt = (exts as Record<string, unknown>)["io.modelcontextprotocol/ui"];
  if (!uiExt || typeof uiExt !== "object" || Array.isArray(uiExt)) {
    return false;
  }
  const mimeTypes = (uiExt as Record<string, unknown>).mimeTypes;
  return Array.isArray(mimeTypes) && mimeTypes.includes(VAULT_UI_MIME_TYPE);
}

export class WikiMcpServer {
  private readonly engine: WikiEngine;
  private readonly defaultSource: string;
  private readonly explicitEnableUi: boolean | undefined;
  private negotiatedUi: boolean;

  constructor(rootDir: string, defaultSource = "mcp", options: WikiMcpServerOptions = {}) {
    this.engine = new WikiEngine(rootDir);
    this.defaultSource = defaultSource;
    this.explicitEnableUi = options.enableUi;
    this.negotiatedUi =
      options.enableUi ?? (defaultSource === "antigravity" || defaultSource === "codex");
  }

  private get enableUi(): boolean {
    if (this.explicitEnableUi !== undefined) {
      return this.explicitEnableUi;
    }
    return this.negotiatedUi;
  }

  handleMessage(raw: unknown): JsonRpcResponse | null {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid Request" },
      };
    }

    const req = raw as Partial<JsonRpcRequest>;
    const hasId = req.id !== undefined;
    const id = req.id ?? null;

    if (req.jsonrpc !== "2.0" || typeof req.method !== "string") {
      if (!hasId) {
        return null;
      }
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
      };
    }

    // Notifications (no id) never receive a JSON-RPC response
    if (!hasId || req.method.startsWith("notifications/")) {
      return null;
    }

    const params =
      req.params && typeof req.params === "object" && !Array.isArray(req.params)
        ? req.params
        : {};

    switch (req.method) {
      case "initialize": {
        if (this.explicitEnableUi === undefined && clientSupportsMcpApps(params)) {
          this.negotiatedUi = true;
        }
        const clientVersion = asString(params.protocolVersion);
        const protocolVersion =
          clientVersion && SUPPORTED_PROTOCOL_VERSIONS.has(clientVersion)
            ? clientVersion
            : DEFAULT_PROTOCOL_VERSION;
        const capabilities: Record<string, unknown> = {
          tools: {},
        };
        if (this.enableUi) {
          capabilities.resources = {};
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities,
            serverInfo: {
              name: SERVER_NAME,
              version: SERVER_VERSION,
            },
            instructions: SERVER_INSTRUCTIONS,
          },
        };
      }

      case "ping": {
        return { jsonrpc: "2.0", id, result: {} };
      }

      case "tools/list": {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            tools: this.enableUi
              ? [...MCP_TOOLS, ...getUiToolsForSource(this.defaultSource)]
              : MCP_TOOLS,
          },
        };
      }

      case "resources/list": {
        if (!this.enableUi) {
          return {
            jsonrpc: "2.0",
            id,
            result: { resources: [] },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            resources: MCP_UI_RESOURCES,
          },
        };
      }

      case "resources/read": {
        if (!this.enableUi) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "UI resources are not enabled for this server." },
          };
        }
        const uri = asString(params.uri);
        if (uri !== VAULT_UI_URI) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: `Unknown resource URI: ${String(uri ?? "")}` },
          };
        }
        return {
          jsonrpc: "2.0",
          id,
          result: {
            contents: [
              {
                uri: VAULT_UI_URI,
                mimeType: VAULT_UI_MIME_TYPE,
                text: loadVaultUiHtml(),
                _meta: getUiResourceReadMeta(this.defaultSource),
              },
            ],
          },
        };
      }

      case "tools/call": {
        const toolName = asString(params.name);
        const args =
          params.arguments &&
          typeof params.arguments === "object" &&
          !Array.isArray(params.arguments)
            ? (params.arguments as Record<string, unknown>)
            : {};
        if (!toolName) {
          return {
            jsonrpc: "2.0",
            id,
            error: { code: -32602, message: "Missing tool name" },
          };
        }
        const toolResult = this.callTool(toolName, args);
        return {
          jsonrpc: "2.0",
          id,
          result: toolResult,
        };
      }

      default: {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${req.method}` },
        };
      }
    }
  }

  callTool(name: string, args: Record<string, unknown>): McpToolCallResult {
    if (this.enableUi && isUiToolName(name)) {
      return callUiTool(this.engine, this.defaultSource, name, args);
    }
    try {
      switch (name) {
        case "mem_index": {
          const kind = parseQueryKind(args.kind);
          const config = loadConfig(this.engine.rootDir);
          const entries = this.engine.list(kind).map((d) => ({
            id: d.id,
            kind: d.kind,
            path: d.path,
            title: d.title,
            summary: d.summary,
            tags: d.tags,
            ...(d.invalidateWhen ? { invalidate_when: d.invalidateWhen } : {}),
            updated_at: d.updatedAt,
            verified_at: d.verifiedAt,
            ...(isWikiStale(d, config.staleDays) ? { stale: true } : {}),
          }));
          return okToolResult({
            rootDir: this.engine.rootDir,
            count: entries.length,
            entries,
          });
        }

        case "mem_get": {
          const relPath = asString(args.path);
          if (!relPath) {
            return errorToolResult("Missing required argument 'path'.");
          }
          const file = this.engine.readFile(relPath);
          if (!file) {
            return errorToolResult(`Document not found: ${relPath}`);
          }
          return okToolResult(file);
        }

        case "mem_search": {
          const query = asString(args.query);
          if (!query || !query.trim()) {
            return errorToolResult("Missing required argument 'query'.");
          }
          const kind = parseQueryKind(args.kind);
          const rawLimit = typeof args.limit === "number" ? args.limit : 10;
          const results = this.engine.search(query, kind, rawLimit);
          return okToolResult({
            query,
            kind,
            count: results.length,
            results,
          });
        }

        case "mem_upsert": {
          const relPath = asString(args.path);
          const title = asString(args.title);
          const summary = asString(args.summary);
          const content = asString(args.content);
          if (!relPath || !title || summary === undefined || content === undefined) {
            return errorToolResult(
              "Required arguments for mem_upsert: 'path', 'title', 'summary', 'content'.",
            );
          }
          const expectedRevision = asString(args.expected_revision);
          const meta = parseUpsertMeta(args.meta, this.defaultSource);
          const result = this.engine.upsert({
            path: relPath,
            title,
            summary,
            content,
            expectedRevision,
            meta,
          });
          return okToolResult({
            action: result.action,
            path: result.doc.path,
            id: result.doc.id,
            kind: result.doc.kind,
            revision: result.doc.revision,
            lineCount: result.doc.lineCount,
            warnings: result.warnings,
          });
        }

        case "mem_delete": {
          const relPath = asString(args.path);
          const reason = asString(args.reason);
          if (!relPath || !reason || !reason.trim()) {
            return errorToolResult("Required arguments for mem_delete: 'path' and 'reason'.");
          }
          const source = asString(args.source)?.trim() || this.defaultSource;
          const result = this.engine.delete(relPath, reason, source);
          return okToolResult(result);
        }

        default: {
          return errorToolResult(`Unknown tool: ${name}`);
        }
      }
    } catch (err) {
      return errorToolResult((err as Error).message);
    }
  }

  startStdio(): void {
    process.stdout.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "EPIPE") {
        process.exit(0);
      }
    });

    const rl = readline.createInterface({
      input: process.stdin,
      crlfDelay: Infinity,
    });

    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        return;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        const errResp: JsonRpcResponse = {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        };
        process.stdout.write(`${JSON.stringify(errResp)}\n`);
        return;
      }

      const response = this.handleMessage(parsed);
      if (response) {
        process.stdout.write(`${JSON.stringify(response)}\n`);
      }
    });
  }
}
