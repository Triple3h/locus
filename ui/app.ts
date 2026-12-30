import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type StandardSchemaV1,
} from "@modelcontextprotocol/ext-apps";

type DocKind = "fact" | "wiki";
type FilterKind = "all" | "fact" | "wiki" | "raw";
type TabName = "browse" | "lint" | "log" | "trash";
type LogFilter = "all" | "upsert" | "delete" | "system";

interface DocTriggers {
  files?: string[];
  deps?: string[];
  errorPatterns?: string[];
}

interface DocSummary {
  path: string;
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  triggers: DocTriggers | null;
  invalidateWhen: string | null;
  verifiedAt: string | null;
  updatedAt: string | null;
  lineCount: number;
  mtimeMs: number;
}

interface DocDetail extends DocSummary {
  type: "doc" | "raw";
  body: string;
  raw: string;
  absPath?: string;
  fileUri?: string;
}

interface RawFileInfo {
  path: string;
  sizeBytes: number;
  mtimeMs: number;
}

interface TrashItem {
  trashPath: string;
  fileName: string;
  originalPath: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  deletedAt: string;
  deletedAtMs: number;
  expiresAtMs: number;
  daysRemaining: number;
  expired: boolean;
  reason?: string;
  lineCount: number;
  sizeBytes: number;
  conflictExists: boolean;
}

interface TrashItemDetail extends TrashItem {
  body: string;
  raw: string;
}

interface SearchMatch {
  path: string;
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  score: number;
  snippet: string;
}

interface LintIssue {
  code: string;
  severity: "error" | "warn" | "info";
  path?: string;
  message: string;
  relatedPaths?: string[];
}

interface LintReport {
  rootDir: string;
  checkedAt: string;
  counts: { facts: number; wiki: number; raw: number };
  limits: { maxFacts: number; maxWiki: number; maxLinesPerDoc: number; staleDays: number };
  issues: LintIssue[];
  ok: boolean;
}

interface LogEntry {
  raw: string;
  timestamp?: string;
  action?: string;
  source?: string;
  target?: string;
  detail?: string;
}

interface VaultSnapshot {
  vault: string;
  initialized: boolean;
  ftsReady: boolean;
  config: {
    maxFacts: number;
    maxWiki: number;
    maxLinesPerDoc: number;
    staleDays: number;
    trashRetentionDays: number;
    recallMode: "balanced" | "strict";
    maxTopicHintChars: number;
  };
  counts: { facts: number; wiki: number; raw: number };
  limits: { maxFacts: number; maxWiki: number; maxLinesPerDoc: number; staleDays: number };
  docs: DocSummary[];
  rawFiles: RawFileInfo[];
  trashItems?: TrashItem[];
  lint: LintReport;
  recentLog: LogEntry[];
  initialState?: {
    path?: string;
    kind?: "all" | "fact" | "wiki";
    query?: string;
    tab?: TabName;
  };
}

interface EditorDraft {
  mode: "create" | "edit";
  kind: DocKind;
  slug: string;
  existingPath?: string;
  title: string;
  summary: string;
  tags: string;
  triggerFiles: string;
  triggerDeps: string;
  triggerErrors: string;
  invalidateWhen: string;
  body: string;
}

interface ToastState {
  tone: "info" | "warn" | "error";
  text: string;
}

interface AppState {
  loading: boolean;
  busy: boolean;
  snapshot: VaultSnapshot | null;
  tab: TabName;
  filterKind: FilterKind;
  logFilter: LogFilter;
  searchQuery: string;
  searchResults: SearchMatch[] | null;
  selectedPath: string | null;
  selectedDoc: DocDetail | null;
  docLoading: boolean;
  showRawSource: boolean;
  confirmDelete: boolean;
  deleteReason: string;
  selectedTrashPath: string | null;
  selectedTrash: TrashItemDetail | null;
  trashLoading: boolean;
  trashShowRaw: boolean;
  confirmPurge: boolean;
  confirmRestoreConflict: boolean;
  confirmEmptyTrash: boolean;
  editor: EditorDraft | null;
  toast: ToastState | null;
  mobileShowDetail: boolean;
  canUpdateContext: boolean;
  canOpenFileInPane: boolean;
  canOpenLinks: boolean;
}

const state: AppState = {
  loading: true,
  busy: false,
  snapshot: null,
  tab: "browse",
  filterKind: "all",
  logFilter: "all",
  searchQuery: "",
  searchResults: null,
  selectedPath: null,
  selectedDoc: null,
  docLoading: false,
  showRawSource: false,
  confirmDelete: false,
  deleteReason: "",
  selectedTrashPath: null,
  selectedTrash: null,
  trashLoading: false,
  trashShowRaw: false,
  confirmPurge: false,
  confirmRestoreConflict: false,
  confirmEmptyTrash: false,
  editor: null,
  toast: null,
  mobileShowDetail: false,
  canUpdateContext: false,
  canOpenFileInPane: false,
  canOpenLinks: false,
};

const PASSTHROUGH_SCHEMA: StandardSchemaV1<unknown, Record<string, unknown>> = {
  "~standard": {
    version: 1,
    vendor: "locus",
    validate(value: unknown) {
      return { value: (value && typeof value === "object" ? value : {}) as Record<string, unknown> };
    },
  },
};

/* Unified 18px rounded Material-style line icons (stroke 1.75) */
const ICONS = {
  search: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
  plus: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
  refresh: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0 2 5.3"/><path d="M20 4v7h-7"/></svg>`,
  layers: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5Z"/><path d="m3 13 9 5 9-5"/><path d="m3 18 9 5 9-5"/></svg>`,
  fact: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M7 9h6M7 13h10M7 17h4"/></svg>`,
  wiki: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5v-13Z"/><path d="M8 7h8M8 11h6"/></svg>`,
  shield: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 5 6v6c0 4.5 3 7.8 7 9 4-1.2 7-4.5 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/></svg>`,
  history: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  edit: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5Z"/></svg>`,
  code: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m8 9-4 3 4 3M16 9l4 3-4 3M13.5 6l-3 12"/></svg>`,
  trash: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4h6v3"/></svg>`,
  trashNav: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-13M9 7V4h6v3"/></svg>`,
  restore: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`,
  attach: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10Z"/></svg>`,
  external: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 14 20 4M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
  close: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  check: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`,
  alert: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5h.01"/></svg>`,
  arrowLeft: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>`,
  chevronRight: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>`,
  sliders: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/></svg>`,
  folder: `<svg class="icon icon-sm" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/></svg>`,
};

const LOGO_SVG = `<svg class="g-brand-mark" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="12" y="12" width="104" height="104" rx="16" fill="#141413"/>
  <rect x="13" y="13" width="102" height="102" rx="15" stroke="#33312C" stroke-width="2"/>
  <rect x="24" y="24" width="80" height="80" rx="6" stroke="#F2EFE7" stroke-opacity="0.16" stroke-width="1.5"/>
  <path d="M42 36V86H90" stroke="#FAF9F5" stroke-width="11" stroke-linecap="square" stroke-linejoin="miter"/>
  <rect x="66" y="36" width="24" height="24" rx="3" fill="#D1431E"/>
</svg>`;

const EMPTY_ART_SVG = `<svg class="g-empty-art" viewBox="0 0 160 112" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
  <rect x="20" y="18" width="80" height="82" rx="3" fill="var(--g-surface-container)" stroke="var(--g-outline)" stroke-width="1"/>
  <rect x="38" y="10" width="86" height="86" rx="3" fill="var(--g-surface)" stroke="var(--g-ink)" stroke-width="1.25"/>
  <rect x="52" y="24" width="24" height="4" rx="1" fill="var(--g-blue)"/>
  <line x1="52" y1="38" x2="108" y2="38" stroke="var(--g-outline)" stroke-width="1"/>
  <rect x="52" y="48" width="52" height="4" rx="1" fill="var(--g-ink)" fill-opacity="0.72"/>
  <rect x="52" y="60" width="42" height="3.5" rx="1" fill="var(--g-ink-muted)" fill-opacity="0.55"/>
  <rect x="52" y="72" width="28" height="3.5" rx="1" fill="var(--g-outline)"/>
  <rect x="112" y="18" width="26" height="26" rx="3" fill="var(--g-ink)"/>
  <path d="M120 25V37H131" stroke="var(--g-surface)" stroke-width="2.4" stroke-linecap="square"/>
  <rect x="125.5" y="25" width="5.5" height="5.5" rx="0.8" fill="var(--g-blue)"/>
</svg>`;

const STARTER_TEMPLATES: Record<string, Omit<EditorDraft, "mode">> = {
  maven: {
    kind: "fact",
    slug: "java-maven",
    title: "多版本 JDK 与 Maven 构建配置",
    summary: "本地 JAVA_HOME 路径、自定义 settings.xml 与常用构建命令",
    tags: "maven, java, jdk",
    triggerFiles: "pom.xml, build.gradle, build.gradle.kts",
    triggerDeps: "",
    triggerErrors: "Could not transfer artifact, Unsupported class file major version",
    invalidateWhen: "",
    body: "## 工具链与配置\n\n- JDK 路径：`JAVA_HOME=$(/usr/libexec/java_home -v 17)`\n- Settings 文件：`~/.m2/settings.xml`\n\n## 常用命令\n\n```bash\nmvn -s ~/.m2/settings.xml test\n```",
  },
  npm: {
    kind: "fact",
    slug: "node-toolchain",
    title: "Node / Bun 运行时与包管理配置",
    summary: "本地镜像源、内存上限与全局包管理环境变量",
    tags: "node, bun, frontend",
    triggerFiles: "package.json, pnpm-lock.yaml, bun.lock",
    triggerDeps: "",
    triggerErrors: "JavaScript heap out of memory, ETIMEDOUT",
    invalidateWhen: "",
    body: "## 运行时配置\n\n- 内存上限：`NODE_OPTIONS=--max-old-space-size=4096`\n- Registry 配置：`npm_config_registry=https://registry.npmjs.org/`\n\n## 排障建议\n\n- 优先核对 `~/.npmrc` 与当前项目 `.nvmrc` / `package.json` 引擎版本。",
  },
  wiki: {
    kind: "wiki",
    slug: "arm64-native-addon",
    title: "Apple Silicon 原生依赖编译避坑",
    summary: "跨项目复发：arm64 下原生扩展编译失败的环境变量与解法",
    tags: "macos, arm64, build",
    triggerFiles: "",
    triggerDeps: "grpc, sqlite3, canvas",
    triggerErrors: "incompatible architecture, mach-o, but wrong architecture",
    invalidateWhen: "所有依赖均提供 darwin-arm64 预编译包后失效",
    body: "## 触发场景\n\n- 在 Apple Silicon Mac 上安装或构建含原生 C/C++ 扩展的依赖时报错。\n\n## 根因与解法\n\n- 确认 Node / Bun / Python 架构一致（避免 Rosetta x86_64 混用）。\n- 清理本地构建缓存后重新安装。",
  },
};

