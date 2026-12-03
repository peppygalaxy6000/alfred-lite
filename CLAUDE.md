# Alfred Lite

A personal assistant you run yourself: a to-do board and calendar, and a cold-outreach engine (find people → write to
them → you approve → it sends from your Gmail, follows up, and tracks every conversation). The backend is a Cloudflare
Worker on the user's own account; the Mac app sits in the menu bar; Claude Code does the thinking (the interview and
the people search).

## First time

If `~/.config/alfred-lite/config.json` is missing or `me/profile.md` doesn't exist, the user hasn't been set up:
suggest `/setup` (the `setup` skill) before anything else.

## Talking to Alfred

Everything goes through `node bin/alfred.mjs` (run it with no arguments for every command). Use it when the user:
- asks what's on their plate, adds or finishes something → `todos`, `todo "<text>" [--due …] [--bucket …]`, `done <id>`
- wants a reminder at a time → `remind YYYY-MM-DDTHH:MM "<text>"` (their local time; arrives as a Mac notification)
- asks about their week or adds an event → `calendar`, `event "<title>" --date … --start … --end …`
- asks how outreach is going, who replied, whose move it is → `outreach`, `outreach-lead <id|email>`
- wants more people found or tomorrow's emails written → the `find-people` skill
- wants to change who they reach, the email, the follow-ups or the daily number → the `setup` skill (just the part
  that changes), then save with `outreach-settings` / `outreach-template`.
- gets a reply and wants help answering → read the thread with `outreach-lead`, draft the answer in their voice
  (`me/outreach-plan.md`), and let them send it from Gmail themselves. Then mark the conversation with
  `outreach-status <id> moving_forward|rejected|open` if it's clear.

## Rules

- Only the user decides what goes out. Never approve a review list or a follow-up wording they haven't seen and
  agreed to; never email anyone except through the review list.
- Never invent facts about the user: `me/profile.md` is the only source.
- Never guess an email address from a name pattern.
- Their files (CV, plan, batches, Google client file) live in `me/`, which is git-ignored. Never move them elsewhere
  in the repo, and never commit `.claim-code`, `.alfred-token`, `wrangler.toml` or anything in `me/`.

## Code map

| Path | What |
| --- | --- |
| `src/index.ts` | Routes (`/api` with the bearer token, `/dashboard` with the claim code) and the every-minute cron |
| `src/outreach.ts` | The engine: plan the day, send, follow up in the thread, read replies, stats |
| `src/outreach-api.ts` | The outreach `/api` actions |
| `src/outreach-conversations.ts` | After a reply: the whole thread, yes/no reading, "no answer yet" nudges |
| `src/api.ts`, `src/todos.ts`, `src/store.ts` | To-dos, reminders, notifications |
| `src/gcal.ts`, `src/gmail.ts` | Google Calendar and Gmail |
| `src/dashboard.ts` | The web dashboard |
| `bin/install.mjs`, `bin/gmail-connect.mjs`, `bin/alfred.mjs` | Install, connect Google, the CLI |
| `mac/` | The menu-bar app (SwiftUI) |
| `.claude/skills/` | `setup` (interview) and `find-people` (daily search) |

Change code → `npm test` → `npx wrangler deploy`. Schema changes go in a new file in `migrations/`, then
`npm run db:migrate`.
