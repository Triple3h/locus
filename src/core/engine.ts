import { loadConfig } from "./config.js";
import { evaluateUpsertGuardrails } from "./guardrails.js";
import { appendLog, FtsIndex, regenerateIndexMd } from "./indexer.js";
import { runLint } from "./lint.js";
import {
  getDoc,
  initStore,
  listDocs,
  readAllowedFile,
  softDeleteDocFile,
  writeDocFile,
} from "./store.js";
import type {
  DeleteResult,
  LintReport,
  QueryKind,
  SearchResult,
  UpsertInput,
  UpsertResult,
  WikiDoc,
} from "./types.js";

export class WikiEngine {
  readonly rootDir: string;
  readonly fts: FtsIndex;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.fts = new FtsIndex(rootDir);
  }

  init(options: { withExamples?: boolean; source?: string } = {}): {
    rootDir: string;
    created: string[];
  } {
    const result = initStore(this.rootDir, { withExamples: options.withExamples });
    const docs = listDocs(this.rootDir, "all");
    const idx = regenerateIndexMd(this.rootDir, docs);
    if (idx.changed && !result.created.includes("index.md")) {
      result.created.push("index.md");
    }
    this.fts.rebuild(docs);
    if (result.created.length > 0) {
      appendLog(
        this.rootDir,
        "init",
        ".",
        options.source ?? "cli",
        `created=${result.created.join(",")}`,
      );
    }
    return result;
  }

  list(kind: QueryKind = "all"): WikiDoc[] {
    return listDocs(this.rootDir, kind);
  }

  get(relPath: string): WikiDoc | null {
    return getDoc(this.rootDir, relPath);
  }

  readFile(relPath: string): { path: string; content: string } | null {
    return readAllowedFile(this.rootDir, relPath);
  }

  search(query: string, kind: QueryKind = "all", limit = 10): SearchResult[] {
    return this.fts.search(query, kind, limit);
  }

  upsert(input: UpsertInput): UpsertResult {
    const { doc, action } = writeDocFile(this.rootDir, input);
    const allDocs = listDocs(this.rootDir, "all");
    const config = loadConfig(this.rootDir);

    regenerateIndexMd(this.rootDir, allDocs);
    this.fts.upsertDoc(doc);
    appendLog(
      this.rootDir,
      "upsert",
      doc.path,
      input.meta?.source ?? "cli",
      `action=${action}`,
    );

    const warnings = evaluateUpsertGuardrails(doc, allDocs, config, action);
    return { doc, action, warnings };
  }

  delete(relPath: string, reason: string, source = "cli"): DeleteResult {
    const result = softDeleteDocFile(this.rootDir, relPath, reason);
    const allDocs = listDocs(this.rootDir, "all");

    regenerateIndexMd(this.rootDir, allDocs);
    this.fts.deleteDoc(result.path);
    appendLog(
      this.rootDir,
      "delete",
      result.path,
      source,
      `reason=${result.reason}; trash=${result.trashPath}`,
    );
    return result;
  }

  rebuildIndex(source = "cli"): { docCount: number; indexChanged: boolean } {
    const docs = listDocs(this.rootDir, "all");
    const idx = regenerateIndexMd(this.rootDir, docs);
    const docCount = this.fts.rebuild(docs);
    appendLog(this.rootDir, "rebuild", "index.md", source, `docs=${docCount}`);
    return { docCount, indexChanged: idx.changed };
  }

  lint(options: { now?: Date; fixIndex?: boolean } = {}): LintReport {
    return runLint(this.rootDir, options);
  }
}
