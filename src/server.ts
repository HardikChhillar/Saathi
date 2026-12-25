import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { ask } from "./claude.ts";
import { openDb, refresh } from "./db.ts";
import { linkedin } from "./linkedin.ts";
import { localBrain } from "./local.ts";
import { LOCAL_MODEL, localModelReady, small } from "./ollama.ts";
import { claudeBrain, preparer, TASKS } from "./prepare.ts";
import { nextAction, readReply, STATUSES } from "./replies.ts";
import { allSources } from "./sources.ts";
import type { Source } from "./sources.ts";

const PUBLIC: Record<string, [string, string]> = { "/": ["index.html", "text/html"], "/app.js": ["app.js", "text/javascript"], "/style.css": ["style.css", "text/css"] };
const DAY = 86400000;
class Bad extends Error { code: number; constructor(code: number, message: string) { super(message); this.code = code; } }

export const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

async function body(req: IncomingMessage): Promise<Record<string, any>> {
  let size = 0; const parts: Buffer[] = [];
  for await (const c of req) { size += c.length; if (size > 500_000) throw new Bad(413, "That text is too long."); parts.push(c); }
  try { const v = JSON.parse(Buffer.concat(parts).toString() || "{}"); if (v && typeof v === "object" && !Array.isArray(v)) return v; } catch { /* falls through */ }
  throw new Bad(400, "The request could not be read.");
}

const FIELDS = ["company", "role", "url", "kind", "resume", "status", "applied_on", "next_step", "next_date", "notes", "description"];
function clean(input: Record<string, any>) {
  const out: Record<string, string | null> = {};
  for (const f of FIELDS) {
    if (!(f in input)) continue;
    const v = String(input[f] ?? "").trim().slice(0, f === "description" ? 12000 : 5000);
    if (f.endsWith("_on") || f.endsWith("_date")) {
      if (v && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)))) throw new Bad(400, "Dates must look like 2026-12-31.");
      out[f] = v || null;
    } else out[f] = v;
  }
  if (out.status !== undefined && !STATUSES.includes(out.status as any)) throw new Bad(400, "Unknown status.");
  if (out.kind !== undefined && !["full-time", "internship", "freelance"].includes(out.kind!)) throw new Bad(400, "Unknown job type.");
  if (out.url && !/^https?:\/\//i.test(out.url)) throw new Bad(400, "The link must start with http:// or https://.");
  if (out.company === "" || out.role === "") throw new Bad(400, "Company and role are needed.");
  return out;
}

/** Spreadsheets run cells that start with these characters, so they are quoted. */
const cell = (v: unknown) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return `"${s.replace(/"/g, '""')}"`; };

