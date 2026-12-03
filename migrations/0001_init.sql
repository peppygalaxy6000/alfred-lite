-- Alfred Lite: to-dos, reminders, notifications for the Mac app, and outreach. One person's data per deployment.

CREATE TABLE tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  area TEXT NOT NULL DEFAULT 'personal',   -- work | school | personal | health
  text TEXT NOT NULL,
  title TEXT,                              -- a few words to read at a glance
  due_date TEXT,                           -- hard deadline, YYYY-MM-DD
  target_date TEXT,                        -- the day it's planned for
  day_set INTEGER NOT NULL DEFAULT 0,      -- 1 = an exact day was picked
  importance INTEGER,                      -- 1..5 set by hand; NULL = from the dates
  source TEXT NOT NULL DEFAULT 'alfred',   -- alfred | reminders | cli
  external_id TEXT,                        -- the Apple Reminders id when synced
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT,
  deleted_at TEXT
);
CREATE INDEX tasks_open ON tasks (done_at, deleted_at);
CREATE UNIQUE INDEX tasks_external ON tasks (source, external_id);

CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  due_utc TEXT NOT NULL,
  sent_at TEXT
);

-- What the Mac app shows as notifications (replies, bounces, the review list being ready, reminders).
CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  url TEXT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE sent_log (key TEXT PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime('now')));

-- Outreach: one row per person, one row per email to them, every message once they answer.
CREATE TABLE outreach_leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track TEXT NOT NULL,                     -- one of the tracks set up in the interview (outreach settings)
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  role TEXT,
  org TEXT,                                -- company, university, lab
  topic TEXT,
  summary TEXT,                            -- what they do, one short line, for the review list
  ref_title TEXT,                          -- the specific work of theirs the email mentions (paper, product, post)
  ref_url TEXT,
  linkedin_url TEXT,
  priority INTEGER NOT NULL DEFAULT 2,     -- 1 = take first from the pool
  subject TEXT,
  body TEXT,                               -- the first email, written in full
  state TEXT NOT NULL DEFAULT 'pool',
  -- pool | proposed (written, in the review list) | scheduled | active | finished (all steps sent)
  -- | replied | bounced | removed | do_not_contact
  batch_date TEXT,                         -- local day the first email goes out
  thread_id TEXT,
  first_message_id TEXT,
  first_sent_at TEXT,
  replied_at TEXT,
  reply_from TEXT,
  reply_snippet TEXT,
  reply_message_id TEXT,
  last_checked_ms INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  last_reply_at TEXT,                      -- their latest real message
  my_reply_at TEXT,                        -- your latest message since they first answered
  outcome TEXT,                            -- rejected | moving_forward; NULL = still open
  outcome_by TEXT,                         -- alfred (read from their reply) | you (set by hand; it sticks)
  outcome_note TEXT,
  outcome_message_id TEXT,
  nudged_for TEXT,
  convo_checked_at TEXT
);
CREATE INDEX outreach_leads_state ON outreach_leads (state, batch_date);
CREATE INDEX outreach_leads_thread ON outreach_leads (thread_id);
CREATE INDEX outreach_leads_track ON outreach_leads (track, state);

CREATE TABLE outreach_sends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES outreach_leads (id),
  step INTEGER NOT NULL,                   -- 1 = first email, 2.. = follow-ups
  send_at TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | sent | failed | cancelled
  sent_at TEXT,
  gmail_id TEXT,
  error TEXT,
  UNIQUE (lead_id, step)
);
CREATE INDEX outreach_sends_due ON outreach_sends (state, send_at);

-- Follow-up wording per track and step; nothing sends until it is approved.
CREATE TABLE outreach_templates (
  track TEXT NOT NULL,
  step INTEGER NOT NULL,
  body TEXT NOT NULL,
  approved INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (track, step)
);

CREATE TABLE outreach_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL REFERENCES outreach_leads (id),
  gmail_id TEXT NOT NULL UNIQUE,
  direction TEXT NOT NULL,                 -- in | out
  kind TEXT NOT NULL DEFAULT 'message',    -- message | auto | bounce
  at TEXT NOT NULL,
  sender TEXT,
  snippet TEXT,
  body TEXT
);
CREATE INDEX outreach_messages_lead ON outreach_messages (lead_id, at);
