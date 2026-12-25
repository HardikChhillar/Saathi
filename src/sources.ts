// Reads public job feeds. LinkedIn is not here on purpose: it bans scraping.
import { readFileSync } from "node:fs";
import { isTargetRole, kindOf, levelOf, score, whereOf, yearsOf } from "./match.ts";
import type { Kind, Level, Where } from "./match.ts";

export type Job = { source: string; company: string; title: string; location: string; url: string; kind: Kind; where: Where; level: Level; years: number | null; score: number; why: string[]; description: string; posted: string | null };
export type Source = { name: string; load: () => Promise<Job[]> };
export type Raw = { company: string; title: string; location: string; url: string; text: string; type?: string; remote?: boolean; posted?: string | null; placeOnly?: boolean; seniority?: string[] };

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", bull: "•" };
const decode = (s: string) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e: string) => {
  if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? all;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
export const plain = (html: string) => decode(html.replace(/<(br|\/?p|\/?li|\/?div|\/?h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "")).replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

export function toJob(source: string, r: Raw): Job {
  const years = yearsOf(r.text);
  const where = whereOf(r.location, r.remote, r.placeOnly ?? true);
  const said = r.seniority ?? [];
  const level = levelOf(said.length && said.every((s) => /senior|manager|director|executive/i.test(s)) ? `Senior ${r.title}` : said.some((s) => /entry|junior/i.test(s)) ? `Junior ${r.title}` : r.title, years);
  return { source, company: r.company, title: r.title.trim(), location: r.location, url: r.url, kind: kindOf(r.title, r.type), where, level, years, ...score(r.title, where, level, years), description: r.text.slice(0, 8000), posted: r.posted?.slice(0, 10) ?? null };
}

async function get(url: string): Promise<any> {
  const res = await fetch(url, { signal: AbortSignal.timeout(25000), headers: { "user-agent": "job-board-reader" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const nice = (slug: string) => slug.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());

const boards: Record<string, (slug: string) => Promise<Raw[]>> = {
  async ashby(slug) {
    const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
    return d.jobs.map((j: any) => ({ company: nice(slug), title: j.title, location: [j.location, ...(j.secondaryLocations ?? []).map((l: any) => l.location)].filter(Boolean).join("; "), url: j.jobUrl, text: j.descriptionPlain ?? "", type: j.employmentType, remote: j.isRemote === true && j.workplaceType !== "Hybrid", posted: j.publishedAt }));
  },
  async greenhouse(slug) {
    const d = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
    return d.jobs.map((j: any) => ({ company: nice(slug), title: j.title, location: j.location?.name ?? "", url: j.absolute_url, text: plain(decode(j.content ?? "")), posted: j.first_published ?? j.updated_at }));
  },
  async lever(slug) {
    const d = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    return d.map((j: any) => ({ company: nice(slug), title: j.text, location: (j.categories?.allLocations ?? [j.categories?.location]).filter(Boolean).join("; "), url: j.hostedUrl, text: [j.descriptionPlain ?? "", ...(j.lists ?? []).map((l: any) => `${l.text}\n${plain(l.content)}`)].join("\n"), type: j.categories?.commitment, remote: j.workplaceType === "remote", posted: j.createdAt ? new Date(j.createdAt).toISOString() : null }));
  },
};

/** One Hacker News comment. The first line is usually "Company | Role | Place | Remote". */
export function fromHN(c: { id: number; text: string | null; created_at: string }, freelance: boolean): Raw | null {
  const text = plain(c.text ?? "");
  const head = text.split("\n")[0].slice(0, 300);
  if (freelance ? !/^\W*seeking freelancer/i.test(text) : !head.includes("|")) return null;
  const parts = head.split("|").map((s) => s.trim()).filter(Boolean);
  const role = parts.slice(1).find((p) => isTargetRole(p)) ?? (freelance && isTargetRole(text.slice(0, 1500)) ? "AI freelance project" : null);
  if (!role) return null;
  return { company: freelance ? "Hacker News client" : parts[0].replace(/\s*\(?https?:\S+/g, "").slice(0, 80), title: role.slice(0, 120), location: parts.slice(1).filter((p) => p !== role).join(" | ").slice(0, 160) || (/\bremote\b/i.test(head) ? "Remote" : ""), url: `https://news.ycombinator.com/item?id=${c.id}`, text, type: freelance ? "freelance" : head, posted: c.created_at, placeOnly: false };
}

async function hackerNews(): Promise<Raw[]> {
  const d = await get("https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=12");
  const out: Raw[] = [];
  for (const [pattern, freelance] of [[/who is hiring/i, false], [/seeking freelancer/i, true]] as const) {
    const story = d.hits.find((h: any) => pattern.test(h.title));
    if (!story) continue;
    const thread = await get(`https://hn.algolia.com/api/v1/items/${story.objectID}`);
    for (const c of thread.children) { const r = fromHN(c, freelance); if (r) out.push(r); }
  }
  return out;
}

async function remotive(): Promise<Raw[]> {
  const d = await get("https://remotive.com/api/remote-jobs");
  return d.jobs.map((j: any) => ({ company: j.company_name, title: j.title, location: `Remote, ${j.candidate_required_location || "check"}`, url: j.url, text: plain(j.description ?? ""), type: j.job_type, remote: true, posted: j.publication_date }));
}

/** Remote jobs that accept people in India. */
export function fromHimalayas(j: any): Raw {
  const only: string[] = j.locationRestrictions ?? [];
  const posted = Number(j.pubDate);
  return { company: j.companyName, title: j.title, location: only.length ? `Remote, India${only.length > 1 ? ` and ${only.length - 1} other countries` : ""}` : "Remote, worldwide", url: j.applicationLink || j.guid, text: plain(j.description ?? j.excerpt ?? ""), type: j.employmentType, remote: true, seniority: j.seniority, posted: posted ? new Date(posted < 1e12 ? posted * 1000 : posted).toISOString() : null };
}
async function himalayas(): Promise<Raw[]> {
  const found = new Map<string, Raw>();
  for (const q of ["forward deployed engineer", "ai engineer", "machine learning engineer", "llm engineer", "ai intern"]) {
    for (const page of [1, 2]) {
      const d = await get(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=IN&sort=recent&page=${page}`);
      for (const j of d.jobs) {
        const only: string[] = j.locationRestrictions ?? [];
        if (!only.length || only.includes("India")) found.set(j.guid, fromHimalayas(j));
      }
      if (d.jobs.length < 20) break;
    }
  }
  return [...found.values()];
}

/** Y Combinator pages carry their data as JSON in one attribute. */
export function pageData(page: string): any {
  const m = page.match(/data-page="([^"]+)"/);
  if (!m) throw new Error("The page has changed and could not be read");
  return JSON.parse(decode(m[1])).props;
}
export async function ycPage(path: string): Promise<any> {
  const res = await fetch(`https://www.ycombinator.com${path}`, { signal: AbortSignal.timeout(25000), headers: { "user-agent": "job-board-reader" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return pageData(await res.text());
}
/** "27 days" or "about 2 months" ago, as a date. */
export function ago(text: string, now = Date.now()): string | null {
  const m = text?.match(/(\d+)\s*(minute|hour|day|month|year)/);
  if (!m) return null;
  const days = { minute: 0, hour: 0, day: 1, month: 30, year: 365 }[m[2]]!;
  return new Date(now - Number(m[1]) * days * 86400000).toISOString();
}
export function fromYC(j: any, now = Date.now()): Raw | null {
  const ai = /\b(ai|llms?|agents?|machine learning)\b/i.test(j.companyOneLiner ?? "");
  if (/year/.test(j.createdAt ?? "") || j.role !== "eng") return null;
  if (!isTargetRole(j.title) && !(ai && /software|full.?stack|backend|product engineer|founding engineer|python/i.test(j.title))) return null;
  const place = String(j.location ?? "").replace(/\bIN\b/g, "India");
  return { company: j.companyName, title: j.title, location: /\bindia\b/i.test(j.title) && !/india/i.test(place) ? `India (from the title); listed as ${place}` : place, url: `https://www.ycombinator.com${j.url}`, text: `${j.companyName} (YC ${j.companyBatchName}): ${j.companyOneLiner}\nExperience: ${j.minExperience || "not stated"}\nPay: ${j.salaryRange || "not stated"}`, type: j.type, posted: ago(j.createdAt, now) };
}
async function yCombinator(): Promise<Raw[]> {
  const found = new Map<string, Raw>();
  for (const path of ["/jobs/role/software-engineer/india", "/jobs/role/software-engineer/remote", "/jobs/role/software-engineer"]) {
    for (const j of (await ycPage(path)).jobPostings ?? []) { const r = fromYC(j); if (r) found.set(r.url, r); }
  }
  return [...found.values()];
}

export function allSources(): Source[] {
  const list: Record<string, string[]> = JSON.parse(readFileSync(new URL("../companies.json", import.meta.url), "utf8"));
  const wrap = (name: string, load: () => Promise<Raw[]>): Source => ({ name, load: async () => (await load()).filter((r) => isTargetRole(r.title) || r.title === "AI freelance project").map((r) => toJob(name, r)) });
  return [
    { name: "Y Combinator", load: async () => (await yCombinator()).map((r) => toJob("Y Combinator", r)) },
    wrap("Hacker News", hackerNews),
    wrap("Remotive", remotive),
    wrap("Himalayas", himalayas),
    ...Object.entries(list).flatMap(([board, slugs]) => slugs.map((s) => wrap(`${board}:${s}`, () => boards[board](s)))),
  ];
}
