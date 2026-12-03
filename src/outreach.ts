// Cold outreach: first email + follow-ups. Business days only, sends spread across the day, follow-ups threaded under
// the first email, everything stops on a reply or a bounce. Who gets written to is set up in the interview (tracks).
import { Blackout, businessDay, Calendar, HOLIDAYS, isBusinessDay, nextBusinessDay, spreadMinutes } from "./business-days";
import { addDays, fromMinutes, localTime, zonedToUtc } from "./clock";
import { buildEmail, GmailApi, GmailMessage, isAutoReply, isBounce } from "./gmail";
import { trackConversations } from "./outreach-conversations";
import { Store } from "./store";

/** One kind of person to reach, from the interview (e.g. "AI researchers", "startup founders", "recruiters"). */
export interface TrackDef {
  key: string; // short slug: letters, digits, _ and -
  label: string;
  share: number; // relative share of each day's first emails
  who?: string; // who to look for, in a sentence, for the people finder
}
export type Track = string;

export const LEAD_STATES = ["pool", "proposed", "scheduled", "active", "finished", "replied", "bounced", "removed", "do_not_contact"] as const;
export type LeadState = (typeof LEAD_STATES)[number];

export interface Lead {
  id: number;
  track: Track;
  name: string;
  email: string;
  role: string | null;
  org: string | null;
  topic: string | null;
  summary: string | null;
  ref_title: string | null;
  ref_url: string | null;
  linkedin_url: string | null;
  priority: number;
  subject: string | null;
  body: string | null;
  state: LeadState;
  batch_date: string | null;
  thread_id: string | null;
  first_message_id: string | null;
  first_sent_at: string | null;
  replied_at: string | null;
  reply_from: string | null;
  reply_snippet: string | null;
  reply_message_id: string | null;
  last_checked_ms: number;
  note: string | null;
  created_at: string;
  last_reply_at: string | null; // their latest real message
  my_reply_at: string | null; // your latest message since they first answered
  outcome: Outcome | null;
  outcome_by: "alfred" | "you" | null;
  outcome_note: string | null;
  outcome_message_id: string | null;
  nudged_for: string | null;
  convo_checked_at: string | null;
}

export const OUTCOMES = ["rejected", "moving_forward"] as const;
export type Outcome = (typeof OUTCOMES)[number];

/** Where a conversation stands once they answered. */
export const CONVO_STATUSES = ["needs_reply", "awaiting_response", "moving_forward", "rejected"] as const;
export type ConvoStatus = (typeof CONVO_STATUSES)[number];
export const CONVO_LABELS: Record<ConvoStatus, string> = { needs_reply: "Reply needed", awaiting_response: "Awaiting response", moving_forward: "Moving forward", rejected: "Rejected" };

type Convo = Pick<Lead, "replied_at" | "last_reply_at" | "my_reply_at" | "outcome">;

/** Whose move it is: yours once they wrote last, theirs once you answered. Nobody's after a no. */
export function waitingOn(l: Convo): "you" | "them" | null {
  if (!l.replied_at || l.outcome === "rejected") return null;
  return l.my_reply_at && l.my_reply_at > (l.last_reply_at ?? l.replied_at) ? "them" : "you";
}

export function conversationStatus(l: Convo): ConvoStatus | null {
  if (!l.replied_at) return null;
  if (l.outcome) return l.outcome;
  return waitingOn(l) === "them" ? "awaiting_response" : "needs_reply";
}

export interface Message {
  id: number;
  lead_id: number;
  gmail_id: string;
  direction: "in" | "out";
  kind: "message" | "auto" | "bounce";
  at: string;
  sender: string | null;
  snippet: string | null;
  body: string | null;
}

export interface Send {
  id: number;
  lead_id: number;
  step: number;
  send_at: string;
  state: "scheduled" | "sent" | "failed" | "cancelled";
  sent_at: string | null;
  gmail_id: string | null;
  error: string | null;
}

