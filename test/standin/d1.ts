import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import type { Database, Statement } from '../../src/server/hevy.ts';

/** The part of Cloudflare D1's interface the code uses, on Node's own SQLite. */
export function localD1(): Database & { sqlite: DatabaseSync } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(readFileSync(new URL('../../src/server/schema.sql', import.meta.url), 'utf8'));
  const make = (sql: string, args: unknown[] = []): Statement & { go: () => number } => ({
    bind: (...v) => make(sql, v),
    first: async <T>() => (sqlite.prepare(sql).get(...(args as never[])) as T) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...(args as never[])) as T[] }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...(args as never[])).changes) } }),
    go: () => Number(sqlite.prepare(sql).run(...(args as never[])).changes),
  });
  return {
    sqlite,
    prepare: (sql) => make(sql),
    batch: async (list) => {
      sqlite.exec('BEGIN');
      try { for (const s of list as ReturnType<typeof make>[]) s.go(); sqlite.exec('COMMIT'); } catch (e) { sqlite.exec('ROLLBACK'); throw e; }
      return [];
    },
  };
}
