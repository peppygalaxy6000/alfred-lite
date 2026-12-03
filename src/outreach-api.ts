// /api actions for outreach: what bin/alfred.mjs, the dashboard, the Mac app and the people finder call.
import { nextBusinessDay } from "./business-days";
import { addDays, localTime } from "./clock";
import {
  calendarOf,
  CONVO_LABELS,
  conversationStatus,
  dayToFill,
  getSettings,
  Lead,
  LEAD_STATES,
  LeadInput,
  LeadState,
  leadSummary,
  Outcome,
  OUTCOMES,
  OutreachDb,
  OutreachDeps,
  pause,
  planToday,
  REPLIED_LABEL,
  REPLIED_URL,
  scan,
  setSettings,
  Settings,
  stats,
  Track,
  TRACK_KEY,
  TrackDef,
  trackQuotas,
  upcomingByDay,
  waitingOn,
} from "./outreach";
import { syncConversation } from "./outreach-conversations";

type Body = Record<string, unknown>;
type Result = { status: number; json: unknown };

const str = (b: Body, k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);
const num = (b: Body, k: string) => (typeof b[k] === "number" ? (b[k] as number) : undefined);
const INPUT_FIELDS = ["name", "email", "role", "org", "topic", "summary", "ref_title", "ref_url", "linkedin_url", "priority", "subject", "body", "note", "thread_id", "first_message_id", "first_sent_at", "batch_date"] as const;

