// The dashboard: outreach (tomorrow's review list, conversations, everyone, follow-up wording, settings), to-dos and
// notifications. One page, plain DOM. Every piece of text from an email is set with textContent, never as HTML.

const CSS = `
:root{--bg:#f6f5f2;--card:#fff;--ink:#1c1c1e;--mute:#6e6e73;--line:#e5e3de;--accent:#3b5bdb;--good:#2b8a3e;--bad:#c92a2a;--warn:#e67700}
@media (prefers-color-scheme:dark){:root{--bg:#141416;--card:#1e1e21;--ink:#f2f2f4;--mute:#9a9aa1;--line:#2e2e33;--accent:#748ffc;--good:#69db7c;--bad:#ff8787;--warn:#ffc078}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 -apple-system,BlinkMacSystemFont,"SF Pro Text",system-ui,sans-serif}
header{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:14px 24px;display:flex;gap:18px;align-items:center;z-index:2}
header b{font-size:17px;margin-right:12px}header a{color:var(--mute);text-decoration:none}header a.on{color:var(--ink);font-weight:600}
main{max-width:1100px;margin:0 auto;padding:24px}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin-bottom:18px}
h2{font-size:17px;margin:0 0 12px}h3{font-size:14px;margin:16px 0 8px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.grow{flex:1}.mute{color:var(--mute)}.small{font-size:13px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}.stat b{display:block;font-size:24px}
button{font:inherit;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:9px;padding:6px 12px;cursor:pointer}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}button.danger{color:var(--bad)}button:disabled{opacity:.5}
input,textarea,select{font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:9px;padding:7px 10px}
textarea{width:100%;min-height:160px}
.lead{border-top:1px solid var(--line);padding:10px 0}.lead:first-child{border-top:0}
.pill{display:inline-block;font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid var(--line);color:var(--mute)}
.pill.good{color:var(--good);border-color:var(--good)}.pill.bad{color:var(--bad);border-color:var(--bad)}.pill.warn{color:var(--warn);border-color:var(--warn)}
pre{white-space:pre-wrap;font:14px/1.5 inherit;background:var(--bg);border-radius:9px;padding:12px;margin:8px 0}
table{width:100%;border-collapse:collapse;font-size:13px}td,th{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}
a{color:var(--accent)}.hidden{display:none}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px}.col{background:var(--bg);border-radius:10px;padding:10px}
.todo{display:flex;gap:8px;align-items:flex-start;padding:5px 0}.todo input{margin-top:3px}
.msg{border-left:3px solid var(--line);padding:4px 10px;margin:8px 0}.msg.in{border-color:var(--accent)}
`;

