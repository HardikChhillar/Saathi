const $ = (id) => document.getElementById(id);
const PLACES = { remote: ["india-remote", "global-remote", "remote-check"], india: ["india-remote", "global-remote", "remote-check", "india-office"] };
const STATUSES = ["Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Closed"];
const TASKS = ["resume", "message", "followup", "people", "interview"];
let jobs = [], apps = [], limit = 40, poll, taskPoll, shown = null, li = { tools: [], items: [], voice: "" }, tool = "li-profile", liPoll, liShown = null;

/** Builds an element. Text is always set as text, because job posts come from strangers. */
function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter((k) => k !== null && k !== undefined && k !== ""));
  return n;
}
const link = (url, text) => /^https?:\/\//i.test(url) ? el("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, text) : null;
async function api(path, method = "GET", data) {
  const res = await fetch(`/api/${path}`, { method, headers: { "x-saathi": "1", "content-type": "application/json" }, body: data && JSON.stringify(data) });
  const out = await res.json();
  if (!res.ok) throw new Error(out.error);
  return out;
}
const act = (label, run, cls = "") => {
  const b = el("button", { type: "button", className: cls }, label);
  b.onclick = async () => { b.disabled = true; try { await run(); } catch (e) { $("status").textContent = e.message; } finally { b.disabled = false; } };
  return b;
};

function drawJobs() {
  const q = $("q").value.trim().toLowerCase(), where = PLACES[$("where").value], level = $("level").value, kind = $("kind").value, hidden = $("hidden").checked, days = Number($("fresh").value), since = Date.now() - days * 86400000;
  const show = jobs.filter((j) => (!q || `${j.company} ${j.title}`.toLowerCase().includes(q)) && (!where || where.includes(j.place)) && (!kind || j.kind === kind)
    && (level === "all" || (level === "junior" ? j.level === "junior" : j.level !== "senior")) && (hidden || !j.hidden) && (!days || Date.parse(j.posted ?? j.first_seen) >= since));
  $("count").textContent = show.length ? `${show.length} of ${jobs.length} open jobs, best match first` : jobs.length ? "No jobs match. Try another location or level." : "No jobs yet. Press “Check for new jobs”.";
  $("joblist").replaceChildren(...show.slice(0, limit).map((j) => el("li", { className: "row" },
    el("div", { className: "score", title: "Match score out of 100" }, String(j.score)),
    el("div", {}, el("h2", {}, `${j.title}, ${j.company}`),
      el("p", { className: "quiet" }, [j.location || "Location not given", j.kind, j.posted && `posted ${j.posted}`, j.more && `${j.more} more listing${j.more > 1 ? "s" : ""}`].filter(Boolean).join(" · ")),
      el("p", { className: "quiet" }, j.why.join(" · "))),
    el("div", { className: "acts" }, act("Details", () => jobDetails(j)),
      j.application_id ? el("span", { className: "quiet" }, "Saved") : act("Save", async () => { await api(`jobs/${j.id}/save`, "POST"); await load(); }),
      act(j.application_id ? "Open tasks" : "Prepare", async () => { const a = await api(`jobs/${j.id}/save`, "POST"); if (!j.application_id) await prepare(a.id); await load(); tab("tracker"); }, "main"),
      act(j.hidden ? "Unhide" : "Hide", async () => { await api(`jobs/${j.id}/hide`, "POST", { hidden: !j.hidden }); j.hidden = !j.hidden; drawJobs(); })))));
  $("more").hidden = show.length <= limit;
}
async function jobDetails(j) {
  const d = await api(`jobs/${j.id}`);
  open(el("h2", {}, `${d.title}, ${d.company}`), el("p", { className: "quiet" }, `${d.location} · from ${d.source}`), link(d.url, "Open the original post and apply"), el("p", { className: "text" }, d.description || "No description given."));
}
function open(...kids) { $("dialog").replaceChildren(...kids.filter(Boolean), el("p", {}, act("Close", () => $("dialog").close()))); if (!$("dialog").open) $("dialog").showModal(); $("dialog").scrollTop = 0; }

