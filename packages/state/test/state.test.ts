import { describe, it, expect } from "vitest";
import { StateStore, createMemoryCapability } from "../src/index.js";

function freshStore() {
  return new StateStore(":memory:");
}

describe("StateStore", () => {
  it("remembers, recalls, lists, and forgets facts (upsert)", () => {
    const s = freshStore();
    s.remember("name", "Skyler");
    s.remember("name", "Sky"); // upsert
    expect(s.recall("name")).toBe("Sky");
    s.remember("lang", "ko");
    expect(s.recallAll().map((f) => f.key).sort()).toEqual(["lang", "name"]);
    expect(s.forget("name")).toBe(true);
    expect(s.recall("name")).toBeUndefined();
    expect(s.forget("nope")).toBe(false);
  });

  it("appends and reads back the event log", () => {
    const s = freshStore();
    s.appendEvent({ id: "1", ts: 1, capability: "notes", tool: "notes.create", args: { t: "x" }, result: { id: "n1" }, sessionId: "s" });
    s.appendEvent({ id: "2", ts: 2, capability: "tasks", tool: "tasks.add", args: {}, result: null, sessionId: "s" });
    const recent = s.recentEvents(10);
    expect(recent.length).toBe(2);
    expect(recent[0]?.tool).toBe("tasks.add"); // newest first
    expect((recent[1]?.args as { t: string }).t).toBe("x");
  });
});

describe("memory capability", () => {
  it("remember/recall/list/forget round-trip through the store", async () => {
    const cap = createMemoryCapability(freshStore());
    await cap.execute("memory.remember", { key: "city", value: "Seoul" });
    const r = (await cap.execute("memory.recall", { key: "city" })) as { value: string | null };
    expect(r.value).toBe("Seoul");
    const list = (await cap.readResource("memory.all")) as { facts: unknown[] };
    expect(list.facts.length).toBe(1);
    const f = (await cap.execute("memory.forget", { key: "city" })) as { forgotten: boolean };
    expect(f.forgotten).toBe(true);
  });
});