export function loginPage(error?: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Alfred</title><style>${CSS}</style></head>
<body><main style="max-width:380px;margin-top:12vh"><div class="card"><h2>Alfred</h2>
<p class="mute small">Type your claim code (it's in <code>.claim-code</code> in your alfred-lite folder).</p>
${error ? `<p style="color:var(--bad)">${error}</p>` : ""}
<form method="post" action="/dashboard/login" class="row"><input name="code" type="password" class="grow" autofocus><button class="primary">Sign in</button></form>
</div></main></body></html>`;
}

export function dashboardPage(): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Alfred</title><style>${CSS}</style></head>
<body><header><b>Alfred</b>
<a href="#outreach">Outreach</a><a href="#people">Everyone</a><a href="#followups">Follow-ups</a><a href="#todos">To-dos</a><a href="#settings">Settings</a><a href="#alerts">Notifications</a></header>
<main id="app"><p class="mute">Loading…</p></main>
<script>${SCRIPT}</script></body></html>`;
}

const SCRIPT = String.raw`
const api = async (action, extra = {}) => {
  const r = await fetch("/dashboard/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
  const j = await r.json().catch(() => ({ error: "bad response" }));
  if (!r.ok) throw new Error(j.error || r.status);
  return j;
};
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return el;
}
const safeUrl = (u) => (typeof u === "string" && /^https?:\/\//.test(u) ? u : null);
const link = (u, text) => (safeUrl(u) ? h("a", { href: u, target: "_blank", rel: "noopener" }, text) : null);
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");
const app = document.getElementById("app");
const pillFor = { needs_reply: ["Reply needed", "warn"], awaiting_response: ["Awaiting response", ""], moving_forward: ["Moving forward", "good"], rejected: ["Rejected", "bad"] };
const act = (fn) => async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(); await render(); } catch (err) { alertBox(err.message); b.disabled = false; } };
function alertBox(text) { const el = h("div", { class: "card", style: "border-color:var(--bad)" }, text); app.prepend(el); setTimeout(() => el.remove(), 6000); }

async function leadDetail(id, box) {
  if (box.childElementCount) { box.replaceChildren(); return; }
  const { lead, messages, sends, status_label } = await api("outreach_lead", { id });
  box.append(
    lead.subject ? h("div", { class: "small mute" }, "Subject: ", lead.subject) : null,
    lead.body ? h("pre", {}, lead.body) : null,
    sends.length ? h("div", { class: "small mute" }, sends.map((s) => (s.step === 1 ? "First email" : "Follow-up " + (s.step - 1)) + ": " + s.state + " " + when(s.sent_at || s.send_at)).join(" · ")) : null,
    status_label ? h("h3", {}, "Conversation · " + status_label) : null,
    messages.filter((m) => m.kind === "message").map((m) => h("div", { class: "msg " + m.direction }, h("div", { class: "small mute" }, (m.direction === "in" ? m.sender || lead.name : "You") + " · " + when(m.at)), h("pre", {}, m.body || m.snippet || ""))),
  );
}

function leadRow(l, buttons) {
  const box = h("div");
  const st = l.status && pillFor[l.status];
  return h("div", { class: "lead" },
    h("div", { class: "row" },
      h("div", { class: "grow" },
        h("b", {}, l.name), " ", h("span", { class: "mute small" }, [l.role, l.org].filter(Boolean).join(" · ")), " ",
        h("span", { class: "pill" }, l.track), st ? [" ", h("span", { class: "pill " + st[1] }, st[0])] : null,
        h("div", { class: "small mute" }, l.summary || "", l.ref_title ? [" · ", link(l.ref_url, l.ref_title) || l.ref_title] : null),
        l.reply_snippet ? h("div", { class: "small" }, "“" + l.reply_snippet.slice(0, 220) + "”") : null,
      ),
      h("button", { onclick: () => leadDetail(l.id, box) }, "Open"),
      l.thread_url ? link(l.thread_url, "Gmail") : null,
      buttons || null,
    ),
    box,
  );
}

async function outreach() {
  const s = await api("outreach_stats");
  const out = [];
  if (!s.tracks.length) out.push(h("div", { class: "card" }, h("h2", {}, "Not set up yet"), h("p", {}, "Open Claude Code in your alfred-lite folder and type /setup. It interviews you and sets up who to reach.")));
  if (!s.gmail) out.push(h("div", { class: "card" }, h("b", {}, "Gmail isn't connected. "), "Nothing sends until it is: run ", h("code", {}, "node bin/gmail-connect.mjs <client file>"), "."));
  out.push(h("div", { class: "card" },
    h("div", { class: "row" }, h("h2", { class: "grow" }, "Outreach"), s.paused ? h("span", { class: "pill bad" }, "Paused") : h("span", { class: "pill good" }, "Running"),
      s.paused ? h("button", { onclick: act(() => api("outreach_resume")) }, "Resume") : h("button", { onclick: act(() => api("outreach_pause")) }, "Pause all sending")),
    h("div", { class: "stats" },
      [["First emails sent", s.firstSent], ["Replied", s.replied], ["Reply rate", s.replyRate + "%"], ["Bounced", s.bounced], ["Moving forward", s.conversations.moving_forward], ["Waiting on you", s.conversations.needs_reply]].map(([k, v]) => h("div", { class: "stat" }, h("b", {}, v), h("span", { class: "mute small" }, k)))),
    h("p", { class: "small mute" }, s.tracks.map((t) => t.label + ": " + (s.by_track[t.key]?.sent ?? 0) + " sent, " + (s.by_track[t.key]?.replied ?? 0) + " replied").join(" · ")),
  ));
  const review = h("div", { class: "card", id: "review" },
    h("div", { class: "row" }, h("h2", { class: "grow" }, "Review list for " + s.next_batch_date + " (" + s.review.length + ")"),
      s.review_approved ? h("span", { class: "pill good" }, "Approved") : s.review_held ? h("span", { class: "pill bad" }, "Held") : h("span", { class: "pill warn" }, "Waiting for you"),
      h("button", { class: "primary", onclick: act(() => api("outreach_approve_batch", { date: s.next_batch_date })) }, "Approve list"),
      h("button", { onclick: act(() => api("outreach_hold_batch", { date: s.next_batch_date })) }, "Hold")),
    h("p", { class: "small mute" }, "These go out on " + s.next_batch_date + ", spread through the day. Open each to read the email. Remove anyone you don't want. A held list doesn't send until you approve it." + (s.later_count ? " " + s.later_count + " more are written for later days." : "")),
    s.review.length ? s.review.map((l) => leadRow(l, h("button", { class: "danger", onclick: act(() => api("outreach_remove", { id: l.id })) }, "Remove"))) : h("p", { class: "mute" }, "Nothing written yet. Run /find-people in Claude Code (the Mac app runs it every weekday)."),
  );
  out.push(review);
  const convo = h("div", { class: "card", id: "conversations" }, h("h2", {}, "Conversations (" + s.replies.length + ")"),
    s.replies.length ? s.replies.map((l) => leadRow(l, [
      h("select", { onchange: async (e) => { await api("outreach_outcome", { id: l.id, outcome: e.target.value }); render(); } },
        ["open", "moving_forward", "rejected"].map((o) => h("option", { value: o, selected: (l.status === o || (o === "open" && !["moving_forward", "rejected"].includes(l.status))) || null }, o === "open" ? "Open" : o === "moving_forward" ? "Moving forward" : "Rejected"))),
    ])) : h("p", { class: "mute" }, "No replies yet."));
  out.push(convo);
  return out;
}

async function people() {
  const { rows } = await api("outreach_table");
  const t = h("table", {}, h("tr", {}, ["Name", "Org", "Track", "State", "First sent", "Follow-ups", "Next", ""].map((x) => h("th", {}, x))),
    rows.map((r) => h("tr", {}, h("td", {}, r.name, h("div", { class: "mute" }, r.email)), h("td", {}, r.org || ""), h("td", {}, r.track), h("td", {}, r.status ? pillFor[r.status][0] : r.state),
      h("td", {}, when(r.first_sent_at)), h("td", {}, r.follow_ups_sent), h("td", {}, when(r.next_at)),
      h("td", {}, ["active", "finished", "scheduled"].includes(r.state) ? h("button", { class: "danger", onclick: act(() => api("outreach_dnc", { id: r.id })) }, "Stop") : ""))));
  return [h("div", { class: "card" }, h("h2", {}, "Everyone (" + rows.length + ")"), rows.length ? t : h("p", { class: "mute" }, "Nobody yet."))];
}

async function followups() {
  const [{ templates, follow_up_days }, { tracks }] = await Promise.all([api("outreach_templates"), api("outreach_stats")]);
  const out = [h("div", { class: "card" }, h("h2", {}, "Follow-up wording"),
    h("p", { class: "small mute" }, "Follow-ups go out on business days " + follow_up_days.join(" and ") + " after the first email, in the same Gmail thread, and stop as soon as someone answers. Nothing sends until you approve the wording. {greeting} repeats the first email's opening line; {first_name} and {last_name} work too."))];
  for (const t of tracks) for (let step = 2; step <= follow_up_days.length + 1; step++) {
    const tpl = templates.find((x) => x.track === t.key && x.step === step);
    const ta = h("textarea", {}, tpl?.body ?? "");
    out.push(h("div", { class: "card" },
      h("div", { class: "row" }, h("b", { class: "grow" }, t.label + " · follow-up " + (step - 1)), tpl?.approved ? h("span", { class: "pill good" }, "Approved") : h("span", { class: "pill warn" }, "Not approved")),
      ta,
      h("div", { class: "row" }, h("button", { onclick: act(() => api("outreach_template", { track: t.key, step, body: ta.value })) }, "Save"),
        h("button", { class: "primary", onclick: act(() => api("outreach_template", { track: t.key, step, body: ta.value, approve: true })) }, "Save and approve"))));
  }
  return out;
}

async function todos() {
  const b = await api("todos");
  const input = h("input", { class: "grow", placeholder: "Add a to-do (today)" });
  const add = act(async () => { if (input.value.trim()) await api("todo_add", { text: input.value.trim() }); });
  input.addEventListener("keydown", (e) => e.key === "Enter" && add({ currentTarget: e.target }));
  const names = { today: "Today", week: "This week", month: "This month", eventually: "Eventually" };
  return [h("div", { class: "card" }, h("div", { class: "row" }, input, h("button", { class: "primary", onclick: add }, "Add")), h("div", { class: "cols", style: "margin-top:14px" },
    Object.entries(names).map(([k, label]) => h("div", { class: "col" }, h("h3", {}, label + " (" + b.todos[k].length + ")"),
      b.todos[k].map((t) => h("div", { class: "todo" }, h("input", { type: "checkbox", onchange: act(() => api("complete", { id: t.id })) }),
        h("div", {}, t.title || t.text, t.due_date ? h("div", { class: "small mute" }, "due " + t.due_date) : null)))))))];
}

async function settings() {
  const { settings: s } = await api("outreach_settings");
  const { profile } = await api("profile");
  const n = h("input", { type: "number", min: 0, max: 100, value: s.dailyNew, style: "width:80px" });
  const a = h("input", { value: s.window[0], style: "width:80px" });
  const z = h("input", { value: s.window[1], style: "width:80px" });
  return [h("div", { class: "card" }, h("h2", {}, "Sending"),
    h("div", { class: "row" }, "New first emails per business day", n, "between", a, "and", z,
      h("button", { class: "primary", onclick: act(() => api("outreach_settings", { patch: { dailyNew: Number(n.value), window: [a.value, z.value] } })) }, "Save")),
    h("p", { class: "small mute" }, "Holidays: " + s.holidays + (s.extraHolidays.length ? " + " + s.extraHolidays.join(", ") : "") + ". No sending: " + s.blackouts.map((b) => b[0] + " to " + b[1]).join(", ") + ". Follow-ups on business days " + s.followUpDays.join(", ") + ". Change these by asking Claude Code in your alfred-lite folder.")),
    h("div", { class: "card" }, h("h2", {}, "Who you reach"), s.tracks.length ? s.tracks.map((t) => h("p", {}, h("b", {}, t.label), " (" + t.key + ", share " + t.share + ")", h("div", { class: "small mute" }, t.who || ""))) : h("p", { class: "mute" }, "Run /setup in Claude Code.")),
    h("div", { class: "card" }, h("h2", {}, "About you"), profile ? h("pre", {}, profile) : h("p", { class: "mute" }, "Run /setup in Claude Code."))];
}

async function alerts() {
  const { notifications } = await api("notifications", { after: 0, limit: 100 });
  return [h("div", { class: "card" }, h("h2", {}, "Notifications"), notifications.length ? notifications.slice().reverse().map((n) => h("div", { class: "lead" }, h("div", { class: "small mute" }, when(n.at)), h("pre", {}, n.text), link(n.url, "Open"))) : h("p", { class: "mute" }, "Nothing yet."))];
}

const pages = { outreach, people, followups, todos, settings, alerts };
async function render() {
  const key = (location.hash.slice(1) || "outreach").split("/")[0];
  const page = pages[key] || (key === "review" || key === "conversations" ? outreach : outreach);
  document.querySelectorAll("header a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + key));
  try { app.replaceChildren(...(await page())); } catch (err) { app.replaceChildren(h("div", { class: "card" }, "Couldn't load: " + err.message)); }
}
addEventListener("hashchange", render);
render();
`;