export interface Settings {
  paused: boolean;
  tracks: TrackDef[];
  dailyNew: number; // new first emails per business day
  dailyCap: number; // all emails (first + follow-ups) per day
  window: [string, string]; // local HH:MM
  followUpDays: number[]; // business day of each follow-up, first email = day 1
  holidays: string; // a key of HOLIDAYS
  extraHolidays: string[];
  blackouts: Blackout[];
  reviewBy: string; // local HH:MM the next batch should be in the review list
  replyNudgeDays: number; // days without an answer to your reply before Alfred says so
}

export const DEFAULT_SETTINGS: Settings = {
  paused: false,
  tracks: [],
  dailyNew: 10,
  dailyCap: 40,
  window: ["09:00", "17:00"],
  followUpDays: [5, 10],
  holidays: "none",
  extraHolidays: [],
  blackouts: [["2026-12-24", "2027-01-03"]],
  reviewBy: "17:00",
  replyNudgeDays: 3,
};

export const TRACK_KEY = /^[a-z0-9_-]{1,32}$/;

/** Each track's number of first emails out of `total`, by share; leftovers go to the tracks in order. */
export function trackQuotas(total: number, tracks: TrackDef[]): Record<Track, number> {
  const sum = tracks.reduce((a, t) => a + Math.max(0, t.share ?? 0), 0) || 1;
  const out: Record<Track, number> = Object.fromEntries(tracks.map((t) => [t.key, Math.floor((total * Math.max(0, t.share ?? 0)) / sum)]));
  let left = total - Object.values(out).reduce((a, n) => a + n, 0);
  for (const t of tracks) if (left > 0 && (t.share ?? 0) > 0) out[t.key]++, left--;
  return out;
}

/** Takes from each track in turn, so a capped day keeps the split. */
export function interleaveTracks<T extends { track: Track }>(xs: T[]): T[] {
  const keys = [...new Set(xs.map((x) => x.track))];
  const byTrack = keys.map((k) => xs.filter((x) => x.track === k));
  const out: T[] = [];
  for (let i = 0; out.length < xs.length; i++) for (const q of byTrack) if (q[i]) out.push(q[i]);
  return out;
}

const SETTINGS_KEY = "outreach:settings";
const LEAD_FIELDS = ["track", "name", "email", "role", "org", "topic", "summary", "ref_title", "ref_url", "linkedin_url", "priority", "subject", "body", "state", "batch_date", "thread_id", "first_message_id", "first_sent_at", "note"] as const;
export type LeadInput = Partial<Pick<Lead, (typeof LEAD_FIELDS)[number]>> & Pick<Lead, "name" | "email">;

export const calendarOf = (s: Settings): Calendar => ({ holidays: [...(HOLIDAYS[s.holidays] ?? []), ...s.extraHolidays], blackouts: s.blackouts });

export async function getSettings(store: Store): Promise<Settings> {
  const raw = await store.getMeta(SETTINGS_KEY);
  const saved = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
  return { ...DEFAULT_SETTINGS, ...saved };
}

