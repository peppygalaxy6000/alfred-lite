// Gmail through the Gmail API: send, read threads, search. The OAuth refresh token is a worker secret (bin/gmail-connect.mjs).
import { Store } from "./store";

export interface GmailEnv {
  GMAIL_CLIENT_ID?: string;
  GMAIL_CLIENT_SECRET?: string;
  GMAIL_REFRESH_TOKEN?: string;
}

export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  internalDate: number; // ms
  snippet: string;
  headers: Record<string, string>; // lower-cased names
}

/** A message with its text, quoted history still in it. */
export type GmailText = GmailMessage & { text: string };

const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const TOKEN_KEY = "gmail:access_token";

export const gmailConfigured = (env: GmailEnv) => Boolean(env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_REFRESH_TOKEN);

export interface GmailApi {
  send(raw: string, threadId?: string): Promise<{ id: string; threadId: string }>;
  message(id: string): Promise<GmailMessage>;
  thread(id: string): Promise<GmailMessage[]>;
  search(q: string, max?: number): Promise<{ id: string; threadId: string }[]>;
  profileEmail(): Promise<string>;
  createDraft?(raw: string, threadId?: string): Promise<{ id: string }>;
  plainText?(id: string): Promise<string>;
  threadText?(id: string): Promise<GmailText[]>;
  labelThread?(threadId: string, name: string): Promise<void>;
}

/** Google access token from the refresh token (Gmail + Calendar share it). Kept in meta for its hour. */
export async function googleToken(env: GmailEnv, store: Store, http: typeof fetch = (i, o) => fetch(i, o)): Promise<string> {
  const cached = await store.getMeta(TOKEN_KEY);
  if (cached) {
    const { token, expires } = JSON.parse(cached) as { token: string; expires: number };
    if (expires > Date.now() + 60_000) return token;
  }
  const res = await http("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID ?? "",
      client_secret: env.GMAIL_CLIENT_SECRET ?? "",
      refresh_token: env.GMAIL_REFRESH_TOKEN ?? "",
      grant_type: "refresh_token",
    }),
  });
  if (!res.ok) throw new Error(`google token refresh ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const json = await res.json<{ access_token: string; expires_in: number; scope?: string }>();
  await store.setMeta(TOKEN_KEY, JSON.stringify({ token: json.access_token, expires: Date.now() + json.expires_in * 1000 }));
  if (json.scope) await store.setMeta("google:scopes", json.scope);
  return json.access_token;
}

export class Gmail implements GmailApi {
  constructor(
    private env: GmailEnv,
    private store: Store,
    private http: typeof fetch = (input, init) => fetch(input, init),
  ) {}

  private token(): Promise<string> {
    return googleToken(this.env, this.store, this.http);
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.http(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${await this.token()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    });
    if (!res.ok) throw new Error(`gmail ${path.split("?")[0]} ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res.json<T>();
  }

  async send(raw: string, threadId?: string): Promise<{ id: string; threadId: string }> {
    return this.call("/messages/send", { method: "POST", body: JSON.stringify({ raw: base64Url(raw), ...(threadId ? { threadId } : {}) }) });
  }

  /** A draft in his Gmail; with a threadId it sits under that conversation. Needs gmail.modify or gmail.compose. */
  async createDraft(raw: string, threadId?: string): Promise<{ id: string }> {
    return this.call("/drafts", { method: "POST", body: JSON.stringify({ message: { raw: base64Url(raw), ...(threadId ? { threadId } : {}) } }) });
  }

  /** The text/plain body of a message (empty when it has none). */
  async plainText(id: string): Promise<string> {
    const m = await this.call<{ payload?: MimePart }>(`/messages/${id}?format=full`);
    return m.payload ? textOf(m.payload) : "";
  }

  /** A whole conversation with every message's text, in one call. */
  async threadText(id: string): Promise<GmailText[]> {
    const t = await this.call<{ messages?: (RawMessage & { payload?: MimePart })[] }>(`/threads/${id}?format=full`);
    return (t.messages ?? []).map((m) => ({ ...toMessage(m), text: m.payload ? textOf(m.payload) : "" }));
  }

  async message(id: string): Promise<GmailMessage> {
    return toMessage(await this.call<RawMessage>(`/messages/${id}?format=metadata&${METADATA}`));
  }

  async thread(id: string): Promise<GmailMessage[]> {
    const t = await this.call<{ messages?: RawMessage[] }>(`/threads/${id}?format=metadata&${METADATA}`);
    return (t.messages ?? []).map(toMessage);
  }

  /** Message ids and thread ids matching a Gmail search (no bodies). */
  async search(q: string, max = 200): Promise<{ id: string; threadId: string }[]> {
    const r = await this.call<{ messages?: { id: string; threadId: string }[] }>(`/messages?maxResults=${max}&q=${encodeURIComponent(q)}`);
    return r.messages ?? [];
  }

  /** Puts a thread under a label (created the first time), e.g. "Alfred/Replied". Needs the gmail.modify scope. */
  async labelThread(threadId: string, name: string): Promise<void> {
    const labels = await this.call<{ labels?: { id: string; name: string }[] }>("/labels");
    let id = labels.labels?.find((l) => l.name === name)?.id;
    if (!id) id = (await this.call<{ id: string }>("/labels", { method: "POST", body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) })).id;
    await this.call(`/threads/${threadId}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds: [id] }) });
  }

  async profileEmail(): Promise<string> {
    return (await this.call<{ emailAddress: string }>("/profile")).emailAddress;
  }
}

const METADATA = ["From", "To", "Subject", "Message-ID", "Auto-Submitted", "X-Autoreply", "X-Autorespond", "Precedence", "X-Failed-Recipients"]
  .map((h) => `metadataHeaders=${h}`)
  .join("&");

interface RawMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  internalDate?: string;
  snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
}

interface MimePart {
  mimeType?: string;
  body?: { data?: string };
  parts?: MimePart[];
}

function partText(part: MimePart, mime: string): string {
  if (part.mimeType === mime && part.body?.data) {
    const bin = atob(part.body.data.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  }
  for (const p of part.parts ?? []) {
    const t = partText(p, mime);
    if (t) return t;
  }
  return "";
}

/** The plain-text part; an HTML-only email is flattened to text. */
function textOf(part: MimePart): string {
  return partText(part, "text/plain") || htmlToText(partText(part, "text/html"));
}

export function htmlToText(html: string): string {
  const text = html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ");
  return decodeEntities(text).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** A reply without the history quoted under it ("On … wrote:", Outlook's From/Sent block, "> " lines). */
export function withoutQuoted(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const wrote = /^(on|le|el)\b.{5,250}\b(wrote|a écrit|escribió)\s*:?$/i;
  let cut = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const next = (lines[i + 1] ?? "").trim();
    const header = /^(from|de)\s*:\s*\S/i.test(l) && lines.slice(i + 1, i + 5).some((x) => /^(sent|envoyé|date)\s*:/i.test(x.trim()));
    if (wrote.test(l) || (/^(on|le|el)\b/i.test(l) && wrote.test(`${l} ${next}`)) || /^-{2,}\s*(original message|forwarded message|message d'origine)\s*-{2,}$/i.test(l) || /^_{10,}$/.test(l) || header) {
      cut = i;
      break;
    }
  }
  const kept = lines.slice(0, cut);
  while (kept.length && /^(>.*)?$/.test(kept[kept.length - 1].trim())) kept.pop();
  return kept.join("\n").trim() || text.trim();
}

function toMessage(m: RawMessage): GmailMessage {
  const headers: Record<string, string> = {};
  for (const h of m.payload?.headers ?? []) headers[h.name.toLowerCase()] = h.value;
  return { id: m.id, threadId: m.threadId, labelIds: m.labelIds ?? [], internalDate: Number(m.internalDate ?? 0), snippet: decodeEntities(m.snippet ?? ""), headers };
}

const decodeEntities = (s: string) =>
  s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

function base64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64Lines(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return (btoa(bin).match(/.{1,76}/g) ?? []).join("\r\n");
}

const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${base64Lines(v).replace(/\r\n/g, "")}?=`);