function drawApps() {
  const n = (s) => apps.filter((a) => a.status === s).length;
  $("totals").textContent = STATUSES.filter(n).map((s) => `${n(s)} ${s.toLowerCase()}`).join(" · ");
  const order = [...apps].sort((a, b) => b.action.due - a.action.due);
  $("applist").replaceChildren(...(order.length ? order.map((a) => {
    const pick = el("select", { ariaLabel: `Status for ${a.company}` }, ...STATUSES.map((s) => el("option", { value: s, selected: s === a.status }, s)));
    pick.onchange = async () => { try { await api(`applications/${a.id}`, "PATCH", { status: pick.value, next_step: "", next_date: "" }); } catch (e) { $("status").textContent = e.message; } await load(); };
    const left = TASKS.filter((t) => !a.tasks[t]);
    return el("tr", {},
      el("td", {}, el("h2", {}, a.role), el("p", { className: "quiet" }, [a.company, a.kind, a.applied_on && `applied ${a.applied_on}`, a.replies.length && `${a.replies.length} repl${a.replies.length > 1 ? "ies" : "y"}`].filter(Boolean).join(" · ")),
        a.job_open === 0 ? el("p", { className: "quiet" }, "This job is no longer listed.") : null,
        el("div", { className: "acts" }, left.length ? act(left.length === 5 ? "Prepare all" : "Prepare the rest", async () => { await prepare(a.id, left); await load(); }, "main") : null, act("Paste reply", () => replyForm(a)), act("Edit", () => edit(a)), link(a.url, "Open post"))),
      el("td", {}, pick, a.action.text ? el("p", { className: a.action.due ? "due quiet" : "quiet" }, a.action.text + (a.next_date ? `, by ${a.next_date}` : "")) : null),
      ...TASKS.map((t) => el("td", {}, taskCell(a, t))));
  }) : [el("tr", {}, el("td", { colSpan: 7, className: "quiet" }, "Nothing here yet. Press Prepare on a job, or add one you found on LinkedIn."))]));
}

const prepare = (id, tasks = TASKS) => api(`applications/${id}/prepare`, "POST", { tasks });
function taskCell(a, t) {
  const s = a.tasks[t]?.state;
  if (s === "working") return el("span", { className: "quiet" }, "Working…");
  if (s === "ready") { const b = act("Read", () => show(a.id, t)); b.ariaPressed = String(shown?.id === a.id && shown?.task === t); b.ariaLabel = `Read ${t} for ${a.company}`; return b; }
  const b = act(s === "failed" ? "Try again" : "Make", async () => { await prepare(a.id, [t]); await load(); });
  b.title = a.tasks[t]?.error ?? ""; b.ariaLabel = `${b.textContent}: ${t} for ${a.company}`;
  return s === "failed" ? el("div", {}, b, el("p", { className: "error quiet" }, a.tasks[t].error)) : b;
}

