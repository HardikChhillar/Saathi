import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.ts";
import { audit, clean, inbox, linkedin, plan, post, profile, TOOLS } from "../src/linkedin.ts";
import type { Resume } from "../src/resume.ts";

const b = (id: string, text: string) => ({ id, text });
const m: Resume = { name: "Test Person", phone: "1", email: "a@b.co", linkedin: "", github: "", summary: "Python developer.", targets: ["AI Engineer"], skills: { Languages: ["Python"], AI: ["Ollama"] }, education: [{ heading: "IIT Roorkee, B.Arch", right: "" }], leadership: [],
  projects: [{ id: "a", heading: "Bot: Helper", right: "", tech: "Python", bullets: [b("a1", "Built a bot"), b("a2", "Scored 16/18 on tests")] }], experience: [{ id: "x", heading: "Intern, Acme, Delhi", right: "", tech: "", bullets: [b("x1", "Cut manual effort by 60%"), b("x2", "Wrote reports")] }] };
const setup = (claude: boolean, ask: any = async () => { throw new Error("Claude was called"); }) => { const dir = mkdtempSync(join(tmpdir(), "saathi-")); writeFileSync(`${dir}/resume.json`, JSON.stringify(m)); return linkedin(openDb(":memory:"), dir, ask, () => claude); };

test("scores a weak and a strong profile apart", () => {
  const score = (i: any) => Number(profile(m, i).markdown.match(/score: (\d+)/)![1]);
  assert.ok(score({ headline: "Student", about: "Passionate about AI" }) <= 15);
  const yes = Object.fromEntries(["featured", "banner", "photo", "skills", "active", "contact"].map((k) => [k, "yes"]));
  assert.equal(score({ ...yes, recommendations: "3", headline: "I build AI tools for construction teams | 450 tests on Spine | open to remote AI Engineer roles", about: `Messy data breaks tools.\nI fix that. ${"I built 3 useful systems for real teams. ".repeat(9)} Email me.`, experience: "Intern\nCut effort 60%\nAssistant\nCleaned 23K records" }), 100);
});
test("a post uses only the person's words", async () => {
  const r = (await post({ happened: "I built a floor plan editor", before: "Editing took an hour.", after: "It takes 2 minutes.", hard: "The model kept breaking walls.", learned: "Limit the model.", question: "What would you limit first?" })).markdown;
  assert.match(r, /## Copy: Post\n\nEditing took an hour\. It takes 2 minutes\.\n\nI built a floor plan editor\.\n\nThe model kept breaking walls\./);
  assert.match((await post({ happened: "built a thing" } as any)).markdown, /Add one true number/);
});
test("cleans stock phrases with the skill's own script", async () => {
  const c = await clean("We leverage a robust tool — it’s great. See https://x.co/leverage now.");
  assert.doesNotMatch(c.text.replace(/https\S+/, ""), /leverage|—|’/); assert.match(c.text, /x\.co\/leverage/); assert.ok(c.changed.length >= 3);
});
test("plans from real work and skips what was posted", () => {
  const e = { companies: ["Zeta"], people: ["Asha, CEO at Zeta"], voice: "", posted: [], today: new Date("2026-12-25T10:00:00") };
  const r = plan(m, {}, e).markdown; assert.match(r, /Tuesday,? 29 Dec/); assert.match(r, /Asha, CEO at Zeta/); assert.equal((r.match(/8:30am/g) ?? []).length, 4);
});
test("sorts messages and warns about scams", () => {
  const r = inbox("Hi, we have an AI Engineer opening\n\nPay a registration fee for this job\n\nCan you give me career advice?").markdown;
  assert.match(r, /1 recruiters/); assert.match(r, /1 probably spam/); assert.match(r, /never asks for money/); assert.match(r, /1 people asking for help/);
});
test("ranks posts by response, for pasted tables and CSV", () => {
  const r = audit("Post title\tImpressions\tReactions\tComments\nBig reach\t10,000\t10\t0\nSmall but loved\t500\t40\t10", 1000).markdown;
  assert.match(r, /Best response\n\n- \*\*10\.0%\*\* Small but loved/); assert.match(r, /any pattern could be chance/);
  assert.match(audit('Title,Impressions,Likes,Comments\n"Hello, world",100,4,1', 0).markdown, /\*\*5\.0%\*\* Hello, world, 100 views, 1 comments/);
  assert.throws(() => audit("nothing useful", 0), /heading row/);
});
test("this Mac never calls Claude, and says when a tool needs it", async () => {
  const li = setup(false);
  for (const t of TOOLS) {
    const input: any = Object.fromEntries(t.fields.map((x) => [x.name, "some text"])); if (t.id === "li-audit") input.posts = "Title,Impressions,Likes\nA,10,1";
    const r = li.start(t.id, input); await r.done; const x = li.get(r.item.id);
    assert.equal(x.state, t.mac ? "ready" : "failed", `${t.id} ${x.error}`); assert.doesNotMatch(x.error, /Claude was called/);
  }
  assert.throws(() => li.start("li-post", {}), /Fill in/); assert.throws(() => li.start("../x", {}), /Unknown/);
});
test("Claude follows the skill, drafts are cleaned, and slides become a PDF", async () => {
  let seen: any; const li = setup(true, async (o: any) => { seen = o; return { notes: "# Why\n- ok", drafts: [{ title: "Text", text: "We leverage tests — daily." }], slides: [{ title: "Limit the model", body: "It helps" }, { title: "2/9 · Test it", body: "Try {{a real test}}" }] }; });
  const r = li.start("li-carousel", { idea: "steps" }); await r.done; const x = li.get(r.item.id);
  assert.match(seen.system, /1080x1350/); assert.match(x.markdown, /## Copy: Text\n\nWe use tests, daily\./);
  assert.match(x.markdown, /\*\*2\. Test it\*\*/); assert.match(x.markdown, /Not ready to post/);
  assert.equal(readFileSync(await li.slides(x.id)).subarray(0, 4).toString(), "%PDF");
});
