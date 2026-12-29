export type DocKind = "fact" | "wiki";
export type QueryKind = DocKind | "all";
export type RecallMode = "balanced" | "strict";

export interface DocTriggers {
  files?: string[];
  deps?: string[];
  errorPatterns?: string[];
}

export type FactTriggers = DocTriggers;

export interface DocFrontmatter {
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags?: string[];
  triggers?: DocTriggers;
  invalidate_when?: string;
  verified_at?: string;
  updated_at?: string;
  extra?: Record<string, string | string[]>;
}

export interface WikiDoc {
  path: string;
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  triggers?: DocTriggers;
  invalidateWhen?: string;
  verifiedAt?: string;
  updatedAt?: string;
  extra?: Record<string, string | string[]>;
  body: string;
  raw: string;
  revision: string;
  lineCount: number;
  mtimeMs: number;
}

export interface WikiConfig {
  maxFacts: number;
  maxWiki: number;
  maxLinesPerDoc: number;
  staleDays: number;
  trashRetentionDays: number;
  recallMode: RecallMode;
  maxTopicHintChars: number;
}

export type GuardrailWarningCode =
  | "MAX_FACTS_EXCEEDED"
  | "MAX_WIKI_EXCEEDED"
  | "DOC_TOO_LONG"
  | "MISSING_INVALIDATE_WHEN"
  | "MISSING_SUMMARY"
  | "POSSIBLE_DUPLICATE"
  | "SIGNIFICANT_CONTENT_REMOVAL";

export interface GuardrailWarning {
  code: GuardrailWarningCode;
  message: string;
  relatedPaths?: string[];
}

export interface UpsertMetaInput {
  id?: string;
  tags?: string[];
  triggers?: FactTriggers;
  invalidate_when?: string;
  verified_at?: string;
  updated_at?: string;
  source?: string;
  extra?: Record<string, string | string[]>;
}

export interface UpsertInput {
  path: string;
  title: string;
  summary: string;
  content: string;
  expectedRevision?: string;
  meta?: UpsertMetaInput;
}

export interface UpsertResult {
  doc: WikiDoc;
  action: "created" | "updated";
  warnings: GuardrailWarning[];
}

export interface DeleteResult {
  path: string;
  trashPath: string;
  reason: string;
}

export interface TrashItem {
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

export interface TrashItemDetail extends TrashItem {
  body: string;
  raw: string;
}

export interface RestoreTrashResult {
  trashPath: string;
  restoredPath: string;
  overwritten: boolean;
  doc: WikiDoc;
}

export interface SearchResult {
  path: string;
  id: string;
  kind: DocKind;
  title: string;
  summary: string;
  tags: string[];
  invalidate_when?: string;
  verified_at?: string;
  updated_at?: string;
  stale?: boolean;
  score: number;
  snippet: string;
}

export interface DetectionMatch {
  factId: string;
  docKind: DocKind;
  path: string;
  title: string;
  summary: string;
  matchedBy: "file" | "dep" | "error";
  matchedValue: string;
}

export type LintSeverity = "error" | "warn" | "info";

export interface LintIssue {
  code: string;
  severity: LintSeverity;
  path?: string;
  message: string;
  relatedPaths?: string[];
}

export interface LintReport {
  rootDir: string;
  checkedAt: string;
  counts: {
    facts: number;
    wiki: number;
    raw: number;
  };
  limits: {
    maxFacts: number;
    maxWiki: number;
    maxLinesPerDoc: number;
    staleDays: number;
  };
  issues: LintIssue[];
  ok: boolean;
}
