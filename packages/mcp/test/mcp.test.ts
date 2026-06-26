import { describe, it, expect } from "vitest";
import { z } from "zod";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  assertManifest,
  type RuntimeCapability,
  type UISpec,
} from "@anr/protocol";
import { createCapabilityServer, buildHostCapability } from "../src/index.js";

/** A tiny in-memory capability to exercise the MCP round-trip. */
function makeEchoCapability(): RuntimeCapability {
  const items: string[] = [];
  return {
    manifest: assertManifest({
      name: "echo",
      displayName: "Echo",
      tools: [
        {
          name: "echo.add",
          description: "Add an item",
          input: z.object({ text: z.string() }),
          output: z.object({ ok: z.boolean() }),
          sideEffect: "write",
        },
        {
          name: "echo.clear",
          description: "Clear all items",
          input: z.object({}),
          output: z.object({ ok: z.boolean() }),
          sideEffect: "destructive",
        },
      ],
      resources: [
        { name: "echo.all", description: "All items", schema: z.object({ items: z.array(z.string()) }) },
      ],
    }),
    async execute(tool, args) {
      if (tool === "echo.add") {
        items.push((args as { text: string }).text);
        return { ok: true };
      }
      if (tool === "echo.clear") {
        items.length = 0;
        return { ok: true };
      }
      throw new Error("unknown tool");
    },
    async readResource(name) {
      if (name === "echo.all") return { items: [...items] };
      throw new Error("unknown resource");
    },
  };
}

async function connectInMemory(cap: RuntimeCapability) {
  const server = createCapabilityServer(cap);
  const [clientT, serverT] = InMemoryTransport.createLinkedPair();
  await server.connect(serverT);
  const client = new Client({ name: "test", version: "0" }, { capabilities: {} });
  await client.connect(clientT);
  return client;
}

describe("MCP server <-> host round-trip", () => {
  it("discovers tools with side-effect classification preserved", async () => {
    const client = await connectInMemory(makeEchoCapability());
    const cap = await buildHostCapability("echo", client);

    const names = cap.tools.map((t) => t.name);
    expect(names).toEqual(["echo.add", "echo.clear"]);

    const clear = cap.tools.find((t) => t.name === "echo.clear");
    expect(clear?.sideEffect).toBe("destructive"); // carried via _meta
    const add = cap.tools.find((t) => t.name === "echo.add");
    expect(add?.sideEffect).toBe("write");

    // input JSON schema survived the wire
    expect(JSON.stringify(add?.parameters)).toContain("text");
  });

  it("executes tools and reads resources over the transport", async () => {
    const client = await connectInMemory(makeEchoCapability());
    const cap = await buildHostCapability("echo", client);

    await cap.execute("echo.add", { text: "hello" });
    await cap.execute("echo.add", { text: "world" });
    const data = (await cap.readResource("echo.all")) as { items: string[] };
    expect(data.items).toEqual(["hello", "world"]);

    await cap.execute("echo.clear", {});
    const after = (await cap.readResource("echo.all")) as { items: string[] };
    expect(after.items).toEqual([]);
  });

  it("attaches host-side templates and they build valid UISpecs", async () => {
    const client = await connectInMemory(makeEchoCapability());
    const cap = await buildHostCapability("echo", client, [
      {
        id: "echo.list",
        intentHints: ["echo"],
        build: (data): UISpec => {
          const items = (data as { items: string[] }).items;
          return {
            type: "Screen",
            children: items.map((t) => ({ type: "Text", props: { text: t } })),
          };
        },
      },
    ]);
    await cap.execute("echo.add", { text: "x" });
    const tpl = cap.templates![0]!;
    const spec = tpl.build(await cap.readResource("echo.all"));
    expect(spec.type).toBe("Screen");
  });
});
