import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { openDb } from "../src/db.ts";
import { findPeople, readPage } from "../src/people.ts";
import { claudeBrain, makePdf, preparer } from "../src/prepare.ts";
import { problem, tailor } from "../src/resume.ts";
import type { Resume } from "../src/resume.ts";
import { makeServer } from "../src/server.ts";
import { ago, fromYC, pageData, toJob } from "../src/sources.ts";

const item = (id: string, tech = "") => ({ id, heading: `${id}, Place`, right: "2025", tech, bullets: [{ id: `${id}1`, text: "Built Python pipelines for 70K+ logs" }, { id: `${id}2`, text: "Wrote reports" }] });
const master: Resume = { name: "Test Person", phone: "1", email: "a@b.co", linkedin: "https://l.co/x", github: "https://g.co/x", summary: "Python developer who builds AI tools.", skills: { Languages: ["Python"], AI: ["OpenAI API"] }, projects: [item("p", "Python"), item("q", "R"), item("r", "R")], experience: [item("new"), item("old")], education: [{ heading: "College", right: "2026" }], leadership: [] };
const plan = { summary: "Python developer who builds AI tools for teams.", first: "projects" as const, skill_groups: ["AI", "Made up"], projects: [{ id: "q", bullets: [{ id: "q2", text: "Wrote reports" }] }, { id: "p", bullets: [{ id: "p1", text: "Built Python pipelines for 90K+ logs" }] }, { id: "zz", bullets: [] }], experience: [{ id: "old", bullets: [{ id: "old1", text: "Built Python data pipelines for 70K+ logs" }] }], missing: ["Kubernetes"] };

