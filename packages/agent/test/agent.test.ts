import { describe, it, expect } from "vitest";
import { z } from "zod";
import { UISpecSchema, assertManifest, type RuntimeCapability, type UISpec } from "@anr/protocol";
import type { GenerateOptions, LLMProvider, LLMResult } from "@anr/llm";
import { createNotesCapability } from "@anr/cap-notes";
import {
  Agent,
  CapabilityRegistry,
  validateGeneratedCode,
  dataToUISpec,
  type HostCapability,
  type Sandbox,
  type GeneratedCapabilityRequest,
} from "../src/index.js";

/** Scripted provider: returns the queued results in order. */
class FakeProvider implements LLMProvider {
  readonly name = "fake";
  private i = 0;
  calls = 0;
  constructor(private readonly queue: LLMResult[]) {}
  last?: GenerateOptions;
  async generate(opts: GenerateOptions): Promise<LLMResult> {
    this.last = opts;
    this.calls += 1;
    const r = this.queue[Math.min(this.i, this.queue.length - 1)];
    this.i += 1;
    return r ?? { text: "", toolCalls: [] };
  }
}

function registryWithNotes() {
  return new CapabilityRegistry().register(createNotesCapability());
}

describe("Agent.runTurn", () => {
  it("calls a tool, then projects the notes list UI", async () => {
    const provider = new FakeProvider([
      {
        text: "",
        toolCalls: [
          { id: "c1", name: "notes.create", arguments: { title: "Milk", body: "2%" } },
        ],
      },
      { text: "Done — created your note.", toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes());

    const result = await agent.runTurn({
      input: { kind: "text", text: "make a note about milk" },
      sessionId: "s1",
    });

    expect(result.actionsTaken).toEqual([
      { tool: "notes.create", args: { title: "Milk", body: "2%" } },
    ]);
    expect(result.speech).toBe("Done — created your note.");
    expect(UISpecSchema.safeParse(result.ui).success).toBe(true);
    expect(JSON.stringify(result.ui)).toContain("Milk");
  });

  it("exposes tool schemas to the model", async () => {
    const provider = new FakeProvider([{ text: "hi", toolCalls: [] }]);
    const agent = new Agent(provider, registryWithNotes());
    await agent.runTurn({
      input: { kind: "text", text: "hello" },
      sessionId: "s1",
    });
    const names = (provider.last?.tools ?? []).map((t) => t.name);
    expect(names).toContain("notes.create");
    expect(names).toContain("notes.search");
  });

  it("renders a capability template from intent even with no tool call", async () => {
    const provider = new FakeProvider([{ text: "here are your notes", toolCalls: [] }]);
    const cap = createNotesCapability();
    await cap.execute("notes.create", { title: "Seeded" });
    const agent = new Agent(provider, new CapabilityRegistry().register(cap));

    const result = await agent.runTurn({
      input: { kind: "text", text: "show my notes" },
      sessionId: "s1",
    });
    expect(JSON.stringify(result.ui)).toContain("Seeded");
  });
});

describe("Agent.refine", () => {
  const current: UISpec = {
    type: "Screen",
    children: [{ type: "Heading", props: { text: "Notes" } }],
  };

  it("returns the model's next spec when valid", async () => {
    const next: UISpec = {
      type: "Screen",
      children: [{ type: "Heading", props: { text: "Notes (sorted)" } }],
    };
    const provider = new FakeProvider([
      { text: JSON.stringify(next), toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes());
    const r = await agent.refine({ current, command: "sort by title" });
    expect(r.next).toEqual(next);
  });

  it("falls back to the current spec when output is unusable", async () => {
    const provider = new FakeProvider([
      { text: "sorry I cannot do that", toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes());
    const r = await agent.refine({ current, command: "explode" });
    expect(r.next).toEqual(current);
    expect(r.note).toMatch(/unchanged/i);
  });

  it("disables thinking for guided refine calls", async () => {
    const provider = new FakeProvider([
      { text: JSON.stringify(current), toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes());
    await agent.refine({ current, command: "noop" });
    expect(provider.last?.thinking).toBe(false);
    expect(provider.last?.guidedJson).toBeDefined();
  });
});

describe("Agent.generateUI (generative UI + cache)", () => {
  const spec: UISpec = {
    type: "Screen",
    children: [{ type: "Heading", props: { text: "Dashboard" } }],
  };

  it("generates a valid spec, then serves repeats from cache and promotes", async () => {
    const provider = new FakeProvider([
      { text: JSON.stringify(spec), toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes());

    const a = await agent.generateUI("a pomodoro timer dashboard", {});
    expect(a).toEqual(spec);
    expect(provider.calls).toBe(1);

    // repeat: cache hit, no new model call
    const b = await agent.generateUI("a pomodoro timer dashboard", {});
    expect(b).toEqual(spec);
    expect(provider.calls).toBe(1);

    // third reuse crosses the promotion threshold (3)
    await agent.generateUI("a pomodoro timer dashboard", {});
    expect(agent.cache.promotedSignatures()).toHaveLength(1);
  });

  it("returns undefined (so caller can fall back) on unusable output", async () => {
    const provider = new FakeProvider([{ text: "not json at all", toolCalls: [] }]);
    const agent = new Agent(provider, registryWithNotes());
    const r = await agent.generateUI("some novel screen", {});
    expect(r).toBeUndefined();
  });
});

describe("permission gate", () => {
  it("holds a destructive tool for confirmation instead of running it", async () => {
    const provider = new FakeProvider([
      { text: "", toolCalls: [{ id: "c1", name: "notes.delete", arguments: { id: "abc" } }] },
    ]);
    const agent = new Agent(provider, registryWithNotes());
    const result = await agent.runTurn({
      input: { kind: "text", text: "delete that note" },
      sessionId: "s1",
    });
    expect(result.confirm).toBeDefined();
    expect(result.confirm?.tool).toBe("notes.delete");
    expect(result.confirm?.sideEffect).toBe("destructive");
    expect(result.actionsTaken).toEqual([]); // not executed
  });

  it("executes the held action only after confirmAndRun", async () => {
    const cap = createNotesCapability();
    const created = (await cap.execute("notes.create", { title: "X" })) as { id: string };
    const provider = new FakeProvider([{ text: "ok", toolCalls: [] }]);
    const agent = new Agent(provider, new CapabilityRegistry().register(cap));
    const r = await agent.confirmAndRun({
      tool: "notes.delete",
      args: { id: created.id },
      sideEffect: "destructive",
      label: "delete X",
    });
    expect(r.actionsTaken).toEqual([{ tool: "notes.delete", args: { id: created.id } }]);
    const all = (await cap.readResource("notes.all")) as { notes: unknown[] };
    expect(all.notes.length).toBe(0);
  });

  it("runAction opens an item directly (no LLM) and renders its view", async () => {
    const cap = createNotesCapability();
    const created = (await cap.execute("notes.create", { title: "Clickable", body: "body text" })) as { id: string };
    const provider = new FakeProvider([]); // must NOT be called
    const agent = new Agent(provider, new CapabilityRegistry().register(cap));
    const r = await agent.runAction({ tool: "notes.get", args: { id: created.id }, view: "notes.detail" });
    expect(provider.calls).toBe(0);
    expect(UISpecSchema.safeParse(r.ui).success).toBe(true);
    expect(JSON.stringify(r.ui)).toContain("Clickable");
    expect(r.actionsTaken).toEqual([{ tool: "notes.get", args: { id: created.id } }]);
  });

  it("runAction gates a destructive tool behind confirmation", async () => {
    const agent = new Agent(new FakeProvider([]), registryWithNotes());
    const r = await agent.runAction({ tool: "notes.delete", args: { id: "x" } });
    expect(r.confirm?.tool).toBe("notes.delete");
    expect(r.actionsTaken).toEqual([]);
  });

  it("does not offer the create-capability tool without a sandbox", async () => {
    const provider = new FakeProvider([{ text: "hi", toolCalls: [] }]);
    const agent = new Agent(provider, registryWithNotes());
    await agent.runTurn({ input: { kind: "text", text: "hi" }, sessionId: "s" });
    const names = (provider.last?.tools ?? []).map((t) => t.name);
    expect(names).not.toContain("system.createCapability");
  });
});

describe("generative capability (sandbox)", () => {
  const goodCode =
    "export const tools = [{ name: 'dice.roll', description: 'roll', input: { type: 'object', properties: {} }, sideEffect: 'read' }];\n" +
    "export async function execute(tool, args) { return { n: 4 }; }";

  class FakeSandbox implements Sandbox {
    ran: GeneratedCapabilityRequest[] = [];
    async run(req: GeneratedCapabilityRequest): Promise<HostCapability> {
      this.ran.push(req);
      return {
        name: req.name,
        tools: [{ name: "dice.roll", description: "roll", parameters: { type: "object" }, sideEffect: "read" }],
        resources: [],
        async execute() {
          return { n: 4 };
        },
        async readResource() {
          throw new Error("no resources");
        },
      };
    }
  }

  it("validateGeneratedCode rejects network/io and accepts pure code", () => {
    expect(() => validateGeneratedCode(goodCode)).not.toThrow();
    expect(() => validateGeneratedCode("export const tools=[]; export async function execute(){ await fetch('http://x') }")).toThrow(/fetch|network/i);
    expect(() => validateGeneratedCode("import fs from 'node:fs'; export const tools=[]; export function execute(){}")).toThrow();
    expect(() => validateGeneratedCode("export const nope = 1")).toThrow(/export/);
  });

  it("dataToUISpec turns arbitrary tool data into a valid UISpec", () => {
    const spec = dataToUISpec([
      { tool: "weather.now", result: { city: "Seoul", tempC: 21, conditions: "Clear" } },
      { tool: "stocks.quote", result: { items: [{ symbol: "AAPL", price: 230 }, { symbol: "MSFT", price: 440 }] } },
    ]);
    expect(UISpecSchema.safeParse(spec).success).toBe(true);
    const s = JSON.stringify(spec);
    expect(s).toContain("Seoul");
    expect(s).toContain("AAPL");
  });

  it("falls back to a deterministic data view when no template and generation fails", async () => {
    // a capability with NO template (like a generated one), whose tool returns data
    const sensorCap: RuntimeCapability = {
      manifest: assertManifest({
        name: "sensor",
        displayName: "Sensor",
        tools: [{ name: "sensor.read", description: "read", input: z.object({}), output: z.object({}), sideEffect: "read" }],
        resources: [],
      }),
      async execute() {
        return { temperature: 22, humidity: 55 };
      },
      async readResource() {
        throw new Error("none");
      },
    };
    const provider = new FakeProvider([
      { text: "", toolCalls: [{ id: "c1", name: "sensor.read", arguments: {} }] },
      { text: "not valid json", toolCalls: [] }, // generation fails
    ]);
    const agent = new Agent(provider, new CapabilityRegistry().register(sensorCap));
    const r = await agent.runTurn({
      input: { kind: "text", text: "show sensor data" },
      sessionId: "s",
    });
    expect(UISpecSchema.safeParse(r.ui).success).toBe(true);
    expect(JSON.stringify(r.ui)).toContain("temperature");
  });

  it("generates, sandboxes, registers, and then uses the new capability", async () => {
    const sandbox = new FakeSandbox();
    const provider = new FakeProvider([
      // step 0: model decides to create a capability
      { text: "", toolCalls: [{ id: "c1", name: "system.createCapability", arguments: { name: "dice", purpose: "roll dice" } }] },
      // codegen call returns the module source
      { text: goodCode, toolCalls: [] },
      // step 1: model uses the new tool
      { text: "", toolCalls: [{ id: "c2", name: "dice.roll", arguments: {} }] },
      // step 2: final answer
      { text: "🎲 You rolled a 4!", toolCalls: [] },
    ]);
    const agent = new Agent(provider, registryWithNotes(), { sandbox });

    const result = await agent.runTurn({
      input: { kind: "text", text: "roll a dice for me" },
      sessionId: "s1",
    });

    expect(sandbox.ran).toHaveLength(1);
    expect(sandbox.ran[0]?.name).toBe("dice");
    expect(result.actionsTaken.map((a) => a.tool)).toContain("dice.roll");
    expect(result.speech).toContain("4");
  });
});
