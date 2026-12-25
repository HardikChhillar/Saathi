// Applies Claude's suggestions to the master resume, and refuses anything the master does not support.

export type Item = { id: string; heading: string; right: string; tech: string; link?: string; bullets: { id: string; text: string }[] };
export type Resume = { name: string; phone: string; email: string; linkedin: string; github: string; summary: string; skills: Record<string, string[]>; projects: Item[]; experience: Item[]; education: { heading: string; right: string }[]; leadership: string[]; order?: string[]; targets?: string[] };
export type Plan = { summary: string; first: "projects" | "experience"; skill_groups: string[]; projects: { id: string; bullets: { id: string; text: string }[] }[]; experience: { id: string; bullets: { id: string; text: string }[] }[]; missing: string[] };

const numbers = (s: string) => s.match(/\d[\d.,/]*\d|\d/g) ?? [];
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z][a-z0-9+#.]*[a-z0-9+#]|[a-z]/g) ?? []));

/** Why a rewrite is not supported by the facts, or null when it is fine. */
export function problem(text: string, facts: string, all: string, job: string): string | null {
  const known = numbers(facts);
  const n = numbers(text).find((x) => !known.includes(x));
  if (n) return `it added the number ${n}`;
  // Names and tools (Kubernetes, AWS, n8n) that appear in the job post but nowhere in the resume.
  const mine = words(all), theirs = words(job);
  for (const m of text.matchAll(/\S+/g)) {
    const w = m[0].replace(/^[^\w]+|[^\w+#]+$/g, "");
    const nameLike = /[A-Z].*[A-Z]|\d/.test(w) || (m.index > 0 && !/[.:!?]\s*$/.test(text.slice(0, m.index)) && /^[A-Z]/.test(w));
    if (nameLike) for (const part of words(w)) if (!mine.has(part) && !mine.has(part.replace(/s$/, "")) && theirs.has(part)) return `it added “${w}”, which is not in your resume`;
  }
  return null;
}

export function tailor(master: Resume, plan: Plan, job: string): { resume: Resume; changes: { from: string; to: string }[]; refused: string[] } {
  const all = JSON.stringify(master), changes: { from: string; to: string }[] = [], refused: string[] = [];
  const check = (from: string, to: string, facts: string) => {
    const t = to.trim();
    if (!t || t === from) return from;
    const why = t.length > from.length * 1.7 + 40 ? "it was too long" : problem(t, facts, all, job);
    if (why) { refused.push(`Kept “${from}” because ${why}.`); return from; }
    changes.push({ from, to: t }); return t;
  };
  const pick = (items: Item[], want: Plan["projects"], keepAll: boolean) => {
    const out: Item[] = [];
    for (const w of want) {
      const it = items.find((i) => i.id === w.id);
      if (!it || out.some((o) => o.id === it.id)) continue;
      const bullets: Item["bullets"] = [];
      for (const b of w.bullets) {
        const old = it.bullets.find((x) => x.id === b.id);
        if (old && !bullets.some((x) => x.id === old.id)) bullets.push({ id: old.id, text: check(old.text, b.text, old.text) });
      }
      out.push({ ...it, bullets: bullets.length ? bullets : it.bullets });
    }
    return keepAll || out.length < 2 ? [...out, ...items.filter((i) => !out.some((o) => o.id === i.id))] : out;
  };
  const groups = [...new Set([...plan.skill_groups.filter((g) => g in master.skills), ...Object.keys(master.skills)])];
  // Jobs stay in date order, because recruiters expect it.
  const jobs = pick(master.experience, plan.experience, true);
  return {
    resume: { ...master, summary: check(master.summary, plan.summary, all), skills: Object.fromEntries(groups.map((g) => [g, master.skills[g]])), projects: pick(master.projects, plan.projects, false), experience: master.experience.map((e) => jobs.find((x) => x.id === e.id)!), order: plan.first === "experience" ? ["experience", "projects"] : ["projects", "experience"] },
    changes, refused,
  };
}