test("a resume rewrite cannot add facts", () => {
  const ok = (s: string) => problem(s, "Built pipelines for 70K+ logs", JSON.stringify(master), "Needs Kubernetes, AWS and customer work");
  assert.equal(ok("Built customer pipelines for 70K+ logs"), null);
  assert.equal(problem("Built with OpenAI APIs", "", JSON.stringify(master), "Knows APIs"), null);
  assert.match(ok("Built pipelines for 700K logs")!, /number/);
  assert.match(ok("Built pipelines on Kubernetes for 70K+ logs")!, /Kubernetes/);
  assert.match(ok("Built AWS pipelines")!, /AWS/);
});
test("tailoring reorders, keeps every job in date order, and drops unknown items", () => {
  const { resume, changes, refused } = tailor(master, plan, "Kubernetes");
  assert.deepEqual(resume.projects.map((p) => p.id), ["q", "p"]);
  assert.deepEqual(resume.experience.map((p) => p.id), ["new", "old"]);
  assert.deepEqual(Object.keys(resume.skills), ["AI", "Languages"]);
  assert.equal(resume.projects[1].bullets[0].text, "Built Python pipelines for 70K+ logs");
  assert.equal(changes.length, 2); assert.equal(refused.length, 1);
});
test("contacts are only confirmed when the page shows them", async () => {
  const ask = async () => ({ website: "https://acme.test", people: [{ name: "Asha Rao", role: "Recruiter", profile_url: "https://www.linkedin.com/in/a", email: "asha@acme.test", source_url: "https://acme.test/team" }, { name: "Guess Ed", role: "CEO", profile_url: "javascript:x", email: "ceo@acme.test", source_url: "https://acme.test/none" }], team_emails: [{ email: "jobs@acme.test", source_url: "https://acme.test/team" }, { email: "fake@acme.test", source_url: "https://acme.test/team" }] });
  const read = async (u: string) => { if (u.endsWith("none")) throw new Error("404"); return "Asha Rao, Recruiter. asha@acme.test jobs@acme.test"; };
  const r = await findPeople(ask, { company: "Acme", title: "FDE", url: "https://acme.test/1", description: "Write to hi@acme.test." }, read);
  assert.deepEqual(r.people.map((p) => [p.name, p.checked, p.email, p.profile]), [["Asha Rao", true, "asha@acme.test", "https://www.linkedin.com/in/a"], ["Guess Ed", false, "", ""]]);
  assert.deepEqual(r.emails.map((e) => e.email).sort(), ["hi@acme.test", "jobs@acme.test"]);
});
test("page reader refuses addresses inside this Mac", async () => {
  for (const u of ["http://example.com", "https://127.0.0.1/", "https://localhost/", "https://[::1]/", "https://192.168.1.1/"]) await assert.rejects(readPage(u), /not a public page/, u);
});
test("reads Y Combinator jobs", () => {
  assert.equal(pageData(`<div data-page="{&quot;props&quot;:{&quot;a&quot;:1}}">`).a, 1);
  assert.equal(ago("27 days", Date.parse("2026-12-28"))!.slice(0, 10), "2026-12-01");
  const j = { title: "Forward Deployed Engineer - India", companyName: "L", companyBatchName: "W23", companyOneLiner: "Call LLMs", role: "eng", location: "Remote (US)", url: "/companies/l/jobs/1", minExperience: "Any (new grads ok)", type: "Full-time", createdAt: "4 months" };
  assert.equal(toJob("Y", fromYC(j)!).where, "india-remote");
  assert.equal(fromYC({ ...j, title: "Software Engineer", companyOneLiner: "Payroll" }), null);
  assert.equal(toJob("Y", fromYC({ ...j, title: "Software Engineer", location: "Bengaluru, KA, IN", minExperience: "6+ years" })!).level, "senior");
  assert.equal(fromYC({ ...j, createdAt: "about 1 year" }), null);
});
test("makes a one-page PDF", async () => {
  const file = join(mkdtempSync(join(tmpdir(), "saathi-")), "r.pdf");
  await makePdf(tailor(master, plan, "").resume, file);
  assert.equal(readFileSync(file).subarray(0, 4).toString(), "%PDF");
});
test("fills every column through the app, and a failure stays in its own column", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "saathi-")); writeFileSync(`${dir}/resume.json`, JSON.stringify(master));
  let letters = 0;
  const ask = async ({ schema, prompt }: any) => {
    const p = schema.properties;
    if (p.skill_groups) return plan;
    if (p.followup_email) { letters++; return { subject: "S", email: "Hi {{name}},\\nHello", note: "n", message: "m", followup_subject: "F", followup_email: "Hi {{name}},", followup_message: "f", last_message: "l" }; }
    if (p.questions) throw new Error("limit reached");
    assert.match(prompt, /my answer/); return { score: 6, good: ["a"], improve: ["b"], better_answer: "c" };
  };
  const db = openDb(":memory:"), people = async () => ({ people: [{ name: "Asha Rao", role: "Recruiter", profile: "", email: "", source: "https://x.co", checked: true }], emails: [], website: "" });
  const prep = preparer(db, dir, () => claudeBrain(ask, people as any), async (_r, f) => writeFileSync(f, "%PDF")), start = prep.start; let done: Promise<unknown> = Promise.resolve();
  prep.start = (...a) => (done = start(...a));
  const { server } = makeServer(db, () => [], dir, prep);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); t.after(() => server.close());
  const call = async (path: string, method = "GET", data?: unknown) => { const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/${path}`, { method, headers: { "x-saathi": "1" }, body: data ? JSON.stringify(data) : undefined }); return r.headers.get("content-type")!.includes("json") ? r.json() as any : r.text(); };
  const a = await call("applications", "POST", { company: "Acme", role: "FDE", description: "Python" });
  const began = await call(`applications/${a.id}/prepare`, "POST", {});
  assert.equal(began.tasks.resume.state, "working");
  await done;
  const [now] = await call("applications");
  assert.deepEqual(Object.fromEntries(Object.entries(now.tasks).map(([k, v]: any) => [k, v.state])), { resume: "ready", message: "ready", followup: "ready", people: "ready", interview: "failed" });
  assert.equal(letters, 1); assert.ok(existsSync(`${dir}/resumes/${now.resume}`));
  assert.match((await call(`applications/${a.id}/tasks/message`)).markdown, /Hi Asha,\nHello/);
  assert.equal(await call(`applications/${a.id}/resume.pdf`), "%PDF");
  assert.match((await call(`applications/${a.id}/practise`, "POST", { question: "Why?", answer: "my answer" })).markdown, /6 out of 10/);
});
