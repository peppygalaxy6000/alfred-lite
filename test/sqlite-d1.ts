// @ts-nocheck -- Node-only test helper; the project typechecks against the Workers runtime, which has no node:sqlite types.
// A D1Database stand-in over node:sqlite so tests run the real SQL and migrations.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

class Stmt {
  constructor(private db: DatabaseSync, private sql: string, private args: unknown[] = []) {}
  bind(...args: unknown[]) {
    return new Stmt(this.db, this.sql, args.map((a) => (a === undefined ? null : typeof a === "boolean" ? Number(a) : a)));
  }
  private s() {
    return this.db.prepare(this.sql);
  }
  async first<T>() {
    return ((this.s().get(...(this.args as never[])) as T) ?? null) as T | null;
  }
  async all<T>() {
    return { results: this.s().all(...(this.args as never[])) as T[] };
  }
  async run() {
    const r = this.s().run(...(this.args as never[]));
    return { meta: { changes: Number(r.changes) } };
  }
}

export function sqliteD1(): D1Database {
  const db = new DatabaseSync(":memory:");
  const dir = join(__dirname, "..", "migrations");
  for (const f of readdirSync(dir).sort()) db.exec(readFileSync(join(dir, f), "utf8"));
  return { prepare: (sql: string) => new Stmt(db, sql) } as unknown as D1Database;
}
