import test from "node:test";
import assert from "node:assert/strict";
import { check, grounded, lettersFor, localBrain, needOf, planFor, prepFor, say } from "../src/local.ts";
import { allowed, namesOn, peopleFromSites } from "../src/people.ts";
import type { Resume } from "../src/resume.ts";
import { tailor } from "../src/resume.ts";

const it = (id: string, heading: string, tech: string, ...b: string[]) => ({ id, heading, right: "2025", tech, bullets: b.map((text, i) => ({ id: id + i, text })) });
const m: Resume = { name: "Test Person", phone: "1", email: "a@b.co", linkedin: "", github: "", summary: "Python developer.", skills: { Languages: ["Python", "SQL"], Vision: ["OpenCV"], LLM: ["OpenAI API"] }, education: [], leadership: [],
  projects: [it("a", "Maps: Heat", "Folium", "Mapped 27K cells"), it("b", "Eyes", "OpenCV", "Built an image classifier"), it("c", "Bot (team)", "Python, OpenAI API", "Wrote docs", "Limited the LLM agent to fixed actions"), it("d", "Old", "R", "Made charts"), it("e", "Older", "R", "Made tables")],
  experience: [it("x", "Software Developer Intern, Acme, Delhi", "", "Built reports", "Automated client billing workflows")] };
const job = { id: 1, company: "Zeta", role: "AI Agent Engineer", url: "https://jobs.ashbyhq.com/zeta/1", description: "You will build LLM agents in Python for customers. Automate workflows. Kubernetes and Salesforce are needed. ".repeat(3) };
const never = async () => null;

test("picks the resume parts that fit, and changes no words", () => {
  const p = planFor(m, job), t = tailor(m, p, job.description);
  assert.equal(p.projects[0].id, "c"); assert.equal(p.projects.length, 4);
  assert.equal(t.resume.projects[0].bullets[0].text, "Limited the LLM agent to fixed actions");
  assert.equal(t.changes.length + t.refused.length, 0);
  assert.deepEqual(p.missing.sort(), ["Kubernetes", "Salesforce"]);
});
test("messages use only resume facts and fit LinkedIn", () => {
  const l = lettersFor(m, job, "build LLM agents in Python");
  assert.match(l.email, /someone to build LLM agents in Python\./);
  assert.match(l.email, /In my Bot project, I limited the LLM agent to fixed actions\. As a software developer intern at Acme, I automated client billing workflows\./);
  assert.ok(l.note.length <= 190); assert.ok(!/Kubernetes|Salesforce/.test(JSON.stringify(l)));
  assert.ok(lettersFor(m, { ...job, role: "Very Long ".repeat(12) }).note.length <= 190);
  assert.equal(say({ item: m.projects[1], text: "SQL work", work: false }), "In my Eyes project, I SQL work.");
});
test("everything still works with no model at all", async () => {
  const b = localBrain(never);
  assert.match((await b.letters(m, job)).email, /AI Agent Engineer/);
  const p = await b.prep(m, { ...job, id: 2 });
  assert.ok(p.questions.length >= 7); assert.match(p.gaps[0].gap, /Kubernetes|Salesforce/);
  assert.match((await b.feedback(m, job, "Why?", "I made Bot")).better_answer, /Try this order/);
  assert.ok(prepFor(m, { ...job, description: "" }).focus.length === 5);
});
test("refuses small-model text that is not in the source", async () => {
  assert.ok(grounded("build agents for customers", job.description)); assert.ok(!grounded("manage nuclear submarines worldwide", job.description));
  const liar = async () => ({ need: "manage nuclear submarines", better_answer: "I led 900 people", questions: ["What is your favourite pizza topping today?", "How would you build LLM agents that automate workflows?"] });
  const b = localBrain(liar), j = { ...job, id: 3 };
  assert.doesNotMatch((await b.letters(m, j)).email, /submarine/);
  const p = JSON.stringify(await b.prep(m, j)); assert.doesNotMatch(p, /pizza/); assert.match(p, /How would you build LLM agents that automate/);
  assert.match((await b.feedback(m, j, "Why?", "I made Bot")).better_answer, /Try this order/);
});
test("scores the shape of an answer", () => {
  assert.ok(check("It was hard.", m).score <= 3);
  assert.equal(check(`I built Bot because people asked unclear things, and I decided to limit it. The result was 16 of 18 correct. ${"I tested each step with care. ".repeat(6)}`, m).score, 10);
});
test("finds contacts on the company's own pages without AI", async () => {
  const pages: Record<string, string> = {
    "https://zeta.ai/": '<title>Zeta | Agents</title><a href="/company">Company</a><a href="/secret-team">x</a>', "https://zeta.ai/robots.txt": "User-agent: *\nDisallow: /secret",
    "https://zeta.ai/company": '<h3>Asha Rao</h3><p>Co-founder &amp; CEO</p><h3>Our Team</h3><p>Founder led</p><p>Ravi Kumar, Talent Lead</p><a href="https://www.linkedin.com/in/asha-rao-1">in</a><a href="mailto:jobs@zeta.ai">m</a> x@other.com' };
  const asked: string[] = [], open = async (url: string) => { asked.push(url); if (!pages[url]) throw new Error("404"); return { html: pages[url], url }; };
  const r = await peopleFromSites({ company: "Zeta", title: "x", url: job.url, description: "" }, open);
  assert.deepEqual(r.people.map((p) => [p.name, p.role, p.profile]), [["Ravi Kumar", "Talent Lead", ""], ["Asha Rao", "Co-founder & CEO", "https://www.linkedin.com/in/asha-rao-1"]]);
  assert.deepEqual(r.emails, [{ email: "jobs@zeta.ai", source: "https://zeta.ai/company" }]);
  assert.ok(!asked.includes("https://zeta.ai/secret-team"));
  const none = await peopleFromSites({ company: "Zeta", title: "x", url: job.url, description: "" }, async (url) => ({ html: "<title>Domain for sale</title>", url }));
  assert.deepEqual([none.people, none.emails, none.website], [[], [], ""]);
});
test("reads robots rules and names", () => {
  assert.ok(allowed("User-agent: x\nDisallow: /", "/team")); assert.ok(!allowed("User-agent: *\nDisallow: /", "/team")); assert.ok(allowed("User-agent: *\nDisallow: /\nAllow: /team", "/team"));
  assert.deepEqual(namesOn("<p>Learn More</p><p>Founder stories</p>"), []);
});
test("quotes the post's main task in its own words", () => {
  const d = "About us\n- Collaborate with our sales team\n- Build and evaluate LLM agents for enterprise customers, while keeping our values\n- Design logos for events and parties";
  assert.equal(needOf(m, { ...job, description: d }), "build and evaluate LLM agents for enterprise customers");
  assert.equal(needOf(m, { ...job, description: "We are nice." }), "");
});