/** A plain-text email; `inReplyTo` threads it under an earlier message (its Message-ID header). */
export function buildEmail(o: { to: string; subject: string; body: string; inReplyTo?: string; references?: string }): string {
  const lines = [
    `To: ${o.to}`,
    `Subject: ${encodeHeader(o.subject)}`,
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  if (o.inReplyTo) lines.push(`In-Reply-To: ${o.inReplyTo}`, `References: ${o.references ?? o.inReplyTo}`);
  return `${lines.join("\r\n")}\r\n\r\n${base64Lines(o.body.replace(/\r?\n/g, "\r\n"))}`;
}

/** Bounce notices: from the mail system, or carrying the failed-recipient header. */
export function isBounce(m: GmailMessage): boolean {
  const from = (m.headers.from ?? "").toLowerCase();
  return /mailer-daemon|postmaster|mail delivery (subsystem|system)/.test(from) || Boolean(m.headers["x-failed-recipients"]);
}

/** Out-of-office and other machine replies: they don't count as an answer and don't stop the follow-ups. */
export function isAutoReply(m: GmailMessage): boolean {
  const h = m.headers;
  if (h["auto-submitted"] && h["auto-submitted"].toLowerCase() !== "no") return true;
  if (h["x-autoreply"] || h["x-autorespond"]) return true;
  if (/^(auto_reply|bulk|junk|list)$/i.test(h.precedence ?? "")) return true;
  return /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|absence|réponse automatique|absent)/i.test(h.subject ?? "");
}