const app = new App({ name: "Locus Vault", version: "0.2.1" }, {});
const root = document.getElementById("app") as HTMLElement;
let searchDebounce: number | undefined;
let toastTimer: number | undefined;
let receivedInitialToolResult = false;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(raw: string): string {
  let out = escapeHtml(raw);
  const codeSlots: string[] = [];
  out = out.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${code}</code>`);
    return `@@CODE${idx}@@`;
  });
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_m, label: string, url: string) => {
    return `<a href="${url}" data-ext-link="${url}">${label}</a>`;
  });
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/@@CODE(\d+)@@/g, (_m, idx: string) => codeSlots[Number(idx)] ?? "");
  return out;
}

function renderMarkdown(md: string): string {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const html: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let tableRows: string[][] = [];

  const flushList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = null;
    }
  };

  const flushTable = () => {
    if (tableRows.length === 0) return;
    const header = tableRows[0] ?? [];
    const body = tableRows.slice(1);
    html.push("<table><thead><tr>");
    for (const cell of header) {
      html.push(`<th>${renderInlineMarkdown(cell)}</th>`);
    }
    html.push("</tr></thead>");
    if (body.length > 0) {
      html.push("<tbody>");
      for (const row of body) {
        html.push("<tr>");
        for (const cell of row) {
          html.push(`<td>${renderInlineMarkdown(cell)}</td>`);
        }
        html.push("</tr>");
      }
      html.push("</tbody>");
    }
    html.push("</table>");
    tableRows = [];
  };

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      flushList();
      flushTable();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        inCode = false;
        codeLines = [];
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const trimmed = line.trim();
    if (!trimmed) {
      flushList();
      flushTable();
      continue;
    }

    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      flushList();
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      const isSeparator = cells.every((c) => /^:?-{2,}:?$/.test(c));
      if (!isSeparator) {
        tableRows.push(cells);
      }
      continue;
    } else {
      flushTable();
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushList();
      const level = heading[1]!.length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2]!)}</h${level}>`);
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      flushList();
      html.push("<hr/>");
      continue;
    }

    if (trimmed.startsWith("> ")) {
      flushList();
      html.push(`<blockquote>${renderInlineMarkdown(trimmed.slice(2))}</blockquote>`);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*+]\s+(.+)$/);
    if (ulMatch) {
      if (listType !== "ul") {
        flushList();
        listType = "ul";
        html.push("<ul>");
      }
      html.push(`<li>${renderInlineMarkdown(ulMatch[1]!)}</li>`);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      if (listType !== "ol") {
        flushList();
        listType = "ol";
        html.push("<ol>");
      }
      html.push(`<li>${renderInlineMarkdown(olMatch[1]!)}</li>`);
      continue;
    }

    flushList();
    html.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushList();
  flushTable();
  return html.join("\n");
}

function showToast(tone: ToastState["tone"], text: string): void {
  window.clearTimeout(toastTimer);
  state.toast = { tone, text };
  render();
  if (tone === "info" || tone === "warn") {
    toastTimer = window.setTimeout(() => {
      if (state.toast?.text === text) {
        state.toast = null;
        render();
      }
    }, tone === "info" ? 3600 : 6500);
  }
}

function clearInfoToast(): void {
  if (state.toast?.tone === "info") {
    window.clearTimeout(toastTimer);
    state.toast = null;
  }
}