export function makeServer(db: DatabaseSync, sources: () => Source[], dir = "data", given?: ReturnType<typeof preparer>): { server: Server; update: () => Promise<unknown> } {
  // This Mac is the default. Claude is used only when the person has picked it.
  const writer = () => (db.prepare("SELECT value FROM meta WHERE key='writer'").get() as any)?.value === "claude" ? "claude" : "local";
  const mac = localBrain(small), claude = claudeBrain(ask), prep = given ?? preparer(db, dir, () => writer() === "claude" ? claude : mac);
  const li = linkedin(db, dir, ask, () => writer() === "claude");
  const liItem = (id: string) => { const x = li.get(Number(id)); if (!x) throw new Bad(404, "That was not found."); return x; };
  let running: Promise<unknown> | null = null;
  const update = () => (running ??= refresh(db, sources()).finally(() => { running = null; }));

  const applications = () => {
    const tasks = db.prepare("SELECT application_id, task, state, error, updated FROM tasks").all() as any[];
    const replies = db.prepare("SELECT * FROM replies ORDER BY received DESC, id DESC").all() as any[];
    return (db.prepare("SELECT a.*, j.open AS job_open FROM applications a LEFT JOIN jobs j ON j.id = a.job_id ORDER BY a.id DESC").all() as any[]).map((a) => {
      const mine = replies.filter((r) => r.application_id === a.id);
      return { ...a, tasks: Object.fromEntries(tasks.filter((x) => x.application_id === a.id).map((x) => [x.task, x])), replies: mine, action: nextAction({ ...a, last_reply: mine[0]?.received ?? null }, localDay()) };
    });
  };
  const jobs = () => {
    const rows = db.prepare(`SELECT j.id, source, j.company, title, location, j.url, j.kind, place, level, years, score, why, posted, first_seen, hidden, a.id AS application_id
      FROM jobs j LEFT JOIN applications a ON a.job_id = j.id WHERE open = 1 ORDER BY score DESC, COALESCE(posted, first_seen) DESC`).all() as any[];
    const seen = new Map<string, any>();
    for (const r of rows) {
      const key = [r.company, r.title, r.place, r.kind].join("|").toLowerCase();
      const first = seen.get(key);
      // The same opening is often listed once per city. Keep one row, and never hide one already saved.
      if (first && !r.application_id) first.more++;
      else if (first) seen.set(key, { ...r, why: JSON.parse(r.why), more: first.more + 1 });
      else seen.set(key, { ...r, why: JSON.parse(r.why), more: 0 });
    }
    return [...seen.values()];
  };
  const one = (id: string) => { const a = applications().find((x) => x.id === Number(id)); if (!a) throw new Bad(404, "That application was not found."); return a; };

  const target = (id: string) => {
    const a = one(id), j = a.job_id && db.prepare("SELECT description FROM jobs WHERE id = ?").get(a.job_id) as any;
    return { id: a.id, company: a.company, role: a.role, url: a.url, description: a.description || j?.description || "" };
  };
  const taskOf = (id: string, task: string) => db.prepare("SELECT * FROM tasks WHERE application_id = ? AND task = ?").get(id, task) as any;
  /** Greets the best confirmed contact by first name, or says "there". */
  const greet = (id: string, text: string) => {
    const people = JSON.parse(taskOf(id, "people")?.data ?? "null")?.people ?? [];
    const name = people.find((p: any) => p.checked)?.name.split(/\s+/)[0];
    return text.replaceAll("{{name}}", name || "there");
  };

  const routes: [string, RegExp, (id: string, req: IncomingMessage, task: string) => unknown][] = [
    ["GET", /^\/api\/applications\/(\d+)\/tasks\/(\w+)$/, (id, _req, task) => { const x = taskOf(id, task); if (!x) throw new Bad(404, "That has not been made yet."); return { ...x, markdown: greet(id, x.markdown), data: JSON.parse(x.data) }; }],
    ["POST", /^\/api\/applications\/(\d+)\/prepare$/, async (id, req) => {
      const { tasks } = await body(req), want = TASKS.filter((x) => !tasks || (Array.isArray(tasks) && tasks.includes(x)));
      prep.start(target(id), want).catch(console.error);
      return one(id);
    }],
    ["POST", /^\/api\/applications\/(\d+)\/practise$/, async (id, req) => {
      const { question, answer } = await body(req);
      if (!String(question ?? "").trim() || !String(answer ?? "").trim()) throw new Bad(400, "Write your answer first.");
      try { return { markdown: await prep.practise(target(id), String(question).slice(0, 1000), String(answer)) }; } catch (e) { throw new Bad(502, (e as Error).message); }
    }],
    ["GET", /^\/api\/jobs$/, jobs],
    ["GET", /^\/api\/jobs\/(\d+)$/, (id) => { const j = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as any; if (!j) throw new Bad(404, "That job was not found."); return { ...j, why: JSON.parse(j.why) }; }],
    ["GET", /^\/api\/applications$/, applications],
    ["GET", /^\/api\/status$/, async () => ({ writer: writer(), model: LOCAL_MODEL, modelReady: await localModelReady(), running: !!running, last: JSON.parse((db.prepare("SELECT value FROM meta WHERE key='refresh'").get() as any)?.value ?? "null"), today: localDay() })],
    ["GET", /^\/api\/linkedin$/, () => li.list()],
    ["GET", /^\/api\/linkedin\/(\d+)$/, (id) => { const x = liItem(id); return { ...x, input: JSON.parse(x.input), slides: JSON.parse(x.slides).length }; }],
    ["POST", /^\/api\/linkedin\/run$/, async (_id, req) => { const b = await body(req); try { return li.start(String(b.tool), b.input ?? {}).item; } catch (e) { throw new Bad(400, (e as Error).message); } }],
    ["POST", /^\/api\/linkedin\/voice$/, async (_id, req) => { li.setVoice(String((await body(req)).voice ?? "").slice(0, 12000)); return { ok: true }; }],
    ["POST", /^\/api\/linkedin\/(\d+)\/posted$/, async (id, req) => { liItem(id); li.posted(Number(id), (await body(req)).posted ? localDay() : null); return liItem(id); }],
    ["DELETE", /^\/api\/linkedin\/(\d+)$/, (id) => { liItem(id); li.remove(Number(id)); return { ok: true }; }],
    ["POST", /^\/api\/writer$/, async (_id, req) => { const v = (await body(req)).writer; if (v !== "local" && v !== "claude") throw new Bad(400, "Unknown writer."); db.prepare("INSERT OR REPLACE INTO meta VALUES ('writer', ?)").run(v); return { writer: v }; }],
    ["POST", /^\/api\/refresh$/, () => { update().catch(console.error); return { running: true }; }],
    ["POST", /^\/api\/jobs\/(\d+)\/hide$/, async (id, req) => { db.prepare("UPDATE jobs SET hidden = ? WHERE id = ?").run((await body(req)).hidden ? 1 : 0, id); return { ok: true }; }],
    ["POST", /^\/api\/jobs\/(\d+)\/save$/, (id) => {
      const j = db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as any;
      if (!j) throw new Bad(404, "That job was not found.");
      const old = db.prepare("SELECT id FROM applications WHERE job_id = ?").get(id) as any;
      if (old) return one(String(old.id));
      const r = db.prepare("INSERT INTO applications (job_id, company, role, url, kind, created) VALUES (?,?,?,?,?,?)").run(id, j.company, j.title, j.url, j.kind, localDay());
      return one(String(r.lastInsertRowid));
    }],
    ["POST", /^\/api\/applications$/, async (_id, req) => {
      const v = { company: "", role: "", ...(await body(req)) }, f = clean(v), keys = Object.keys(f);
      if (f.status === "Applied" && !f.applied_on) { f.applied_on = localDay(); if (!keys.includes("applied_on")) keys.push("applied_on"); }
      const r = db.prepare(`INSERT INTO applications (${keys.join(",")}, created) VALUES (${keys.map(() => "?").join(",")}, ?)`).run(...keys.map((k) => f[k]), localDay());
      return one(String(r.lastInsertRowid));
    }],
    ["PATCH", /^\/api\/applications\/(\d+)$/, async (id, req) => {
      const old = one(id), f = clean(await body(req));
      if (f.status && f.status !== "Saved" && f.status !== "Closed" && !old.applied_on && !f.applied_on) f.applied_on = localDay();
      const keys = Object.keys(f);
      if (keys.length) db.prepare(`UPDATE applications SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => f[k]), id);
      return one(id);
    }],
    ["DELETE", /^\/api\/applications\/(\d+)$/, (id) => { one(id); db.prepare("DELETE FROM applications WHERE id = ?").run(id); return { ok: true }; }],
    ["POST", /^\/api\/applications\/(\d+)\/replies$/, async (id, req) => {
      one(id); const text = String((await body(req)).text ?? "").trim();
      if (!text) throw new Bad(400, "Paste the reply first.");
      db.prepare("INSERT INTO replies (application_id, received, text) VALUES (?,?,?)").run(id, localDay(), text);
      return { application: one(id), suggestion: readReply(text) };
    }],
  ];

  const server = createServer(async (req, res) => {
    const send = (code: number, type: string, data: string | Buffer, extra = {}) => { res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "x-content-type-options": "nosniff", "content-security-policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'", "cache-control": "no-store", ...extra }); res.end(data); };
    try {
      // Only this Mac's own page may talk to the app, not another website open in the browser.
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? "")) throw new Bad(403, "Not allowed.");
      if (req.method !== "GET" && req.headers["x-saathi"] !== "1") throw new Bad(403, "Not allowed.");
      const path = new URL(req.url!, "http://localhost").pathname;
      if (req.method === "GET" && PUBLIC[path]) return send(200, PUBLIC[path][1], readFileSync(new URL(`../public/${PUBLIC[path][0]}`, import.meta.url)));
      if (req.method === "GET" && path === "/api/export.csv") {
        const head = ["Company", "Role", "Type", "Status", "Applied on", "Resume used", "Next step", "Next date", "Link", "Notes", "Latest reply"];
        const rows = applications().map((a) => [a.company, a.role, a.kind, a.status, a.applied_on, a.resume, a.action.text, a.next_date, a.url, a.notes, a.replies[0]?.text]);
        return send(200, "text/csv", "\ufeff" + [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n"), { "content-disposition": `attachment; filename="saathi-applications-${localDay()}.csv"` });
      }
      const pdf = req.method === "GET" && path.match(/^\/api\/applications\/(\d+)\/resume\.pdf$/);
      if (pdf) {
        const file = JSON.parse(taskOf(pdf[1], "resume")?.data ?? "null")?.file;
        if (!file) throw new Bad(404, "Make the resume first.");
        res.writeHead(200, { "content-type": "application/pdf", "content-disposition": `inline; filename="${encodeURIComponent(file)}"`, "cache-control": "no-store" });
        return res.end(readFileSync(`${dir}/resumes/${file}`));
      }
      const deck = req.method === "GET" && path.match(/^\/api\/linkedin\/(\d+)\/slides\.pdf$/);
      if (deck) {
        liItem(deck[1]);
        const file = await li.slides(Number(deck[1])).catch((e) => { throw new Bad(404, e.message); });
        res.writeHead(200, { "content-type": "application/pdf", "content-disposition": `inline; filename="carousel_${deck[1]}.pdf"`, "cache-control": "no-store" });
        return res.end(readFileSync(file));
      }
      for (const [method, pattern, run] of routes) {
        const m = req.method === method && path.match(pattern);
        if (m) return send(200, "application/json", JSON.stringify(await run(m[1], req, m[2])));
      }
      throw new Bad(404, "Not found.");
    } catch (e) {
      const known = e instanceof Bad; if (!known) console.error(e);
      send(known ? e.code : 500, "application/json", JSON.stringify({ error: known ? e.message : "Something went wrong. See the terminal." }));
    }
  });
  return { server, update };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dir = process.env.SAATHI_DATA ?? fileURLToPath(new URL("../data", import.meta.url));
  mkdirSync(dir, { recursive: true });
  const db = openDb(`${dir}/saathi.db`), { server, update } = makeServer(db, allSources, dir);
  const port = Number(process.env.PORT ?? 4310);
  const daily = () => {
    const last = db.prepare("SELECT value FROM meta WHERE key='refresh'").get() as any;
    if (!last || Date.now() - Date.parse(JSON.parse(last.value).at) > DAY) update().catch(console.error);
  };
  server.listen(port, "127.0.0.1", () => { console.log(`Saathi is open at http://127.0.0.1:${port}`); daily(); setInterval(daily, 3600000); });
}
