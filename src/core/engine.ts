import { loadConfig } from "./config.js";
import { evaluateUpsertGuardrails } from "./guardrails.js";
import { appendLog, FtsIndex, regenerateIndexMd } from "./indexer.js";
import { isWikiStale, runLint } from "./lint.js";
import {
  emptyTrashDir,
  getDoc,
  getTrashItem,
  initStore,
  listDocs,
  listTrashItems,
  purgeTrashFile,
  readAllowedFile,
  restoreTrashFile,
  softDeleteDocFile,
  writeDocFile,
} from "./store.js";
import type {
  DeleteResult,
  LintReport,
  QueryKind,
  RestoreTrashResult,
  SearchResult,
  TrashItem,
  TrashItemDetail,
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

  readFile(relPath: string): { path: string; content: string; revision: string } | null {
    return readAllowedFile(this.rootDir, relPath);
  }

  search(query: string, kind: QueryKind = "all", limit = 10, now = new Date()): SearchResult[] {
    const config = loadConfig(this.rootDir);
    return this.fts.search(query, kind, limit).map((item) => {
      if (
        isWikiStale(
          { kind: item.kind, verifiedAt: item.verified_at, updatedAt: item.updated_at },
          config.staleDays,
          now,
        )
      ) {
        return { ...item, stale: true };
      }
      return item;
    });
  }

  upsert(input: UpsertInput): UpsertResult {
    const { doc, action, previousDoc } = writeDocFile(this.rootDir, input);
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

    const warnings = evaluateUpsertGuardrails(doc, allDocs, config, action, previousDoc);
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

  listTrash(now?: Date): TrashItem[] {
    const config = loadConfig(this.rootDir);
    return listTrashItems(this.rootDir, config.trashRetentionDays, now);
  }

  getTrash(trashPath: string, now?: Date): TrashItemDetail | null {
    const config = loadConfig(this.rootDir);
    return getTrashItem(this.rootDir, trashPath, config.trashRetentionDays, now);
  }

  restoreTrash(
    trashPath: string,
    options: {
      targetPath?: string;
      overwrite?: boolean;
      renameOnConflict?: boolean;
      source?: string;
    } = {},
  ): RestoreTrashResult {
    const result = restoreTrashFile(this.rootDir, trashPath, options);
    const allDocs = listDocs(this.rootDir, "all");

    regenerateIndexMd(this.rootDir, allDocs);
    this.fts.upsertDoc(result.doc);
    appendLog(
      this.rootDir,
      "restore",
      result.restoredPath,
      options.source ?? "cli",
      `from=${result.trashPath}${result.overwritten ? "; overwritten=true" : ""}`,
    );
    return result;
  }

  purgeTrash(
    trashPath: string,
    source = "cli",
  ): { trashPath: string; originalPath: string } {
    const result = purgeTrashFile(this.rootDir, trashPath);
    appendLog(
      this.rootDir,
      "purge",
      result.originalPath,
      source,
      `trash=${result.trashPath}`,
    );
    return result;
  }

  emptyTrash(
    options: { expiredOnly?: boolean; source?: string; now?: Date } = {},
  ): { removed: number; paths: string[] } {
    const config = loadConfig(this.rootDir);
    const result = emptyTrashDir(this.rootDir, {
      expiredOnly: options.expiredOnly,
      retentionDays: config.trashRetentionDays,
      now: options.now,
    });
    if (result.removed > 0) {
      appendLog(
        this.rootDir,
        "purge",
        ".trash/",
        options.source ?? "cli",
        `mode=${options.expiredOnly ? "expired" : "all"}; removed=${result.removed}`,
      );
    }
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
