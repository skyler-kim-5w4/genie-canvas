import { describe, it, expect } from "vitest";
import {
  UISpecSchema,
  ComponentTypeSchema,
  UIActionSchema,
  TurnResultSchema,
  RefineResultSchema,
  EventLogEntrySchema,
  requiresConfirmation,
  REQUIRES_CONFIRMATION,
  assertManifest,
  type CapabilityManifest,
  type UISpec,
} from "../src/index.js";
import { z } from "zod";

describe("UISpec", () => {
  it("accepts a valid nested spec from the vocabulary", () => {
    const spec: UISpec = {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "Notes" } },
        {
          type: "List",
          children: [
            {
              type: "ListItem",
              props: { title: "first" },
              actions: { onPress: { kind: "tool", tool: "notes.open" } },
            },
          ],
        },
        {
          type: "Button",
          props: { label: "Refresh" },
          actions: { onPress: { kind: "refine", command: "sort by title" } },
        },
      ],
    };
    expect(UISpecSchema.parse(spec)).toEqual(spec);
  });

  it("rejects a type outside the vocabulary", () => {
    const bad = { type: "Carousel", children: [] };
    expect(UISpecSchema.safeParse(bad).success).toBe(false);
  });

  it("rejects an invalid action kind", () => {
    expect(
      UIActionSchema.safeParse({ kind: "explode", tool: "x" }).success,
    ).toBe(false);
  });

  it("enumerates exactly the documented vocabulary size", () => {
    // 6 layout + 6 display + 4 container + 3 collection + 4 domain + 7 input
    expect(ComponentTypeSchema.options.length).toBe(30);
  });
});

describe("permission policy", () => {
  it("requires confirmation for destructive and sensitive", () => {
    expect(requiresConfirmation("destructive")).toBe(true);
    expect(requiresConfirmation("sensitive")).toBe(true);
    expect(requiresConfirmation("read")).toBe(false);
    expect(requiresConfirmation("write")).toBe(false);
    expect([...REQUIRES_CONFIRMATION].sort()).toEqual([
      "destructive",
      "sensitive",
    ]);
  });
});

describe("TurnResult / RefineResult / EventLog", () => {
  it("validates a TurnResult with a UISpec", () => {
    const r = TurnResultSchema.parse({
      speech: "done",
      ui: { type: "Screen", children: [] },
      actionsTaken: [{ tool: "notes.create", args: { title: "x" } }],
    });
    expect(r.actionsTaken.length).toBe(1);
  });

  it("validates RefineResult and rejects bad next spec", () => {
    expect(
      RefineResultSchema.safeParse({
        next: { type: "Nope" },
      }).success,
    ).toBe(false);
  });

  it("validates an EventLogEntry", () => {
    const e = EventLogEntrySchema.parse({
      id: "1",
      ts: Date.now(),
      capability: "notes",
      tool: "notes.create",
      args: {},
      result: {},
      sessionId: "s1",
    });
    expect(e.capability).toBe("notes");
  });
});

describe("assertManifest", () => {
  it("rejects duplicate tool names", () => {
    const m: CapabilityManifest = {
      name: "notes",
      displayName: "Notes",
      resources: [],
      tools: [
        {
          name: "notes.create",
          description: "",
          input: z.object({}),
          output: z.object({}),
          sideEffect: "write",
        },
        {
          name: "notes.create",
          description: "",
          input: z.object({}),
          output: z.object({}),
          sideEffect: "write",
        },
      ],
    };
    expect(() => assertManifest(m)).toThrow(/duplicate/);
  });
});
