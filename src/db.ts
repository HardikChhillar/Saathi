import { DatabaseSync } from "node:sqlite";
import type { Job, Source } from "./sources.ts";

export function openDb(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY, source TEXT NOT NULL, company TEXT NOT NULL, title TEXT NOT NULL, location TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, place TEXT NOT NULL, level TEXT NOT NULL, years INTEGER, score INTEGER NOT NULL,
      why TEXT NOT NULL, description TEXT NOT NULL, posted TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL,
      open INTEGER NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY, job_id INTEGER REFERENCES jobs(id), company TEXT NOT NULL, role TEXT NOT NULL, url TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'full-time', resume TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Saved', applied_on TEXT,
      next_step TEXT NOT NULL DEFAULT '', next_date TEXT, notes TEXT NOT NULL DEFAULT '', created TEXT NOT NULL);
    CREATE UNIQUE INDEX IF NOT EXISTS one_application_per_job ON applications(job_id) WHERE job_id IS NOT NULL;
    CREATE TABLE IF NOT EXISTS replies (
      id INTEGER PRIMARY KEY, application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE, received TEXT NOT NULL, text TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS tasks (
      application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE, task TEXT NOT NULL, state TEXT NOT NULL,
      markdown TEXT NOT NULL DEFAULT '', data TEXT NOT NULL DEFAULT 'null', error TEXT NOT NULL DEFAULT '', updated TEXT NOT NULL,
      PRIMARY KEY (application_id, task));
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`);
  if (!(db.prepare("PRAGMA table_info(applications)").all() as any[]).some((c) => c.name === "description")) db.exec("ALTER TABLE applications ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  db.exec("UPDATE tasks SET state = 'failed', error = 'Saathi was closed before this finished. Try again.' WHERE state = 'working'");
  return db;
}

export type RefreshResult = { at: string; added: number; found: number; sources: number; failed: string[] };

/** Loads every source, a few at a time. A source that fails leaves its saved jobs alone. */
export async function refresh(db: DatabaseSync, sources: Source[], now = new Date().toISOString()): Promise<RefreshResult> {
  const known = db.prepare("SELECT 1 FROM jobs WHERE url = ?");
  const put = db.prepare(`INSERT INTO jobs (source, company, title, location, url, kind, place, level, years, score, why, description, posted, first_seen, last_seen)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url) DO UPDATE SET title=excluded.title, location=excluded.location, kind=excluded.kind, place=excluded.place,
    level=excluded.level, years=excluded.years, score=excluded.score, why=excluded.why, description=excluded.description, last_seen=excluded.last_seen, open=1`);
  const close = db.prepare("UPDATE jobs SET open = 0 WHERE source = ? AND last_seen < ?");
  const out: RefreshResult = { at: now, added: 0, found: 0, sources: sources.length, failed: [] };
  const queue = [...sources];
  const save = (name: string, jobs: Job[]) => {
    db.exec("BEGIN");
    try {
      for (const j of jobs) {
        if (!/^https?:\/\//.test(j.url)) continue;
        if (!known.get(j.url)) out.added++;
        out.found++;
        put.run(j.source, j.company, j.title, j.location, j.url, j.kind, j.where, j.level, j.years, j.score, JSON.stringify(j.why), j.description, j.posted, now, now);
      }
      close.run(name, now);
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  };
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      try { save(s.name, await s.load()); } catch (e) { out.failed.push(`${s.name}: ${(e as Error).message}`); }
    }
  }));
  db.prepare("INSERT OR REPLACE INTO meta VALUES ('refresh', ?)").run(JSON.stringify(out));
  return out;
}
