// After someone answers: keeps the whole thread (their replies in full, yours to them), reads each new reply for a
// clear no or yes, and says so when your reply has gone unanswered for a few days.
import { jsonOf, WorkersAi } from "./ai";
import { localTime } from "./clock";
import { GmailText, isAutoReply, isBounce, withoutQuoted } from "./gmail";
import { getSettings, Lead, OutreachDeps, Outcome, OUTCOMES, threadUrl as gmailThread, waitingOn } from "./outreach";

const THREADS_PER_SCAN = 5;
const NUDGES_PER_SCAN = 3;
const NUDGE_HOURS: [number, number] = [9 * 60, 21 * 60]; // local minutes a "no answer yet" note may arrive
const SINCE_KEY = "outreach:nudge_since";
const DAY_MS = 86_400_000;

const iso = (ms: number) => new Date(ms).toISOString();
const threadUrl = (l: Lead) => (l.thread_id ? gmailThread(l.thread_id) : null);

/** Reads one answered thread in full and brings the lead up to date. Returns the lead as it now stands. */
export async function syncConversation(d: OutreachDeps, lead: Lead, now: Date, quiet = false): Promise<Lead> {
  if (!d.gmail?.threadText || !lead.thread_id) return lead;
  const thread = (await d.gmail.threadText(lead.thread_id)).filter((m) => !m.labelIds.includes("DRAFT"));
  const backfill = !lead.convo_checked_at;
  const fresh: GmailText[] = [];
  for (const m of thread) {
    const out = m.labelIds.includes("SENT");
    const kind = out ? "message" : isBounce(m) ? "bounce" : isAutoReply(m) ? "auto" : "message";
    const added = await d.db.addMessage({
      lead_id: lead.id,
      gmail_id: m.id,
      direction: out ? "out" : "in",
      kind,
      at: iso(m.internalDate),
      sender: m.headers.from ?? null,
      snippet: m.snippet.slice(0, 400),
      body: withoutQuoted(m.text).slice(0, 20_000),
    });
    if (added && !out && kind === "message") fresh.push(m);
  }
  const real = thread.filter((m) => !m.labelIds.includes("SENT") && !isBounce(m) && !isAutoReply(m));
  const patch: Partial<Lead> = { convo_checked_at: iso(now.getTime()) };
  const lastIn = real[real.length - 1];
  if (lastIn) {
    const firstIn = real[0].internalDate;
    const mine = thread.filter((m) => m.labelIds.includes("SENT") && m.internalDate > firstIn);
    patch.last_reply_at = iso(lastIn.internalDate);
    patch.my_reply_at = mine.length ? iso(mine[mine.length - 1].internalDate) : null;
    if (lastIn.id !== lead.reply_message_id) Object.assign(patch, { reply_message_id: lastIn.id, reply_snippet: lastIn.snippet.slice(0, 400), reply_from: lastIn.headers.from ?? null });
    // What you set by hand stays; Alfred only reads a reply it hasn't read before.
    if (d.classify && lead.outcome_by !== "you" && lead.outcome_message_id !== lastIn.id) {
      const read = await d.classify(lead, withoutQuoted(lastIn.text)).catch((err) => (console.error("reply classify failed", err), null));
      if (read) {
        patch.outcome_message_id = lastIn.id;
        if (read.outcome) Object.assign(patch, { outcome: read.outcome, outcome_by: "alfred", outcome_note: read.note || null });
      }
    }
  }
  const updated = (await d.db.update(lead.id, patch)) ?? lead;
  // The first reply was announced when it stopped the follow-ups; later ones are announced here.
  const news = fresh.filter((m) => m.id !== lead.reply_message_id);
  if (!backfill && !quiet && news.length) {
    const m = news[news.length - 1];
    const read = updated.outcome === "rejected" ? " (reads as a no)" : updated.outcome === "moving_forward" ? " (moving forward)" : "";
    await d.notify(`📬 ${lead.name} (${lead.org ?? lead.email}) replied:${read}\n"${m.snippet.slice(0, 300)}"`, threadUrl(lead));
  }
  return updated;
}