/** Shows simple Markdown as elements. Nothing in it is ever treated as HTML. */
function markdown(text, copy) {
  const inline = (s) => s.split(/(\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/).map((p) => {
    const l = p.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
    if (l) return l[2].startsWith("/api/") ? el("a", { href: l[2], target: "_blank" }, l[1]) : link(l[2], l[1]) ?? l[1];
    return /^\*\*.+\*\*$/.test(p) ? el("strong", {}, p.slice(2, -2)) : p;
  });
  const root = el("div", { className: "md" }), sections = text.split(/\n(?=## )/);
  for (const s of sections) {
    const [first, ...rest] = s.split("\n"), body = rest.join("\n").trim();
    if (first.startsWith("## ")) {
      const mark = first.startsWith("## Copy: "), h = el("h2", {}, first.slice(mark ? 9 : 3));
      if (copy || mark) { const b = act("Copy", async () => { await navigator.clipboard.writeText(body.replace(/^Subject: .*\n+/, "")); b.textContent = "Copied"; }, "copy"); h.append(b); }
      root.append(h);
    } else root.append(el(first.startsWith("# ") ? "h1" : "p", {}, ...inline(first.replace(/^# /, ""))));
    for (const block of body.split(/\n{2,}/).filter(Boolean)) {
      const lines = block.split("\n");
      root.append(lines.every((l) => l.startsWith("- ")) ? el("ul", {}, ...lines.map((l) => el("li", {}, ...inline(l.slice(2))))) : el("p", {}, ...inline(block)));
    }
  }
  return root;
}
async function show(id, task) {
  const x = await api(`applications/${id}/tasks/${task}`), a = apps.find((y) => y.id === id);
  shown = { id, task }; drawApps();
  const again = act("Make again", async () => { if (!confirm("Replace this with a new version?")) return; await prepare(id, [task]); await load(); });
  $("panel").replaceChildren(markdown(x.markdown, ["message", "followup"].includes(task)), ...(task === "interview" ? [practice(a, x.data.questions)] : []), el("p", {}, again));
  $("panel").scrollTop = 0;
}
function practice(a, questions) {
  let n = 0;
  const q = el("p", {}), box = el("textarea", { rows: 6, placeholder: "Type your answer, or use the microphone key on your Mac to dictate", ariaLabel: "Your answer" }), out = el("div");
  const next = () => { q.textContent = questions[n % questions.length]; box.value = ""; out.replaceChildren(); };
  next();
  return el("section", { className: "md" }, el("h2", {}, "Mock interview"), el("p", { className: "quiet" }, "Answer without looking at the notes above."), q, box, el("div", { className: "acts" },
    act("Hear question", () => { speechSynthesis.cancel(); speechSynthesis.speak(new SpeechSynthesisUtterance(q.textContent)); }),
    act("Next question", () => { n++; next(); }),
    act("Get feedback", async () => { const asked = q.textContent; out.replaceChildren(el("p", { className: "quiet" }, "Reading your answer…")); try { const r = await api(`applications/${a.id}/practise`, "POST", { question: asked, answer: box.value }); if (q.textContent === asked) out.replaceChildren(markdown(r.markdown)); } catch (e) { out.replaceChildren(el("p", { className: "error" }, e.message)); } }, "main")), out);
}

const field = (label, name, value, type = "text", wide = false) => el("label", { className: wide ? "wide" : "" }, label, type === "area" ? el("textarea", { name, rows: 4, value: value ?? "" }) : el("input", { name, type, value: value ?? "" }));
const choice = (label, name, value, all) => el("label", {}, label, el("select", { name }, ...all.map((s) => el("option", { value: s, selected: s === value }, s))));
function form(title, kids, save, ...extra) {
  const error = el("p", { className: "error wide", role: "alert" }), f = el("form", {}, ...kids.filter(Boolean), error, el("button", { className: "main wide" }, "Save"));
  f.onsubmit = async (e) => { e.preventDefault(); try { await save(Object.fromEntries(new FormData(f))); } catch (x) { error.textContent = x.message; } };
  open(el("h2", {}, title), f, ...extra);
}
function edit(a) {
  form(a ? `${a.role}, ${a.company}` : "Add an application", [
    field("Company", "company", a?.company), field("Role", "role", a?.role), field("Link", "url", a?.url, "url", true),
    choice("Type", "kind", a?.kind ?? "full-time", ["full-time", "internship", "freelance"]), choice("Status", "status", a?.status ?? "Saved", STATUSES),
    field("Applied on", "applied_on", a?.applied_on, "date"), field("Resume used", "resume", a?.resume),
    field("Next step", "next_step", a?.next_step), field("Next date", "next_date", a?.next_date, "date"), field("Notes", "notes", a?.notes, "area", true),
    a?.job_id ? null : field("Job description, needed for a good resume and messages", "description", a?.description, "area", true),
  ], async (v) => { await api(a ? `applications/${a.id}` : "applications", a ? "PATCH" : "POST", v); $("dialog").close(); await load(); },
  ...(a?.replies ?? []).map((r) => el("div", {}, el("p", { className: "quiet" }, `Reply added ${r.received}`), el("p", { className: "text" }, r.text))),
  a ? act("Delete this application", async () => { if (confirm(`Delete ${a.role} at ${a.company}, with its replies?`)) { await api(`applications/${a.id}`, "DELETE"); $("dialog").close(); await load(); } }) : null);
}
function replyForm(a) {
  form(`Reply from ${a.company}`, [field("Paste the message", "text", "", "area", true)], async (v) => {
    const { suggestion: s } = await api(`applications/${a.id}/replies`, "POST", v);
    await load();
    open(el("h2", {}, s.status ? `This looks like: ${s.status}` : "The status is not clear"), el("p", {}, s.next),
      s.status ? act(`Set status to ${s.status}`, async () => { await api(`applications/${a.id}`, "PATCH", { status: s.status, next_step: s.status === "Applied" ? "" : s.next, next_date: "" }); $("dialog").close(); await load(); }, "main") : null);
  });
}

function drawToday() {
  const part = (title, rows, none) => el("section", {}, el("h2", {}, title), ...(rows.length ? rows : [el("p", { className: "quiet" }, none)]));
  const row = (main, sub, ...acts) => el("div", { className: "line" }, el("div", {}, el("p", {}, main), el("p", { className: "quiet" }, sub)), el("div", { className: "acts" }, ...acts));
  const due = apps.filter((a) => a.action.due), fit = jobs.filter((j) => !j.application_id && !j.hidden && j.level !== "senior" && PLACES.remote.includes(j.place)), week = Date.now() - 7 * 86400000;
  const fresh = fit.filter((j) => Date.parse(j.posted ?? j.first_seen) >= week).slice(0, 6), plan = li.items.find((i) => i.tool === "li-plan" && i.state === "ready"), planOld = !plan || Date.parse(plan.created) < week;
  $("todaylist").replaceChildren(
    part("Do these first", due.slice(0, 10).map((a) => row(`${a.role}, ${a.company}`, a.action.text, act("Open", () => { tab("tracker"); }), act("Paste reply", () => replyForm(a)))), "Nothing is due. Prepare a new job below."),
    part("New jobs this week", fresh.map((j) => row(`${j.title}, ${j.company}`, `Match ${j.score} · ${j.why.join(" · ")}`, act("Details", () => jobDetails(j)), act("Prepare", async () => { const a = await api(`jobs/${j.id}/save`, "POST"); await prepare(a.id); await load(); tab("tracker"); }, "main"))), "No new matching jobs this week. Press “Check for new jobs”."),
    part("LinkedIn", [planOld ? row("Plan this week", "Post ideas from your real work, and people to engage with", act("Make a plan", async () => { await runTool("li-plan", {}); tab("linkedin"); }, "main")) : row("This week's plan is ready", "20 minutes of useful comments a day is enough to start", act("Read the plan", async () => { await showLi(plan.id); tab("linkedin"); })),
      ...(li.items.some((i) => i.tool === "li-profile") ? [] : [row("Score your profile", "Recruiters look here before they reply", act("Start", () => { tool = "li-profile"; drawLi(); tab("linkedin"); }))])], ""));
}
async function runTool(id, input) { const x = await api("linkedin/run", "POST", { tool: id, input }); liShown = x.id; await loadLi(); }
function drawTool() {
  const t = li.tools.find((x) => x.id === tool); if (!t) return;
  $("tools").replaceChildren(...li.tools.map((x) => { const b = act(x.name, () => { tool = x.id; drawTool(); }); b.ariaPressed = String(x.id === tool); return b; }));
  const error = el("p", { className: "error wide", role: "alert" });
  const form = el("form", {}, ...t.fields.map((x) => x.kind === "yes" ? choice(x.label, x.name, "no", ["no", "yes"]) : field(x.label + (x.need ? "" : " (optional)").replace(/^ \(optional\)$/, /optional/.test(x.label) ? "" : " (optional)"), x.name, "", x.kind ?? "text", x.kind === "area" || !x.kind)), error, el("button", { className: "main wide" }, "Make"));
  form.onsubmit = async (e) => { e.preventDefault(); error.textContent = ""; try { await runTool(t.id, Object.fromEntries(new FormData(form))); } catch (x) { error.textContent = x.message; } };
  const box = el("textarea", { rows: 5, value: li.voice, ariaLabel: "Samples of your writing" });
  $("toolform").replaceChildren(el("h2", {}, t.name), el("p", { className: "quiet" }, t.about + (t.mac ? "" : " This one needs “Written by” set to Claude.")), form,
    el("details", {}, el("summary", { className: "quiet" }, "How I write (used by Claude)"), el("p", { className: "quiet" }, "Paste two or three things you wrote yourself."), box, act("Save", async () => { await api("linkedin/voice", "POST", { voice: box.value }); li.voice = box.value; })));
}
function drawLi() { drawTool(); drawMade(); }
function drawMade() {
  $("made").replaceChildren(...(li.items.length ? li.items.map((i) => el("div", { className: "line" }, el("div", {}, el("p", {}, li.tools.find((x) => x.id === i.tool)?.name ?? i.tool), el("p", { className: i.state === "failed" ? "error quiet" : "quiet" }, i.state === "working" ? "Working…" : i.state === "failed" ? i.error : new Date(i.created).toLocaleString() + (i.posted ? `, posted ${i.posted}` : ""))),
    el("div", { className: "acts" }, i.state === "ready" ? act("Read", () => showLi(i.id)) : null, i.state === "working" ? null : act("Delete", async () => { if (confirm("Delete this?")) { await api(`linkedin/${i.id}`, "DELETE"); if (liShown === i.id) { liShown = null; $("lipanel").replaceChildren(); } await loadLi(); } })))) : [el("p", { className: "quiet" }, "Nothing yet.")]));
}
async function showLi(id) {
  const x = await api(`linkedin/${id}`); liShown = id;
  const posts = ["li-post", "li-carousel", "li-repurpose"].includes(x.tool);
  $("lipanel").replaceChildren(...(x.state === "ready" ? [x.slides ? el("p", {}, el("a", { href: `/api/linkedin/${id}/slides.pdf`, target: "_blank" }, "Open the carousel PDF")) : "", markdown(x.markdown), posts ? act(x.posted ? `Posted ${x.posted}. Undo` : "I posted this", async () => { await api(`linkedin/${id}/posted`, "POST", { posted: !x.posted }); await loadLi(); await showLi(id); }) : ""] : [el("p", { className: x.state === "failed" ? "error" : "quiet" }, x.state === "failed" ? x.error : "Working…")]));
  $("lipanel").scrollTop = 0;
}
async function loadLi() {
  const was = li.items.find((i) => i.id === liShown)?.state; li = await api("linkedin"); drawMade(); drawToday();
  const now = li.items.find((i) => i.id === liShown)?.state;
  if (liShown && now && now !== was) await showLi(liShown);
  clearTimeout(liPoll); if (li.items.some((i) => i.state === "working")) liPoll = setTimeout(loadLi, 1200);
}

async function load() { [jobs, apps] = await Promise.all([api("jobs"), api("applications")]); drawJobs(); drawApps(); drawToday();
  clearTimeout(taskPoll);
  if (apps.some((a) => Object.values(a.tasks).some((t) => t.state === "working"))) taskPoll = setTimeout(load, 3000);
}
async function watch() {
  clearTimeout(poll);
  const s = await api("status");
  $("refresh").disabled = s.running;
  $("writer").value = s.writer;
  $("writernote").textContent = s.writer === "claude" ? "Sends your resume and the job post to Anthropic." : s.modelReady ? "" : `Open Ollama for better wording (${s.model}). It works without it too.`;
  $("status").textContent = s.running ? "Checking job boards…" : s.last ? `Checked ${new Date(s.last.at).toLocaleString()}, ${s.last.added} new${s.last.failed.length ? `, ${s.last.failed.length} sources failed` : ""}` : "";
  $("status").title = s.last?.failed.join("\n") ?? "";
  if (s.running) poll = setTimeout(async () => { await watch(); await load(); }, 2500);
}
for (const id of ["q", "where", "kind", "level", "fresh", "hidden"]) $(id).addEventListener("input", () => { limit = 40; drawJobs(); });
$("writer").onchange = async () => { await api("writer", "POST", { writer: $("writer").value }); await watch(); };
$("more").onclick = () => { limit += 40; drawJobs(); };
$("add").onclick = () => edit(null);
$("refresh").onclick = async () => { await api("refresh", "POST"); await watch(); };
function tab(name) { for (const o of document.querySelectorAll("nav button")) { const on = o.dataset.tab === name; o.ariaPressed = String(on); $(o.dataset.tab).hidden = !on; } }
for (const b of document.querySelectorAll("nav button")) b.onclick = () => tab(b.dataset.tab);
await load(); await loadLi(); drawTool(); await watch();
