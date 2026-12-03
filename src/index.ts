// The Worker: /api (bearer token: the CLI, the Mac app, Claude Code), /dashboard (sign in with your claim code),
// and the every-minute cron (reminders and outreach).
import { replyClassifier } from "./outreach-conversations";
import { WorkersAi } from "./ai";
import { handleApi, TODO_ACTIONS } from "./api";
import { addDays, localTime } from "./clock";
import { dashboardPage, loginPage } from "./dashboard";
import { GoogleCalendar } from "./gcal";
import { Gmail, gmailConfigured } from "./gmail";
import { OutreachDb, OutreachDeps, outreachTick } from "./outreach";
import { handleOutreach, OUTREACH_ACTIONS } from "./outreach-api";
import { D1Store, Store } from "./store";

export interface Env {
  DB: D1Database;
  AI?: WorkersAi;
  TIMEZONE: string;
  WORKERS_AI_MODEL: string;
  CLAIM_CODE: string; // signs you in to the dashboard
  ALFRED_API_TOKEN: string; // the CLI and the Mac app
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REFRESH_TOKEN?: string;
}

type Result = { status: number; json: unknown };

function outreachDeps(env: Env, store: Store, origin?: string): OutreachDeps {
  return {
    store,
    db: new OutreachDb(env.DB),
    gmail: gmailConfigured(env) ? new Gmail(env, store) : null,
    timeZone: env.TIMEZONE,
    notify: async (text, url) => void (await store.notify(text, url ?? null)),
    dashboardUrl: origin ? `${origin}/dashboard` : undefined,
    classify: env.AI ? replyClassifier(env.AI, env.WORKERS_AI_MODEL) : undefined,
  };
}

async function calendarApi(env: Env, store: Store, body: Record<string, unknown>): Promise<Result> {
  if (!gmailConfigured(env)) return { status: 400, json: { error: "Google isn't connected: run node bin/gmail-connect.mjs" } };
  const cal = new GoogleCalendar(env, store, env.TIMEZONE);
  if (!(await cal.ready())) return { status: 409, json: { error: "Calendar access isn't granted yet: run node bin/gmail-connect.mjs again" } };
  const str = (k: string) => (typeof body[k] === "string" && (body[k] as string).trim() ? (body[k] as string).trim() : undefined);
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const hm = /^\d{2}:\d{2}$/;
  switch (body.action) {
    case "calendar_events": {
      const from = str("from") ?? localTime(new Date(), env.TIMEZONE).date;
      const to = str("to") ?? addDays(from, 6);
      if (!ymd.test(from) || !ymd.test(to)) return { status: 400, json: { error: "from/to: YYYY-MM-DD" } };
      return { status: 200, json: { events: await cal.events(from, to) } };
    }
    case "calendar_add": {
      const title = str("title");
      const date = str("date");
      const start = str("start");
      const end = str("end");
      if (!title || !date || !ymd.test(date)) return { status: 400, json: { error: "title and date (YYYY-MM-DD) required" } };
      if ((start && !hm.test(start)) || (end && !hm.test(end))) return { status: 400, json: { error: "start/end: HH:MM (24h)" } };
      return { status: 200, json: { event: await cal.create({ title, date, start, end, notes: str("notes"), location: str("location") }) } };
    }
    case "calendar_remove": {
      const id = str("id");
      if (!id) return { status: 400, json: { error: "id required" } };
      await cal.remove(id);
      return { status: 200, json: { ok: true } };
    }
  }
  return { status: 400, json: { error: "unknown calendar action" } };
}

/** Every /api action, shared by alfred.mjs, the Mac app and the dashboard. */
export async function runApi(env: Env, body: Record<string, unknown>, origin: string): Promise<Result> {
  const store = new D1Store(env.DB);
  const action = String(body.action ?? "");
  try {
    if (action === "ping") return { status: 200, json: { ok: true, timezone: env.TIMEZONE, gmail: gmailConfigured(env) } };
    if (TODO_ACTIONS.has(action)) return await handleApi(store, env.TIMEZONE, new Date(), body);
    if (OUTREACH_ACTIONS.has(action)) return await handleOutreach(outreachDeps(env, store, origin), new Date(), body);
    if (action.startsWith("calendar_")) return await calendarApi(env, store, body);
    if (action === "profile" || action === "profile_set") {
      // A short summary of who you are and what you're after, written by /setup, shown on the dashboard.
      if (action === "profile_set" && typeof body.text === "string") await store.setMeta("profile", body.text.slice(0, 8000));
      return { status: 200, json: { profile: await store.getMeta("profile") } };
    }
  } catch (err) {
    console.error(`api ${action} failed`, err);
    return { status: 500, json: { error: String(err).slice(0, 500) } };
  }
  return { status: 400, json: { error: `unknown action "${action}"` } };
}

/** Every minute: reminders become notifications, then outreach (plan the day, send what's due, read replies). */
export async function tick(env: Env, now: Date, origin?: string): Promise<void> {
  const store = new D1Store(env.DB);
  for (const r of await store.dueReminders(now.toISOString())) {
    await store.notify(`⏰ ${r.text}`);
    await store.markReminderSent(r.id);
  }
  await outreachTick(outreachDeps(env, store, origin ?? (await store.getMeta("origin")) ?? undefined), now);
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const html = (body: string, headers: Record<string, string> = {}) => new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...headers } });

const COOKIE = "alfred_session";

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The dashboard cookie is a hash of the claim code: changing the code signs every browser out. */
async function signedIn(request: Request, env: Env): Promise<boolean> {
  const cookie = request.headers.get("cookie") ?? "";
  const value = new RegExp(`${COOKIE}=([a-f0-9]{64})`).exec(cookie)?.[1];
  return Boolean(value && env.CLAIM_CODE && value === (await sha256(`alfred-lite:${env.CLAIM_CODE}`)));
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const store = new D1Store(env.DB);

    if (url.pathname === "/api" && request.method === "POST") {
      if (!env.ALFRED_API_TOKEN || !safeEqual(request.headers.get("Authorization") ?? "", `Bearer ${env.ALFRED_API_TOKEN}`)) return json(403, { error: "forbidden" });
      if ((await store.getMeta("origin")) !== url.origin) await store.setMeta("origin", url.origin);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const r = await runApi(env, body, url.origin);
      return json(r.status, r.json);
    }

    if (url.pathname === "/dashboard/login" && request.method === "POST") {
      const form = await request.formData();
      if (!safeEqual(String(form.get("code") ?? "").trim(), env.CLAIM_CODE ?? "")) return html(loginPage("That code didn't match."));
      const value = await sha256(`alfred-lite:${env.CLAIM_CODE}`);
      return new Response(null, { status: 303, headers: { location: "/dashboard", "set-cookie": `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${60 * 86400}` } });
    }
    if (url.pathname === "/dashboard" || url.pathname.startsWith("/dashboard/")) {
      if (!(await signedIn(request, env))) return html(loginPage());
      if (url.pathname === "/dashboard/api" && request.method === "POST") {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const r = await runApi(env, body, url.origin);
        return json(r.status, r.json);
      }
      return html(dashboardPage());
    }
    if (url.pathname === "/") return html(`<!doctype html><meta name="viewport" content="width=device-width"><title>Alfred</title><p style="font:16px system-ui;margin:40px">Alfred is running. <a href="/dashboard">Dashboard</a></p>`);
    return new Response("not found", { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(tick(env, new Date()).catch((err) => console.error("tick failed", err)));
  },
};
