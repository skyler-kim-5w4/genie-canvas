import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { createCalendarCapability, calendarManifest } from "../src/index.js";

describe("calendar capability", () => {
  it("creates and queries events within a range", async () => {
    const cap = createCalendarCapability();
    const start = new Date(Date.now() + 86400_000).toISOString();
    const e = (await cap.execute("calendar.create", { title: "Standup", start })) as { id: string };
    expect(e.id).toBeDefined();

    const all = (await cap.execute("calendar.query", {})) as { events: unknown[] };
    expect(all.events.length).toBe(1);

    const future = new Date(Date.now() + 10 * 86400_000).toISOString();
    const empty = (await cap.execute("calendar.query", { start: future })) as { events: unknown[] };
    expect(empty.events.length).toBe(0);
  });

  it("rejects an invalid start date", async () => {
    const cap = createCalendarCapability();
    await expect(cap.execute("calendar.create", { title: "x", start: "not-a-date" })).rejects.toThrow();
  });

  it("agenda template builds a valid UISpec", () => {
    const tpl = calendarManifest.templates!.find((t) => t.id === "calendar.agenda")!;
    expect(UISpecSchema.safeParse(tpl.build({ events: [] })).success).toBe(true);
  });

  it("month template renders a CalendarView with events", () => {
    const tpl = calendarManifest.templates!.find((t) => t.id === "calendar.month")!;
    const spec = tpl.build({ events: [{ id: "e1", title: "Standup", start: Date.now() }] });
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    expect(JSON.stringify(spec)).toContain("CalendarView");
    expect(JSON.stringify(spec)).toContain("Standup");
  });

  it("get + detail template open a single event", async () => {
    const cap = createCalendarCapability();
    const start = new Date(Date.now() + 86400_000).toISOString();
    const e = (await cap.execute("calendar.create", { title: "1:1 미팅", start })) as { id: string };
    const got = await cap.execute("calendar.get", { id: e.id });
    const detail = calendarManifest.templates!.find((t) => t.id === "calendar.detail")!;
    const spec = detail.build(got);
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    expect(JSON.stringify(spec)).toContain("1:1 미팅");
  });
});
