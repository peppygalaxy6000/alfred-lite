---
name: find-people
description: Finds the next people to cold-email and writes their first emails into Alfred's review list, following the user's outreach plan. Run by the Mac app every weekday afternoon (headless), or by hand. Use when the user types /find-people, says "find people", "fill tomorrow's outreach", "write tomorrow's emails", or asks for more leads.
---

# Find people and write tomorrow's emails

You fill Alfred's review list for the next sending day. The user reads the list and approves it before anything is
sent; you never send email yourself and never use any other way to contact anyone.

## Before anything

1. Read `me/outreach-plan.md` and `me/profile.md`. If either is missing, stop and say: "Run /setup first."
2. `node bin/alfred.mjs outreach-pool --limit 40`. It returns `batch_date` (the day you're filling), `still_needed`
   overall, `paused`, and under `tracks` each track's `label`, `who`, `quota`, `already_written`, `still_needed` and
   `pool` (people already saved for later, best first). If `still_needed` is 0, stop and say so in one line.
   If `paused` is true, still write the emails (they wait in the list), and mention it.
3. Once, `node bin/alfred.mjs outreach-pool --with-known --limit 1` and keep `known_emails`: never write to anyone in
   it (they were already contacted, removed, or asked not to be contacted).

## For each track, fill its `still_needed`

Take people from the track's `pool` first, then search for new ones matching the track's `who` and the plan's
"where to find them".

For every person, before writing anything:
- **Find one specific, recent thing they made or wrote** (from the last 12–18 months if possible): a paper (read the
  abstract), a product launch, a talk, a repo, a blog post, an interview. Use their own page, their organisation's
  page, arXiv / Semantic Scholar, GitHub, the company blog. Note one concrete detail from it.
- **Confirm their email from a public source that shows it**: their personal or lab page, the organisation's team
  page, a paper's author list or corresponding-author line, a GitHub profile, a talk page. **Never guess an email from
  a name pattern** (first.last@…), never use a "contact us" form address for a person, and never buy or scrape lists.
- **Skip** anyone whose email or work you can't confirm, anyone in `known_emails`, anyone the plan says to avoid, and
  anyone whose page asks not to be cold-emailed. Skipping is fine; a wrong email or a made-up detail is not.

If a track can't be filled after a real search, fill the gap from the other tracks and say so.

## Write each first email

Use the template, greeting, voice and ask in `me/outreach-plan.md` exactly, and its example as the bar. Rules:
- The first paragraph is about that person's real, specific work: the detail you found, in plain words, and what
  about it caught the user's interest. No generic praise.
- Everything said about the user comes from `me/profile.md`. Never add a claim, number, title or project that isn't
  there.
- Short (under 150 words), plain words, contractions, sentences that sound spoken; no clipped fragments, no lists of
  three, no "I hope this finds you well", no "delve", no "not X but Y" turns, no exclamation marks. One link at most,
  on its own line. No attachments.
- Read it once as the recipient would: would a busy stranger know in ten seconds who this is and what's being asked?

## Save them to the review list

Write the batch to `me/batches/<batch_date>.json` (create the folder if needed) as
`{"leads":[...]}`, each lead with: `name`, `email`, `track` (the key), `role`, `org`, `summary` (what they do, at
most 8 words), `ref_title` (the work you mentioned), `ref_url`, `subject`, `body` (the whole email, greeting to
signature). Then:

`node bin/alfred.mjs outreach-propose me/batches/<batch_date>.json`

Check its `errors` (e.g. someone already contacted) and fix or drop those.

## Report

Three lines: how many were written per track for which day, who was skipped and why (briefly), and any track that ran
short. Nothing else.
