import fs from "node:fs";
import path from "node:path";
import { openSqlite, type SqliteDatabase } from "./sqlite.js";
import { listDocs } from "./store.js";
import type { DocKind, QueryKind, SearchResult, WikiDoc } from "./types.js";

const SCHEMA_VERSION = "2";
const CJK_CHAR_RE = /([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff])/g;

function escapeMarkdownCell(text: string): string {
  return text.replace(/\r?\n+/g, " ").replace(/\|/g, "\\|").trim();
}

export function renderIndexMd(docs: WikiDoc[]): string {
  const sorted = [...docs].sort((a, b) => a.path.localeCompare(b.path));
  const facts = sorted.filter((d) => d.kind === "fact");
  const wikis = sorted.filter((d) => d.kind === "wiki");

  const lines: string[] = [
    "# wiki-mem Index",
    "",
    "> Auto-generated from `facts/` and `wiki/`. Do not edit manually.",
    "",
    `## Facts (${facts.length})`,
    "",
  ];

  if (facts.length === 0) {
    lines.push("_No environment facts recorded yet._", "");
  } else {
    lines.push("| ID | Path | Title | Summary |", "| :--- | :--- | :--- | :--- |");
    for (const doc of facts) {
      lines.push(
        `| \`${escapeMarkdownCell(doc.id)}\` | \`${escapeMarkdownCell(doc.path)}\` | ${escapeMarkdownCell(doc.title)} | ${escapeMarkdownCell(doc.summary)} |`,
      );
    }
    lines.push("");
  }

  lines.push(`## Wiki (${wikis.length})`, "");
  if (wikis.length === 0) {
    lines.push("_No wiki entries recorded yet._", "");
  } else {
    lines.push("| ID | Path | Title | Summary |", "| :--- | :--- | :--- | :--- |");
    for (const doc of wikis) {
      lines.push(
        `| \`${escapeMarkdownCell(doc.id)}\` | \`${escapeMarkdownCell(doc.path)}\` | ${escapeMarkdownCell(doc.title)} | ${escapeMarkdownCell(doc.summary)} |`,
      );
    }
    lines.push("");
  }

  return lines.join("\n");
}

export function regenerateIndexMd(rootDir: string, docs?: WikiDoc[]): {
  content: string;
  changed: boolean;
} {
  const currentDocs = docs ?? listDocs(rootDir, "all");
  const nextContent = renderIndexMd(currentDocs);
  const indexPath = path.join(rootDir, "index.md");
  const prevContent = fs.existsSync(indexPath) ? fs.readFileSync(indexPath, "utf8") : null;
  if (prevContent === nextContent) {
    return { content: nextContent, changed: false };
  }
  fs.mkdirSync(rootDir, { recursive: true });
  fs.writeFileSync(indexPath, nextContent, "utf8");
  return { content: nextContent, changed: true };
}

function formatLogTimestamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function appendLog(
  rootDir: string,
  action: "upsert" | "delete" | "restore" | "purge" | "init" | "lint" | "rebuild" | "config",
  targetPath: string,
  source = "cli",
  detail?: string,
  now = new Date(),
): void {
  const logPath = path.join(rootDir, "log.md");
  fs.mkdirSync(rootDir, { recursive: true });
  if (!fs.existsSync(logPath)) {
    fs.writeFileSync(
      logPath,
      "# wiki-mem Audit Log\n\nAppend-only mutation history.\n\n",
      "utf8",
    );
  }
  const cleanDetail = detail ? ` | ${detail.replace(/\r?\n+/g, " ").trim()}` : "";
  const line = `[${formatLogTimestamp(now)}] ${action} | ${targetPath} | source=${source}${cleanDetail}\n`;
  fs.appendFileSync(logPath, line, "utf8");
}

export function tokenizeForFts(text: string): string {
  return text.replace(CJK_CHAR_RE, " $1 ").replace(/\s+/g, " ").trim();
}