/** Every 10 minutes with the reply scan: threads with something new, then anyone who has gone quiet on you. */
export async function trackConversations(d: OutreachDeps, now: Date, incoming: { id: string; threadId: string }[]): Promise<{ synced: number; nudged: number }> {
  if (!d.gmail?.threadText) return { synced: 0, nudged: 0 };
  const talking = (await d.db.leads({ state: "replied" })).filter((l) => l.thread_id);
  if (!talking.length) return { synced: 0, nudged: 0 };
  const byThread = new Map(talking.map((l) => [l.thread_id!, l]));
  const known = await d.db.messageIds();
  const outgoing = await d.gmail.search("in:sent newer_than:3d", 100);
  const touched = [...incoming, ...outgoing].filter((m) => byThread.has(m.threadId) && !known.has(m.id)).map((m) => byThread.get(m.threadId)!);
  const queue = [...new Set([...touched, ...talking.filter((l) => !l.convo_checked_at)])].slice(0, THREADS_PER_SCAN);
  for (const lead of queue) {
    await syncConversation(d, lead, now).catch((err) => console.error(`conversation ${lead.id} failed`, err));
  }
  return { synced: queue.length, nudged: await nudge(d, now) };
}

/** "No answer yet" once your reply has waited the set number of days. One note per reply of yours. */
async function nudge(d: OutreachDeps, now: Date): Promise<number> {
  const { replyNudgeDays } = await getSettings(d.store);
  if (!(replyNudgeDays > 0)) return 0;
  // Replies that were already overdue when this started watching show in the dashboard; they don't arrive as a flood.
  let since = await d.store.getMeta(SINCE_KEY);
  if (!since) await d.store.setMeta(SINCE_KEY, (since = iso(now.getTime())));
  const local = localTime(now, d.timeZone);
  let sent = 0;
  for (const lead of await d.db.leads({ state: "replied" })) {
    if (sent >= NUDGES_PER_SCAN) break;
    if (!lead.my_reply_at || !lead.convo_checked_at || waitingOn(lead) !== "them" || lead.state === "do_not_contact" || lead.nudged_for === lead.my_reply_at) continue;
    const due = Date.parse(lead.my_reply_at) + replyNudgeDays * DAY_MS;
    if (now.getTime() < due) continue;
    if (iso(due) < since) {
      await d.db.update(lead.id, { nudged_for: lead.my_reply_at });
      continue;
    }
    if (local.minutes < NUDGE_HOURS[0] || local.minutes >= NUDGE_HOURS[1]) continue;
    // Read the thread once more, so an answer that came in a minute ago is never called silence.
    const fresh = await syncConversation(d, lead, now, true).catch(() => null);
    if (!fresh || waitingOn(fresh) !== "them" || fresh.my_reply_at !== lead.my_reply_at) continue;
    const days = Math.floor((now.getTime() - Date.parse(lead.my_reply_at)) / DAY_MS);
    const on = new Date(lead.my_reply_at).toLocaleDateString("en-CA", { timeZone: d.timeZone, weekday: "short", month: "short", day: "numeric" });
    const mine = (await d.db.messages(lead.id)).filter((m) => m.direction === "out").pop();
    await d.notify(`⏳ ${lead.name} (${lead.org ?? lead.email}) hasn't answered your reply from ${on} (${days} days).${mine?.snippet ? `\nYou wrote: "${mine.snippet.slice(0, 200)}"` : ""}`, threadUrl(lead));
    await d.db.update(lead.id, { nudged_for: lead.my_reply_at });
    sent++;
  }
  return sent;
}

const CLASSIFY = `You read one email reply to a cold email. The sender of the cold email asked for something (a chat, a role, help, advice, a meeting). Decide where the reply leaves the sender.
- "rejected": a no. They decline, have no room or time, aren't hiring, are away for good, or aren't interested. A no that points to someone else is still "rejected".
- "moving_forward": a yes or a real next step. They want to meet or talk, ask for a CV, résumé or more details, invite the sender to apply or join, or say they passed the sender on to a named person who will follow up.
- "unclear": anything else (a question back, a neutral acknowledgement, "let me think").
Respond with JSON only: {"outcome": "rejected" | "moving_forward" | "unclear", "why": "<one short plain sentence, under 15 words, naming any person they point to>"}`;

/** The reply reader on Workers AI. */
export function replyClassifier(ai: WorkersAi, model: string): NonNullable<OutreachDeps["classify"]> {
  return async (lead, text) => {
    if (!text.trim()) return null;
    const result = await ai.run(model, {
      messages: [
        { role: "system", content: CLASSIFY },
        { role: "user", content: `From ${lead.name}${lead.org ? ` (${lead.org})` : ""}:\n"""\n${text.slice(0, 4000)}\n"""` },
      ],
      max_tokens: 120,
      response_format: { type: "json_object" },
    });
    const json = jsonOf(result);
    if (!json) return null;
    const outcome = OUTCOMES.find((o) => o === json.outcome) ?? null;
    return { outcome: outcome as Outcome | null, note: typeof json.why === "string" ? json.why.trim().slice(0, 200) : "" };
  };
}
