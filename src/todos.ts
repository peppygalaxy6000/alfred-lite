// The to-do board on the Mac and the dashboard: four columns by when, most important first.
import { addDays } from "./clock";
import { Area, Store, Task, TaskPatch } from "./store";

export const BUCKETS = ["today", "week", "month", "eventually"] as const;
export type Bucket = (typeof BUCKETS)[number];
const SPAN: Record<Bucket, number | null> = { today: 0, week: 6, month: 30, eventually: null };

export interface Todo extends Task {
  bucket: Bucket;
  importance: number; // 1..5, 5 = do this now
  ranked_by_hand: boolean;
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The planned day wins when there is one, else the deadline. */
export function effectiveDate(t: Pick<Task, "due_date" | "target_date">): string | null {
  return t.target_date || t.due_date || null;
}

/** A planned day that never comes: moved to "eventually" by hand, whatever its deadline. */
export const SOMEDAY = "9999-12-31";

const pressingDate = (t: Pick<Task, "due_date" | "target_date">): string | null =>
  [t.target_date, t.due_date].filter((d): d is string => Boolean(d)).sort()[0] ?? null;

/** Anything late rolls into today. */
export function bucketOf(t: Pick<Task, "due_date" | "target_date">, today: string): Bucket {
  const date = effectiveDate(t);
  if (!date) return "eventually";
  const days = daysBetween(today, date);
  if (days <= SPAN.today!) return "today";
  if (days <= SPAN.week!) return "week";
  if (days <= SPAN.month!) return "month";
  return "eventually";
}

/** The planned day that puts a to-do in a column. */
export const targetFor = (bucket: Bucket, today: string): string | null => (SPAN[bucket] === null ? null : addDays(today, SPAN[bucket]!));

/** Without a ranking by hand: nearer is higher, and a real deadline within two days outranks a plan. */
export function importanceOf(t: Pick<Task, "due_date" | "target_date" | "importance">, today: string): number {
  if (t.importance) return Math.min(5, Math.max(1, t.importance));
  const date = pressingDate(t);
  if (!date) return 1;
  const days = daysBetween(today, date);
  const base = days <= 0 ? 4 : days <= 6 ? 3 : days <= 30 ? 2 : 1;
  return t.due_date === date && days <= 2 ? base + 1 : base;
}

export function toTodo(t: Task, today: string): Todo {
  return { ...t, bucket: bucketOf(t, today), importance: importanceOf(t, today), ranked_by_hand: Boolean(t.importance) };
}

const byRank = (a: Todo, b: Todo) =>
  b.importance - a.importance || (effectiveDate(a) ?? "9999").localeCompare(effectiveDate(b) ?? "9999") || a.id - b.id;

export async function board(store: Store, today: string): Promise<{ today: string; todos: Record<Bucket, Todo[]> }> {
  const todos: Record<Bucket, Todo[]> = { today: [], week: [], month: [], eventually: [] };
  for (const t of await store.openTasks()) {
    const todo = toTodo(t, today);
    todos[todo.bucket].push(todo);
  }
  for (const b of BUCKETS) todos[b].sort(byRank);
  return { today, todos };
}

const SCHOOL = /\b(class|test|quiz|exam|midterm|final|assignment|lab|homework|essay|study|teacher|lecture)\b/i;
const WORK = /\b(client|invoice|meeting|email|call|interview|application|apply|resume|cv|deadline|proposal|outreach)\b/i;
const HEALTH = /\b(gym|run|workout|doctor|dentist|sleep|training)\b/i;

/** For to-dos that arrive with no area (Apple Reminders, a quick add). */
export const guessArea = (text: string): Area => (SCHOOL.test(text) ? "school" : WORK.test(text) ? "work" : HEALTH.test(text) ? "health" : "personal");

export interface AppleReminder {
  id: string;
  title: string;
  due?: string | null; // local YYYY-MM-DD
  completed?: boolean;
}

/**
 * Brings Apple Reminders in line with the to-do, both ways: new reminders become to-dos, ones ticked on the phone are
 * ticked here, and `close` lists the reminders to tick on the Mac because their to-do was done or deleted here.
 */
export async function syncReminders(store: Store, today: string, items: AppleReminder[]): Promise<{ added: number; close: string[] }> {
  let added = 0;
  const close: string[] = [];
  for (const r of items) {
    const known = await store.taskByExternal("reminders", r.id);
    if (!known) {
      if (r.completed) continue;
      await store.addTodo({ area: guessArea(r.title), text: r.title, due_date: r.due ?? null, target_date: r.due ? null : targetFor("week", today), source: "reminders", external_id: r.id });
      added++;
    } else if (known.done || known.deleted) {
      if (!r.completed) close.push(r.id);
    } else if (r.completed) {
      await store.completeTask(known.id);
    } else {
      const patch: TaskPatch = {};
      if (known.text !== r.title) patch.text = r.title;
      if ((known.due_date ?? null) !== (r.due ?? null)) patch.due_date = r.due ?? null;
      if (Object.keys(patch).length) await store.updateTask(known.id, patch);
    }
  }
  return { added, close };
}