function buildFtsQuery(rawQuery: string, operator: "AND" | "OR"): string | null {
  const parts = rawQuery
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/["']/g, "").trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return null;
  }

  const clauses: string[] = [];
  for (const part of parts) {
    const spaced = tokenizeForFts(part);
    if (!spaced) {
      continue;
    }
    const escaped = spaced.replace(/"/g, '""');
    // Pure ASCII word of length >= 3 supports prefix match in FTS5
    if (/^[a-zA-Z0-9_-]{3,}$/.test(part) && !spaced.includes(" ")) {
      clauses.push(`"${escaped}"*`);
    } else {
      clauses.push(`"${escaped}"`);
    }
  }

  if (clauses.length === 0) {
    return null;
  }
  return clauses.join(` ${operator} `);
}

function buildSnippet(doc: { summary: string; body: string }, rawQuery: string): string {
  const terms = rawQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  const cleanBody = doc.body.replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  const lowerBody = cleanBody.toLowerCase();

  let matchPos = -1;
  for (const term of terms) {
    const idx = lowerBody.indexOf(term);
    if (idx !== -1 && (matchPos === -1 || idx < matchPos)) {
      matchPos = idx;
    }
  }

  if (matchPos === -1) {
    const fallback = doc.summary.trim() || cleanBody;
    return fallback.length > 160 ? `${fallback.slice(0, 157)}...` : fallback;
  }

  const start = Math.max(0, matchPos - 50);
  const end = Math.min(cleanBody.length, matchPos + 110);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < cleanBody.length ? "..." : "";
  return `${prefix}${cleanBody.slice(start, end).trim()}${suffix}`;
}

export class FtsIndex {
  private readonly rootDir: string;
  private readonly dbPath: string;

  constructor(rootDir: string) {
    this.rootDir = rootDir;
    this.dbPath = path.join(rootDir, ".cache", "index.sqlite");
  }

  getDbPath(): string {
    return this.dbPath;
  }

  private openInitializedDb(): SqliteDatabase {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    let db: SqliteDatabase | undefined;
    try {
      db = openSqlite(this.dbPath);
      this.ensureSchema(db);
      return db;
    } catch {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
      // Corrupted cache DB: delete and recreate cleanly
      this.removeCacheFiles();
      const freshDb = openSqlite(this.dbPath);
      this.ensureSchema(freshDb);
      return freshDb;
    }
  }

  private removeCacheFiles(): void {
    for (const suffix of ["", "-wal", "-shm"]) {
      const target = `${this.dbPath}${suffix}`;
      if (fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
        } catch {
          // ignore
        }
      }
    }
  }

  private ensureSchema(db: SqliteDatabase): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    const row = db
      .prepare("SELECT value FROM meta WHERE key = ?")
      .get<{ value: string }>("schema_version");

    if (row?.value !== SCHEMA_VERSION) {
      db.exec(`
        DROP TABLE IF EXISTS docs;
        DROP TABLE IF EXISTS docs_fts;
        CREATE TABLE docs (
          path TEXT PRIMARY KEY,
          id TEXT NOT NULL,
          kind TEXT NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          tags TEXT NOT NULL,
          invalidate_when TEXT,
          verified_at TEXT,
          updated_at TEXT,
          body TEXT NOT NULL,
          mtime_ms REAL NOT NULL
        );
        CREATE VIRTUAL TABLE docs_fts USING fts5(
          path UNINDEXED,
          kind UNINDEXED,
          title,
          summary,
          tags,
          body,
          tokenize='unicode61 remove_diacritics 2'
        );
      `);
      db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").run(
        "schema_version",
        SCHEMA_VERSION,
      );
    }
  }

  private upsertRow(db: SqliteDatabase, doc: WikiDoc): void {
    db.prepare(
      `INSERT OR REPLACE INTO docs (path, id, kind, title, summary, tags, invalidate_when, verified_at, updated_at, body, mtime_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      doc.path,
      doc.id,
      doc.kind,
      doc.title,
      doc.summary,
      JSON.stringify(doc.tags),
      doc.invalidateWhen ?? null,
      doc.verifiedAt ?? null,
      doc.updatedAt ?? null,
      doc.body,
      doc.mtimeMs,
    );

    db.prepare("DELETE FROM docs_fts WHERE path = ?").run(doc.path);
    db.prepare(
      `INSERT INTO docs_fts (path, kind, title, summary, tags, body)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      doc.path,
      doc.kind,
      tokenizeForFts(doc.title),
      tokenizeForFts(doc.summary),
      tokenizeForFts(doc.tags.join(" ")),
      tokenizeForFts(doc.body),
    );
  }

  private deleteRow(db: SqliteDatabase, relPath: string): void {
    db.prepare("DELETE FROM docs WHERE path = ?").run(relPath);
    db.prepare("DELETE FROM docs_fts WHERE path = ?").run(relPath);
  }

  rebuild(docs?: WikiDoc[]): number {
    const allDocs = docs ?? listDocs(this.rootDir, "all");
    this.removeCacheFiles();
    const db = this.openInitializedDb();
    try {
      db.exec("BEGIN");
      for (const doc of allDocs) {
        this.upsertRow(db, doc);
      }
      db.exec("COMMIT");
      return allDocs.length;
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.close();
    }
  }

  upsertDoc(doc: WikiDoc): void {
    const db = this.openInitializedDb();
    try {
      db.exec("BEGIN");
      this.upsertRow(db, doc);
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.close();
    }
  }

  deleteDoc(relPath: string): void {
    if (!fs.existsSync(this.dbPath)) {
      return;
    }
    const db = this.openInitializedDb();
    try {
      db.exec("BEGIN");
      this.deleteRow(db, relPath);
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.close();
    }
  }

  syncWithDisk(docs?: WikiDoc[]): void {
    const currentDocs = docs ?? listDocs(this.rootDir, "all");
    const db = this.openInitializedDb();
    try {
      const existingRows = db
        .prepare("SELECT path, mtime_ms FROM docs")
        .all<{ path: string; mtime_ms: number }>();
      const existingMap = new Map<string, number>();
      for (const row of existingRows) {
        existingMap.set(row.path, row.mtime_ms);
      }

      const currentMap = new Map<string, WikiDoc>();
      for (const doc of currentDocs) {
        currentMap.set(doc.path, doc);
      }

      let needsWrite = false;
      for (const [p] of existingMap) {
        if (!currentMap.has(p)) {
          needsWrite = true;
          break;
        }
      }
      if (!needsWrite) {
        for (const doc of currentDocs) {
          const prevMtime = existingMap.get(doc.path);
          if (prevMtime === undefined || Math.abs(prevMtime - doc.mtimeMs) > 0.5) {
            needsWrite = true;
            break;
          }
        }
      }

      if (!needsWrite) {
        return;
      }

      db.exec("BEGIN");
      for (const [p] of existingMap) {
        if (!currentMap.has(p)) {
          this.deleteRow(db, p);
        }
      }
      for (const doc of currentDocs) {
        const prevMtime = existingMap.get(doc.path);
        if (prevMtime === undefined || Math.abs(prevMtime - doc.mtimeMs) > 0.5) {
          this.upsertRow(db, doc);
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    } finally {
      db.close();
    }
  }

  search(query: string, kind: QueryKind = "all", limit = 10): SearchResult[] {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limit)));
    this.syncWithDisk();

    const db = this.openInitializedDb();
    try {
      const runQuery = (ftsExpr: string): SearchResult[] => {
        const kindFilter = kind === "all" ? "" : "AND d.kind = ?";
        const sql = `
          SELECT
            d.path,
            d.id,
            d.kind,
            d.title,
            d.summary,
            d.tags,
            d.invalidate_when,
            d.verified_at,
            d.updated_at,
            d.body,
            bm25(docs_fts, 0.0, 0.0, 5.0, 3.0, 2.0, 1.0) AS rank_score
          FROM docs_fts
          JOIN docs d ON d.path = docs_fts.path
          WHERE docs_fts MATCH ?
          ${kindFilter}
          ORDER BY rank_score ASC
          LIMIT ?
        `;
        const params: unknown[] =
          kind === "all" ? [ftsExpr, safeLimit] : [ftsExpr, kind, safeLimit];

        const rows = db.prepare(sql).all<{
          path: string;
          id: string;
          kind: DocKind;
          title: string;
          summary: string;
          tags: string;
          invalidate_when: string | null;
          verified_at: string | null;
          updated_at: string | null;
          body: string;
          rank_score: number;
        }>(...params);

        return rows.map((row) => {
          let parsedTags: string[] = [];
          try {
            const val = JSON.parse(row.tags);
            if (Array.isArray(val)) {
              parsedTags = val.map(String);
            }
          } catch {
            // ignore
          }
          const result: SearchResult = {
            path: row.path,
            id: row.id,
            kind: row.kind,
            title: row.title,
            summary: row.summary,
            tags: parsedTags,
            score: Number((-row.rank_score).toFixed(4)),
            snippet: buildSnippet({ summary: row.summary, body: row.body }, trimmed),
          };
          if (row.invalidate_when) {
            result.invalidate_when = row.invalidate_when;
          }
          if (row.verified_at) {
            result.verified_at = row.verified_at;
          }
          if (row.updated_at) {
            result.updated_at = row.updated_at;
          }
          return result;
        });
      };

      const andExpr = buildFtsQuery(trimmed, "AND");
      if (!andExpr) {
        return [];
      }
      const primary = runQuery(andExpr);
      if (primary.length > 0) {
        return primary;
      }

      const orExpr = buildFtsQuery(trimmed, "OR");
      if (orExpr && orExpr !== andExpr) {
        return runQuery(orExpr);
      }
      return [];
    } finally {
      db.close();
    }
  }
}
