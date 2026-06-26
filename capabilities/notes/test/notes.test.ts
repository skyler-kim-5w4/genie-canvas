import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { createNotesCapability, notesManifest } from "../src/index.js";

describe("notes capability", () => {
  it("creates, reads, searches, updates, deletes", async () => {
    const cap = createNotesCapability();
    const a = (await cap.execute("notes.create", {
      title: "Groceries",
      body: "buy milk",
    })) as { id: string; title: string };
    expect(a.title).toBe("Groceries");

    await cap.execute("notes.create", { title: "Ideas" });
    const all = (await cap.readResource("notes.all")) as { notes: unknown[] };
    expect(all.notes.length).toBe(2);

    const found = (await cap.execute("notes.search", { query: "milk" })) as {
      notes: unknown[];
    };
    expect(found.notes.length).toBe(1);

    const upd = (await cap.execute("notes.update", {
      id: a.id,
      title: "Groceries (updated)",
    })) as { title: string };
    expect(upd.title).toBe("Groceries (updated)");

    const del = (await cap.execute("notes.delete", { id: a.id })) as {
      deleted: boolean;
    };
    expect(del.deleted).toBe(true);
  });

  it("notes.list template emits a valid UISpec (empty and populated)", async () => {
    const tpl = notesManifest.templates?.find((t) => t.id === "notes.list");
    expect(tpl).toBeDefined();

    const empty = tpl!.build({ notes: [] });
    expect(UISpecSchema.safeParse(empty).success).toBe(true);

    const cap = createNotesCapability();
    await cap.execute("notes.create", { title: "A", body: "x" });
    const data = await cap.readResource("notes.all");
    const spec = tpl!.build(data);
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
  });

  it("gets a single note by id, and detail template renders it", async () => {
    const cap = createNotesCapability();
    const a = (await cap.execute("notes.create", { title: "Open me", body: "hello" })) as { id: string };
    const got = (await cap.execute("notes.get", { id: a.id })) as { title: string };
    expect(got.title).toBe("Open me");

    const detail = notesManifest.templates?.find((t) => t.id === "notes.detail");
    const spec = detail!.build(got); // a bare note object
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    expect(JSON.stringify(spec)).toContain("Open me");
    expect(JSON.stringify(spec)).toContain("hello");
  });

  it("saves a generated UISpec on a canvas and the canvas view renders it", async () => {
    const cap = createNotesCapability();
    const spec = { type: "Screen", children: [{ type: "Heading", props: { text: "대시보드" } }] };
    const c = (await cap.execute("notes.create", { title: "내 대시보드", spec })) as { id: string; spec: unknown };
    expect(c.spec).toBeTruthy();

    // list routes spec items to the canvas viewer
    const listTpl = notesManifest.templates!.find((t) => t.id === "notes.list")!;
    const all = await cap.readResource("notes.all");
    expect(JSON.stringify(listTpl.build(all))).toContain("notes.canvas");

    // canvas view renders the saved spec content
    const got = await cap.execute("notes.get", { id: c.id });
    const canvasTpl = notesManifest.templates!.find((t) => t.id === "notes.canvas")!;
    const view = canvasTpl.build(got);
    expect(UISpecSchema.safeParse(view).success).toBe(true);
    expect(JSON.stringify(view)).toContain("대시보드");
  });

  it("notes.get throws for a missing id", async () => {
    const cap = createNotesCapability();
    await expect(cap.execute("notes.get", { id: "nope" })).rejects.toThrow(/not found/);
  });

  it("rejects invalid tool args via zod", async () => {
    const cap = createNotesCapability();
    await expect(cap.execute("notes.create", { body: "no title" })).rejects.toThrow();
  });
});
