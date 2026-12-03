# Alfred Lite

Your own assistant for two things:

1. **To-dos and calendar.** A board (today · this week · this month · eventually) in your Mac's menu bar, your
   Google Calendar next to it, reminders as notifications, Apple Reminders kept in sync.
2. **Outreach that runs itself.** Tell it who you want to reach and why. Every weekday it finds the right people,
   confirms their emails, reads their recent work and writes each of them a short, specific email. You approve the list
   in the evening; the next day it sends from your Gmail, spread through the day, follows up in the same thread on
   business days 5 and 10, stops the moment someone answers, and tracks every conversation (reply needed, awaiting
   response, moving forward, rejected).

Everything runs on your own accounts: a free Cloudflare account for the backend, your Gmail, your Mac, your Claude
Code. Nobody else can see your data.

## What you need

- A Mac with [Claude Code](https://claude.com/claude-code) (a Claude subscription)
- [Node.js 22+](https://nodejs.org) and Xcode Command Line Tools (`xcode-select --install`)
- A free [Cloudflare](https://dash.cloudflare.com/sign-up) account
- A Gmail account (and about 10 minutes in Google Cloud Console to let Alfred use it)

## Set up

```bash
git clone <this repo> alfred-lite
cd alfred-lite
claude
```

Then type **`/setup`**. Claude installs the backend, interviews you (your goals, who you want to reach, your CV,
projects and links), writes your outreach plan and email templates with you, connects Gmail and Calendar, builds the
Mac app, and writes your first batch. Your answers and files stay in `me/`, which is never committed.

## Every day

- **Afternoon:** the Mac app runs `/find-people` (weekdays, 1:30 PM by default).
- **Around 5 PM:** a notification says tomorrow's list is ready. Open the dashboard or the menu-bar app, read the
  emails, remove anyone you don't want, press **Approve list**. A list you hold or don't approve doesn't send.
- **Next day:** they go out from your Gmail, 9 to 5. Replies arrive as notifications.

Ask Claude Code anything in this folder: "what's on my plate this week", "who replied", "help me answer Sam",
"find 10 more founders in Boston", "make the follow-ups shorter".

## Safety

- Nothing is ever sent without your approval: the first emails need the list approved, follow-ups need their wording
  approved.
- Sending only on business days, inside your window, capped per day; your country's holidays and dates you choose
  are skipped.
- Emails are only taken from public pages that show them, never guessed.
- `Pause all sending` on the dashboard stops everything immediately.

## Pieces

| | |
| --- | --- |
| Backend | Cloudflare Worker + D1 (`src/`), every-minute cron |
| Dashboard | `https://alfred-lite.<you>.workers.dev/dashboard`, sign in with the code in `.claim-code` |
| Mac app | `mac/` — `cd mac && ./build.sh` |
| CLI | `node bin/alfred.mjs` (what Claude Code uses) |
| Claude Code skills | `/setup`, `/find-people` |

## Connect Google (also walked through in `/setup`)

1. [console.cloud.google.com](https://console.cloud.google.com) → new project "Alfred".
2. APIs & Services → Library → enable **Gmail API** and **Google Calendar API**.
3. OAuth consent screen → External → name "Alfred" → add yourself as a test user → **Publish app** (otherwise
   Google signs Alfred out every 7 days; "unverified app" is expected for an app only you use).
4. Clients → Create → **Desktop app** → download the JSON into `me/`.
5. `node bin/gmail-connect.mjs me/<file>.json` → choose your Gmail → Advanced → Go to Alfred → Allow.

## Costs

Cloudflare's free plan covers it (the cron runs every minute; replies are read with Workers AI's free allowance).
The people search uses your Claude Code subscription.

## License

MIT
