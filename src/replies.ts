// Reads a pasted reply and suggests a status. The person always confirms.

export const STATUSES = ["Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Closed"] as const;
export type Status = (typeof STATUSES)[number];
export type Suggestion = { status: Status | null; next: string };

const REJECT = /unfortunately|not (be )?(moving|proceeding|progressing) (forward|ahead|further)|(move|moving|proceed) (forward )?with (other|another) candidate|we regret|not (been )?selected|position has been filled|decided not to (move|proceed)/i;
const OFFER = /pleased to offer|offer letter|extend(ing)? (you )?an offer|offer of employment/i;
const TEST = /take[\s-]?home|coding (test|challenge|assessment)|online (test|assessment)|hackerrank|codility|codesignal|complete (the|this|an?|our) (short )?(assessment|assignment|test|challenge)/i;
const MEET = /(schedule|book|arrange|set up) (a |an |your |some )?(\w+ )?(call|interview|time|chat|meeting)|your availability|calendly|invite you (to|for) (a |an )?(\w+ )?(interview|call|chat)|like to (speak|chat|talk|meet) with you/i;
const ACK = /(received|thank(s| you) for) (your )?(application|applying|interest)/i;

export function readReply(text: string): Suggestion {
  if (REJECT.test(text)) return { status: "Rejected", next: "Send a short thank-you and ask for feedback" };
  if (OFFER.test(text)) return { status: "Offer", next: "Check pay, start date and terms before replying" };
  if (TEST.test(text)) return { status: "Assessment", next: "Note the deadline and the rules, then prepare" };
  if (MEET.test(text)) return { status: "Interview", next: "Reply with your free times and start preparing" };
  if (ACK.test(text)) return { status: "Applied", next: "Wait a week, then follow up" };
  return { status: null, next: "Read it and choose the status yourself" };
}

export function nextAction(a: { status: string; applied_on: string | null; next_step: string; next_date: string | null; last_reply: string | null; resume?: string }, today: string): { text: string; due: boolean } {
  if (["Rejected", "Closed"].includes(a.status)) return { text: "", due: false };
  if (a.next_step) return { text: a.next_step, due: !!a.next_date && a.next_date <= today };
  if (a.status === "Saved") return { text: a.resume ? "Resume ready. Check it, then apply" : "Prepare your resume, then apply", due: true };
  if (a.status === "Applied" && a.applied_on) {
    const since = a.last_reply && a.last_reply > a.applied_on ? a.last_reply : a.applied_on;
    const days = Math.floor((Date.parse(today) - Date.parse(since)) / 86400000);
    return days >= 7 ? { text: `Follow up, ${days} days without news`, due: true } : { text: `Follow up in ${7 - days} days`, due: false };
  }
  return { text: "Add the next step", due: true };
}
