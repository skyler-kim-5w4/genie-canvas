import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { createTasksCapability, tasksManifest } from "../src/index.js";

describe("tasks capability", () => {
  it("adds, completes, queries open tasks, deletes", async () => {
    const cap = createTasksCapability([]);
    const t = (await cap.execute("tasks.add", { title: "write report" })) as { id: string; done: boolean };
    expect(t.done).toBe(false);
    await cap.execute("tasks.add", { title: "done one" });

    const done = (await cap.execute("tasks.complete", { id: t.id })) as { done: boolean };
    expect(done.done).toBe(true);

    const open = (await cap.execute("tasks.query", { onlyOpen: true })) as { tasks: unknown[] };
    expect(open.tasks.length).toBe(1);

    const del = (await cap.execute("tasks.delete", { id: t.id })) as { deleted: boolean };
    expect(del.deleted).toBe(true);
  });

  it("dueWithinDays filters by due date", async () => {
    const cap = createTasksCapability([]);
    const soon = new Date(Date.now() + 2 * 86400_000).toISOString();
    const far = new Date(Date.now() + 30 * 86400_000).toISOString();
    await cap.execute("tasks.add", { title: "soon", due: soon });
    await cap.execute("tasks.add", { title: "far", due: far });
    const within = (await cap.execute("tasks.query", { dueWithinDays: 7 })) as { tasks: unknown[] };
    expect(within.tasks.length).toBe(1);
  });

  it("tasks.list template builds a valid UISpec", () => {
    const tpl = tasksManifest.templates!.find((t) => t.id === "tasks.list")!;
    expect(UISpecSchema.safeParse(tpl.build({ tasks: [] })).success).toBe(true);
  });

  it("get + detail template open a single task with a complete action", async () => {
    const cap = createTasksCapability([]);
    const t = (await cap.execute("tasks.add", { title: "물 마시기" })) as { id: string };
    const got = await cap.execute("tasks.get", { id: t.id });
    const detail = tasksManifest.templates!.find((x) => x.id === "tasks.detail")!;
    const spec = detail.build(got);
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    const s = JSON.stringify(spec);
    expect(s).toContain("물 마시기");
    expect(s).toContain("tasks.complete");
  });
});
