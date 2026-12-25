import test from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db.ts";
import { localDay, makeServer } from "../src/server.ts";
import { toJob } from "../src/sources.ts";

const job = (url: string, location = "Remote - India") => toJob("s", { company: "Acme", title: "AI Engineer", location, url, text: "Build agents" });
async function start(t: any, load: () => any[]) {
  const { server, update } = makeServer(openDb(":memory:"), () => [{ name: "s", load: async () => load() }]);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, method = "GET", data?: unknown) => { const r = await fetch(base + path, { method, headers: { "x-saathi": "1" }, body: data ? JSON.stringify(data) : undefined }); return { code: r.status, body: await r.json() as any }; };
  return { base, call, update };
}

test("jobs update, group, close, and survive a failed source", async (t) => {
  let load = () => [job("https://x/1"), job("https://x/2"), job("https://x/3", "Pune")];
  const { call, update } = await start(t, () => load());
  await update();
  let jobs = (await call("/api/jobs")).body;
  assert.equal(jobs.length, 2); assert.equal(jobs[0].more, 1);
  load = () => { throw new Error("down"); };
  await update();
  assert.equal((await call("/api/jobs")).body.length, 2);
  assert.equal((await call("/api/status")).body.last.failed.length, 1);
  load = () => [job("https://x/3", "Pune")];
  await new Promise((r) => setTimeout(r, 5)); await update();
  assert.equal((await call("/api/jobs")).body.length, 1);
});
test("follows an application from saved to interview", async (t) => {
  const { base, call, update } = await start(t, () => [job("https://x/1")]);
  await update();
  const id = (await call("/api/jobs")).body[0].id;
  const a = (await call(`/api/jobs/${id}/save`, "POST")).body;
  assert.equal((await call(`/api/jobs/${id}/save`, "POST")).body.id, a.id);
  assert.equal((await call(`/api/applications/${a.id}`, "PATCH", { status: "Applied" })).body.applied_on, localDay());
  const r = (await call(`/api/applications/${a.id}/replies`, "POST", { text: "=1+1 Can we schedule a call?" })).body;
  assert.equal(r.suggestion.status, "Interview"); assert.equal(r.application.status, "Applied");
  const csv = await (await fetch(`${base}/api/export.csv`)).text();
  assert.match(csv, /"'=1\+1 Can we/);
  assert.equal((await call(`/api/applications/${a.id}`, "DELETE")).code, 200);
  assert.equal((await call("/api/applications")).body.length, 0);
});
test("refuses bad input and other websites", async (t) => {
  const { base, call } = await start(t, () => []);
  assert.equal((await call("/api/applications", "POST", {})).code, 400);
  const ok = { company: "A", role: "B" };
  for (const bad of [{ url: "javascript:alert(1)" }, { status: "Nope" }, { next_date: "tomorrow" }, { kind: "x" }]) assert.equal((await call("/api/applications", "POST", { ...ok, ...bad })).code, 400);
  assert.equal((await call("/api/applications", "POST", { ...ok, status: "Applied" })).body.applied_on, localDay());
  assert.equal((await fetch(`${base}/api/applications`, { method: "POST", body: JSON.stringify(ok) })).status, 403);
  const code = await new Promise((r) => request(`${base}/api/jobs`, { headers: { host: "evil.example" } }, (x) => { x.resume(); r(x.statusCode); }).end());
  assert.equal(code, 403);
});
