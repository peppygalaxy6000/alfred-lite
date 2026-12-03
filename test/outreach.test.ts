import { describe, expect, it } from "vitest";
import { businessDay, HOLIDAYS, isBusinessDay, spreadMinutes } from "../src/business-days";
import { localTime } from "../src/clock";
import { buildEmail, GmailApi, GmailMessage, isAutoReply } from "../src/gmail";
import { cleanLinks, DEFAULT_SETTINGS, fillTemplate, OutreachDb, OutreachDeps, outreachTick, pause, planDay, scan, setSettings, stats, trackQuotas } from "../src/outreach";
import { handleOutreach } from "../src/outreach-api";
import { D1Store } from "../src/store";
import { sqliteD1 } from "./sqlite-d1";

const TZ = "America/Toronto";
const cal = { holidays: HOLIDAYS.canada, blackouts: DEFAULT_SETTINGS.blackouts };
const TRACKS = [{ key: "founders", label: "Startup founders", share: 1 }, { key: "research", label: "Researchers", share: 1 }];

describe("business days", () => {
  it("counts day 5 and day 10 over weekends", () => {
    // Friday Nov 20 = day 1 → Thu Nov 26 = day 5, Thu Dec 3 = day 10
    expect(businessDay("2026-11-20", 5, cal)).toBe("2026-11-26");
    expect(businessDay("2026-11-20", 10, cal)).toBe("2026-12-03");
  });
  it("skips weekends, holidays and the holiday closure", () => {
    expect(isBusinessDay("2026-11-21", cal)).toBe(false);
    expect(isBusinessDay("2026-12-28", cal)).toBe(false);
    expect(businessDay("2026-12-21", 5, cal)).toBe("2027-01-05"); // Dec 21–23 = days 1–3, closure, Jan 4 = 4, Jan 5 = 5
    expect(isBusinessDay("2027-03-26", cal)).toBe(false);
    expect(isBusinessDay("2027-03-26", { holidays: HOLIDAYS.none, blackouts: [] })).toBe(true);
  });
  it("splits each day's first emails across the tracks", () => {
    expect(trackQuotas(10, TRACKS)).toEqual({ founders: 5, research: 5 });
    expect(trackQuotas(7, [{ key: "a", label: "A", share: 2 }, { key: "b", label: "B", share: 1 }])).toEqual({ a: 5, b: 2 });
  });
  it("spreads sends through the window without bunching", () => {
    let i = 0;
    const r = () => [0.1, 0.9, 0.5][i++ % 3];
    const m = spreadMinutes(20, 540, 1020, r);
    expect(m.length).toBe(20);
    expect(Math.min(...m)).toBeGreaterThanOrEqual(540);
    expect(Math.max(...m)).toBeLessThan(1020);
    expect([...m].sort((a, b) => a - b)).toEqual(m);
  });
});

describe("email text", () => {
  it("removes Gmail's redirect wrapper from links", () => {
    expect(cleanLinks("here: https://www.google.com/url?q=https://example.com/my-project&source=gmail&ust=1&sa=E ok")).toBe("here: https://example.com/my-project ok");
  });
  it("opens a follow-up the way the first email opened", () => {
    expect(fillTemplate("{greeting}\n\nJust following up.", { name: "Sam Rivera", body: "Hello Dr. Rivera,\n\nI read..." })).toBe("Hello Dr. Rivera,\n\nJust following up.");
    expect(fillTemplate("{greeting}", { name: "Sam Rivera", body: null })).toBe("Hi Sam,");
  });
  it("threads a reply and encodes the body", () => {
    const raw = buildEmail({ to: "a@b.ca", subject: "Re: Quick Question", body: "héllo", inReplyTo: "<x@mail>" });
    expect(raw).toContain("In-Reply-To: <x@mail>");
    expect(atob(raw.split("\r\n\r\n")[1])).toBe(String.fromCharCode(...new TextEncoder().encode("héllo")));
  });
  it("tells an out-of-office from a real answer", () => {
    const m = (h: Record<string, string>): GmailMessage => ({ id: "1", threadId: "t", labelIds: ["INBOX"], internalDate: 1, snippet: "", headers: h });
    expect(isAutoReply(m({ subject: "Automatic reply: Quick Question" }))).toBe(true);
    expect(isAutoReply(m({ "auto-submitted": "auto-replied" }))).toBe(true);
    expect(isAutoReply(m({ subject: "Re: Quick Question" }))).toBe(false);
  });
});

