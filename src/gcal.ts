// Your Google Calendar: read the weeks ahead and add events. Same Google sign-in as Gmail (calendar.events scope).
import { addDays, zonedToUtc } from "./clock";
import { GmailEnv, googleToken } from "./gmail";
import { Store } from "./store";

const API = "https://www.googleapis.com/calendar/v3";
export const CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export interface CalEvent {
  id: string;
  calendar: string;
  title: string;
  start: string; // ISO date-time, or YYYY-MM-DD when all day
  end: string;
  allDay: boolean;
  location: string | null;
  link: string | null;
  color: string | null;
}

interface RawEvent {
  id: string;
  summary?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  location?: string;
  htmlLink?: string;
  status?: string;
  extendedProperties?: { private?: Record<string, string> };
}

export class GoogleCalendar {
  constructor(
    private env: GmailEnv,
    private store: Store,
    private timeZone: string,
    private http: typeof fetch = (i, o) => fetch(i, o),
  ) {}

  /** True once the sign-in includes calendar access. */
  async ready(): Promise<boolean> {
    await googleToken(this.env, this.store, this.http);
    if (((await this.store.getMeta("google:scopes")) ?? "").includes("calendar")) return true;
    // The sign-in may have gained calendar access since the cached token was made: get a fresh one, once an hour.
    if (!(await this.store.claimOnce(`google:rescope:${new Date().toISOString().slice(0, 13)}`))) return false;
    await this.store.setMeta("gmail:access_token", "");
    await googleToken(this.env, this.store, this.http);
    return ((await this.store.getMeta("google:scopes")) ?? "").includes("calendar");
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await googleToken(this.env, this.store, this.http);
    const res = await this.http(`${API}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(init.headers ?? {}) } });
    if (!res.ok) throw new Error(`calendar ${path.split("?")[0]} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.status === 204 ? (undefined as T) : res.json<T>();
  }

  /** Events from every calendar you show, from one local day to another (inclusive). */
  async events(from: string, to: string): Promise<CalEvent[]> {
    const list = await this.call<{ items?: { id: string; summary?: string; backgroundColor?: string; selected?: boolean; primary?: boolean }[] }>("/users/me/calendarList?minAccessRole=reader");
    // The main calendar first (where Alfred writes), then the others shown.
    const calendars = (list.items ?? []).filter((c) => c.selected !== false || c.primary).sort((a, b) => Number(Boolean(b.primary)) - Number(Boolean(a.primary))).slice(0, 8);
    const timeMin = zonedToUtc(`${from}T00:00`, this.timeZone).toISOString();
    const timeMax = zonedToUtc(`${addDays(to, 1)}T00:00`, this.timeZone).toISOString();
    const all: CalEvent[] = [];
    for (const c of calendars) {
      const r = await this.call<{ items?: RawEvent[] }>(
        `/calendars/${encodeURIComponent(c.id)}/events?singleEvents=true&orderBy=startTime&maxResults=250&timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`,
      );
      for (const e of r.items ?? []) {
        if (e.status === "cancelled") continue;
        const allDay = Boolean(e.start?.date);
        all.push({
          id: e.id,
          calendar: c.summary ?? c.id,
          title: e.summary ?? "(no title)",
          start: e.start?.dateTime ?? e.start?.date ?? "",
          end: e.end?.dateTime ?? e.end?.date ?? "",
          allDay,
          location: e.location ?? null,
          link: e.htmlLink ?? null,
          color: c.backgroundColor ?? null,
        });
      }
    }
    return all.sort((a, b) => a.start.localeCompare(b.start));
  }

  /** A new event on the main calendar. No start time = all day. */
  async create(o: { title: string; date: string; start?: string; end?: string; notes?: string; location?: string }): Promise<CalEvent> {
    const timed = Boolean(o.start);
    const endTime = o.end ?? (o.start ? addMinutes(o.start, 60) : undefined);
    const body = {
      summary: o.title,
      description: o.notes,
      location: o.location,
      start: timed ? { dateTime: `${o.date}T${o.start}:00`, timeZone: this.timeZone } : { date: o.date },
      end: timed ? { dateTime: `${o.date}T${endTime}:00`, timeZone: this.timeZone } : { date: addDays(o.date, 1) },
    };
    const e = await this.call<RawEvent>("/calendars/primary/events", { method: "POST", body: JSON.stringify(body) });
    return { id: e.id, calendar: "primary", title: o.title, start: e.start?.dateTime ?? e.start?.date ?? o.date, end: e.end?.dateTime ?? e.end?.date ?? o.date, allDay: !timed, location: o.location ?? null, link: e.htmlLink ?? null, color: null };
  }

  async remove(id: string): Promise<void> {
    await this.call(`/calendars/primary/events/${encodeURIComponent(id)}`, { method: "DELETE" });
  }
}

function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.min(23 * 60 + 59, h * 60 + m + minutes);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
