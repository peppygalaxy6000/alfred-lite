# Alfred for the Mac (menu bar)

A menu-bar panel for your to-do, your Google Calendar and your outreach. It talks only to **your own** Alfred worker.

## Build

Needs macOS 15+ and the Xcode Command Line Tools (`xcode-select --install`).

```
cd mac
./build.sh            # builds mac/build/AlfredLite.app
./build.sh --install  # also copies it to ~/Applications and starts it
```

## First run

1. Run `/setup` in Claude Code inside the alfred-lite folder first. It deploys your worker and writes
   `~/.config/alfred-lite/config.json` (`url`, `token`, `repo`, `finder_time`). Until that file exists the panel
   just says so.
2. Click the icon in the menu bar for today; the arrows open everything (calendar + four to-do columns, and the
   Outreach tab). Right-click the icon for: Outreach, Find people now, Dashboard in the browser, Quit.
3. It starts itself at login (System Settings → General → Login Items lists it).

## What it does on its own

- **Notifications:** every minute it asks your worker what's new (a reply, a bounce, tomorrow's list being ready)
  and shows each as a Mac notification. Clicking one opens its link.
- **People search:** on weekdays at `finder_time` (default 13:30) it runs `claude -p "/find-people"` in your
  alfred-lite folder, while the Mac is awake. If the Mac was asleep then, it catches up once the same day before
  20:00. Logs: `~/Library/Logs/AlfredLite/finder-<date>.log`. The Outreach tab shows the last run and has a
  "Find people now" button.

## Permissions macOS will ask for

- **Notifications:** to show replies and reminders.
- **Reminders:** optional. With it, reminders you make with Siri land on your to-do, and ticking a to-do ticks the
  reminder.
