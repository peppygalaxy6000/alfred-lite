// Everything Alfred Lite keeps outside outreach: to-dos, reminders, notifications, small settings.
export const AREAS = ["work", "school", "personal", "health"] as const;
export type Area = (typeof AREAS)[number];

export interface Task {
  id: number;
  area: Area;
  text: string;
  title?: string | null;
  due_date: string | null; // hard deadline
  target_date?: string | null; // the day it's planned for
  day_set?: number | null; // 1 = an exact day was picked
  importance?: number | null; // 1..5 when set by hand; null = from the dates
  source?: string;
  external_id?: string | null;
}

export type TaskState = Task & { done: boolean; deleted: boolean };
export const TASK_FIELDS = ["area", "text", "title", "due_date", "target_date", "day_set", "importance"] as const;
export type TaskPatch = Partial<Pick<Task, (typeof TASK_FIELDS)[number]>>;
export type NewTask = Pick<Task, "area" | "text"> & Partial<Pick<Task, "title" | "due_date" | "target_date" | "day_set" | "importance" | "source" | "external_id">>;

export interface Reminder {
  id: number;
  text: string;
  due_utc: string;
}

export interface Notification {
  id: number;
  text: string;
  url: string | null;
  at: string;
}

export interface Store {
  openTasks(): Promise<Task[]>;
  addTodo(task: NewTask): Promise<Task>;
  updateTask(id: number, patch: TaskPatch): Promise<Task | null>;
  completeTask(id: number): Promise<boolean>;
  reopenTask(id: number): Promise<boolean>;
  /** Hidden for good; kept so a synced reminder isn't added again. */
  deleteTask(id: number): Promise<boolean>;
  taskByExternal(source: string, externalId: string): Promise<TaskState | null>;
  addReminder(text: string, dueUtc: string): Promise<number>;
  pendingReminders(): Promise<Reminder[]>;
  dueReminders(nowUtc: string): Promise<Reminder[]>;
  markReminderSent(id: number): Promise<void>;
  cancelReminder(id: number): Promise<boolean>;
  notify(text: string, url?: string | null): Promise<number>;
  notifications(after: number, limit?: number): Promise<Notification[]>;
  /** Records key; false if it was already there. */
  claimOnce(key: string): Promise<boolean>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
}

const TASK_COLS = "id, area, text, title, due_date, target_date, day_set, importance, source, external_id";

export class D1Store implements Store {
  constructor(private db: D1Database) {}

  async openTasks() {
    return (await this.db.prepare(`SELECT ${TASK_COLS} FROM tasks WHERE done_at IS NULL AND deleted_at IS NULL ORDER BY due_date IS NULL, due_date, id`).all<Task>()).results;
  }

  async addTodo(t: NewTask) {
    return (await this.db
      .prepare(`INSERT INTO tasks (area, text, title, due_date, target_date, day_set, importance, source, external_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${TASK_COLS}`)
      .bind(t.area, t.text, t.title ?? null, t.due_date ?? null, t.target_date ?? null, t.day_set ?? 0, t.importance ?? null, t.source ?? "alfred", t.external_id ?? null)
      .first<Task>())!;
  }

  async updateTask(id: number, patch: TaskPatch) {
    const cols = TASK_FIELDS.filter((f) => patch[f] !== undefined);
    if (cols.length === 0) return this.db.prepare(`SELECT ${TASK_COLS} FROM tasks WHERE id = ?`).bind(id).first<Task>();
    return this.db
      .prepare(`UPDATE tasks SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE id = ? AND deleted_at IS NULL RETURNING ${TASK_COLS}`)
      .bind(...cols.map((c) => patch[c] ?? null), id)
      .first<Task>();
  }

  async completeTask(id: number) {
    return (await this.db.prepare("UPDATE tasks SET done_at = datetime('now') WHERE id = ? AND done_at IS NULL AND deleted_at IS NULL").bind(id).run()).meta.changes > 0;
  }

  async reopenTask(id: number) {
    return (await this.db.prepare("UPDATE tasks SET done_at = NULL WHERE id = ? AND done_at IS NOT NULL AND deleted_at IS NULL").bind(id).run()).meta.changes > 0;
  }

  async deleteTask(id: number) {
    return (await this.db.prepare("UPDATE tasks SET deleted_at = datetime('now') WHERE id = ? AND deleted_at IS NULL").bind(id).run()).meta.changes > 0;
  }

  async taskByExternal(source: string, externalId: string) {
    const row = await this.db
      .prepare(`SELECT ${TASK_COLS}, done_at IS NOT NULL AS done, deleted_at IS NOT NULL AS deleted FROM tasks WHERE source = ? AND external_id = ?`)
      .bind(source, externalId)
      .first<Task & { done: number; deleted: number }>();
    return row ? { ...row, done: Boolean(row.done), deleted: Boolean(row.deleted) } : null;
  }

  async addReminder(text: string, dueUtc: string) {
    return (await this.db.prepare("INSERT INTO reminders (text, due_utc) VALUES (?, ?) RETURNING id").bind(text, dueUtc).first<{ id: number }>())!.id;
  }

  async pendingReminders() {
    return (await this.db.prepare("SELECT id, text, due_utc FROM reminders WHERE sent_at IS NULL ORDER BY due_utc").all<Reminder>()).results;
  }

  async dueReminders(nowUtc: string) {
    return (await this.db.prepare("SELECT id, text, due_utc FROM reminders WHERE sent_at IS NULL AND due_utc <= ? ORDER BY due_utc").bind(nowUtc).all<Reminder>()).results;
  }

  async markReminderSent(id: number) {
    await this.db.prepare("UPDATE reminders SET sent_at = datetime('now') WHERE id = ?").bind(id).run();
  }

  async cancelReminder(id: number) {
    return (await this.db.prepare("DELETE FROM reminders WHERE id = ? AND sent_at IS NULL").bind(id).run()).meta.changes > 0;
  }

  async notify(text: string, url: string | null = null) {
    return (await this.db.prepare("INSERT INTO notifications (text, url) VALUES (?, ?) RETURNING id").bind(text, url).first<{ id: number }>())!.id;
  }

  async notifications(after: number, limit = 50) {
    return (await this.db.prepare("SELECT id, text, url, at FROM notifications WHERE id > ? ORDER BY id DESC LIMIT ?").bind(after, limit).all<Notification>()).results.reverse();
  }

  async claimOnce(key: string) {
    return (await this.db.prepare("INSERT OR IGNORE INTO sent_log (key) VALUES (?)").bind(key).run()).meta.changes > 0;
  }

  async getMeta(key: string) {
    return (await this.db.prepare("SELECT value FROM meta WHERE key = ?").bind(key).first<{ value: string }>())?.value ?? null;
  }

  async setMeta(key: string, value: string) {
    await this.db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)").bind(key, value).run();
  }
}
