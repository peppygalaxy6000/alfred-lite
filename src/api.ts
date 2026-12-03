// /api actions for to-dos, reminders and notifications. Outreach is in outreach-api.ts, the calendar in index.ts.
import { localTime, zonedToUtc } from "./clock";
import { AREAS, Area, Store, TaskPatch } from "./store";
import { AppleReminder, board, Bucket, BUCKETS, guessArea, SOMEDAY, syncReminders, targetFor, toTodo } from "./todos";

type Body = Record<string, unknown>;
type Result = { status: number; json: unknown };

const s = (b: Body, k: string) => (typeof b[k] === "string" && (b[k] as string).trim() ? (b[k] as string).trim() : undefined);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const rank = (v: unknown) => (typeof v === "number" && v >= 1 && v <= 5 ? Math.round(v) : undefined);

export const TODO_ACTIONS = new Set(["todos", "todo_add", "todo_update", "todo_delete", "todo_reopen", "complete", "reminders_sync", "reminder", "reminders", "reminder_cancel", "notifications"]);

export async function handleApi(store: Store, timeZone: string, now: Date, body: Body): Promise<Result> {
  const bad = (error: string) => ({ status: 400, json: { error } });
  const ok = (json: unknown) => ({ status: 200, json });
  const today = localTime(now, timeZone).date;
  const id = typeof body.id === "number" ? body.id : NaN;

  switch (body.action) {
    case "todos":
      return ok(await board(store, today));
    case "todo_add": {
      const text = s(body, "text");
      const area = s(body, "area") ?? (text ? guessArea(text) : "personal");
      const due = s(body, "due") ?? null;
      const day = s(body, "date") ?? null;
      const bucket = s(body, "bucket") ?? (due || day ? undefined : "today");
      if (!text) return bad("text required");
      if (day && !DATE.test(day)) return bad("date must be YYYY-MM-DD");
      if (!AREAS.includes(area as Area)) return bad(`area must be one of ${AREAS.join(", ")}`);
      if (due && !DATE.test(due)) return bad("due must be YYYY-MM-DD");
      if (bucket && !BUCKETS.includes(bucket as Bucket)) return bad(`bucket must be one of ${BUCKETS.join(", ")}`);
      const task = await store.addTodo({
        area: area as Area,
        text,
        title: s(body, "title") ?? null,
        due_date: due,
        target_date: day ?? (bucket ? targetFor(bucket as Bucket, today) : null),
        day_set: day ? 1 : 0,
        importance: rank(body.importance) ?? null,
        source: s(body, "source") ?? "alfred",
      });
      return ok({ todo: toTodo(task, today) });
    }
    case "todo_update": {
      const patch: TaskPatch = {};
      const text = s(body, "text");
      const area = s(body, "area");
      const bucket = s(body, "bucket");
      if (text) patch.text = text;
      if (s(body, "title")) patch.title = s(body, "title");
      if (area) {
        if (!AREAS.includes(area as Area)) return bad(`area must be one of ${AREAS.join(", ")}`);
        patch.area = area as Area;
      }
      if (body.due !== undefined) {
        const due = s(body, "due") ?? null;
        if (due && !DATE.test(due)) return bad("due must be YYYY-MM-DD");
        patch.due_date = due;
      }
      if (bucket) {
        if (!BUCKETS.includes(bucket as Bucket)) return bad(`bucket must be one of ${BUCKETS.join(", ")}`);
        // moved by hand: it stays where it was put, deadline or not
        patch.target_date = targetFor(bucket as Bucket, today) ?? SOMEDAY;
        patch.day_set = 0;
      }
      // date: an exact planned day; it wins over a column
      const day = s(body, "date");
      if (day) {
        if (!DATE.test(day)) return bad("date must be YYYY-MM-DD");
        patch.target_date = day;
        patch.day_set = 1;
      }
      // importance: null hands the ranking back to the dates
      if (body.importance !== undefined) patch.importance = rank(body.importance) ?? null;
      const task = await store.updateTask(id, patch);
      return task ? ok({ todo: toTodo(task, today) }) : bad(`no to-do #${id}`);
    }
    case "complete":
      return ok({ ok: await store.completeTask(id) });
    case "todo_delete":
      return ok({ ok: await store.deleteTask(id) });
    case "todo_reopen":
      return ok({ ok: await store.reopenTask(id) });
    case "reminders_sync": {
      const items: AppleReminder[] = [];
      for (const raw of Array.isArray(body.items) ? body.items : []) {
        const r: Body = raw && typeof raw === "object" ? { ...raw } : {};
        const rid = s(r, "id");
        const title = s(r, "title");
        const due = s(r, "due");
        if (rid && title) items.push({ id: rid, title, due: due && DATE.test(due) ? due : null, completed: r.completed === true });
      }
      return ok(await syncReminders(store, today, items));
    }
    case "reminder": {
      const when = s(body, "when");
      const text = s(body, "text");
      if (!when || !text) return bad("when (YYYY-MM-DDTHH:MM local time) and text required");
      const due = zonedToUtc(when, timeZone);
      if (due < now) return bad("when is in the past");
      return ok({ id: await store.addReminder(text, due.toISOString()) });
    }
    case "reminders":
      return ok({ reminders: await store.pendingReminders() });
    case "reminder_cancel":
      return ok({ ok: await store.cancelReminder(id) });
    case "notifications": {
      const after = typeof body.after === "number" ? body.after : 0;
      return ok({ notifications: await store.notifications(after, typeof body.limit === "number" ? body.limit : 50) });
    }
  }
  return bad("unknown action");
}