function toInput(raw: Body, tracks: TrackDef[], extra: Partial<LeadInput> = {}): LeadInput | string {
  const name = str(raw, "name");
  const email = str(raw, "email");
  if (!name || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return `each lead needs a name and a valid email (${name ?? "?"})`;
  const input: Record<string, unknown> = { name, email, ...extra };
  for (const f of INPUT_FIELDS) if (raw[f] !== undefined && raw[f] !== null && raw[f] !== "") input[f] = raw[f];
  const track = typeof raw.track === "string" && tracks.some((t) => t.key === raw.track) ? raw.track : undefined;
  if (track) input.track = track;
  else if (raw.track !== undefined || !extra.track) {
    if (!tracks.length) return "no tracks yet: run /setup first";
    if (raw.track !== undefined) return `${email}: unknown track "${String(raw.track)}" (tracks: ${tracks.map((t) => t.key).join(", ")})`;
    input.track = tracks[0].key;
  }
  const state = raw.state as LeadState | undefined;
  if (state && LEAD_STATES.includes(state)) input.state = state;
  // name and email checked above; the rest are copied from the allow-list
  return input as LeadInput;
}

/** Your move first, then what's moving, then who you're waiting on, then the no's; newest activity first within each. */
function byWhatNeedsHim(a: Lead, b: Lead): number {
  const rank = (l: Lead) => (l.outcome === "rejected" ? 3 : waitingOn(l) === "you" ? 0 : l.outcome === "moving_forward" ? 1 : 2);
  const latest = (l: Lead) => [l.last_reply_at, l.my_reply_at, l.replied_at].filter(Boolean).sort().pop() ?? "";
  return rank(a) - rank(b) || latest(b).localeCompare(latest(a));
}

export const OUTREACH_ACTIONS = new Set([
  "outreach_outcome",
  "outreach_stats",
  "outreach_leads",
  "outreach_lead",
  "outreach_import",
  "outreach_pool",
  "outreach_propose",
  "outreach_remove",
  "outreach_restore",
  "outreach_dnc",
  "outreach_template",
  "outreach_templates",
  "outreach_settings",
  "outreach_pause",
  "outreach_resume",
  "outreach_scan",
  "outreach_plan",
  "outreach_schedule",
  "gmail_status",
  "outreach_approve_batch",
  "outreach_hold_batch",
  "outreach_label_replies",
  "outreach_table",
]);

export async function handleOutreach(d: OutreachDeps, now: Date, body: Body): Promise<Result> {
  const bad = (error: string) => ({ status: 400, json: { error } });
  const ok = (json: unknown) => ({ status: 200, json });
  const settings = await getSettings(d.store);
  const today = localTime(now, d.timeZone).date;
  const nextDay = nextBusinessDay(addDays(today, 1), calendarOf(settings));
  const id = num(body, "id");
  const tracks = settings.tracks;
  const trk = (v: unknown): Track | undefined => (typeof v === "string" && tracks.some((t) => t.key === v) ? v : undefined);

  switch (body.action) {
    case "outreach_stats": {
      const s = await stats(d.db, trk(body.track));
      const byTrack = Object.fromEntries(await Promise.all(tracks.map(async (t) => {
        const x = await stats(d.db, t.key);
        return [t.key, { sent: x.firstSent, replied: x.replied, bounced: x.bounced, pool: x.leads.pool ?? 0, in_review: x.leads.proposed ?? 0 }];
      })));
      const replies = (await d.db.leads({ state: "replied" })).sort(byWhatNeedsHim).map(leadSummary);
      // The next list to go out: the earliest day with written emails waiting, else the next business day.
      const proposedAll = await d.db.leads({ state: "proposed" });
      const batchDate = proposedAll.map((l) => l.batch_date ?? nextDay).sort()[0] ?? nextDay;
      const nextList = proposedAll.filter((l) => (l.batch_date ?? nextDay) === batchDate).map(leadSummary);
      const reviewApproved = Boolean(await d.store.getMeta(`outreach:approved:${batchDate}`));
      const reviewHeld = Boolean(await d.store.getMeta(`outreach:held:${batchDate}`));
      const later = proposedAll.length - nextList.length;
      const upcoming = await upcomingByDay(d.db, today);
      return ok({ ...s, tracks, by_track: byTrack, track_quotas: trackQuotas(settings.dailyNew, tracks), replies, upcoming_first_emails: upcoming, review: nextList, later_count: later, review_approved: reviewApproved, review_held: reviewHeld, replied_url: REPLIED_URL, paused: settings.paused, next_batch_date: batchDate, gmail: Boolean(d.gmail), last_scan: await d.store.getMeta("outreach:last_scan") });
    }
    case "outreach_leads": {
      const states = str(body, "state")?.split(",").filter((x): x is LeadState => LEAD_STATES.includes(x as LeadState));
      const leads = await d.db.leads({ state: states, track: trk(body.track), search: str(body, "search"), limit: num(body, "limit") ?? 300 });
      return ok({ leads: body.full ? leads : leads.map(leadSummary) });
    }
    case "outreach_lead": {
      const lead = id ? await d.db.lead(id) : str(body, "email") ? await d.db.leadByEmail(str(body, "email")!) : null;
      if (!lead) return bad("no such lead");
      // An answered thread not read in full yet is read now, so the whole reply is there the first time you open it.
      let current = lead;
      if (lead.replied_at && !lead.convo_checked_at && d.gmail?.threadText) current = await syncConversation(d, lead, now, true).catch(() => lead);
      const status = conversationStatus(current);
      return ok({ lead: current, status, status_label: status ? CONVO_LABELS[status] : null, waiting_on: waitingOn(current), sends: await d.db.sends(lead.id), messages: await d.db.messages(lead.id) });
    }
    case "outreach_outcome": {
      // Your own call on a conversation; "open" hands it back to whose turn it is.
      const lead = id ? await d.db.lead(id) : str(body, "email") ? await d.db.leadByEmail(str(body, "email")!) : null;
      if (!lead) return bad("no such lead");
      if (!lead.replied_at) return bad(`${lead.name} hasn't answered yet`);
      const outcome = str(body, "outcome");
      if (outcome !== "open" && !OUTCOMES.includes(outcome as Outcome)) return bad("outcome: moving_forward | rejected | open");
      const patch: Partial<Lead> = outcome === "open" ? { outcome: null, outcome_by: null, outcome_note: null } : { outcome: outcome as Outcome, outcome_by: "you", outcome_note: str(body, "note") ?? null };
      return ok({ lead: leadSummary((await d.db.update(lead.id, patch))!) });
    }
    case "outreach_import": {
      // People already known: pool rows, and emails already sent by hand (with their thread).
      if (!Array.isArray(body.leads)) return bad("leads: [] required");
      let created = 0;
      let updated = 0;
      const errors: string[] = [];
      for (const raw of body.leads as Body[]) {
        const input = toInput(raw, tracks);
        if (typeof input === "string") {
          errors.push(input);
          continue;
        }
        const { lead, created: isNew } = await d.db.upsert(input);
        isNew ? created++ : updated++;
        if (input.thread_id && input.first_sent_at) {
          await d.db.update(lead.id, { state: lead.state === "replied" || lead.state === "bounced" ? lead.state : "active", thread_id: input.thread_id, first_message_id: input.first_message_id ?? null, first_sent_at: input.first_sent_at });
          await d.db.recordSent(lead.id, 1, input.first_sent_at, input.first_message_id ?? null);
        }
      }
      return ok({ created, updated, errors });
    }
    case "outreach_pool": {
      // What the people finder should write next: the day to fill, each track's quota, and known people, best first.
      const limit = num(body, "limit") ?? 30;
      const known = (await d.db.leads({})).map((l) => l.email.toLowerCase());
      const upcoming = await upcomingByDay(d.db, today);
      const fill = dayToFill(upcoming, nextDay, settings.dailyNew, calendarOf(settings));
      const quotas = trackQuotas(settings.dailyNew, tracks);
      const only = trk(body.track);
      const out: Record<string, unknown> = {};
      for (const t of tracks) {
        if (only && t.key !== only) continue;
        const written = (await upcomingByDay(d.db, today, t.key))[fill] ?? 0;
        const pool = await d.db.leads({ state: "pool", track: t.key, limit });
        out[t.key] = { label: t.label, who: t.who ?? null, quota: quotas[t.key], already_written: written, still_needed: Math.max(0, quotas[t.key] - written), pool };
      }
      const stillNeeded = Math.max(0, settings.dailyNew - (upcoming[fill] ?? 0));
      return ok({ batch_date: fill, daily_new: settings.dailyNew, already_written: upcoming[fill] ?? 0, still_needed: stillNeeded, paused: settings.paused, tracks: out, known_emails: body.with_known ? known : undefined });
    }
    case "outreach_propose": {
      // Written emails into the review list; new people are added on the way.
      if (!Array.isArray(body.leads)) return bad("leads: [] required");
      const done: unknown[] = [];
      const errors: string[] = [];
      const fillDay = dayToFill(await upcomingByDay(d.db, today), nextDay, settings.dailyNew, calendarOf(settings));
      for (const raw of body.leads as Body[]) {
        if (!str(raw, "subject") || !str(raw, "body")) {
          errors.push(`${str(raw, "email") ?? "?"}: subject and body required`);
          continue;
        }
        const existing = str(raw, "email") ? await d.db.leadByEmail(str(raw, "email")!) : typeof raw.id === "number" ? await d.db.lead(raw.id) : null;
        if (existing && !["pool", "proposed"].includes(existing.state)) {
          errors.push(`${existing.email}: already ${existing.state}, not written to again`);
          continue;
        }
        const input = toInput({ name: existing?.name, email: existing?.email, ...raw }, tracks, { state: "proposed", batch_date: str(raw, "batch_date") ?? fillDay, track: existing?.track });
        if (typeof input === "string") {
          errors.push(input);
          continue;
        }
        const { lead } = await d.db.upsert(input);
        done.push(leadSummary(lead));
      }
      return ok({ proposed: done, errors, batch_date: fillDay });
    }
    case "outreach_remove":
    case "outreach_dnc":
    case "outreach_restore": {
      const lead = id ? await d.db.lead(id) : null;
      if (!lead) return bad("id of a lead required");
      if (body.action === "outreach_restore") {
        if (lead.state !== "removed") return bad(`lead is ${lead.state}`);
        return ok({ lead: leadSummary((await d.db.update(lead.id, { state: lead.body ? "proposed" : "pool", batch_date: nextDay }))!) });
      }
      if (body.action === "outreach_remove" && !["pool", "proposed", "scheduled"].includes(lead.state)) {
        return bad(`${lead.name} was already emailed (${lead.state}); use do-not-contact to stop the follow-ups`);
      }
      await d.db.cancelPending(lead.id);
      const state: LeadState = body.action === "outreach_dnc" ? "do_not_contact" : "removed";
      return ok({ lead: leadSummary((await d.db.update(lead.id, { state, note: str(body, "note") ?? lead.note }))!) });
    }
    case "outreach_templates":
      return ok({ templates: await d.db.templates(), follow_up_days: settings.followUpDays });
    case "outreach_template": {
      const track = trk(body.track);
      if (!track) return bad(`track: one of ${tracks.map((t) => t.key).join(", ") || "(none yet: run /setup)"}`);
      const step = num(body, "step");
      if (!step || step < 2 || step > settings.followUpDays.length + 1) return bad(`step must be 2..${settings.followUpDays.length + 1} (follow-ups)`);
      await d.db.setTemplate(track, step, str(body, "body"), body.approve === true);
      return ok({ templates: await d.db.templates() });
    }
    case "outreach_settings": {
      const patch = (body.patch ?? {}) as Partial<Settings>;
      if (Object.keys(patch).length) {
        if (patch.followUpDays && (!Array.isArray(patch.followUpDays) || patch.followUpDays.some((n) => typeof n !== "number" || n < 2))) return bad("followUpDays: business days ≥ 2");
        if (patch.tracks) {
          if (!Array.isArray(patch.tracks) || !patch.tracks.length) return bad("tracks: at least one {key, label, share, who}");
          for (const t of patch.tracks) {
            if (!t || typeof t.key !== "string" || !TRACK_KEY.test(t.key) || typeof t.label !== "string" || typeof t.share !== "number") return bad("each track: {key: a-z0-9_-, label, share: number, who?}");
          }
          if (new Set(patch.tracks.map((t) => t.key)).size !== patch.tracks.length) return bad("track keys must be different");
        }
        return ok({ settings: await setSettings(d.store, patch) });
      }
      return ok({ settings });
    }
    case "outreach_pause":
      return ok({ cancelled: await pause(d, now), settings: await getSettings(d.store) });
    case "outreach_resume":
      return ok({ settings: await setSettings(d.store, { paused: false }) });
    case "outreach_scan":
      if (!d.gmail) return bad("Gmail isn't connected yet");
      return ok(await scan(d, now));
    case "outreach_plan":
      // Plans today again if this morning's run was missed (e.g. Gmail was connected mid-day). Safe to repeat.
      if (!d.gmail) return bad("Gmail isn't connected yet");
      return ok(await planToday(d, settings, now));
    case "outreach_schedule": {
      const sends = await d.db.scheduledSends();
      const leads = new Map((await d.db.leads({})).map((l) => [l.id, l]));
      return ok({ sends: sends.map((s) => ({ ...s, name: leads.get(s.lead_id)?.name, email: leads.get(s.lead_id)?.email })) });
    }
    case "outreach_approve_batch": {
      // You looked at the list and are happy with it: it goes out (a hold on that day is lifted).
      const date = str(body, "date") ?? nextDay;
      await d.store.setMeta(`outreach:approved:${date}`, now.toISOString());
      await d.store.setMeta(`outreach:held:${date}`, "");
      return ok({ approved: date });
    }
    case "outreach_hold_batch": {
      // Not approved: nothing on that day's list goes out until you approve it.
      const date = str(body, "date") ?? nextDay;
      await d.store.setMeta(`outreach:held:${date}`, now.toISOString());
      await d.store.setMeta(`outreach:approved:${date}`, "");
      return ok({ held: date });
    }
    case "outreach_label_replies": {
      if (!d.gmail?.labelThread) return bad("Gmail isn't connected");
      let labelled = 0;
      for (const l of await d.db.leads({ state: "replied" })) {
        if (l.thread_id) await d.gmail.labelThread(l.thread_id, REPLIED_LABEL).then(() => labelled++);
      }
      return ok({ labelled, url: REPLIED_URL });
    }
    case "outreach_table": {
      // Everyone, with what happened and what's next, for the full table.
      const sends = await d.db.allSends();
      const byLead = new Map<number, typeof sends>();
      for (const s of sends) byLead.set(s.lead_id, [...(byLead.get(s.lead_id) ?? []), s]);
      const leads = await d.db.leads({ track: trk(body.track), limit: 2000 });
      return ok({
        rows: leads.map((l) => {
          const mine = byLead.get(l.id) ?? [];
          const sent = mine.filter((s) => s.state === "sent");
          const next = mine.filter((s) => s.state === "scheduled").sort((a, b) => a.send_at.localeCompare(b.send_at))[0];
          return {
            ...leadSummary(l),
            topic: l.topic,
            follow_ups_sent: sent.filter((s) => s.step > 1).length,
            last_sent_at: sent.map((s) => s.sent_at ?? s.send_at).sort().pop() ?? null,
            next_at: next?.send_at ?? null,
          };
        }),
      });
    }
    case "gmail_status": {
      if (!d.gmail) return ok({ connected: false });
      try {
        return ok({ connected: true, email: await d.gmail.profileEmail() });
      } catch (err) {
        return ok({ connected: false, error: String(err) });
      }
    }
  }
  return bad("unknown outreach action");
}
