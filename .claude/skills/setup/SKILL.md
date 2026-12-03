---
name: setup
description: First-time setup of Alfred, and re-running the interview later. Installs the backend on the user's own Cloudflare account, interviews them about their goals and who they want to reach, collects their CV, projects and links, writes their outreach plan and email templates, connects Gmail and Google Calendar, and builds the Mac app. Use when the user types /setup, says "set me up", "change who I reach out to", "redo my outreach plan", or when ~/.config/alfred-lite/config.json is missing.
---

# Setting up Alfred

You are setting up Alfred for the person in front of you: a to-do board and calendar, and a cold-outreach engine that
finds people, writes to them, follows up and tracks every conversation. Everything runs on their own accounts. Nothing
about them is ever committed to git: their files live in `me/` (git-ignored).

Work through the stages in order. At the start, check what's already done and skip it (say so in one line):
- `~/.config/alfred-lite/config.json` exists and `node bin/alfred.mjs ping` answers → stage 1 is done.
- `me/profile.md` and `me/outreach-plan.md` exist → stages 2–4 are done unless they want to change them.
- `node bin/alfred.mjs gmail-status` says `connected: true` → stage 5 is done.
- `mac/build/AlfredLite.app` exists → stage 6 is done.

Ask with the AskUserQuestion tool whenever there are clear options (two to four, each with a short description), and
in plain conversation when the answer is open (their goals, their story). One topic at a time. Never invent a fact
about them: everything in `me/` comes from what they said or from files they gave you.

## Stage 1 · Install the backend (about 5 minutes)

1. Check Node: `node -v` must be 22 or newer. If not, tell them to install it from https://nodejs.org and stop.
2. Run `node bin/install.mjs`. It signs in to Cloudflare (a browser opens: they make a free account or sign in, then
   click Allow), creates the database, deploys the worker, makes two secret codes and writes the config.
   If their time zone looks wrong in the output, rerun with `--timezone <IANA zone>`.
3. Tell them their dashboard address and that the sign-in code is in `.claim-code` (show the code once).

## Stage 2 · The interview

Goal: know them well enough to write cold emails that sound like them and that a busy stranger would answer.
Ask, in this order, and follow up when an answer is vague ("what kind of startups?", "what did you build exactly?"):

1. **Who they are.** Name as they sign emails, what they do now (school and year, job), where they live.
2. **The goal.** What should outreach get them? (A research position, an internship, a job, mentors, clients,
   collaborators, investors, advice…). By when? What does success look like in 3 months?
3. **Who to reach.** The kinds of people, in their words. Turn them into 1 to 4 **tracks**. Each track gets:
   a `key` (short slug like `founders`, `ai_research`, `recruiters`), a `label`, a `who` sentence precise enough to
   search with (role, kind of organisation, field, place, size), and a `share` of each day's emails.
   Ask where these people can be found and confirmed (lab pages, company team pages, papers, YC/Crunchbase lists,
   GitHub, conference speaker lists…) and anyone or any organisation to avoid.
4. **What they bring.** Their best projects (what each does, their role, a result or number, a link), skills,
   achievements. Ask for their **CV/résumé** file path; copy it to `me/` (keep the original name). Ask for links:
   website, portfolio, GitHub, LinkedIn, a project write-up or demo video. Read every file and link they give you
   (WebFetch for pages) and note the facts.
5. **The ask.** What exactly each email asks for (a 15-minute call, to help on a project, feedback, an internship…).
   One clear ask per email.
6. **Voice.** How formal (a professor vs a founder), greeting ("Hi Sam," / "Hello Professor Rivera," /
   "Dear Dr. Rivera,"), sign-off, language. Anything they never want said or claimed. Show two short sample openings
   and let them pick, rather than asking in the abstract.
