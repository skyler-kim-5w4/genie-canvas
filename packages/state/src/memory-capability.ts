import { z } from "zod";
import {
  assertManifest,
  type CapabilityManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";
import type { StateStore, MemoryFact } from "./store.js";

const RememberInput = z.object({
  key: z.string().describe("short stable key, e.g. 'name' or 'favorite_color'"),
  value: z.string().describe("the fact to remember"),
});
const RecallInput = z.object({ key: z.string() });
const ListInput = z.object({});
const FactList = z.object({
  facts: z.array(z.object({ key: z.string(), value: z.string(), updatedAt: z.number() })),
});

function factsOf(data: unknown): MemoryFact[] {
  if (data && typeof data === "object" && "facts" in data) {
    const f = (data as { facts: unknown }).facts;
    if (Array.isArray(f)) return f as MemoryFact[];
  }
  return [];
}

function memoryListSpec(data: unknown): UISpec {
  const facts = factsOf(data);
  if (facts.length === 0) {
    return {
      type: "Screen",
      children: [
        { type: "Heading", props: { text: "Memory" } },
        { type: "Text", props: { text: "I don't remember anything about you yet." } },
      ],
    };
  }
  return {
    type: "Screen",
    children: [
      { type: "Heading", props: { text: `Memory (${facts.length})` } },
      {
        type: "List",
        children: facts.map((f) => ({
          type: "ListItem" as const,
          id: f.key,
          props: { title: `${f.key}: ${f.value}` },
        })),
      },
    ],
  };
}

export const memoryManifest: CapabilityManifest = assertManifest({
  name: "memory",
  displayName: "Memory",
  tools: [
    { name: "memory.remember", description: "Remember a fact about the user across sessions.", input: RememberInput, output: z.object({ ok: z.boolean() }), sideEffect: "write" },
    { name: "memory.recall", description: "Recall a remembered fact by key.", input: RecallInput, output: z.object({ key: z.string(), value: z.string().nullable() }), sideEffect: "read" },
    { name: "memory.list", description: "List everything remembered about the user.", input: ListInput, output: FactList, sideEffect: "read" },
    { name: "memory.forget", description: "Forget a remembered fact by key.", input: RecallInput, output: z.object({ key: z.string(), forgotten: z.boolean() }), sideEffect: "write" },
  ],
  resources: [{ name: "memory.all", description: "All remembered facts.", schema: FactList }],
  templates: [{ id: "memory.list", intentHints: ["memory", "remember", "기억", "메모리"], build: memoryListSpec }],
});

export function createMemoryCapability(store: StateStore): RuntimeCapability {
  return {
    manifest: memoryManifest,
    async execute(tool, raw) {
      switch (tool) {
        case "memory.remember": {
          const a = RememberInput.parse(raw);
          store.remember(a.key, a.value);
          return { ok: true };
        }
        case "memory.recall": {
          const { key } = RecallInput.parse(raw);
          return { key, value: store.recall(key) ?? null };
        }
        case "memory.list":
          ListInput.parse(raw);
          return { facts: store.recallAll() };
        case "memory.forget": {
          const { key } = RecallInput.parse(raw);
          return { key, forgotten: store.forget(key) };
        }
        default:
          throw new Error(`unknown tool: ${tool}`);
      }
    },
    async readResource(name) {
      if (name === "memory.all") return { facts: store.recallAll() };
      throw new Error(`unknown resource: ${name}`);
    },
  };
}