export async function setSettings(store: Store, patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings(store)), ...patch };
  await store.setMeta(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

/** "Hi Sam," from the first email, so a follow-up opens the same way. */
export function greetingOf(lead: Pick<Lead, "body" | "name">): string {
  const first = (lead.body ?? "").split(/\r?\n/).find((l) => l.trim())?.trim();
  if (first && /^(hi|hey|hello|dear|bonjour|good (morning|afternoon))\b/i.test(first) && first.length < 80) return first;
  return `Hi ${lead.name.replace(/^(prof(essor)?\.?|dr\.?|mr\.?|ms\.?|mrs\.?)\s+/i, "").split(/\s+/)[0]},`;
}

export function fillTemplate(template: string, lead: Pick<Lead, "body" | "name">): string {
  const parts = lead.name.trim().split(/\s+/);
  return template
    .replace(/\{greeting\}/g, greetingOf(lead))
    .replace(/\{first_name\}/g, parts[0])
    .replace(/\{last_name\}/g, parts[parts.length - 1])
    .trim();
}

/** Strips Gmail's click-tracking wrapper a pasted link can pick up (google.com/url?q=...). */
export function cleanLinks(text: string): string {
  return text.replace(/https:\/\/www\.google\.com\/url\?q=([^\s&]+)[^\s]*/g, (_, u: string) => decodeURIComponent(u));
}

/** The Gmail label every answered thread is filed under. */
export const REPLIED_LABEL = "Alfred/Replied";
export const REPLIED_URL = "https://mail.google.com/mail/u/0/#label/Alfred%2FReplied";
export const threadUrl = (threadId: string) => `https://mail.google.com/mail/u/0/#all/${threadId}`;

const nowIso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export class OutreachDb {
  constructor(private db: D1Database) {}

  async lead(id: number): Promise<Lead | null> {
    return this.db.prepare("SELECT * FROM outreach_leads WHERE id = ?").bind(id).first<Lead>();
  }

  async leadByEmail(email: string): Promise<Lead | null> {
    return this.db.prepare("SELECT * FROM outreach_leads WHERE email = ?").bind(email.trim()).first<Lead>();
  }

  async leads(where: { state?: LeadState | LeadState[]; track?: Track; batchDate?: string; search?: string; limit?: number } = {}): Promise<Lead[]> {
    const clauses: string[] = [];
    const args: unknown[] = [];
    const states = where.state === undefined ? [] : Array.isArray(where.state) ? where.state : [where.state];
    if (states.length) {
      // Someone who answered stays answered even after a later do-not-contact.
      const answered = states.includes("replied") ? " OR replied_at IS NOT NULL" : "";
      clauses.push(`(state IN (${states.map(() => "?").join(",")})${answered})`);
      args.push(...states);
    }
    if (where.track) clauses.push("track = ?"), args.push(where.track);
    if (where.batchDate) clauses.push("batch_date = ?"), args.push(where.batchDate);
    if (where.search) {
      clauses.push("(name LIKE ? OR email LIKE ? OR org LIKE ? OR topic LIKE ?)");
      args.push(...Array(4).fill(`%${where.search}%`));
    }
    const sql = `SELECT * FROM outreach_leads${clauses.length ? ` WHERE ${clauses.join(" AND ")}` : ""} ORDER BY priority, id LIMIT ?`;
    return (await this.db.prepare(sql).bind(...args, where.limit ?? 1000).all<Lead>()).results;
  }

  /** Adds a person, or fills in the blanks of one already there. Never moves a lead backwards or emails someone twice. */
  async upsert(input: LeadInput): Promise<{ lead: Lead; created: boolean }> {
    const existing = await this.leadByEmail(input.email);
    if (!existing) {
      const cols = LEAD_FIELDS.filter((f) => input[f] !== undefined && input[f] !== null);
      const row = await this.db
        .prepare(`INSERT INTO outreach_leads (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")}) RETURNING *`)
        .bind(...cols.map((c) => input[c]))
        .first<Lead>();
      return { lead: row!, created: true };
    }
    const patch: Partial<Lead> = {};
    for (const f of LEAD_FIELDS) {
      if (f === "email" || f === "state") continue;
      const v = input[f];
      if (v !== undefined && v !== null && v !== "" && (existing[f] === null || existing[f] === "")) Object.assign(patch, { [f]: v });
    }
    // A pool row becomes proposed once its email is written; nothing further along is touched.
    if (input.state && ["pool", "proposed"].includes(existing.state) && ["pool", "proposed", "do_not_contact", "active"].includes(input.state)) patch.state = input.state;
    if (input.body && ["pool", "proposed"].includes(existing.state)) Object.assign(patch, { body: input.body, subject: input.subject ?? existing.subject, batch_date: input.batch_date ?? existing.batch_date });
    for (const f of ["thread_id", "first_message_id", "first_sent_at"] as const) if (input[f] && !existing[f]) Object.assign(patch, { [f]: input[f] });
    const lead = Object.keys(patch).length ? await this.update(existing.id, patch) : existing;
    return { lead: lead!, created: false };
  }

  async update(id: number, patch: Partial<Lead>): Promise<Lead | null> {
    const cols = Object.keys(patch);
    if (!cols.length) return this.lead(id);
    return this.db
      .prepare(`UPDATE outreach_leads SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? RETURNING *`)
      .bind(...cols.map((c) => (patch as Record<string, unknown>)[c]), id)
      .first<Lead>();
  }

  async messages(leadId: number): Promise<Message[]> {
    return (await this.db.prepare("SELECT * FROM outreach_messages WHERE lead_id = ? ORDER BY at, id").bind(leadId).all<Message>()).results;
  }

  async messageIds(): Promise<Set<string>> {
    return new Set((await this.db.prepare("SELECT gmail_id FROM outreach_messages").all<{ gmail_id: string }>()).results.map((r) => r.gmail_id));
  }

  /** True when the message wasn't known yet. */
  async addMessage(m: Omit<Message, "id">): Promise<boolean> {
    const r = await this.db
      .prepare("INSERT OR IGNORE INTO outreach_messages (lead_id, gmail_id, direction, kind, at, sender, snippet, body) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(m.lead_id, m.gmail_id, m.direction, m.kind, m.at, m.sender, m.snippet, m.body)
      .run();
    return r.meta.changes > 0;
  }

  async sends(leadId: number): Promise<Send[]> {
    return (await this.db.prepare("SELECT * FROM outreach_sends WHERE lead_id = ? ORDER BY step").bind(leadId).all<Send>()).results;
  }

  async allSends(): Promise<Send[]> {
    return (await this.db.prepare("SELECT * FROM outreach_sends").all<Send>()).results;
  }

  async addSend(leadId: number, step: number, sendAt: string): Promise<void> {
    await this.db.prepare("INSERT OR IGNORE INTO outreach_sends (lead_id, step, send_at) VALUES (?, ?, ?)").bind(leadId, step, sendAt).run();
  }

  /** Records an email that went out some other way (sent by hand, imported), so follow-ups count from it. */
  async recordSent(leadId: number, step: number, sentAt: string, gmailId: string | null): Promise<void> {
    await this.db
      .prepare("INSERT OR REPLACE INTO outreach_sends (lead_id, step, send_at, state, sent_at, gmail_id) VALUES (?, ?, ?, 'sent', ?, ?)")
      .bind(leadId, step, sentAt, sentAt, gmailId)
      .run();
  }

  async dueSends(nowUtc: string, limit: number): Promise<Send[]> {
    return (await this.db.prepare("SELECT * FROM outreach_sends WHERE state = 'scheduled' AND send_at <= ? ORDER BY send_at LIMIT ?").bind(nowUtc, limit).all<Send>()).results;
  }

  async scheduledSends(): Promise<Send[]> {
    return (await this.db.prepare("SELECT * FROM outreach_sends WHERE state = 'scheduled' ORDER BY send_at").all<Send>()).results;
  }

  async markSend(id: number, patch: Partial<Send>): Promise<void> {
    const cols = Object.keys(patch);
    await this.db
      .prepare(`UPDATE outreach_sends SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`)
      .bind(...cols.map((c) => (patch as Record<string, unknown>)[c]), id)
      .run();
  }

  async cancelPending(leadId: number): Promise<void> {
    await this.db.prepare("UPDATE outreach_sends SET state = 'cancelled' WHERE lead_id = ? AND state = 'scheduled'").bind(leadId).run();
  }

  async template(track: Track, step: number): Promise<{ body: string; approved: boolean } | null> {
    const row = await this.db.prepare("SELECT body, approved FROM outreach_templates WHERE track = ? AND step = ?").bind(track, step).first<{ body: string; approved: number }>();
    return row ? { body: row.body, approved: Boolean(row.approved) } : null;
  }

  async templates(): Promise<{ track: Track; step: number; body: string; approved: boolean }[]> {
    const rows = (await this.db.prepare("SELECT * FROM outreach_templates ORDER BY track, step").all<{ track: Track; step: number; body: string; approved: number }>()).results;
    return rows.map((r) => ({ ...r, approved: Boolean(r.approved) }));
  }

  /** New wording is unapproved unless approval comes with it; approving alone keeps the text. */
  async setTemplate(track: Track, step: number, body: string | undefined, approved: boolean): Promise<void> {
    const old = await this.template(track, step);
    const text = body ?? old?.body;
    if (!text) throw new Error("no template text yet");
    await this.db.prepare("INSERT OR REPLACE INTO outreach_templates (track, step, body, approved) VALUES (?, ?, ?, ?)").bind(track, step, text, approved ? 1 : 0).run();
  }
}

export interface PlanInput {
  date: string; // local business day being planned
  fromMinute: number; // earliest local minute a send may go (the window start, or now when planning late)
  settings: Settings;
  proposed: Lead[]; // written and reviewed, batch_date <= date
  active: { lead: Lead; sentSteps: number[]; firstDate: string }[];
  approvedSteps: Set<string>; // `${track}:${step}`
  random?: () => number;
}

export interface PlannedSend {
  leadId: number;
  step: number;
  minute: number;
}

/** One day's sends: due follow-ups first (they keep their day), then new first emails up to the daily numbers. */
export function planDay(p: PlanInput): { sends: PlannedSend[]; deferred: number[]; waitingTemplate: string[] } {
  const cal = calendarOf(p.settings);
  const random = p.random ?? Math.random;
  const followUps: { leadId: number; step: number }[] = [];
  const waiting = new Set<string>();
  for (const { lead, sentSteps, firstDate } of p.active) {
    const next = sentSteps.length + 1;
    const day = p.settings.followUpDays[next - 2];
    if (day === undefined) continue;
    if (businessDay(firstDate, day, cal) > p.date) continue;
    if (!p.approvedSteps.has(`${lead.track}:${next}`)) {
      waiting.add(`${lead.track}:${next}`);
      continue;
    }
    followUps.push({ leadId: lead.id, step: next });
  }
  const room = Math.max(0, Math.min(p.settings.dailyNew, p.settings.dailyCap - followUps.length));
  const ordered = interleaveTracks(p.proposed);
  const fresh = ordered.slice(0, room).map((l) => ({ leadId: l.id, step: 1 }));
  const deferred = ordered.slice(room).map((l) => l.id);
  const all = shuffle([...followUps.slice(0, p.settings.dailyCap), ...fresh], random);
  const [start, end] = p.settings.window.map((t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3)));
  const minutes = spreadMinutes(all.length, Math.max(start, p.fromMinute), end, random);
  return { sends: all.map((s, i) => ({ ...s, minute: minutes[i] })), deferred, waitingTemplate: [...waiting] };
}

function shuffle<T>(xs: T[], random: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export interface OutreachDeps {
  store: Store;
  db: OutreachDb;
  gmail: GmailApi | null; // null until the Gmail secrets are set
  timeZone: string;
  notify: (text: string, url?: string | null) => Promise<void>;
  dashboardUrl?: string;
  /** Reads a reply for a clear no or a clear yes; absent or null leaves the conversation open. */
  classify?: (lead: Lead, text: string) => Promise<{ outcome: Outcome | null; note: string } | null>;
}

const PLAN_FROM = 8 * 60; // plan the day from 8:00

/** Every minute from the cron: plan the day once, send what's due, look for replies every 10 minutes. */
export async function outreachTick(d: OutreachDeps, now: Date): Promise<void> {
  const settings = await getSettings(d.store);
  const local = localTime(now, d.timeZone);
  const cal = calendarOf(settings);

  if (d.gmail && isBusinessDay(local.date, cal) && local.minutes >= PLAN_FROM && !settings.paused && (await d.store.claimOnce(`outreach:plan:${local.date}`))) {
    await planToday(d, settings, now);
  }
  if (d.gmail && !settings.paused) await sendDue(d, now);
  if (d.gmail && local.minutes % 10 === 0 && (await d.store.claimOnce(`outreach:scan:${local.date}:${local.hhmm}`))) {
    await scan(d, now).catch((err) => console.error("outreach scan failed", err));
  }
  const reviewMin = Number(settings.reviewBy.slice(0, 2)) * 60 + Number(settings.reviewBy.slice(3));
  if (d.gmail && local.minutes >= reviewMin && !settings.paused && (await d.store.claimOnce(`outreach:review:${local.date}`))) {
    const next = nextBusinessDay(addDays(local.date, 1), cal);
    const batch = await d.db.leads({ state: "proposed" });
    const forNext = batch.filter((l) => (l.batch_date ?? next) <= next);
    if (forNext.length) {
      await d.notify(`Tomorrow's outreach: ${forNext.length} email${forNext.length === 1 ? "" : "s"} ready for your review. Approve the list, or remove anyone you don't want, before ${settings.window[0]} on ${next}.`, d.dashboardUrl ? `${d.dashboardUrl}#outreach` : null);
    } else if (isBusinessDay(next, cal) && settings.tracks.length) {
      await d.notify(`Heads up: no outreach emails are written for ${next} yet. Run /find-people in Claude Code.`);
    }
  }
}

export async function planToday(d: OutreachDeps, settings: Settings, now: Date): Promise<{ planned: number; deferred: number; waitingTemplate: string[] }> {
  const local = localTime(now, d.timeZone);
  const cal = calendarOf(settings);
  // A day's list you held doesn't go out until you approve it.
  const held = async (date: string | null) => Boolean(date && (await d.store.getMeta(`outreach:held:${date}`)));
  const proposed: Lead[] = [];
  for (const l of await d.db.leads({ state: "proposed" })) {
    if (l.body && (!l.batch_date || l.batch_date <= local.date) && !(await held(l.batch_date))) proposed.push(l);
  }
  const live = await d.db.leads({ state: "active" });
  const active = await Promise.all(
    live.map(async (lead) => {
      const sends = await d.db.sends(lead.id);
      const sentSteps = sends.filter((s) => s.state === "sent" || s.state === "scheduled").map((s) => s.step);
      return { lead, sentSteps, firstDate: localTime(new Date(lead.first_sent_at ?? now), d.timeZone).date };
    }),
  );
  const approvedSteps = new Set((await d.db.templates()).filter((t) => t.approved).map((t) => `${t.track}:${t.step}`));
  const plan = planDay({ date: local.date, fromMinute: Math.max(local.minutes + 2, 0), settings, proposed, active, approvedSteps });
  for (const s of plan.sends) {
    const at = zonedToUtc(`${local.date}T${fromMinutes(s.minute)}`, d.timeZone);
    await d.db.addSend(s.leadId, s.step, nowIso(at));
    if (s.step === 1) await d.db.update(s.leadId, { state: "scheduled", batch_date: local.date });
  }
  const tomorrow = nextBusinessDay(addDays(local.date, 1), cal);
  for (const id of plan.deferred) await d.db.update(id, { batch_date: tomorrow });
  if (plan.waitingTemplate.length) {
    await d.notify(`Follow-ups are due today but their wording isn't approved yet (${plan.waitingTemplate.join(", ")}). Approve it in the dashboard and they go out the same day.`, d.dashboardUrl ? `${d.dashboardUrl}#followups` : null);
  }
  return { planned: plan.sends.length, deferred: plan.deferred.length, waitingTemplate: plan.waitingTemplate };
}

async function sendDue(d: OutreachDeps, now: Date): Promise<void> {
  for (const send of await d.db.dueSends(nowIso(now), 2)) {
    if (!(await d.store.claimOnce(`outreach:send:${send.id}`))) continue;
    const lead = await d.db.lead(send.lead_id);
    try {
      if (!lead || !["scheduled", "active", "finished"].includes(lead.state)) {
        await d.db.markSend(send.id, { state: "cancelled" });
        continue;
      }
      if (send.step === 1) await sendFirst(d, lead, send, now);
      else await sendFollowUp(d, lead, send, now);
    } catch (err) {
      console.error(`outreach send ${send.id} failed`, err);
      await d.db.markSend(send.id, { state: "failed", error: String(err).slice(0, 500) });
    }
  }
}

async function sendFirst(d: OutreachDeps, lead: Lead, send: Send, now: Date): Promise<void> {
  if (!lead.body || !lead.subject) throw new Error("no email written");
  const sent = await d.gmail!.send(buildEmail({ to: lead.email, subject: lead.subject, body: cleanLinks(lead.body) }));
  await d.db.markSend(send.id, { state: "sent", sent_at: nowIso(now), gmail_id: sent.id });
  await d.db.update(lead.id, { state: "active", thread_id: sent.threadId, first_message_id: sent.id, first_sent_at: nowIso(now) });
}

async function sendFollowUp(d: OutreachDeps, lead: Lead, send: Send, now: Date): Promise<void> {
  if (!lead.thread_id) throw new Error("no thread to follow up in");
  const thread = await d.gmail!.thread(lead.thread_id);
  if (await absorb(d, lead, thread)) {
    await d.db.markSend(send.id, { state: "cancelled" });
    return;
  }
  const template = await d.db.template(lead.track, send.step);
  if (!template?.approved) {
    // Wording changed after planning: try again tomorrow.
    await d.db.markSend(send.id, { state: "cancelled", error: "template not approved" });
    return;
  }
  const mine = thread.filter((m) => m.labelIds.includes("SENT"));
  const last = mine[mine.length - 1] ?? thread[thread.length - 1];
  const messageIds = mine.map((m) => m.headers["message-id"]).filter(Boolean);
  const subject = (thread[0]?.headers.subject ?? lead.subject ?? "").replace(/^(re:\s*)*/i, "");
  const sent = await d.gmail!.send(
    buildEmail({
      to: lead.email,
      subject: `Re: ${subject}`,
      body: fillTemplate(template.body, lead),
      inReplyTo: last?.headers["message-id"],
      references: messageIds.join(" ") || undefined,
    }),
    lead.thread_id,
  );
  await d.db.markSend(send.id, { state: "sent", sent_at: nowIso(now), gmail_id: sent.id });
  const settings = await getSettings(d.store);
  if (send.step >= settings.followUpDays.length + 1) await d.db.update(lead.id, { state: "finished" });
}

/** Reads a thread for an answer or a bounce. True when the sequence is over. */
async function absorb(d: OutreachDeps, lead: Lead, thread: GmailMessage[]): Promise<boolean> {
  // Your own unsent drafts sit in the thread too; they are nobody's answer.
  const newer = thread.filter((m) => !m.labelIds.includes("SENT") && !m.labelIds.includes("DRAFT") && m.internalDate > lead.last_checked_ms);
  let over = false;
  for (const m of newer) {
    if (isBounce(m)) {
      await d.db.update(lead.id, { state: "bounced", note: `bounced: ${m.snippet.slice(0, 200)}` });
      await d.db.cancelPending(lead.id);
      await d.notify(`Bounced: the email to ${lead.name} (${lead.email}) didn't arrive. Their follow-ups are cancelled.`);
      over = true;
      break;
    }
    if (isAutoReply(m)) {
      await d.db.update(lead.id, { note: `auto-reply: ${m.snippet.slice(0, 200)}` });
      continue;
    }
    const at = new Date(m.internalDate).toISOString();
    await d.db.update(lead.id, { state: "replied", replied_at: at, last_reply_at: at, reply_from: m.headers.from ?? null, reply_snippet: m.snippet.slice(0, 400), reply_message_id: m.id });
    await d.db.cancelPending(lead.id);
    if (lead.thread_id) await d.gmail?.labelThread?.(lead.thread_id, REPLIED_LABEL).catch((err) => console.error("reply label failed", err));
    await d.notify(`📬 ${lead.name} (${lead.org ?? lead.email}) replied:\n"${m.snippet.slice(0, 300)}"`, lead.thread_id ? threadUrl(lead.thread_id) : null);
    over = true;
    break;
  }
  const latest = Math.max(lead.last_checked_ms, ...thread.map((m) => m.internalDate));
  await d.db.update(lead.id, { last_checked_ms: latest });
  return over;
}

/** Replies and bounces on our threads, then the conversations that are already going. */
export async function scan(d: OutreachDeps, now: Date): Promise<{ checked: number }> {
  const gmail = d.gmail!;
  const live = await d.db.leads({ state: ["active", "finished", "scheduled"] });
  const byThread = new Map(live.filter((l) => l.thread_id).map((l) => [l.thread_id!, l]));
  const incoming = await gmail.search("-from:me newer_than:3d", 300);
  const threads = [...new Set(incoming.map((m) => m.threadId))].filter((t) => byThread.has(t)).slice(0, 20);
  for (const t of threads) {
    const lead = (await d.db.lead(byThread.get(t)!.id))!;
    await absorb(d, lead, await gmail.thread(t));
  }
  await trackConversations(d, now, incoming).catch((err) => console.error("conversation tracking failed", err));
  await d.store.setMeta("outreach:last_scan", now.toISOString());
  return { checked: threads.length };
}

/** First emails lined up per business day. */
export async function upcomingByDay(db: OutreachDb, today: string, track?: Track): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const l of await db.leads({ state: ["proposed", "scheduled"], track })) {
    const day = l.batch_date ?? today;
    if (day < today) continue;
    out[day] = (out[day] ?? 0) + 1;
  }
  return out;
}