7. **Rhythm.** New emails per business day (suggest 10; 5 if they're nervous; at most 30 from a normal Gmail),
   the sending window (default 09:00–17:00), their country for public holidays (`us`, `canada`, `quebec`, `uk`, or
   `none`), and dates to skip (exams, holidays). Follow-ups: two, on business days 5 and 10 (suggest keeping this).

## Stage 3 · Write their files (in `me/`, never committed)

- `me/profile.md` — the facts about them from the interview and their files: who they are, the goal, each project
  (what, their role, result, link), skills, links, the CV file name. Only facts they gave you. This is the only
  source the people finder may use for claims about them.
- `me/outreach-plan.md` — for each track: key, label, who (the search sentence), where to find and confirm people,
  who to avoid, the specific thing to mention about each person (a paper, a product launch, a talk, a repo, a post),
  the first-email template with its slots, and the rules below. Then the ask, voice, greeting and sign-off.

First-email template: short (under 150 words), in this shape, adapted to their voice:
```
Subject: <short, plain, lowercase-ish, no clickbait — e.g. "Quick question">

<greeting for this track>

<One or two sentences about a SPECIFIC recent thing this person made or wrote, and what about it struck them.>
<One sentence tying it to their own work or goal.>

<Two or three sentences: who they are and their most relevant project, with one concrete result.>
<link on its own line>

<The one ask, easy to say yes to.>

<sign-off>
<name>
```
Writing rules to copy into the plan: the first paragraph must be true and specific to that person (never generic
praise); plain words; contractions; sentences that sound spoken, not clipped fragments or lists of three; no "I hope
this finds you well", no "delve", no "not X but Y" turns, no exclamation marks; never claim anything that isn't in
`me/profile.md`; one link at most; no attachments in the first email (offer the CV instead).

Show them one finished sample email per track, written to a real person you found with a quick search, and revise
until they say it sounds like them. Save the approved version as the example in the plan.

Follow-ups: write two per track, short, in the same voice, starting with `{greeting}` (it repeats the first email's
opening line). Example shape: follow-up 1 = "Just following up on my note below in case it got buried…" + the ask
again in one line; follow-up 2 = a polite last note, asking if someone else would be better to talk to.
Show them; revise until they approve.

## Stage 4 · Save it to Alfred

1. Settings (one call), e.g.
   `node bin/alfred.mjs outreach-settings '{"tracks":[{"key":"founders","label":"Startup founders","share":2,"who":"..."}],"dailyNew":10,"window":["09:00","17:00"],"holidays":"us","extraHolidays":[],"blackouts":[["2026-12-24","2027-01-03"]],"followUpDays":[5,10]}'`
2. Follow-ups they approved, per track and step (2 and 3): write each to a file in `me/` and run
   `node bin/alfred.mjs outreach-template <track> <step> --body-file me/<file> --approve`.
   Only use `--approve` for wording they actually approved; nothing is sent until it is.
3. A short summary for the dashboard (5–10 lines: who they are, the goal, the tracks):
   write `me/summary.md`, then `node bin/alfred.mjs profile --set-file me/summary.md`.

## Stage 5 · Connect Gmail and Google Calendar (about 10 minutes, one time)

Walk them through it step by step, waiting for each to be done:
1. https://console.cloud.google.com → create a project named "Alfred".
2. APIs & Services → Library → enable **Gmail API** and **Google Calendar API**.
3. APIs & Services → OAuth consent screen (Google Auth Platform) → External → app name "Alfred", their email as
   support and developer contact → save. Under **Audience**, add their own Gmail as a test user, then click
   **Publish app** (to "In production"): in testing mode Google signs Alfred out every 7 days. Google will say the app
   isn't verified; that's expected for an app only they use.
4. Clients → Create client → **Desktop app** → download the JSON. Move it into `me/` (git-ignored).
5. Run `node bin/gmail-connect.mjs me/<the json file>`. A browser opens: pick the Gmail outreach should come from,
   then "Advanced → Go to Alfred (unsafe)" (it's their own app), allow everything.
6. Check: `node bin/alfred.mjs gmail-status` and `node bin/alfred.mjs calendar`.

## Stage 6 · The Mac app

1. `cd mac && ./build.sh` (needs Xcode Command Line Tools: `xcode-select --install` if the build says swiftc is missing).
2. `open mac/build/AlfredLite.app`. It lives in the menu bar. Allow notifications (and Reminders if asked).
3. Suggest: drag it into /Applications, and System Settings → General → Login Items → add it, so it starts with the Mac.
4. The app runs `/find-people` every weekday at 1:30 PM (change `finder_time` in `~/.config/alfred-lite/config.json`).
   For that, `claude` must be signed in on this Mac (it is, since they're using it now).

## Stage 7 · First batch

Run the find-people skill once now so the first review list exists, then explain the daily loop in four lines:
- Every weekday afternoon Alfred finds people and writes tomorrow's emails.
- Around 5 PM a notification says the list is ready: open the dashboard (or the Mac app), read them, remove anyone,
  press **Approve list**.
- The next business day they go out from their Gmail, spread through the day; follow-ups go in the same thread on
  business days 5 and 10 and stop the moment someone answers.
- Replies arrive as notifications; the Conversations list shows whose move it is. Mark each Moving forward / Rejected.

Finish with what's set up, their dashboard link, and what to do next. Keep it short.