describe("planDay", () => {
  const lead = (id: number, extra = {}) => ({ id, track: id % 2 ? "founders" : "research", name: `P${id}`, body: "Hi P,", ...extra }) as never;
  it("sends due follow-ups first and caps new emails", () => {
    const p = planDay({
      date: "2026-11-26",
      fromMinute: 0,
      settings: { ...DEFAULT_SETTINGS, dailyNew: 20, dailyCap: 22 },
      proposed: Array.from({ length: 25 }, (_, i) => lead(100 + i)),
      active: [
        { lead: lead(1), sentSteps: [1], firstDate: "2026-11-20" }, // day 5 today
        { lead: lead(2), sentSteps: [1], firstDate: "2026-11-23" }, // day 4: not yet
        { lead: lead(3), sentSteps: [1, 2, 3], firstDate: "2026-11-01" }, // done: only 2 follow-ups
      ],
      approvedSteps: new Set(["founders:2", "founders:3", "research:2", "research:3"]),
    });
    expect(p.sends.filter((s) => s.step > 1).map((s) => s.leadId)).toEqual([1]);
    expect(p.sends.filter((s) => s.step === 1).length).toBe(20);
    expect(p.deferred.length).toBe(5);
  });
  it("holds follow-ups whose wording isn't approved", () => {
    const p = planDay({ date: "2026-11-26", fromMinute: 0, settings: DEFAULT_SETTINGS, proposed: [], active: [{ lead: lead(1), sentSteps: [1], firstDate: "2026-11-20" }], approvedSteps: new Set() });
    expect(p.sends).toEqual([]);
    expect(p.waitingTemplate).toEqual(["founders:2"]);
  });
});

class FakeGmail implements GmailApi {
  sent: { raw: string; threadId?: string }[] = [];
  threads = new Map<string, GmailMessage[]>();
  inbox: { id: string; threadId: string }[] = [];
  sentSearch: { id: string; threadId: string }[] = [];
  messages = new Map<string, GmailMessage>();
  n = 0;
  async send(raw: string, threadId?: string) {
    const id = `m${++this.n}`;
    const t = threadId ?? `t${this.n}`;
    this.sent.push({ raw, threadId });
    const msg: GmailMessage = { id, threadId: t, labelIds: ["SENT"], internalDate: Date.now(), snippet: "", headers: { "message-id": `<${id}@mail>`, subject: /Subject: (.*)/.exec(raw)?.[1] ?? "" } };
    this.threads.set(t, [...(this.threads.get(t) ?? []), msg]);
    return { id, threadId: t };
  }
  async message(id: string) {
    return this.messages.get(id)!;
  }
  async thread(id: string) {
    return this.threads.get(id) ?? [];
  }
  async search(q: string) {
    return q.includes("in:sent") ? this.sentSearch : this.inbox;
  }
  async profileEmail() {
    return "me@example.com";
  }
}

async function setup() {
  const sql = sqliteD1();
  const store = new D1Store(sql);
  const db = new OutreachDb(sql);
  const gmail = new FakeGmail();
  const notes: string[] = [];
  const d: OutreachDeps = { store, db, gmail, timeZone: TZ, notify: async (t) => void notes.push(t) };
  await setSettings(store, { tracks: TRACKS, dailyNew: 20, holidays: "canada" });
  return { store, db, gmail, notes, d };
}

const at = (local: string) => {
  // local Eastern "YYYY-MM-DDTHH:MM" (EST, UTC-5 in Nov/Dec)
  return new Date(`${local}:00-05:00`);
};

