#!/usr/bin/env node
// Talk to your Alfred from the terminal or from Claude Code. Reads ~/.config/alfred-lite/config.json (written by install).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG = join(homedir(), ".config", "alfred-lite", "config.json");
const USAGE = `TO-DOS AND CALENDAR
alfred todos                                   (the board: today, this week, this month, eventually)
alfred todo "<text>" [--title "<2-5 words>"] [--bucket today|week|month|eventually | --date YYYY-MM-DD] [--due YYYY-MM-DD] [--area work|school|personal|health] [--importance 1-5]
alfred todo-update <id> ["<new text>"] [same flags; --importance auto hands ranking back to the dates]
alfred done <id>        alfred todo-reopen <id>        alfred todo-delete <id>
alfred remind YYYY-MM-DDTHH:MM "<text>"         (your local time; arrives as a Mac notification)
alfred reminders        alfred reminder-cancel <id>
alfred calendar [--from YYYY-MM-DD] [--to YYYY-MM-DD]
alfred event "<title>" --date YYYY-MM-DD [--start HH:MM] [--end HH:MM] [--location "<place>"] [--notes "<text>"]
alfred notifications [--after <id>]

OUTREACH (first email + follow-ups on business days, spread through the day, stops on a reply or a bounce)
alfred outreach                                (numbers, conversations, the next review list)
alfred outreach-pool [--track <key>] [--limit N] [--with-known]   (what the people finder fills next)
alfred outreach-propose <file.json | '{"leads":[...]}'>           (written emails into the review list)
alfred outreach-import <file.json>             (people to keep for later, or emails you already sent by hand)
alfred outreach-leads [--state a,b] [--track <key>] [--search "<text>"] [--limit N]
alfred outreach-lead <id|email>                (one person: their email, sends, and the whole conversation)
alfred outreach-status <id|email> <moving_forward|rejected|open> ["<why>"]
alfred outreach-approve [YYYY-MM-DD]           (the review list for that day may go out)
alfred outreach-hold [YYYY-MM-DD]
alfred outreach-remove <id>                    (not emailed yet: take them off the list)
alfred outreach-dnc <id> ["<why>"]             (emailed already: stop the follow-ups, never write again)
alfred outreach-templates
alfred outreach-template <track> <step> [--body-file <file> | --body "<text>"] [--approve]
alfred outreach-settings ['{"dailyNew":10,...}']
alfred outreach-pause   alfred outreach-resume   alfred outreach-scan   alfred outreach-plan
alfred outreach-table   alfred outreach-schedule
alfred gmail-status
alfred profile [--set-file <file>]             (the short "about you" shown on the dashboard)
alfred ping`;

function config() {
  if (!existsSync(CONFIG)) {
    console.error(`No ${CONFIG} yet. Run: node bin/install.mjs`);
    process.exit(1);
  }
  return JSON.parse(readFileSync(CONFIG, "utf8"));
}

async function call(body) {
  const { url, token } = config();
  const res = await fetch(`${url.replace(/\/$/, "")}/api`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { error: text.slice(0, 300) };
  }
  if (!res.ok) {
    console.error(`Error ${res.status}: ${json.error ?? text}`);
    process.exit(1);
  }
  console.log(JSON.stringify(json, null, 2));
  return json;
}

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const args = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a.startsWith("--")) {
    const key = a.slice(2);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else (flags[key] = next), i++;
  } else args.push(a);
}
const num = (v) => (v === undefined ? undefined : Number(v));
const idOrEmail = (v) => (/^\d+$/.test(v ?? "") ? { id: Number(v) } : { email: v });
const jsonArg = (v) => {
  if (!v) throw new Error("JSON or a file path required");
  return JSON.parse(existsSync(v) ? readFileSync(v, "utf8") : v);
};
const todoFlags = () => {
  const b = {};
  for (const k of ["title", "bucket", "date", "due", "area"]) if (flags[k] !== undefined) b[k] = flags[k];
  if (flags.importance !== undefined) b.importance = flags.importance === "auto" ? null : Number(flags.importance);
  return b;
};

