import { describe, expect, it } from "vitest";
import { handleApi } from "../src/api";
import { D1Store } from "../src/store";
import { bucketOf, importanceOf } from "../src/todos";
import { sqliteD1 } from "./sqlite-d1";

const TZ = "America/New_York";
const now = new Date("2026-12-02T15:00:00Z");

describe("to-dos", () => {
  it("sorts into columns by date", () => {
    expect(bucketOf({ due_date: "2026-12-01", target_date: null }, "2026-12-02")).toBe("today");
    expect(bucketOf({ due_date: "2026-12-05", target_date: null }, "2026-12-02")).toBe("week");
    expect(bucketOf({ due_date: "2026-12-20", target_date: null }, "2026-12-02")).toBe("month");
    expect(bucketOf({ due_date: null, target_date: null }, "2026-12-02")).toBe("eventually");
    expect(importanceOf({ due_date: "2026-12-03", target_date: null }, "2026-12-02")).toBe(4);
  });

  it("adds, moves, completes and syncs reminders", async () => {
    const store = new D1Store(sqliteD1());
    const add = (await handleApi(store, TZ, now, { action: "todo_add", text: "Email the CV to the recruiter" })).json as { todo: { id: number; bucket: string; area: string } };
    expect(add.todo).toMatchObject({ bucket: "today", area: "work" });
    await handleApi(store, TZ, now, { action: "todo_update", id: add.todo.id, bucket: "month" });
    const board = (await handleApi(store, TZ, now, { action: "todos" })).json as { todos: Record<string, unknown[]> };
    expect(board.todos.month.length).toBe(1);
    await handleApi(store, TZ, now, { action: "complete", id: add.todo.id });
    expect(((await handleApi(store, TZ, now, { action: "todos" })).json as { todos: Record<string, unknown[]> }).todos.month.length).toBe(0);

    const sync = (await handleApi(store, TZ, now, { action: "reminders_sync", items: [{ id: "r1", title: "Gym", due: "2026-12-04" }] })).json as { added: number };
    expect(sync.added).toBe(1);
  });

  it("keeps notifications in order for the Mac app", async () => {
    const store = new D1Store(sqliteD1());
    await store.notify("one");
    const second = await store.notify("two", "https://example.com");
    const r = (await handleApi(store, TZ, now, { action: "notifications", after: 0 })).json as { notifications: { id: number; text: string }[] };
    expect(r.notifications.map((n) => n.text)).toEqual(["one", "two"]);
    const after = (await handleApi(store, TZ, now, { action: "notifications", after: second })).json as { notifications: unknown[] };
    expect(after.notifications).toEqual([]);
  });
});