describe("outreach flow", () => {
  it("proposes, plans, sends spread out, follows up in the thread, stops on a reply", async () => {
    const { db, gmail, notes, d } = await setup();
    await handleOutreach(d, at("2026-11-24T14:00"), {
      action: "outreach_propose",
      leads: [
        { name: "Ana One", email: "ana@u.ca", track: "founders", org: "Acme", summary: "Robotics startup", subject: "Quick Question", body: "Hi Ana,\n\nLink https://www.google.com/url?q=https://x.dev/a&ust=1" },
        { name: "Bo Two", email: "bo@u.ca", track: "research", subject: "Quick Question", body: "Hi Bo,\n\nHello" },
      ],
    });
    const review = (await handleOutreach(d, at("2026-11-24T14:00"), { action: "outreach_stats" })).json as { review: unknown[]; next_batch_date: string };
    expect(review.review.length).toBe(2);
    expect(review.next_batch_date).toBe("2026-11-25");
    await handleOutreach(d, at("2026-11-24T15:00"), { action: "outreach_remove", id: 2 });

    await outreachTick(d, at("2026-11-25T08:00"));
    const scheduled = await db.scheduledSends();
    expect(scheduled.length).toBe(1);
    const sendAt = new Date(scheduled[0].send_at);
    expect(localTime(sendAt, TZ).minutes).toBeGreaterThanOrEqual(9 * 60);
    await outreachTick(d, at("2026-11-25T17:30"));
    expect(gmail.sent.length).toBe(1);
    expect(gmail.sent[0].raw).not.toContain("google.com/url");
    const ana = (await db.leadByEmail("ana@u.ca"))!;
    expect(ana.state).toBe("active");

    // follow-up wording approved; day 5 = Tue Dec 1
    await handleOutreach(d, at("2026-11-25T18:00"), { action: "outreach_template", track: "founders", step: 2, body: "{greeting}\n\nFollowing up.", approve: true });
    await handleOutreach(d, at("2026-11-25T18:00"), { action: "outreach_template", track: "founders", step: 3, body: "{greeting}\n\nLast note.", approve: true });
    await outreachTick(d, at("2026-11-30T08:00"));
    expect((await db.scheduledSends()).length).toBe(0);
    await outreachTick(d, at("2026-12-01T08:00"));
    expect((await db.scheduledSends()).map((s) => s.step)).toEqual([2]);
    await outreachTick(d, at("2026-12-01T17:30"));
    expect(gmail.sent.length).toBe(2);
    expect(gmail.sent[1].threadId).toBe(ana.thread_id);
    expect(gmail.sent[1].raw).toContain("In-Reply-To: <m1@mail>");

    // they answer; the next scan stops the last follow-up
    const reply: GmailMessage = { id: "r1", threadId: ana.thread_id!, labelIds: ["INBOX"], internalDate: Date.now() + 10_000, snippet: "Happy to chat", headers: { from: "Ana <ana@u.ca>", subject: "Re: Quick Question" } };
    gmail.threads.get(ana.thread_id!)!.push(reply);
    gmail.inbox = [{ id: "r1", threadId: ana.thread_id! }];
    await scan(d, at("2026-12-02T10:00"));
    expect((await db.leadByEmail("ana@u.ca"))!.state).toBe("replied");
    expect(notes.some((n) => n.includes("replied"))).toBe(true);
    await outreachTick(d, at("2026-12-08T08:00"));
    expect((await db.scheduledSends()).length).toBe(0);
    const s = await stats(db);
    expect(s).toMatchObject({ firstSent: 1, replied: 1, delivered: 1 });
  });

  it("rejects a lead for a track that doesn't exist", async () => {
    const { d } = await setup();
    const r = (await handleOutreach(d, new Date(), { action: "outreach_propose", leads: [{ name: "X Y", email: "x@y.com", track: "nope", subject: "s", body: "b" }] })).json as { errors: string[] };
    expect(r.errors[0]).toContain("unknown track");
  });

  it("imports already-sent emails without sending them again, and pause holds the rest", async () => {
    const { db, gmail, d, store } = await setup();
    await handleOutreach(d, new Date(), { action: "outreach_import", leads: [{ name: "Di Four", email: "di@u.ca", subject: "Quick Question", body: "Hi,", thread_id: "td", first_message_id: "md", first_sent_at: "2026-11-20T14:01:00Z" }] });
    await handleOutreach(d, at("2026-11-24T14:00"), { action: "outreach_propose", leads: [{ name: "Ed Five", email: "ed@u.ca", subject: "Quick Question", body: "Hi," }] });
    await outreachTick(d, at("2026-11-25T08:00"));
    expect((await db.scheduledSends()).length).toBe(1); // only Ed's first email: no follow-up template yet
    expect(await pause(d, at("2026-11-25T08:30"))).toBe(1);
    await outreachTick(d, at("2026-11-25T17:30"));
    expect(gmail.sent.length).toBe(0);
    expect((await db.leadByEmail("ed@u.ca"))!).toMatchObject({ state: "proposed", batch_date: "2026-11-26" });
    expect((await db.leadByEmail("di@u.ca"))!.state).toBe("active");
    expect(JSON.parse((await store.getMeta("outreach:settings"))!).paused).toBe(true);
  });

  it("never writes to someone already emailed", async () => {
    const { d } = await setup();
    await handleOutreach(d, new Date(), { action: "outreach_import", leads: [{ name: "Fa Six", email: "fa@u.ca", thread_id: "t", first_sent_at: "2026-11-20T14:00:00Z" }] });
    const r = (await handleOutreach(d, new Date(), { action: "outreach_propose", leads: [{ email: "fa@u.ca", subject: "x", body: "y" }] })).json as { errors: string[] };
    expect(r.errors[0]).toContain("already active");
  });
});

