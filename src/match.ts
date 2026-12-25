// Decides whether a job suits the search, and why. Pure functions, no network.

export type Kind = "full-time" | "internship" | "freelance";
export type Where = "india-remote" | "global-remote" | "remote-check" | "india-office" | "remote-restricted" | "elsewhere";
export type Level = "junior" | "open" | "mid" | "senior";

const ROLE = /forward[\s-]*deployed|\bFDE\b|\b(applied )?ai\b.{0,25}\b(engineer|developer|intern|builder)|\b(engineer|developer|intern)\b.{0,25}\b(ai|llm|genai|agents?|machine learning|ml)\b|applied ai|\b(llm|genai|generative ai|agents?|machine learning|ml)\b.{0,20}\b(engineer|developer|intern)/i;
const NOT_ROLE = /\b(sales|account executive|recruit\w*|marketing|counsel|designer|hardware|mechanical|electrical|director|head of|vp|trainer|task creation|annotat\w*|audio|creative|content)\b/i;
const FDE = /forward[\s-]*deployed|\bFDE\b/i;

export const isTargetRole = (title: string) => ROLE.test(title) && !NOT_ROLE.test(title);

export function kindOf(title: string, type = ""): Kind {
  const s = `${title} ${type}`;
  if (/\bintern(ship)?s?\b/i.test(s)) return "internship";
  if (/freelanc|\bcontract(or)?\b|part[\s-]?time/i.test(s)) return "freelance";
  return "full-time";
}

const INDIA = /\b(india|bengaluru|bangalore|gurgaon|gurugram|mumbai|delhi|noida|hyderabad|pune|chennai|roorkee)\b/i;
const GLOBAL = /\b(worldwide|global(ly)?|anywhere|apac|asia)\b/i;
const REGION = /\b(US|USA|U\.S\.A?|UK|EU|NA|EST|PST|ET|PT|CET|AMER|EMEA|LATAM)\b|\b(united states|canada|europe|emea|germany|france|brazil|latam|americas|united kingdom|australia|israel|north america)\b/;

/** `placeOnly` is true when the text is purely a location, so any leftover word is a place. */
export function whereOf(location: string, remote = false, placeOnly = true): Where {
  const isRemote = remote || /\bremote\b/i.test(location);
  if (INDIA.test(location)) return isRemote ? "india-remote" : "india-office";
  if (!isRemote) return "elsewhere";
  if (GLOBAL.test(location)) return "global-remote";
  if (REGION.test(location) || /\b(united states|canada|europe|germany|france|brazil|australia|israel)\b/i.test(location)) return "remote-restricted";
  const rest = location.replace(/\b(remote|hybrid|friendly|only|first|ok|fully|or|and|office)\b/gi, "").replace(/[^\p{L}]/gu, "");
  return placeOnly && rest ? "remote-restricted" : "remote-check";
}

/** The largest minimum number of years asked for, or null when none is stated. */
export function yearsOf(text: string): number | null {
  let best: number | null = null;
  for (const m of text.matchAll(/(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\s*\+?)?\s*(?:years?|yrs?)\b/gi)) {
    const n = Number(m[1]);
    const around = text.slice(Math.max(0, m.index - 50), m.index + m[0].length + 90);
    if (n <= 15 && /experience|\bexp\b|\bas an?\b|background|building|working|engineering/i.test(around)) best = Math.max(best ?? 0, n);
  }
  return best;
}

export function levelOf(title: string, years: number | null): Level {
  if (/\b(senior|sr|staff|principal|lead|manager|architect|founding)\b/i.test(title)) return "senior";
  if (/\b(intern(ship)?|junior|jr|graduate|new grad|entry[\s-]level|associate|early career)\b/i.test(title)) return "junior";
  if (years === null) return "open";
  return years <= 2 ? "junior" : years <= 4 ? "mid" : "senior";
}

const PLACE: Record<Where, [number, string]> = {
  "india-remote": [35, "Remote in India"],
  "global-remote": [35, "Remote, worldwide or Asia"],
  "remote-check": [22, "Remote, check if India is allowed"],
  "india-office": [15, "In India, office or hybrid"],
  "remote-restricted": [4, "Remote, but limited to other regions"],
  elsewhere: [0, "Outside India"],
};
const LEVEL: Record<Level, [number, string]> = {
  junior: [25, "Early-career level"],
  open: [15, "No years stated"],
  mid: [6, "Asks for 3-4 years"],
  senior: [-20, "Senior level"],
};

export function score(title: string, where: Where, level: Level, years: number | null): { score: number; why: string[] } {
  const role: [number, string] = FDE.test(title) ? [40, "Forward deployed role"] : isTargetRole(title) || /AI freelance/.test(title) ? [36, "AI or ML engineering role"] : [26, "Engineering role at an AI startup"];
  const lvl = LEVEL[level];
  const total = role[0] + PLACE[where][0] + lvl[0];
  return {
    score: Math.max(0, Math.min(100, total)),
    why: [role[1], PLACE[where][1], years !== null ? `${lvl[1]} (${years}+ years mentioned)` : lvl[1]],
  };
}
