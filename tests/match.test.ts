import test from "node:test";
import assert from "node:assert/strict";
import { isTargetRole, kindOf, levelOf, score, whereOf, yearsOf } from "../src/match.ts";
import { fromHimalayas, fromHN, plain, toJob } from "../src/sources.ts";
import { nextAction, readReply } from "../src/replies.ts";

test("picks the right roles", () => {
  for (const t of ["Forward Deployed Engineer", "AI Engineer", "Applied AI Engineer", "Machine Learning Engineer Intern", "Software Engineer, AI Agents", "LLM Engineer", "FDE - India"]) assert.ok(isTargetRole(t), t);
  for (const t of ["Account Executive, AI", "Email Engineer", "Backend Engineer", "Technical Recruiter, AI Engineering", "Maintenance Engineer", "Audio Engineer - AI Trainer", "Software Engineer, Physics (AI Task Creation)"]) assert.ok(!isTargetRole(t), t);
});
test("reads locations", () => {
  assert.equal(whereOf("Remote - India"), "india-remote");
  assert.equal(whereOf("Bangalore, Karnataka"), "india-office");
  assert.equal(whereOf("Indianapolis, Indiana"), "elsewhere");
  assert.equal(whereOf("Remote"), "remote-check");
  assert.equal(whereOf("Remote, Worldwide"), "global-remote");
  assert.equal(whereOf("Remote - US"), "remote-restricted");
  assert.equal(whereOf("San Francisco", true), "remote-restricted");
  assert.equal(whereOf("REMOTE (US only) | Full-time", false, false), "remote-restricted");
  assert.equal(whereOf("REMOTE | Full-time", false, false), "remote-check");
  assert.equal(whereOf("REMOTE (AMER or EMEA time zones)", false, false), "remote-restricted");
});
test("reads years and level", () => {
  assert.equal(yearsOf("3 to 6 yrs as an FDE. 2+ years of experience with SQL"), 3);
  assert.equal(yearsOf("We have been around for 20 years"), null);
  assert.equal(levelOf("Senior AI Engineer", 1), "senior");
  assert.equal(levelOf("AI Engineer", 2), "junior");
  assert.equal(levelOf("AI Engineer", 7), "senior");
});
test("reads job type", () => {
  assert.equal(kindOf("AI Intern"), "internship");
  assert.equal(kindOf("International AI Engineer"), "full-time");
  assert.equal(kindOf("AI Engineer", "Contract"), "freelance");
});
test("ranks a junior India-remote job over a senior US one", () => {
  assert.ok(score("AI Engineer", "india-remote", "junior", 1).score > score("Senior AI Engineer", "remote-restricted", "senior", 8).score + 50);
});
test("reads Hacker News posts", () => {
  const at = "2026-12-01T00:00:00Z";
  const r = fromHN({ id: 1, created_at: at, text: "Acme (YC W25) | AI Engineer | Remote (Worldwide) | Full-time<p>Build agents &amp; tools" }, false)!;
  const j = toJob("Hacker News", r);
  assert.deepEqual([j.company, j.title, j.where, j.kind], ["Acme (YC W25)", "AI Engineer", "global-remote", "full-time"]);
  assert.equal(fromHN({ id: 2, created_at: at, text: "SEEKING WORK | Remote | AI engineer" }, true), null);
  assert.equal(fromHN({ id: 3, created_at: at, text: "SEEKING FREELANCER | Remote<p>Need an AI engineer" }, true)!.type, "freelance");
  assert.equal(fromHN({ id: 4, created_at: at, text: null }, false), null);
});
test("turns HTML into text", () => assert.equal(plain("<p>A &amp; B</p><ul><li>C&#39;s</li></ul>"), "A & B\nC's"));
test("suggests a status from a reply", () => {
  assert.equal(readReply("Unfortunately we will not be moving forward").status, "Rejected");
  assert.equal(readReply("Thank you for applying. If selected, our team will contact you about interviews.").status, "Applied");
  assert.equal(readReply("Thanks for applying! We'd like to schedule a call with you").status, "Interview");
  assert.equal(readReply("Please complete the HackerRank by Friday").status, "Assessment");
  assert.equal(readReply("We are pleased to offer you the role").status, "Offer");
  assert.equal(readReply("Hello there").status, null);
});
test("says when to follow up", () => {
  const a = { status: "Applied", applied_on: "2026-12-01", next_step: "", next_date: null, last_reply: null };
  assert.deepEqual(nextAction(a, "2026-12-09"), { text: "Follow up, 8 days without news", due: true });
  assert.match(nextAction({ ...a, status: "Saved", resume: "r.pdf" }, "2026-12-03").text, /Resume ready/);
  assert.equal(nextAction(a, "2026-12-03").due, false);
  assert.equal(nextAction({ ...a, last_reply: "2026-12-07" }, "2026-12-09").due, false);
});
test("reads Himalayas jobs", () => {
  const read = (extra: object) => toJob("Himalayas", fromHimalayas({ companyName: "Acme", title: "AI Engineer", applicationLink: "https://x/1", employmentType: "Full Time", description: "<p>Hi</p>", pubDate: 1798129767, ...extra }));
  const j = read({ seniority: ["Entry-level"], locationRestrictions: ["India", "Nepal"] });
  assert.deepEqual([j.where, j.level, j.posted, j.location], ["india-remote", "junior", "2026-12-24", "Remote, India and 1 other countries"]);
  assert.equal(read({ seniority: ["Senior"], locationRestrictions: [] }).level, "senior");
  assert.equal(read({ locationRestrictions: [] }).where, "global-remote");
});