describe("counting what's lined up and who answered", () => {
  it("fills the first day short of the daily number", async () => {
    const { d } = await setup();
    const tue = Array.from({ length: 20 }, (_, i) => ({ name: `R ${i}`, email: `r${i}@u.ca`, state: "proposed", batch_date: "2026-11-24", subject: "Quick Question", body: "Hi," }));
    const wed = Array.from({ length: 6 }, (_, i) => ({ name: `W ${i}`, email: `w${i}@u.ca`, state: "proposed", batch_date: "2026-11-25", subject: "Quick Question", body: "Hi," }));
    await handleOutreach(d, new Date(), { action: "outreach_import", leads: [...tue, ...wed, { name: "P One", email: "p1@u.ca" }] });
    const pool = (await handleOutreach(d, at("2026-11-23T13:30"), { action: "outreach_pool" })).json as { batch_date: string; already_written: number; still_needed: number; tracks: Record<string, { quota: number }> };
    expect(pool).toMatchObject({ batch_date: "2026-11-25", already_written: 6, still_needed: 14 });
    expect(pool.tracks.founders.quota).toBe(10);
    const s = (await handleOutreach(d, at("2026-11-23T13:30"), { action: "outreach_stats" })).json as { upcoming_first_emails: Record<string, number> };
    expect(s.upcoming_first_emails).toEqual({ "2026-11-24": 20, "2026-11-25": 6 });
    const p = (await handleOutreach(d, at("2026-11-23T13:30"), { action: "outreach_propose", leads: [{ email: "p1@u.ca", subject: "Quick Question", body: "Hi," }] })).json as { batch_date: string };
    expect(p.batch_date).toBe("2026-11-25");
  });

  it("keeps an answer counted after do-not-contact", async () => {
    const { db, d } = await setup();
    await handleOutreach(d, new Date(), { action: "outreach_import", leads: [{ name: "Mo Nah", email: "mo@u.ca", thread_id: "t", first_sent_at: "2026-11-23T14:00:00Z" }] });
    const lead = (await db.leadByEmail("mo@u.ca"))!;
    await db.update(lead.id, { state: "replied", replied_at: "2026-11-23T16:01:00Z" });
    await handleOutreach(d, new Date(), { action: "outreach_dnc", id: lead.id, note: "asked to stop" });
    const s = (await handleOutreach(d, new Date(), { action: "outreach_stats" })).json as { replied: number; replies: { email: string }[] };
    expect(s.replied).toBe(1);
    expect(s.replies.map((r) => r.email)).toEqual(["mo@u.ca"]);
  });
});