/** The next business day still short of the daily number: where the people finder's emails go. */
export function dayToFill(upcoming: Record<string, number>, from: string, dailyNew: number, cal: Calendar): string {
  let day = from;
  for (let i = 0; i < 30 && (upcoming[day] ?? 0) >= dailyNew; i++) day = nextBusinessDay(addDays(day, 1), cal);
  return day;
}

/** Pause stops everything still to go out; the leads planned for today go back to the review list for the next day. */
export async function pause(d: Pick<OutreachDeps, "store" | "db" | "timeZone">, now: Date): Promise<number> {
  await setSettings(d.store, { paused: true });
  const settings = await getSettings(d.store);
  const next = nextBusinessDay(addDays(localTime(now, d.timeZone).date, 1), calendarOf(settings));
  let n = 0;
  for (const s of await d.db.scheduledSends()) {
    await d.db.markSend(s.id, { state: "cancelled", error: "paused" });
    if (s.step === 1) await d.db.update(s.lead_id, { state: "proposed", batch_date: next });
    n++;
  }
  return n;
}

export interface Stats {
  leads: Record<string, number>;
  firstSent: number;
  delivered: number;
  replied: number;
  bounced: number;
  followUpsSent: Record<number, number>;
  scheduledToday: number;
  replyRate: number;
  conversations: Record<ConvoStatus, number>;
}

