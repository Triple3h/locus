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
    const bunSqlite = require("bun:sqlite") as {
      Database: new (filename: string) => SqliteDatabase;
    };
    return new bunSqlite.Database(dbPath);
  }

  // Dynamic specifier prevents Bun bundler from trying to inline node:sqlite
  const nodeMod = `node:${"sqlite"}`;
  const nodeSqlite = require(nodeMod) as {
    DatabaseSync: new (filename: string) => SqliteDatabase;
  };
  return new nodeSqlite.DatabaseSync(dbPath);
}