switch (cmd) {
  case "ping":
    await call({ action: "ping" });
    break;
  case "todos":
    await call({ action: "todos" });
    break;
  case "todo":
    await call({ action: "todo_add", text: args[0], ...todoFlags() });
    break;
  case "todo-update":
    await call({ action: "todo_update", id: Number(args[0]), ...(args[1] ? { text: args[1] } : {}), ...todoFlags() });
    break;
  case "done":
    await call({ action: "complete", id: Number(args[0]) });
    break;
  case "todo-reopen":
    await call({ action: "todo_reopen", id: Number(args[0]) });
    break;
  case "todo-delete":
    await call({ action: "todo_delete", id: Number(args[0]) });
    break;
  case "remind":
    await call({ action: "reminder", when: args[0], text: args[1] });
    break;
  case "reminders":
    await call({ action: "reminders" });
    break;
  case "reminder-cancel":
    await call({ action: "reminder_cancel", id: Number(args[0]) });
    break;
  case "calendar":
    await call({ action: "calendar_events", from: flags.from, to: flags.to });
    break;
  case "event":
    await call({ action: "calendar_add", title: args[0], date: flags.date, start: flags.start, end: flags.end, location: flags.location, notes: flags.notes });
    break;
  case "notifications":
    await call({ action: "notifications", after: num(flags.after) ?? 0 });
    break;
  case "outreach":
    await call({ action: "outreach_stats" });
    break;
  case "outreach-pool":
    await call({ action: "outreach_pool", track: flags.track, limit: num(flags.limit), with_known: flags["with-known"] === true });
    break;
  case "outreach-propose":
    await call({ action: "outreach_propose", leads: jsonArg(args[0]).leads });
    break;
  case "outreach-import":
    await call({ action: "outreach_import", leads: jsonArg(args[0]).leads });
    break;
  case "outreach-leads":
    await call({ action: "outreach_leads", state: flags.state, track: flags.track, search: flags.search, limit: num(flags.limit) });
    break;
  case "outreach-lead":
    await call({ action: "outreach_lead", ...idOrEmail(args[0]) });
    break;
  case "outreach-status":
    await call({ action: "outreach_outcome", ...idOrEmail(args[0]), outcome: args[1], note: args[2] });
    break;
  case "outreach-approve":
    await call({ action: "outreach_approve_batch", date: args[0] });
    break;
  case "outreach-hold":
    await call({ action: "outreach_hold_batch", date: args[0] });
    break;
  case "outreach-remove":
    await call({ action: "outreach_remove", id: Number(args[0]) });
    break;
  case "outreach-dnc":
    await call({ action: "outreach_dnc", id: Number(args[0]), note: args[1] });
    break;
  case "outreach-templates":
    await call({ action: "outreach_templates" });
    break;
  case "outreach-template": {
    const body = flags["body-file"] ? readFileSync(flags["body-file"], "utf8") : typeof flags.body === "string" ? flags.body : undefined;
    await call({ action: "outreach_template", track: args[0], step: Number(args[1]), body, approve: flags.approve === true });
    break;
  }
  case "outreach-settings":
    await call({ action: "outreach_settings", patch: args[0] ? jsonArg(args[0]) : {} });
    break;
  case "outreach-pause":
  case "outreach-resume":
  case "outreach-scan":
  case "outreach-plan":
  case "outreach-table":
  case "outreach-schedule":
    await call({ action: cmd.replace("-", "_") });
    break;
  case "gmail-status":
    await call({ action: "gmail_status" });
    break;
  case "profile":
    await call(flags["set-file"] ? { action: "profile_set", text: readFileSync(flags["set-file"], "utf8") } : { action: "profile" });
    break;
  default:
    console.log(USAGE);
    if (cmd && cmd !== "help") process.exit(1);
}