function splitCsv(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function shortenHome(vaultPath: string): string {
  return vaultPath.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

function extractStructured(result: unknown): Record<string, unknown> | null {
  if (!result || typeof result !== "object") return null;
  const obj = result as {
    structuredContent?: Record<string, unknown>;
    content?: Array<{ type?: string; text?: string }>;
    isError?: boolean;
  };
  if (obj.isError) {
    const errText = obj.content?.find((c) => c.type === "text")?.text ?? "操作失败";
    throw new Error(errText.replace(/^Error:\s*/, ""));
  }
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    return obj.structuredContent;
  }
  const text = obj.content?.find((c) => c.type === "text")?.text;
  if (text && text.trim().startsWith("{")) {
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

async function callServer(
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown> | null> {
  const res = await app.callServerTool({ name, arguments: args });
  return extractStructured(res);
}

async function loadDocument(relPath: string, openDetailOnMobile = true): Promise<void> {
  state.selectedPath = relPath;
  state.docLoading = true;
  state.confirmDelete = false;
  state.deleteReason = "";
  state.showRawSource = false;
  state.editor = null;
  if (openDetailOnMobile) {
    state.mobileShowDetail = true;
  }
  render();

  try {
    const data = await callServer("ui_doc_get", { path: relPath });
    if (data) {
      state.selectedDoc = data as unknown as DocDetail;
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.docLoading = false;
    render();
  }
}

function getTrashItems(snap: VaultSnapshot | null): TrashItem[] {
  return snap?.trashItems ?? [];
}

async function loadTrashItem(trashPath: string, openDetailOnMobile = true): Promise<void> {
  state.selectedTrashPath = trashPath;
  state.trashLoading = true;
  state.confirmPurge = false;
  state.confirmRestoreConflict = false;
  state.trashShowRaw = false;
  if (openDetailOnMobile) {
    state.mobileShowDetail = true;
  }
  render();

  try {
    const data = await callServer("ui_trash_get", { trashPath });
    if (data) {
      state.selectedTrash = data as unknown as TrashItemDetail;
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.trashLoading = false;
    render();
  }
}

async function syncTrashSelection(openDetailOnMobile = false): Promise<void> {
  const items = getTrashItems(state.snapshot);
  if (state.selectedTrashPath && items.some((i) => i.trashPath === state.selectedTrashPath)) {
    await loadTrashItem(state.selectedTrashPath, openDetailOnMobile);
    return;
  }
  const first = items[0];
  if (first) {
    await loadTrashItem(first.trashPath, openDetailOnMobile);
    return;
  }
  state.selectedTrashPath = null;
  state.selectedTrash = null;
  state.confirmPurge = false;
  state.confirmRestoreConflict = false;
  state.confirmEmptyTrash = false;
  state.trashShowRaw = false;
  render();
}

async function applySnapshot(snapshot: VaultSnapshot, isInitial = false): Promise<void> {
  state.snapshot = snapshot;
  state.loading = false;

  const trashItems = getTrashItems(snapshot);
  if (state.selectedTrashPath && !trashItems.some((t) => t.trashPath === state.selectedTrashPath)) {
    state.selectedTrashPath = null;
    state.selectedTrash = null;
    state.confirmPurge = false;
    state.confirmRestoreConflict = false;
  }

  if (isInitial && snapshot.initialState) {
    if (snapshot.initialState.tab) state.tab = snapshot.initialState.tab;
    if (snapshot.initialState.kind) state.filterKind = snapshot.initialState.kind;
    if (snapshot.initialState.query) {
      state.searchQuery = snapshot.initialState.query;
      void runSearch(state.searchQuery);
    }
    if (snapshot.initialState.path) {
      await loadDocument(snapshot.initialState.path, true);
      return;
    }
  }

  if (state.tab === "trash") {
    await syncTrashSelection(state.mobileShowDetail);
    return;
  }

  const currentStillExists =
    state.selectedPath &&
    (snapshot.docs.some((d) => d.path === state.selectedPath) ||
      snapshot.rawFiles.some((f) => f.path === state.selectedPath));

  if (currentStillExists && state.selectedPath && !state.editor) {
    await loadDocument(state.selectedPath, state.mobileShowDetail);
    return;
  }

  if (!state.editor) {
    const first = snapshot.docs[0];
    if (first) {
      await loadDocument(first.path, false);
      return;
    }
    state.selectedPath = null;
    state.selectedDoc = null;
  }
  render();
}

async function refreshSnapshot(): Promise<void> {
  state.busy = true;
  render();
  try {
    const data = await callServer("ui_vault_snapshot", {});
    if (data) {
      await applySnapshot(data as unknown as VaultSnapshot, false);
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

function getVisiblePaths(): string[] {
  const snap = state.snapshot;
  if (!snap) return [];
  if (state.filterKind === "raw") {
    return snap.rawFiles.map((f) => f.path);
  }
  if (state.searchQuery.trim() && state.searchResults) {
    return state.searchResults.map((r) => r.path);
  }
  return getFilteredDocs().map((d) => d.path);
}

async function syncSelectionToVisible(openDetailOnMobile = false): Promise<void> {
  const paths = getVisiblePaths();
  if (state.selectedPath && paths.includes(state.selectedPath)) {
    render();
    return;
  }
  const first = paths[0];
  if (first) {
    await loadDocument(first, openDetailOnMobile);
    return;
  }
  state.selectedPath = null;
  state.selectedDoc = null;
  state.confirmDelete = false;
  state.showRawSource = false;
  render();
}

async function runSearch(query: string): Promise<void> {
  const trimmed = query.trim();
  if (!trimmed) {
    state.searchResults = null;
    await syncSelectionToVisible(false);
    return;
  }
  state.tab = "browse";
  const kind =
    state.filterKind === "fact" || state.filterKind === "wiki" ? state.filterKind : "all";
  try {
    const data = await callServer("ui_vault_search", { query: trimmed, kind, limit: 30 });
    if (data && Array.isArray(data.results)) {
      state.searchResults = data.results as SearchMatch[];
      await syncSelectionToVisible(false);
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  }
}

function openCreateEditor(kind: DocKind, templateKey?: string): void {
  state.tab = "browse";
  state.confirmDelete = false;
  state.mobileShowDetail = true;
  const tpl = templateKey ? STARTER_TEMPLATES[templateKey] : undefined;
  if (tpl) {
    state.editor = { mode: "create", ...tpl };
  } else {
    state.editor = {
      mode: "create",
      kind,
      slug: "",
      title: "",
      summary: "",
      tags: "",
      triggerFiles: "",
      triggerDeps: "",
      triggerErrors: "",
      invalidateWhen: "",
      body:
        kind === "fact"
          ? "## 配置要点\n\n- \n\n## 常用命令\n\n```bash\n\n```"
          : "## 触发场景\n\n- \n\n## 根因与解法\n\n- ",
    };
  }
  render();
}

function openEditEditor(doc: DocDetail): void {
  if (doc.type === "raw") return;
  state.confirmDelete = false;
  state.mobileShowDetail = true;
  const slug = doc.path.replace(/^(facts|wiki)\//, "").replace(/\.md$/i, "");
  state.editor = {
    mode: "edit",
    kind: doc.kind,
    slug,
    existingPath: doc.path,
    title: doc.title,
    summary: doc.summary,
    tags: (doc.tags ?? []).join(", "),
    triggerFiles: (doc.triggers?.files ?? []).join(", "),
    triggerDeps: (doc.triggers?.deps ?? []).join(", "),
    triggerErrors: (doc.triggers?.errorPatterns ?? []).join(", "),
    invalidateWhen: doc.invalidateWhen ?? "",
    body: doc.body,
  };
  render();
}

async function saveEditor(): Promise<void> {
  const ed = state.editor;
  if (!ed) return;

  const cleanSlug = ed.slug
    .trim()
    .replace(/^(facts|wiki)\//, "")
    .replace(/\.md$/i, "")
    .replace(/[^a-zA-Z0-9\u4e00-\u9fff/_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const targetPath =
    ed.mode === "edit" && ed.existingPath
      ? ed.existingPath
      : `${ed.kind === "fact" ? "facts" : "wiki"}/${cleanSlug}.md`;

  if (!cleanSlug && ed.mode === "create") {
    showToast("error", "请填写文件名标识，例如 maven 或 grpc-arm64。");
    return;
  }
  if (!ed.title.trim()) {
    showToast("error", "请填写条目标题。");
    return;
  }
  if (!ed.summary.trim()) {
    showToast("error", "请填写一句话摘要，方便在目录与检索结果中快速定位。");
    return;
  }

  const files = splitCsv(ed.triggerFiles);
  const deps = splitCsv(ed.triggerDeps);
  const errorPatterns = splitCsv(ed.triggerErrors);
  const triggers: DocTriggers | undefined =
    files.length || deps.length || errorPatterns.length
      ? {
          ...(files.length ? { files } : {}),
          ...(deps.length ? { deps } : {}),
          ...(errorPatterns.length ? { errorPatterns } : {}),
        }
      : undefined;

  const tags = splitCsv(ed.tags);
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_doc_save", {
      path: targetPath,
      title: ed.title.trim(),
      summary: ed.summary.trim(),
      content: ed.body,
      meta: {
        tags,
        ...(triggers ? { triggers } : {}),
        ...(ed.kind === "wiki" && ed.invalidateWhen.trim()
          ? { invalidate_when: ed.invalidateWhen.trim() }
          : {}),
      },
    });
    if (res) {
      const savedDoc = res.doc as DocDetail;
      const warnings = Array.isArray(res.warnings)
        ? (res.warnings as Array<{ code: string; message: string }>)
        : [];
      state.editor = null;
      state.selectedPath = savedDoc.path;
      state.selectedDoc = { ...savedDoc, type: "doc" };
      if (res.snapshot) {
        state.snapshot = res.snapshot as unknown as VaultSnapshot;
      }
      if (warnings.length > 0) {
        showToast(
          "warn",
          `已保存 ${savedDoc.path}，护栏提醒：${warnings.map((w) => w.message).join("；")}`,
        );
      } else {
        showToast("info", `已保存 ${savedDoc.path}，并同步更新 index.md 与 FTS5。`);
      }
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function confirmSoftDelete(): Promise<void> {
  const doc = state.selectedDoc;
  if (!doc || doc.type === "raw") return;
  const reason = state.deleteReason.trim() || "retired via Locus UI";
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_doc_delete", { path: doc.path, reason });
    state.confirmDelete = false;
    state.deleteReason = "";
    state.selectedDoc = null;
    state.selectedPath = null;
    state.mobileShowDetail = false;
    if (res?.snapshot) {
      await applySnapshot(res.snapshot as unknown as VaultSnapshot, false);
    }
    const days = state.snapshot?.config.trashRetentionDays ?? 30;
    showToast("info", `已归档删除 ${doc.path}，${days} 天内可在「回收站」恢复。`);
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function restoreSelectedTrash(mode: "normal" | "rename" | "overwrite"): Promise<void> {
  const item = state.selectedTrash;
  if (!item) return;

  if (mode === "normal" && item.conflictExists) {
    state.confirmRestoreConflict = true;
    state.confirmPurge = false;
    render();
    return;
  }

  state.busy = true;
  render();
  try {
    const res = await callServer("ui_trash_restore", {
      trashPath: item.trashPath,
      overwrite: mode === "overwrite",
      renameOnConflict: mode === "rename",
    });
    if (res?.conflict) {
      if (res.snapshot) {
        state.snapshot = res.snapshot as unknown as VaultSnapshot;
      }
      state.confirmRestoreConflict = true;
      showToast("warn", `目标路径 ${item.originalPath} 已存在条目，请选择另存或覆盖恢复。`);
      return;
    }
    state.confirmRestoreConflict = false;
    state.confirmPurge = false;
    state.selectedTrashPath = null;
    state.selectedTrash = null;
    state.mobileShowDetail = false;
    const restoredPath =
      (res?.restored as { restoredPath?: string } | undefined)?.restoredPath ?? item.originalPath;
    if (res?.snapshot) {
      await applySnapshot(res.snapshot as unknown as VaultSnapshot, false);
    }
    showToast("info", `已恢复至 ${restoredPath}，并同步更新 index.md 与 FTS5。`);
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function confirmPurgeSelectedTrash(): Promise<void> {
  const item = state.selectedTrash;
  if (!item) return;
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_trash_delete", { trashPath: item.trashPath });
    state.confirmPurge = false;
    state.confirmRestoreConflict = false;
    state.selectedTrashPath = null;
    state.selectedTrash = null;
    state.mobileShowDetail = false;
    if (res?.snapshot) {
      await applySnapshot(res.snapshot as unknown as VaultSnapshot, false);
    }
    showToast("info", `已彻底删除 ${item.originalPath}。`);
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function emptyTrashAction(expiredOnly: boolean): Promise<void> {
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_trash_empty", { expiredOnly });
    state.confirmEmptyTrash = false;
    state.confirmPurge = false;
    state.confirmRestoreConflict = false;
    state.mobileShowDetail = false;
    const removed = typeof res?.removed === "number" ? res.removed : 0;
    if (res?.snapshot) {
      await applySnapshot(res.snapshot as unknown as VaultSnapshot, false);
    }
    if (removed === 0) {
      showToast("info", expiredOnly ? "当前没有已过期的回收站条目。" : "回收站已为空。");
    } else {
      showToast(
        "info",
        expiredOnly ? `已清理 ${removed} 条过期条目。` : `已清空回收站（共永久删除 ${removed} 条）。`,
      );
    }
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function runLint(fixIndex: boolean): Promise<void> {
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_vault_lint", { fixIndex });
    if (res?.snapshot) {
      state.snapshot = res.snapshot as unknown as VaultSnapshot;
    }
    const issues = state.snapshot?.lint.issues.length ?? 0;
    showToast(
      issues > 0 ? "warn" : "info",
      fixIndex
        ? `已重建 index.md 与 FTS5 索引，当前体检发现 ${issues} 项关注点。`
        : issues === 0
          ? "记忆库体检通过，未发现异常。"
          : `记忆库体检完成，发现 ${issues} 项待关注。`,
    );
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function setRecallMode(mode: "balanced" | "strict"): Promise<void> {
  if (state.snapshot?.config.recallMode === mode) return;
  state.busy = true;
  render();
  try {
    const res = await callServer("ui_config_update", { recallMode: mode });
    if (res?.snapshot) {
      state.snapshot = res.snapshot as unknown as VaultSnapshot;
    }
    showToast(
      "info",
      mode === "balanced"
        ? "已切换为 Balanced 模式：精确命中唤醒并附带 1 行轻量主题目录。"
        : "已切换为 Strict 模式：未命中项目特征时严格 0 Token 静默。",
    );
  } catch (err) {
    showToast("error", (err as Error).message);
  } finally {
    state.busy = false;
    render();
  }
}

async function attachDocToConversation(doc: DocDetail): Promise<void> {
  if (!state.canUpdateContext) return;
  try {
    await app.updateModelContext({
      content: [
        {
          type: "text",
          text: `# Locus: ${doc.title} (${doc.path})\n\n${doc.raw}`,
          _meta: {
            "com.google.antigravity/ui": {
              label: `Locus: ${doc.title}`,
              description: doc.summary || doc.path,
            },
          },
        },
      ],
    });
    showToast("info", `已将“${doc.title}”附加为下一条对话上下文。`);
  } catch (err) {
    showToast("error", (err as Error).message);
  }
}

async function openFileInAuxPane(doc: DocDetail): Promise<void> {
  if (!doc.fileUri) return;
  try {
    const res = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri: doc.fileUri },
      },
      PASSTHROUGH_SCHEMA,
    );
    if (res?.isError) {
      showToast("warn", "当前视图不支持在侧栏打开源文件，可直接在此编辑。");
    }
  } catch {
    showToast("warn", "当前视图不支持在编辑器侧栏打开该文件。");
  }
}

function getFilteredDocs(): DocSummary[] {
  const snap = state.snapshot;
  if (!snap) return [];
  if (state.filterKind === "raw") return [];
  if (state.filterKind === "fact") return snap.docs.filter((d) => d.kind === "fact");
  if (state.filterKind === "wiki") return snap.docs.filter((d) => d.kind === "wiki");
  return snap.docs;
}

function meterClass(count: number, limit: number, base: string): string {
  if (limit <= 0) return base;
  const ratio = count / limit;
  if (ratio >= 1) return "danger";
  if (ratio >= 0.8) return "warn";
  return base;
}

function renderHeader(): string {
  return `
    <header class="g-header">
      <div class="g-brand">
        ${LOGO_SVG}
        <h1 class="g-brand-name">Locus</h1>
      </div>

      <div class="g-search">
        <span class="g-search-icon">${ICONS.search}</span>
        <input
          id="vault-search"
          class="g-search-input"
          type="text"
          placeholder="搜索记忆库"
          value="${escapeHtml(state.searchQuery)}"
          aria-label="搜索记忆库"
        />
        ${
          state.searchQuery
            ? `<button type="button" class="btn btn-icon" style="width:28px;height:28px;" data-action="clear-search" title="清空搜索">${ICONS.close}</button>`
            : `<span class="g-keycap">/</span>`
        }
      </div>

      <div class="g-header-actions">
        <button type="button" class="btn btn-icon" data-action="refresh" ${state.busy ? "disabled" : ""} title="刷新记忆库">
          ${ICONS.refresh}
        </button>
        <button type="button" class="btn btn-primary" data-action="new-fact">
          ${ICONS.plus}
          <span>新建记忆</span>
        </button>
      </div>
    </header>
  `;
}

function renderCompactTabs(snap: VaultSnapshot): string {
  const totalDocs = snap.counts.facts + snap.counts.wiki;
  const issues = snap.lint.issues.length;
  const trashCount = getTrashItems(snap).length;
  return `
    <div class="g-compact-tabs">
      <button type="button" class="g-compact-tab ${state.tab === "browse" && state.filterKind === "all" ? "active" : ""}" data-action="nav-filter" data-kind="all">全部 (${totalDocs})</button>
      <button type="button" class="g-compact-tab ${state.tab === "browse" && state.filterKind === "fact" ? "active" : ""}" data-action="nav-filter" data-kind="fact">Fact (${snap.counts.facts})</button>
      <button type="button" class="g-compact-tab ${state.tab === "browse" && state.filterKind === "wiki" ? "active" : ""}" data-action="nav-filter" data-kind="wiki">Wiki (${snap.counts.wiki})</button>
      ${
        snap.rawFiles.length > 0
          ? `<button type="button" class="g-compact-tab ${state.tab === "browse" && state.filterKind === "raw" ? "active" : ""}" data-action="nav-filter" data-kind="raw">Raw (${snap.rawFiles.length})</button>`
          : ""
      }
      <button type="button" class="g-compact-tab ${state.tab === "lint" ? "active" : ""}" data-action="tab" data-tab="lint">体检${issues > 0 ? ` (${issues})` : ""}</button>
      <button type="button" class="g-compact-tab ${state.tab === "log" ? "active" : ""}" data-action="tab" data-tab="log">日志</button>
      <button type="button" class="g-compact-tab ${state.tab === "trash" ? "active" : ""}" data-action="tab" data-tab="trash">回收站${trashCount > 0 ? ` (${trashCount})` : ""}</button>
    </div>
  `;
}

function renderRail(snap: VaultSnapshot): string {
  const totalDocs = snap.counts.facts + snap.counts.wiki;
  const issueCount = snap.lint.issues.length;
  const trashCount = getTrashItems(snap).length;
  const hasErr = snap.lint.issues.some((i) => i.severity === "error");
  const factPct = Math.min(100, Math.round((snap.counts.facts / Math.max(1, snap.limits.maxFacts)) * 100));
  const wikiPct = Math.min(100, Math.round((snap.counts.wiki / Math.max(1, snap.limits.maxWiki)) * 100));
  const mode = snap.config.recallMode;

  return `
    <aside class="g-rail">
      <div>
        <div class="g-nav-group">
          <div class="g-nav-label">记忆分类</div>
          <button type="button" class="g-nav-item ${state.tab === "browse" && state.filterKind === "all" ? "active" : ""}" data-action="nav-filter" data-kind="all">
            ${ICONS.layers}
            <span>全部记忆</span>
            <span class="g-nav-count">${totalDocs}</span>
          </button>
          <button type="button" class="g-nav-item ${state.tab === "browse" && state.filterKind === "fact" ? "active" : ""}" data-action="nav-filter" data-kind="fact">
            <span class="g-dot g-dot-green"></span>
            <span>环境事实卡</span>
            <span class="g-nav-count">${snap.counts.facts}</span>
          </button>
          <button type="button" class="g-nav-item ${state.tab === "browse" && state.filterKind === "wiki" ? "active" : ""}" data-action="nav-filter" data-kind="wiki">
            <span class="g-dot g-dot-blue"></span>
            <span>跨项目经验</span>
            <span class="g-nav-count">${snap.counts.wiki}</span>
          </button>
          ${
            snap.rawFiles.length > 0
              ? `<button type="button" class="g-nav-item ${state.tab === "browse" && state.filterKind === "raw" ? "active" : ""}" data-action="nav-filter" data-kind="raw">
                  <span class="g-dot g-dot-muted"></span>
                  <span>原始素材</span>
                  <span class="g-nav-count">${snap.rawFiles.length}</span>
                </button>`
              : ""
          }
        </div>

        <div class="g-nav-group">
          <div class="g-nav-label">治理与审计</div>
          <button type="button" class="g-nav-item ${state.tab === "lint" ? "active" : ""}" data-action="tab" data-tab="lint">
            ${ICONS.shield}
            <span>健康体检</span>
            <span class="g-nav-count" style="${issueCount > 0 ? `color:${hasErr ? "var(--g-red-ink)" : "var(--g-amber-ink)"};` : ""}">${issueCount === 0 ? "正常" : issueCount}</span>
          </button>
          <button type="button" class="g-nav-item ${state.tab === "log" ? "active" : ""}" data-action="tab" data-tab="log">
            ${ICONS.history}
            <span>审计日志</span>
            <span class="g-nav-count">${snap.recentLog.length}</span>
          </button>
          <button type="button" class="g-nav-item ${state.tab === "trash" ? "active" : ""}" data-action="tab" data-tab="trash">
            ${ICONS.trashNav}
            <span>回收站</span>
            <span class="g-nav-count">${trashCount}</span>
          </button>
        </div>
      </div>

      <section class="g-vault-card" aria-label="记忆库状态">
        <div class="g-vault-card-head">
          <span class="g-vault-path" title="${escapeHtml(snap.vault)}">${escapeHtml(shortenHome(snap.vault))}</span>
          <span class="g-fts-status" title="SQLite FTS5 全文索引状态">
            <span class="g-dot ${snap.ftsReady ? "g-dot-green" : "g-dot-amber"}" style="margin:0;"></span>
            <span>${snap.ftsReady ? "FTS5" : "冷启动"}</span>
          </span>
        </div>

        <div class="g-meter-stack">
          <div class="g-meter-row">
            <div class="g-meter-meta">
              <span>环境事实卡</span>
              <span class="mono num">${snap.counts.facts} / ${snap.limits.maxFacts}</span>
            </div>
            <div class="g-meter-track">
              <div class="g-meter-fill ${meterClass(snap.counts.facts, snap.limits.maxFacts, "")}" style="width:${factPct}%"></div>
            </div>
          </div>
          <div class="g-meter-row">
            <div class="g-meter-meta">
              <span>跨项目经验</span>
              <span class="mono num">${snap.counts.wiki} / ${snap.limits.maxWiki}</span>
            </div>
            <div class="g-meter-track">
              <div class="g-meter-fill ${meterClass(snap.counts.wiki, snap.limits.maxWiki, "wiki")}" style="width:${wikiPct}%"></div>
            </div>
          </div>
        </div>

        <div class="g-recall-box">
          <div class="g-recall-label">Hook 唤醒策略</div>
          <div class="g-segmented">
            <button type="button" class="${mode === "balanced" ? "active" : ""}" data-action="recall-mode" data-mode="balanced">Balanced</button>
            <button type="button" class="${mode === "strict" ? "active" : ""}" data-action="recall-mode" data-mode="strict">Strict</button>
          </div>
          <p class="g-recall-hint">${
            mode === "balanced"
              ? "命中特征精确唤醒，未命中附带 1 行轻量主题目录。"
              : "仅在命中仓库特征或依赖时唤醒，其余严格 0 Token 静默。"
          }</p>
        </div>
      </section>
    </aside>
  `;
}

function renderTriggerChips(triggers: DocTriggers | null): string {
  if (!triggers) return "";
  const chips: string[] = [];
  if (triggers.files?.length) {
    chips.push(`<span class="chip chip-trigger">file: ${escapeHtml(triggers.files.slice(0, 2).join(", "))}${triggers.files.length > 2 ? "…" : ""}</span>`);
  }
  if (triggers.deps?.length) {
    chips.push(`<span class="chip chip-trigger">dep: ${escapeHtml(triggers.deps.slice(0, 2).join(", "))}${triggers.deps.length > 2 ? "…" : ""}</span>`);
  }
  if (triggers.errorPatterns?.length) {
    chips.push(`<span class="chip chip-trigger">err: ${triggers.errorPatterns.length}</span>`);
  }
  return chips.join("");
}

function renderListColumn(snap: VaultSnapshot): string {
  const filterTitle =
    state.searchQuery.trim()
      ? `搜索“${state.searchQuery.trim()}”`
      : state.filterKind === "fact"
        ? "环境事实卡"
        : state.filterKind === "wiki"
          ? "跨项目经验"
          : state.filterKind === "raw"
            ? "原始素材"
            : "全部记忆";

  if (state.filterKind === "raw") {
    return `
      <div class="g-list-col">
        <div class="g-list-header">
          <span class="g-list-title">${filterTitle}</span>
          <span class="g-list-sub">${snap.rawFiles.length} 项</span>
        </div>
        <div class="g-list-scroll">
          ${snap.rawFiles
            .map(
              (f) => `
            <button type="button" class="g-card ${state.selectedPath === f.path ? "selected" : ""}" data-action="select-doc" data-path="${escapeHtml(f.path)}">
              <div class="g-card-head">
                <span class="g-card-title mono">${escapeHtml(f.path.replace(/^raw\//, ""))}</span>
                <span class="pill pill-raw">Raw</span>
              </div>
              <div class="g-card-foot">
                <span class="mono">${escapeHtml(f.path)}</span>
                <span class="num">${Math.max(1, Math.round(f.sizeBytes / 1024))} KB</span>
              </div>
            </button>`,
            )
            .join("")}
        </div>
      </div>
    `;
  }

  if (state.searchQuery.trim() && state.searchResults) {
    return `
      <div class="g-list-col">
        <div class="g-list-header">
          <span class="g-list-title">${escapeHtml(filterTitle)}</span>
          <span class="g-list-sub">${state.searchResults.length} 条命中</span>
        </div>
        <div class="g-list-scroll">
          ${
            state.searchResults.length === 0
              ? `<div style="padding:20px 8px;color:var(--g-ink-muted);font-size:13px;">未找到相关记忆，试试换个关键词。</div>`
              : state.searchResults
                  .map(
                    (r) => `
                  <button type="button" class="g-card ${state.selectedPath === r.path ? "selected" : ""}" data-action="select-doc" data-path="${escapeHtml(r.path)}">
                    <div class="g-card-head">
                      <span class="g-card-title">${escapeHtml(r.title)}</span>
                      <span class="pill ${r.kind === "fact" ? "pill-fact" : "pill-wiki"}">${r.kind === "fact" ? "Fact" : "Wiki"}</span>
                    </div>
                    ${r.summary ? `<div class="g-card-summary">${escapeHtml(r.summary)}</div>` : ""}
                    ${r.snippet ? `<div class="g-card-snippet">${escapeHtml(r.snippet)}</div>` : ""}
                    <div class="g-card-foot">
                      <span class="mono">${escapeHtml(r.path)}</span>
                      <span class="num">相关度 ${r.score.toFixed(2)}</span>
                    </div>
                  </button>`,
                  )
                  .join("")
          }
        </div>
      </div>
    `;
  }

  const docs = getFilteredDocs();
  return `
    <div class="g-list-col">
      <div class="g-list-header">
        <span class="g-list-title">${filterTitle}</span>
        <span class="g-list-sub">${docs.length} 项</span>
      </div>
      <div class="g-list-scroll">
        ${
          docs.length === 0
            ? `<div style="padding:20px 8px;color:var(--g-ink-muted);font-size:13px;">当前分类下暂无条目。</div>`
            : docs
                .map(
                  (d) => `
                <button type="button" class="g-card ${state.selectedPath === d.path ? "selected" : ""}" data-action="select-doc" data-path="${escapeHtml(d.path)}">
                  <div class="g-card-head">
                    <span class="g-card-title">${escapeHtml(d.title)}</span>
                    <span class="pill ${d.kind === "fact" ? "pill-fact" : "pill-wiki"}">${d.kind === "fact" ? "Fact" : "Wiki"}</span>
                  </div>
                  ${d.summary ? `<div class="g-card-summary">${escapeHtml(d.summary)}</div>` : ""}
                  ${
                    d.triggers || d.tags.length
                      ? `<div class="chip-row">${renderTriggerChips(d.triggers)}${d.tags
                          .slice(0, 2)
                          .map((t) => `<span class="chip">#${escapeHtml(t)}</span>`)
                          .join("")}</div>`
                      : ""
                  }
                  <div class="g-card-foot">
                    <span class="mono">${escapeHtml(d.path)}</span>
                    <span class="num">${d.lineCount} 行${d.updatedAt ? ` · ${escapeHtml(d.updatedAt)}` : ""}</span>
                  </div>
                </button>`,
                )
                .join("")
        }
      </div>
    </div>
  `;
}

function renderEmptyCanvas(): string {
  return `
    <div class="g-empty-canvas">
      <div class="g-empty-inner">
        ${EMPTY_ART_SVG}
        <h2 class="g-empty-title">本地 Markdown 记忆库已就绪</h2>
        <p class="g-empty-sub">
          所有条目以纯文本保存在 <span class="mono">~/.locus/</span>，在 Antigravity、Qoder 与 Codex 之间实时共享。只记录高信噪比的环境事实与跨项目经验。
        </p>

        <div class="g-action-cards">
          <button type="button" class="g-action-card" data-action="new-fact">
            <div class="g-action-card-icon fact">${ICONS.fact}</div>
            <h3>创建环境事实卡</h3>
            <p>记录本地多版本 JDK / Node / Docker 镜像、代理或构建工具链配置，配置 triggers 后在对应仓库自动 1 行唤醒。</p>
            <span class="g-action-card-cta">新建 Fact Card ${ICONS.chevronRight}</span>
          </button>

          <button type="button" class="g-action-card" data-action="new-wiki">
            <div class="g-action-card-icon wiki">${ICONS.wiki}</div>
            <h3>创建跨项目经验页</h3>
            <p>沉淀跨仓库复发过的排查结论，附带 invalidate_when 失效条件，通过定期体检避免过期污染。</p>
            <span class="g-action-card-cta">新建 Wiki Page ${ICONS.chevronRight}</span>
          </button>
        </div>

        <div class="g-starter-strip">
          <span class="g-starter-label">或从常用结构模板开始</span>
          <div class="g-starter-pills">
            <button type="button" class="g-starter-pill" data-action="starter" data-template="maven">多版本 JDK / Maven 构建</button>
            <button type="button" class="g-starter-pill" data-action="starter" data-template="npm">Node / Bun 运行时配置</button>
            <button type="button" class="g-starter-pill" data-action="starter" data-template="wiki">Apple Silicon 原生构建避坑</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderEditor(snap: VaultSnapshot): string {
  const ed = state.editor!;
  const lineCount = ed.body ? ed.body.split("\n").length : 0;
  const overLimit = lineCount > snap.limits.maxLinesPerDoc;

  return `
    <div class="g-editor-wrap">
      <form class="g-editor-form" id="doc-editor-form">
        <div class="g-doc-top" style="padding-bottom:16px;">
          <div>
            <div class="g-doc-eyebrow">
              <span class="pill ${ed.kind === "fact" ? "pill-fact" : "pill-wiki"}">${ed.kind === "fact" ? "Fact Card" : "Wiki Page"}</span>
              <span class="g-doc-path">${ed.mode === "edit" ? escapeHtml(ed.existingPath ?? "") : `${ed.kind === "fact" ? "facts" : "wiki"}/${escapeHtml(ed.slug || "name")}.md`}</span>
            </div>
            <h2 class="g-doc-title" style="font-size:20px;">${ed.mode === "create" ? "新建记忆条目" : "编辑记忆条目"}</h2>
          </div>
          <div class="g-doc-actions">
            <button type="button" class="btn btn-ghost" data-action="cancel-edit">取消</button>
            <button type="submit" class="btn btn-primary" ${state.busy ? "disabled" : ""}>保存</button>
          </div>
        </div>

        ${
          ed.mode === "create"
            ? `<div class="g-field">
                <label>记忆类型</label>
                <div class="g-kind-switch">
                  <button type="button" class="g-kind-opt ${ed.kind === "fact" ? "active-fact" : ""}" data-action="editor-kind" data-kind="fact">
                    <span class="g-dot g-dot-green" style="margin:0;"></span>
                    <span>环境事实卡 · facts/</span>
                  </button>
                  <button type="button" class="g-kind-opt ${ed.kind === "wiki" ? "active-wiki" : ""}" data-action="editor-kind" data-kind="wiki">
                    <span class="g-dot g-dot-blue" style="margin:0;"></span>
                    <span>跨项目经验 · wiki/</span>
                  </button>
                </div>
              </div>`
            : ""
        }

        <div class="g-field-grid">
          <div class="g-field">
            <label>文件名标识 <span class="g-field-hint">自动补全 .md</span></label>
            <input id="ed-slug" class="g-input mono" type="text" placeholder="${ed.kind === "fact" ? "maven" : "grpc-arm64"}" value="${escapeHtml(ed.slug)}" ${ed.mode === "edit" ? "disabled" : ""} />
          </div>
          <div class="g-field">
            <label>标签 <span class="g-field-hint">逗号分隔</span></label>
            <input id="ed-tags" class="g-input" type="text" placeholder="java, maven, proxy" value="${escapeHtml(ed.tags)}" />
          </div>
        </div>

        <div class="g-field">
          <label>标题</label>
          <input id="ed-title" class="g-input" type="text" placeholder="简洁准确的条目名称" value="${escapeHtml(ed.title)}" />
        </div>

        <div class="g-field">
          <label>一句话摘要 <span class="g-field-hint">展示在目录与检索结果</span></label>
          <input id="ed-summary" class="g-input" type="text" placeholder="概括核心结论或适用范围" value="${escapeHtml(ed.summary)}" />
        </div>

        ${
          ed.kind === "wiki"
            ? `<div class="g-field">
                <label>失效条件 invalidate_when <span class="g-field-hint">定期体检复核依据</span></label>
                <input id="ed-invalidate" class="g-input" type="text" placeholder="例如：升级至 gRPC 1.65 以上后失效" value="${escapeHtml(ed.invalidateWhen)}" />
              </div>`
            : ""
        }

        <div class="g-form-card">
          <p class="g-form-card-title">确定性 Hook 触发器</p>
          <div class="g-field-grid">
            <div class="g-field">
              <label>特征文件 files</label>
              <input id="ed-t-files" class="g-input mono" type="text" placeholder="pom.xml, build.gradle" value="${escapeHtml(ed.triggerFiles)}" />
            </div>
            <div class="g-field">
              <label>项目依赖 deps</label>
              <input id="ed-t-deps" class="g-input mono" type="text" placeholder="grpc, protobuf, prisma" value="${escapeHtml(ed.triggerDeps)}" />
            </div>
          </div>
          <div class="g-field">
            <label>报错正则 errorPatterns <span class="g-field-hint">逗号分隔</span></label>
            <input id="ed-t-errors" class="g-input mono" type="text" placeholder="PKIX path building failed, Could not transfer artifact" value="${escapeHtml(ed.triggerErrors)}" />
          </div>
        </div>

        <div class="g-field">
          <label>
            <span>Markdown 正文</span>
            <span id="ed-line-counter" class="mono num" style="font-size:12px;color:${overLimit ? "var(--g-amber-ink)" : "var(--g-ink-muted)"}">${lineCount} / ${snap.limits.maxLinesPerDoc} 行${overLimit ? " · 超过软上限" : ""}</span>
          </label>
          <textarea id="ed-body" class="g-textarea" placeholder="编写精炼、可执行的配置事实或排障结论...">${escapeHtml(ed.body)}</textarea>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:4px;">
          <span class="g-field-hint">快捷键 ⌘S 保存，并自动同步 index.md、log.md 与 FTS5。</span>
          <div class="g-doc-actions">
            <button type="button" class="btn btn-ghost" data-action="cancel-edit">取消</button>
            <button type="submit" class="btn btn-primary" ${state.busy ? "disabled" : ""}>保存条目</button>
          </div>
        </div>
      </form>
    </div>
  `;
}

function renderDetailColumn(snap: VaultSnapshot): string {
  if (state.docLoading) {
    return `<section class="g-detail-col"><div class="g-detail-inner" style="color:var(--g-ink-muted);">正在读取条目内容…</div></section>`;
  }

  const doc = state.selectedDoc;
  if (!doc) {
    if (state.searchQuery.trim()) {
      return `
        <section class="g-detail-col">
          <div class="g-detail-empty">
            <div class="g-detail-empty-icon">${ICONS.search}</div>
            <h3>没有匹配的记忆</h3>
            <p>未找到与“${escapeHtml(state.searchQuery.trim())}”相关的条目，试试更换关键词或清空搜索。</p>
            <button type="button" class="btn" data-action="clear-search">清空搜索</button>
          </div>
        </section>
      `;
    }
    if (state.filterKind === "wiki") {
      return `
        <section class="g-detail-col">
          <div class="g-detail-empty">
            <div class="g-detail-empty-icon wiki">${ICONS.wiki}</div>
            <h3>暂无跨项目经验页</h3>
            <p>跨项目复发过的踩坑解法可以整理为 Wiki Page，附带失效条件，避免重复排障。</p>
            <button type="button" class="btn btn-primary" data-action="new-wiki">${ICONS.plus}<span>新建 Wiki Page</span></button>
          </div>
        </section>
      `;
    }
    if (state.filterKind === "fact") {
      return `
        <section class="g-detail-col">
          <div class="g-detail-empty">
            <div class="g-detail-empty-icon fact">${ICONS.fact}</div>
            <h3>暂无环境事实卡</h3>
            <p>记录内网镜像、代理与构建配置，命中项目特征文件或依赖时将自动 1 行唤醒。</p>
            <button type="button" class="btn btn-primary" data-action="new-fact">${ICONS.plus}<span>新建 Fact Card</span></button>
          </div>
        </section>
      `;
    }
    return `
      <section class="g-detail-col">
        <div class="g-detail-empty">
          <div class="g-detail-empty-icon">${ICONS.layers}</div>
          <h3>请选择一条记忆</h3>
          <p>从左侧列表中点击任意条目查看详情、唤醒条件与 Markdown 内容。</p>
        </div>
      </section>
    `;
  }

  const isRaw = doc.type === "raw";
  const overLines = !isRaw && doc.lineCount > snap.limits.maxLinesPerDoc;

  return `
    <section class="g-detail-col">
      <div class="g-detail-inner">
        <button type="button" class="btn btn-ghost btn-sm g-back-btn" data-action="mobile-back">
          ${ICONS.arrowLeft}
          <span>返回列表</span>
        </button>

        <div class="g-doc-top">
          <div style="min-width:0;flex:1;">
            <div class="g-doc-eyebrow">
              <span class="pill ${isRaw ? "pill-raw" : doc.kind === "fact" ? "pill-fact" : "pill-wiki"}">${isRaw ? "Raw" : doc.kind === "fact" ? "Fact Card" : "Wiki Page"}</span>
              <span class="g-doc-path">${escapeHtml(doc.path)}</span>
              <span class="mono num" style="font-size:12px;color:${overLines ? "var(--g-amber-ink)" : "var(--g-ink-muted)"}">${doc.lineCount} / ${snap.limits.maxLinesPerDoc} 行</span>
            </div>
            <h2 class="g-doc-title">${escapeHtml(doc.title)}</h2>
            ${doc.summary ? `<p class="g-doc-summary">${escapeHtml(doc.summary)}</p>` : ""}
          </div>

          <div class="g-doc-actions">
            ${
              state.canUpdateContext
                ? `<button type="button" class="btn btn-tonal btn-sm" data-action="attach-context" title="附加到下一条对话上下文">${ICONS.attach}<span>引用</span></button>`
                : ""
            }
            ${
              state.canOpenFileInPane && doc.fileUri
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="open-in-pane" title="在编辑器侧栏打开源文件">${ICONS.external}<span>源文件</span></button>`
                : ""
            }
            ${
              !isRaw
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-raw">${ICONS.code}<span>${state.showRawSource ? "预览" : "源码"}</span></button>
                   <button type="button" class="btn btn-sm" data-action="edit-doc">${ICONS.edit}<span>编辑</span></button>
                   <button type="button" class="btn btn-danger-ghost btn-sm" data-action="ask-delete" title="归档删除">${ICONS.trash}</button>`
                : ""
            }
          </div>
        </div>

        ${
          state.confirmDelete && !isRaw
            ? `<div class="g-delete-bar">
                <span>归档至 <span class="mono">.trash/</span>（保留 30 天）</span>
                <input id="delete-reason-input" type="text" placeholder="归档原因（例如：镜像已下线）" value="${escapeHtml(state.deleteReason)}" />
                <button type="button" class="btn btn-danger btn-sm" data-action="confirm-delete" ${state.busy ? "disabled" : ""}>确认归档</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-delete">取消</button>
              </div>`
            : ""
        }

        ${
          !isRaw
            ? `<div class="g-meta-panel">
                <div class="g-meta-row">
                  <span class="g-meta-key">更新时间</span>
                  <span class="mono num" style="font-size:12.5px;color:var(--g-ink-secondary);">${escapeHtml(doc.updatedAt ?? "-")}${doc.verifiedAt ? ` · 已验证 ${escapeHtml(doc.verifiedAt)}` : ""}</span>
                </div>
                ${
                  doc.tags.length > 0
                    ? `<div class="g-meta-row">
                        <span class="g-meta-key">标签</span>
                        <div class="chip-row">${doc.tags.map((t) => `<span class="chip">#${escapeHtml(t)}</span>`).join("")}</div>
                      </div>`
                    : ""
                }
                <div class="g-meta-row">
                  <span class="g-meta-key">唤醒条件</span>
                  ${
                    doc.triggers
                      ? `<div class="chip-row">
                          ${(doc.triggers.files ?? []).map((f) => `<span class="chip chip-trigger">file: ${escapeHtml(f)}</span>`).join("")}
                          ${(doc.triggers.deps ?? []).map((d) => `<span class="chip chip-trigger">dep: ${escapeHtml(d)}</span>`).join("")}
                          ${(doc.triggers.errorPatterns ?? []).map((e) => `<span class="chip chip-trigger">err: ${escapeHtml(e)}</span>`).join("")}
                        </div>`
                      : `<span style="font-size:12.5px;color:var(--g-ink-muted);">未配置触发器，通过主题目录或检索访问</span>`
                  }
                </div>
              </div>`
            : ""
        }

        ${
          !isRaw && doc.kind === "wiki"
            ? `<div class="g-callout">
                ${ICONS.alert}
                <div><strong>失效条件：</strong>${doc.invalidateWhen ? escapeHtml(doc.invalidateWhen) : "尚未填写 invalidate_when，建议在编辑时补充以便定期复核。"}</div>
              </div>`
            : ""
        }

        ${
          state.showRawSource || isRaw
            ? `<pre class="g-raw-pre">${escapeHtml(doc.raw)}</pre>`
            : `<article class="g-prose">${renderMarkdown(doc.body)}</article>`
        }
      </div>
    </section>
  `;
}

function renderLintView(snap: VaultSnapshot): string {
  const { lint } = snap;
  return `
    <div class="g-page-scroll">
      <div class="g-page-inner">
        <div class="g-doc-top">
          <div>
            <h2 class="g-doc-title" style="font-size:22px;">健康体检</h2>
            <p class="g-doc-summary">核查容量软上限、超长页面、90 天陈旧内容、潜在重复与索引一致性。</p>
          </div>
          <div class="g-doc-actions">
            <button type="button" class="btn" data-action="run-lint" ${state.busy ? "disabled" : ""}>重新体检</button>
            <button type="button" class="btn btn-primary" data-action="fix-index" ${state.busy ? "disabled" : ""}>修复并重建索引</button>
          </div>
        </div>

        <div class="g-kpi-row">
          <div class="g-kpi">
            <span class="g-kpi-label">环境事实卡</span>
            <span class="g-kpi-value">${lint.counts.facts}</span>
            <span class="g-kpi-sub">软上限 ${lint.limits.maxFacts}</span>
          </div>
          <div class="g-kpi">
            <span class="g-kpi-label">跨项目经验</span>
            <span class="g-kpi-value">${lint.counts.wiki}</span>
            <span class="g-kpi-sub">软上限 ${lint.limits.maxWiki}</span>
          </div>
          <div class="g-kpi">
            <span class="g-kpi-label">单页行数预算</span>
            <span class="g-kpi-value">${lint.limits.maxLinesPerDoc}</span>
            <span class="g-kpi-sub">陈旧阈值 ${lint.limits.staleDays} 天</span>
          </div>
          <div class="g-kpi">
            <span class="g-kpi-label">待关注问题</span>
            <span class="g-kpi-value" style="color:${lint.issues.length === 0 ? "var(--g-green-ink)" : lint.ok ? "var(--g-amber-ink)" : "var(--g-red-ink)"}">${lint.issues.length}</span>
            <span class="g-kpi-sub">${snap.ftsReady ? "FTS5 索引就绪" : "FTS5 待构建"}</span>
          </div>
        </div>

        ${
          lint.issues.length === 0
            ? `<div class="g-health-banner">
                ${ICONS.check}
                <div>
                  <div style="font-weight:600;margin-bottom:2px;">记忆库状态健康</div>
                  <div style="font-size:13px;">未发现超限、过期、重复或索引漂移问题。</div>
                </div>
              </div>`
            : `<div class="g-issue-stack">
                ${lint.issues
                  .map(
                    (issue) => `
                  <div class="g-issue-card ${issue.severity}">
                    <div style="min-width:0;">
                      <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap;">
                        <span class="chip mono" style="height:22px;font-size:11.5px;">${escapeHtml(issue.code)}</span>
                        ${issue.path ? `<span class="mono" style="font-size:12px;">${escapeHtml(issue.path)}</span>` : ""}
                      </div>
                      <div style="font-size:13.5px;">${escapeHtml(issue.message)}</div>
                    </div>
                    ${
                      issue.path && (issue.path.startsWith("facts/") || issue.path.startsWith("wiki/"))
                        ? `<button type="button" class="btn btn-sm" data-action="jump-doc" data-path="${escapeHtml(issue.path)}">定位条目</button>`
                        : ""
                    }
                  </div>`,
                  )
                  .join("")}
              </div>`
        }
      </div>
    </div>
  `;
}

function describeLogAction(entry: LogEntry): {
  verb: string;
  avatarClass: string;
  icon: string;
  category: Exclude<LogFilter, "all">;
} {
  const action = entry.action ?? "";
  const detail = entry.detail ?? "";
  if (action === "upsert") {
    const isCreate = detail.includes("action=created");
    return {
      verb: isCreate ? "新建记忆" : "更新记忆",
      avatarClass: "upsert",
      icon: isCreate ? ICONS.plus : ICONS.edit,
      category: "upsert",
    };
  }
  if (action === "delete") {
    return {
      verb: "归档删除",
      avatarClass: "delete",
      icon: ICONS.trash,
      category: "delete",
    };
  }
  if (action === "restore") {
    return {
      verb: "恢复记忆",
      avatarClass: "restore",
      icon: ICONS.restore,
      category: "delete",
    };
  }
  if (action === "purge") {
    return {
      verb: "彻底删除",
      avatarClass: "delete",
      icon: ICONS.trash,
      category: "delete",
    };
  }
  if (action === "rebuild") {
    return {
      verb: "重建索引",
      avatarClass: "rebuild",
      icon: ICONS.refresh,
      category: "system",
    };
  }
  if (action === "config") {
    return {
      verb: "更新配置",
      avatarClass: "config",
      icon: ICONS.sliders,
      category: "system",
    };
  }
  if (action === "init") {
    return {
      verb: "初始化记忆库",
      avatarClass: "init",
      icon: ICONS.folder,
      category: "system",
    };
  }
  return {
    verb: action || "记录变更",
    avatarClass: "init",
    icon: ICONS.history,
    category: "system",
  };
}

function formatSourceBadge(source?: string): { label: string; cls: string } {
  const s = (source ?? "").toLowerCase();
  if (s === "antigravity-ui") return { label: "Antigravity UI", cls: "antigravity" };
  if (s.includes("antigravity")) return { label: "Antigravity", cls: "antigravity" };
  if (s.includes("qoder")) return { label: "Qoder", cls: "qoder" };
  if (s.includes("codex")) return { label: "Codex", cls: "codex" };
  if (s === "installer") return { label: "安装器", cls: "" };
  if (s === "cli") return { label: "CLI", cls: "" };
  return { label: source || "system", cls: "" };
}

function formatLogDetails(detail?: string): string[] {
  if (!detail) return [];
  const parts = detail
    .split(/[;|]/)
    .map((p) => p.trim())
    .filter(Boolean);
  const chips: string[] = [];

  for (const part of parts) {
    if (part === "action=created" || part === "action=updated") {
      continue;
    }
    if (part.startsWith("created=")) {
      const items = part
        .slice("created=".length)
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      chips.push(`初始化 ${items.length} 项：${items.join("、")}`);
      continue;
    }
    if (part.startsWith("reason=")) {
      chips.push(`原因：${part.slice("reason=".length)}`);
      continue;
    }
    if (part.startsWith("trash=")) {
      chips.push(`回收站：${part.slice("trash=".length)}`);
      continue;
    }
    if (part.startsWith("from=")) {
      chips.push(`来源：${part.slice("from=".length)}`);
      continue;
    }
    if (part === "overwritten=true") {
      chips.push("覆盖原路径");
      continue;
    }
    if (part === "mode=expired") {
      chips.push("清理过期条目");
      continue;
    }
    if (part === "mode=all") {
      chips.push("清空回收站");
      continue;
    }
    if (part.startsWith("removed=")) {
      chips.push(`永久删除 ${part.slice("removed=".length)} 条`);
      continue;
    }
    if (part.startsWith("recallMode=")) {
      const mode = part.slice("recallMode=".length);
      chips.push(`唤醒策略：${mode === "strict" ? "Strict（严格静默）" : "Balanced（均衡主题）"}`);
      continue;
    }
    if (part.startsWith("docs=")) {
      chips.push(`索引条目：${part.slice("docs=".length)} 篇`);
      continue;
    }
    chips.push(part);
  }
  return chips;
}

function renderLogView(snap: VaultSnapshot): string {
  const allEntries = snap.recentLog;
  const counts = { all: allEntries.length, upsert: 0, delete: 0, system: 0 };
  for (const entry of allEntries) {
    const cat = describeLogAction(entry).category;
    counts[cat] += 1;
  }

  const filtered =
    state.logFilter === "all"
      ? allEntries
      : allEntries.filter((entry) => describeLogAction(entry).category === state.logFilter);

  // Group chronologically by date (YYYY-MM-DD)
  const groups: Array<{ day: string; items: LogEntry[] }> = [];
  for (const entry of filtered) {
    const day = entry.timestamp ? entry.timestamp.slice(0, 10) : "其他记录";
    const last = groups[groups.length - 1];
    if (last && last.day === day) {
      last.items.push(entry);
    } else {
      groups.push({ day, items: [entry] });
    }
  }

  return `
    <div class="g-page-scroll">
      <div class="g-page-inner">
        <div class="g-doc-top">
          <div>
            <h2 class="g-doc-title" style="font-size:22px;">审计日志</h2>
            <p class="g-doc-summary">按时间轴追踪 Antigravity、Qoder、Codex 与 CLI 的只追加写入流水。</p>
          </div>
          <div class="g-doc-actions">
            <button type="button" class="btn" data-action="refresh" ${state.busy ? "disabled" : ""}>${ICONS.refresh}<span>刷新日志</span></button>
          </div>
        </div>

        ${
          allEntries.length > 0
            ? `<div class="g-log-filters">
                <button type="button" class="g-filter-chip ${state.logFilter === "all" ? "active" : ""}" data-action="log-filter" data-log-filter="all">全部 <span class="num">${counts.all}</span></button>
                <button type="button" class="g-filter-chip ${state.logFilter === "upsert" ? "active" : ""}" data-action="log-filter" data-log-filter="upsert">记忆写入 <span class="num">${counts.upsert}</span></button>
                <button type="button" class="g-filter-chip ${state.logFilter === "delete" ? "active" : ""}" data-action="log-filter" data-log-filter="delete">归档与回收 <span class="num">${counts.delete}</span></button>
                <button type="button" class="g-filter-chip ${state.logFilter === "system" ? "active" : ""}" data-action="log-filter" data-log-filter="system">系统与索引 <span class="num">${counts.system}</span></button>
              </div>`
            : ""
        }

        ${
          filtered.length === 0
            ? `<div style="padding:40px 24px;border-radius:var(--g-radius-panel);background:var(--g-surface-container);text-align:center;color:var(--g-ink-secondary);">
                <div style="font-weight:600;color:var(--g-ink);margin-bottom:6px;">${allEntries.length === 0 ? "暂无变更记录" : "当前筛选下暂无日志"}</div>
                <div style="font-size:13px;">创建、编辑、归档或重建索引后，流水将自动记录到 <span class="mono">log.md</span>。</div>
              </div>`
            : groups
                .map(
                  (group) => `
                <section class="g-log-day-group">
                  <div class="g-log-day-head">
                    <span class="g-log-day-label">${escapeHtml(group.day)}</span>
                    <span class="g-log-day-count">${group.items.length} 条活动</span>
                  </div>
                  <div class="g-log-feed">
                    ${group.items
                      .map((entry) => {
                        if (!entry.timestamp) {
                          return `<div class="g-activity-row"><div class="g-activity-avatar init">${ICONS.history}</div><div class="g-activity-main"><span class="mono" style="font-size:12.5px;overflow-wrap:anywhere;">${escapeHtml(entry.raw)}</span></div><div></div></div>`;
                        }
                        const meta = describeLogAction(entry);
                        const src = formatSourceBadge(entry.source);
                        const timeOnly = entry.timestamp.slice(11) || entry.timestamp;
                        const detailChips = formatLogDetails(entry.detail);
                        const targetLabel = entry.target === "." ? shortenHome(snap.vault) : (entry.target ?? "");
                        const clickable =
                          entry.target &&
                          (entry.target.startsWith("facts/") || entry.target.startsWith("wiki/")) &&
                          snap.docs.some((d) => d.path === entry.target);

                        return `
                          <article class="g-activity-row">
                            <div class="g-activity-avatar ${meta.avatarClass}">${meta.icon}</div>
                            <div class="g-activity-main">
                              <div class="g-activity-headline">
                                <span class="g-activity-verb">${escapeHtml(meta.verb)}</span>
                                ${
                                  clickable
                                    ? `<button type="button" class="g-activity-target-btn" data-action="jump-doc" data-path="${escapeHtml(entry.target!)}">${escapeHtml(targetLabel)}${ICONS.chevronRight}</button>`
                                    : targetLabel
                                      ? `<span class="g-activity-target-text">${escapeHtml(targetLabel)}</span>`
                                      : ""
                                }
                              </div>
                              ${
                                detailChips.length > 0
                                  ? `<div class="g-activity-details">${detailChips
                                      .map((c) => `<span class="g-activity-detail-chip">${escapeHtml(c)}</span>`)
                                      .join("")}</div>`
                                  : ""
                              }
                            </div>
                            <div class="g-activity-meta">
                              <span class="g-activity-time">${escapeHtml(timeOnly)}</span>
                              <span class="g-source-pill ${src.cls}">${escapeHtml(src.label)}</span>
                            </div>
                          </article>
                        `;
                      })
                      .join("")}
                  </div>
                </section>`,
                )
                .join("")
        }
      </div>
    </div>
  `;
}

function renderTrashRetentionPill(item: TrashItem): string {
  if (item.expired) {
    return `<span class="pill pill-danger">已到期</span>`;
  }
  if (item.daysRemaining <= 5) {
    return `<span class="pill pill-warn num">剩余 ${item.daysRemaining} 天</span>`;
  }
  return `<span class="pill pill-neutral num">剩余 ${item.daysRemaining} 天</span>`;
}

function renderTrashView(snap: VaultSnapshot): string {
  const items = getTrashItems(snap);
  const retentionDays = snap.config.trashRetentionDays;

  if (items.length === 0) {
    return `
      <div class="g-empty-canvas">
        <div class="g-detail-empty" style="min-height:auto;max-width:480px;">
          <div class="g-detail-empty-icon">${ICONS.trashNav}</div>
          <h3>回收站为空</h3>
          <p>归档删除的记忆条目会在 <span class="mono">.trash/</span> 中保留 ${retentionDays} 天，期间可随时预览或恢复，且不计入容量上限与 FTS5 检索。</p>
          <button type="button" class="btn" data-action="nav-filter" data-kind="all">返回全部记忆</button>
        </div>
      </div>
    `;
  }

  const expiredCount = items.filter((i) => i.expired).length;
  const item = state.selectedTrash;

  const detailHtml = state.trashLoading
    ? `<section class="g-detail-col"><div class="g-detail-inner" style="color:var(--g-ink-muted);">正在读取回收站条目…</div></section>`
    : !item
      ? `<section class="g-detail-col">
          <div class="g-detail-empty">
            <div class="g-detail-empty-icon">${ICONS.trashNav}</div>
            <h3>请选择一条回收记录</h3>
            <p>点击左侧条目预览完整 Markdown 内容，或执行恢复与彻底删除。</p>
          </div>
        </section>`
      : `<section class="g-detail-col">
          <div class="g-detail-inner">
            <button type="button" class="btn btn-ghost btn-sm g-back-btn" data-action="mobile-back">
              ${ICONS.arrowLeft}
              <span>返回回收站</span>
            </button>

            <div class="g-doc-top">
              <div style="min-width:0;flex:1;">
                <div class="g-doc-eyebrow">
                  <span class="pill ${item.kind === "fact" ? "pill-fact" : "pill-wiki"}">${item.kind === "fact" ? "Fact Card" : "Wiki Page"}</span>
                  ${renderTrashRetentionPill(item)}
                  ${item.conflictExists ? `<span class="pill pill-warn">同名冲突</span>` : ""}
                  <span class="g-doc-path">${escapeHtml(item.originalPath)}</span>
                  <span class="mono num" style="font-size:12px;color:var(--g-ink-muted);">${item.lineCount} 行</span>
                </div>
                <h2 class="g-doc-title">${escapeHtml(item.title)}</h2>
                ${item.summary ? `<p class="g-doc-summary">${escapeHtml(item.summary)}</p>` : ""}
              </div>

              <div class="g-doc-actions">
                <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-trash-raw">${ICONS.code}<span>${state.trashShowRaw ? "预览" : "源码"}</span></button>
                <button type="button" class="btn btn-primary btn-sm" data-action="restore-trash" ${state.busy ? "disabled" : ""}>${ICONS.restore}<span>恢复</span></button>
                <button type="button" class="btn btn-danger-ghost btn-sm" data-action="ask-purge-trash" ${state.busy ? "disabled" : ""} title="彻底删除">${ICONS.trash}</button>
              </div>
            </div>

            ${
              state.confirmRestoreConflict
                ? `<div class="g-conflict-bar">
                    <div class="g-conflict-text">
                      ${ICONS.alert}
                      <span>原路径 <span class="mono">${escapeHtml(item.originalPath)}</span> 已存在新条目，请选择恢复方式：</span>
                    </div>
                    <div class="g-doc-actions">
                      <button type="button" class="btn btn-primary btn-sm" data-action="restore-trash-rename" ${state.busy ? "disabled" : ""}>另存为新条目</button>
                      <button type="button" class="btn btn-danger btn-sm" data-action="restore-trash-overwrite" ${state.busy ? "disabled" : ""}>覆盖原路径</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-restore-conflict">取消</button>
                    </div>
                  </div>`
                : ""
            }

            ${
              state.confirmPurge
                ? `<div class="g-delete-bar">
                    <span>彻底删除 <span class="mono">${escapeHtml(item.originalPath)}</span> 后将无法恢复</span>
                    <div class="g-doc-actions" style="margin-left:auto;">
                      <button type="button" class="btn btn-danger btn-sm" data-action="confirm-purge-trash" ${state.busy ? "disabled" : ""}>确认彻底删除</button>
                      <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-purge-trash">取消</button>
                    </div>
                  </div>`
                : ""
            }

            <div class="g-meta-panel">
              <div class="g-meta-row">
                <span class="g-meta-key">原路径</span>
                <span class="mono" style="font-size:12.5px;color:var(--g-ink-secondary);">${escapeHtml(item.originalPath)}${item.conflictExists ? ` <span style="color:var(--g-amber-ink);font-family:var(--g-font);">· 当前已存在同名文件</span>` : ""}</span>
              </div>
              <div class="g-meta-row">
                <span class="g-meta-key">归档时间</span>
                <span class="mono num" style="font-size:12.5px;color:var(--g-ink-secondary);">${escapeHtml(item.deletedAt)}</span>
              </div>
              <div class="g-meta-row">
                <span class="g-meta-key">保留状态</span>
                <span style="font-size:12.5px;color:${item.expired ? "var(--g-red-ink)" : "var(--g-ink-secondary)"};">${
                  item.expired
                    ? `已超过 ${retentionDays} 天保留期，可随时清理`
                    : `剩余 ${item.daysRemaining} 天（默认保留 ${retentionDays} 天）`
                }</span>
              </div>
              ${
                item.reason
                  ? `<div class="g-meta-row">
                      <span class="g-meta-key">归档原因</span>
                      <span style="font-size:13px;color:var(--g-ink);">${escapeHtml(item.reason)}</span>
                    </div>`
                  : ""
              }
              <div class="g-meta-row">
                <span class="g-meta-key">回收文件</span>
                <span class="mono" style="font-size:12px;color:var(--g-ink-muted);overflow-wrap:anywhere;">${escapeHtml(item.trashPath)}</span>
              </div>
              ${
                item.tags.length > 0
                  ? `<div class="g-meta-row">
                      <span class="g-meta-key">标签</span>
                      <div class="chip-row">${item.tags.map((t) => `<span class="chip">#${escapeHtml(t)}</span>`).join("")}</div>
                    </div>`
                  : ""
              }
            </div>

            ${
              state.trashShowRaw
                ? `<pre class="g-raw-pre">${escapeHtml(item.raw)}</pre>`
                : `<article class="g-prose">${renderMarkdown(item.body)}</article>`
            }
          </div>
        </section>`;

  return `
    <div class="g-split ${state.mobileShowDetail ? "mobile-detail" : ""}">
      <div class="g-list-col">
        <div class="g-list-header">
          <div>
            <span class="g-list-title">回收站</span>
            <span class="g-list-sub" style="margin-left:6px;">${items.length} 项</span>
          </div>
          <div class="g-doc-actions">
            ${
              expiredCount > 0
                ? `<button type="button" class="btn btn-ghost btn-sm" data-action="prune-expired-trash" ${state.busy ? "disabled" : ""}>清理过期 (${expiredCount})</button>`
                : ""
            }
            <button type="button" class="btn btn-danger-ghost btn-sm" data-action="ask-empty-trash" ${state.busy ? "disabled" : ""}>清空</button>
          </div>
        </div>

        ${
          state.confirmEmptyTrash
            ? `<div class="g-trash-confirm-strip">
                <span>永久清空全部 ${items.length} 条回收记录？操作不可撤销。</span>
                <div class="g-doc-actions">
                  <button type="button" class="btn btn-danger btn-sm" data-action="confirm-empty-trash" ${state.busy ? "disabled" : ""}>确认清空</button>
                  <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-empty-trash">取消</button>
                </div>
              </div>`
            : `<div class="g-trash-note">保留 ${retentionDays} 天 · 不计入容量与检索</div>`
        }

        <div class="g-list-scroll">
          ${items
            .map(
              (t) => `
            <button type="button" class="g-card ${state.selectedTrashPath === t.trashPath ? "selected" : ""}" data-action="select-trash" data-trash-path="${escapeHtml(t.trashPath)}">
              <div class="g-card-head">
                <span class="g-card-title">${escapeHtml(t.title)}</span>
                <span class="pill ${t.kind === "fact" ? "pill-fact" : "pill-wiki"}">${t.kind === "fact" ? "Fact" : "Wiki"}</span>
              </div>
              ${t.summary ? `<div class="g-card-summary">${escapeHtml(t.summary)}</div>` : ""}
              <div class="chip-row">
                ${renderTrashRetentionPill(t)}
                ${t.conflictExists ? `<span class="pill pill-warn">同名冲突</span>` : ""}
                ${t.reason ? `<span class="chip" title="${escapeHtml(t.reason)}">${escapeHtml(t.reason.length > 20 ? `${t.reason.slice(0, 20)}…` : t.reason)}</span>` : ""}
              </div>
              <div class="g-card-foot">
                <span class="mono">${escapeHtml(t.originalPath)}</span>
                <span class="num">${escapeHtml(t.deletedAt.slice(0, 16))}</span>
              </div>
            </button>`,
            )
            .join("")}
        </div>
      </div>
      ${detailHtml}
    </div>
  `;
}

function renderStage(snap: VaultSnapshot): string {
  if (state.tab === "lint") {
    return renderLintView(snap);
  }
  if (state.tab === "log") {
    return renderLogView(snap);
  }
  if (state.tab === "trash") {
    return renderTrashView(snap);
  }
  if (state.editor) {
    return renderEditor(snap);
  }

  const totalEntries = snap.docs.length + snap.rawFiles.length;
  if (totalEntries === 0 && !state.searchQuery.trim()) {
    return renderEmptyCanvas();
  }

  return `
    <div class="g-split ${state.mobileShowDetail ? "mobile-detail" : ""}">
      ${renderListColumn(snap)}
      ${renderDetailColumn(snap)}
    </div>
  `;
}

function render(): void {
  const activeEl = document.activeElement as HTMLInputElement | HTMLTextAreaElement | null;
  const activeId = activeEl?.id || null;
  const selStart = activeEl && "selectionStart" in activeEl ? activeEl.selectionStart : null;
  const selEnd = activeEl && "selectionEnd" in activeEl ? activeEl.selectionEnd : null;

  const snap = state.snapshot;
  if (state.loading || !snap) {
    root.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--g-ink-muted);gap:12px;">
        ${LOGO_SVG}
        <span>正在加载 Locus…</span>
      </div>
    `;
    return;
  }

  root.innerHTML = `
    ${renderHeader()}
    ${renderCompactTabs(snap)}
    <div class="g-shell">
      ${renderRail(snap)}
      <main class="g-stage">${renderStage(snap)}</main>
    </div>
    ${
      state.toast
        ? `<div class="g-snackbar ${state.toast.tone}" role="status">
            <div class="g-snackbar-body">
              ${state.toast.tone === "info" ? ICONS.check : ICONS.alert}
              <span>${escapeHtml(state.toast.text)}</span>
            </div>
            <button type="button" class="btn btn-icon" style="width:28px;height:28px;" data-action="dismiss-toast" aria-label="关闭提示">${ICONS.close}</button>
          </div>`
        : ""
    }
  `;

  bindEvents();

  if (activeId) {
    const restored = document.getElementById(activeId) as HTMLInputElement | HTMLTextAreaElement | null;
    if (restored) {
      restored.focus({ preventScroll: true });
      if (selStart !== null && selEnd !== null && "setSelectionRange" in restored) {
        try {
          restored.setSelectionRange(selStart, selEnd);
        } catch {
          // Ignore inputs that do not support selection ranges
        }
      }
    }
  }
}

function bindEvents(): void {
  const searchEl = document.getElementById("vault-search") as HTMLInputElement | null;
  if (searchEl) {
    searchEl.addEventListener("input", () => {
      state.searchQuery = searchEl.value;
      window.clearTimeout(searchDebounce);
      searchDebounce = window.setTimeout(() => {
        void runSearch(state.searchQuery);
      }, 140);
    });
  }

  const deleteInput = document.getElementById("delete-reason-input") as HTMLInputElement | null;
  if (deleteInput) {
    deleteInput.addEventListener("input", () => {
      state.deleteReason = deleteInput.value;
    });
  }

  const editorForm = document.getElementById("doc-editor-form") as HTMLFormElement | null;
  if (editorForm && state.editor) {
    const syncField = (id: string, onChange: (val: string) => void) => {
      const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | null;
      if (!el) return;
      el.addEventListener("input", () => onChange(el.value));
    };

    syncField("ed-slug", (v) => {
      if (state.editor) state.editor.slug = v;
    });
    syncField("ed-title", (v) => {
      if (state.editor) state.editor.title = v;
    });
    syncField("ed-summary", (v) => {
      if (state.editor) state.editor.summary = v;
    });
    syncField("ed-tags", (v) => {
      if (state.editor) state.editor.tags = v;
    });
    syncField("ed-invalidate", (v) => {
      if (state.editor) state.editor.invalidateWhen = v;
    });
    syncField("ed-t-files", (v) => {
      if (state.editor) state.editor.triggerFiles = v;
    });
    syncField("ed-t-deps", (v) => {
      if (state.editor) state.editor.triggerDeps = v;
    });
    syncField("ed-t-errors", (v) => {
      if (state.editor) state.editor.triggerErrors = v;
    });
    syncField("ed-body", (v) => {
      if (state.editor) {
        state.editor.body = v;
        const counter = document.getElementById("ed-line-counter");
        const maxLines = state.snapshot?.limits.maxLinesPerDoc ?? 120;
        if (counter) {
          const lines = v ? v.split("\n").length : 0;
          const over = lines > maxLines;
          counter.textContent = `${lines} / ${maxLines} 行${over ? " · 超过软上限" : ""}`;
          counter.style.color = over ? "var(--g-amber-ink)" : "var(--g-ink-muted)";
        }
      }
    });

    editorForm.addEventListener("submit", (e) => {
      e.preventDefault();
      void saveEditor();
    });
  }
}

root.addEventListener("click", (event) => {
  const target = event.target as HTMLElement | null;
  if (!target) return;

  const extLink = target.closest<HTMLAnchorElement>("a[data-ext-link]");
  if (extLink) {
    event.preventDefault();
    const href = extLink.dataset.extLink;
    if (href && state.canOpenLinks) {
      void app.openLink({ url: href });
    }
    return;
  }

  const btn = target.closest<HTMLElement>("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;

  switch (action) {
    case "tab": {
      const next = btn.dataset.tab as TabName | undefined;
      if (next) {
        clearInfoToast();
        state.tab = next;
        state.editor = null;
        state.mobileShowDetail = false;
        if (next === "trash") {
          void syncTrashSelection(false);
        } else {
          render();
        }
      }
      break;
    }
    case "nav-filter": {
      const next = btn.dataset.kind as FilterKind | undefined;
      if (next) {
        clearInfoToast();
        state.tab = "browse";
        state.filterKind = next;
        state.editor = null;
        state.mobileShowDetail = false;
        if (state.searchQuery.trim()) {
          void runSearch(state.searchQuery);
        } else {
          void syncSelectionToVisible(false);
        }
      }
      break;
    }
    case "log-filter": {
      const next = btn.dataset.logFilter as LogFilter | undefined;
      if (next) {
        state.logFilter = next;
        render();
      }
      break;
    }
    case "clear-search": {
      state.searchQuery = "";
      state.searchResults = null;
      void syncSelectionToVisible(false);
      break;
    }
    case "select-doc": {
      const rel = btn.dataset.path;
      if (rel) void loadDocument(rel, true);
      break;
    }
    case "jump-doc": {
      const rel = btn.dataset.path;
      if (rel) {
        state.tab = "browse";
        state.filterKind = "all";
        void loadDocument(rel, true);
      }
      break;
    }
    case "mobile-back": {
      state.mobileShowDetail = false;
      state.editor = null;
      render();
      break;
    }
    case "refresh": {
      void refreshSnapshot();
      break;
    }
    case "new-fact": {
      openCreateEditor("fact");
      break;
    }
    case "new-wiki": {
      openCreateEditor("wiki");
      break;
    }
    case "starter": {
      const tpl = btn.dataset.template;
      const kind = tpl === "wiki" ? "wiki" : "fact";
      openCreateEditor(kind, tpl);
      break;
    }
    case "editor-kind": {
      const k = btn.dataset.kind;
      if (state.editor && (k === "fact" || k === "wiki")) {
        state.editor.kind = k;
        render();
      }
      break;
    }
    case "edit-doc": {
      if (state.selectedDoc) openEditEditor(state.selectedDoc);
      break;
    }
    case "cancel-edit": {
      state.editor = null;
      render();
      break;
    }
    case "toggle-raw": {
      state.showRawSource = !state.showRawSource;
      render();
      break;
    }
    case "ask-delete": {
      state.confirmDelete = true;
      render();
      break;
    }
    case "cancel-delete": {
      state.confirmDelete = false;
      state.deleteReason = "";
      render();
      break;
    }
    case "confirm-delete": {
      void confirmSoftDelete();
      break;
    }
    case "select-trash": {
      const tp = btn.dataset.trashPath;
      if (tp) void loadTrashItem(tp, true);
      break;
    }
    case "toggle-trash-raw": {
      state.trashShowRaw = !state.trashShowRaw;
      render();
      break;
    }
    case "restore-trash": {
      void restoreSelectedTrash("normal");
      break;
    }
    case "restore-trash-rename": {
      void restoreSelectedTrash("rename");
      break;
    }
    case "restore-trash-overwrite": {
      void restoreSelectedTrash("overwrite");
      break;
    }
    case "cancel-restore-conflict": {
      state.confirmRestoreConflict = false;
      render();
      break;
    }
    case "ask-purge-trash": {
      state.confirmPurge = true;
      state.confirmRestoreConflict = false;
      render();
      break;
    }
    case "cancel-purge-trash": {
      state.confirmPurge = false;
      render();
      break;
    }
    case "confirm-purge-trash": {
      void confirmPurgeSelectedTrash();
      break;
    }
    case "ask-empty-trash": {
      state.confirmEmptyTrash = true;
      render();
      break;
    }
    case "cancel-empty-trash": {
      state.confirmEmptyTrash = false;
      render();
      break;
    }
    case "confirm-empty-trash": {
      void emptyTrashAction(false);
      break;
    }
    case "prune-expired-trash": {
      void emptyTrashAction(true);
      break;
    }
    case "run-lint": {
      void runLint(false);
      break;
    }
    case "fix-index": {
      void runLint(true);
      break;
    }
    case "recall-mode": {
      const mode = btn.dataset.mode;
      if (mode === "balanced" || mode === "strict") {
        void setRecallMode(mode);
      }
      break;
    }
    case "attach-context": {
      if (state.selectedDoc) void attachDocToConversation(state.selectedDoc);
      break;
    }
    case "open-in-pane": {
      if (state.selectedDoc) void openFileInAuxPane(state.selectedDoc);
      break;
    }
    case "dismiss-toast": {
      state.toast = null;
      render();
      break;
    }
  }
});

window.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && state.editor) {
    e.preventDefault();
    void saveEditor();
    return;
  }
  if (
    e.key === "/" &&
    !state.editor &&
    document.activeElement?.tagName !== "INPUT" &&
    document.activeElement?.tagName !== "TEXTAREA"
  ) {
    e.preventDefault();
    document.getElementById("vault-search")?.focus();
  }
});

function applyHostContext(ctx: ReturnType<App["getHostContext"]>): void {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute("data-theme", ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

async function boot(): Promise<void> {
  app.ontoolinput = () => {
    render();
  };

  app.ontoolresult = (result) => {
    receivedInitialToolResult = true;
    try {
      const structured = extractStructured(result);
      if (structured && "vault" in structured) {
        void applySnapshot(structured as unknown as VaultSnapshot, true);
      }
    } catch (err) {
      state.loading = false;
      showToast("error", (err as Error).message);
    }
  };

  app.onhostcontextchanged = (ctx) => {
    applyHostContext(ctx);
  };

  render();

  await app.connect();
  applyHostContext(app.getHostContext());

  const caps = app.getHostCapabilities();
  state.canUpdateContext = Boolean(caps?.updateModelContext);
  state.canOpenFileInPane = Boolean(caps?.updateModelContext || caps?.message);
  state.canOpenLinks = Boolean(caps?.openLinks);

  window.setTimeout(() => {
    if (!receivedInitialToolResult && !state.snapshot) {
      void refreshSnapshot();
    }
  }, 300);
}

void boot();
