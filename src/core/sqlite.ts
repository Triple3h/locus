import { createRequire } from "node:module";

export interface SqliteStatement {
  run(...params: unknown[]): unknown;
  get<T = Record<string, unknown>>(...params: unknown[]): T | undefined;
  all<T = Record<string, unknown>>(...params: unknown[]): T[];
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

const require = createRequire(import.meta.url);

export function openSqlite(dbPath: string): SqliteDatabase {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined";
  if (isBun) {
    type BunStatement = SqliteStatement & { finalize?: () => void };
    const bunSqlite = require("bun:sqlite") as {
      Database: new (filename: string) => {
        exec(sql: string): void;
        prepare(sql: string): BunStatement;
        close(): void;
        clearQueryCache?: () => void;
      };
    };
    const rawDb = new bunSqlite.Database(dbPath);
    const statements: BunStatement[] = [];
    return {
      exec(sql: string) {
        rawDb.exec(sql);
      },
      prepare(sql: string): SqliteStatement {
        const stmt = rawDb.prepare(sql);
        statements.push(stmt);
        return stmt;
      },
      close() {
        for (const stmt of statements) {
          try {
            stmt.finalize?.();
          } catch {
            // ignore
          }
        }
        statements.length = 0;
        try {
          rawDb.clearQueryCache?.();
        } catch {
          // ignore
        }
        rawDb.close();
      },
    };
  }

  // Dynamic specifier prevents Bun bundler from trying to inline node:sqlite
  const nodeMod = `node:${"sqlite"}`;
  const nodeSqlite = require(nodeMod) as {
    DatabaseSync: new (filename: string) => SqliteDatabase;
  };
  return new nodeSqlite.DatabaseSync(dbPath);
}