export async function stats(db: OutreachDb, track?: Track): Promise<Stats> {
  const leads = await db.leads({ track });
  const ids = new Set(leads.map((l) => l.id));
  const sends = (await db.allSends()).filter((s) => ids.has(s.lead_id));
  const counts: Record<string, number> = {};
  for (const l of leads) counts[l.state] = (counts[l.state] ?? 0) + 1;
  const firstSent = sends.filter((s) => s.step === 1 && s.state === "sent").length;
  const bounced = counts.bounced ?? 0;
  const replied = leads.filter((l) => l.replied_at).length;
  const followUpsSent: Record<number, number> = {};
  for (const s of sends) if (s.step > 1 && s.state === "sent") followUpsSent[s.step] = (followUpsSent[s.step] ?? 0) + 1;
  const conversations = Object.fromEntries(CONVO_STATUSES.map((c) => [c, 0])) as Record<ConvoStatus, number>;
  for (const l of leads) {
    const c = conversationStatus(l);
    if (c) conversations[c]++;
  }
  return {
    conversations,
    leads: counts,
    firstSent,
    delivered: Math.max(0, firstSent - bounced),
    replied,
    bounced,
    followUpsSent,
    scheduledToday: sends.filter((s) => s.state === "scheduled").length,
    replyRate: firstSent ? Math.round((replied / (firstSent - bounced || 1)) * 1000) / 10 : 0,
  };
}

/** The leads a human will look at, newest activity first, without the email bodies. */
export const leadSummary = (l: Lead) => ({
  id: l.id,
  track: l.track,
  name: l.name,
  email: l.email,
  role: l.role,
  org: l.org,
  summary: l.summary ?? l.topic,
  ref_title: l.ref_title,
  ref_url: l.ref_url,
  linkedin_url: l.linkedin_url,
  state: l.state,
  batch_date: l.batch_date,
  first_sent_at: l.first_sent_at,
  replied_at: l.replied_at,
  reply_from: l.reply_from,
  reply_snippet: l.reply_snippet,
  status: conversationStatus(l),
  waiting_on: waitingOn(l),
  last_reply_at: l.last_reply_at ?? l.replied_at,
  my_reply_at: l.my_reply_at,
  outcome_by: l.outcome_by,
  outcome_note: l.outcome_note,
  thread_url: l.thread_id ? threadUrl(l.thread_id) : null,
  note: l.note,
});
