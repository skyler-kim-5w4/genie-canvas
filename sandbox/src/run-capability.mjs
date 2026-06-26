// Sandbox entry: serves ONE generated capability module as an MCP stdio server.
// Launched by ProcessSandbox under `node --permission` (no child_process, scoped
// fs, no implicit privileges). Plain JS so the sandboxed runtime needs no loader.
//
//   node --permission --allow-fs-read=<repo> run-capability.mjs <module.mjs> <capName>
import { pathToFileURL } from "node:url";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const modulePath = process.argv[2];
const capName = process.argv[3] ?? "generated";
if (!modulePath) {
  console.error("[sandbox] missing module path");
  process.exit(2);
}

const mod = await import(pathToFileURL(modulePath).href);
const tools = Array.isArray(mod.tools) ? mod.tools : [];
const resources = Array.isArray(mod.resources) ? mod.resources : [];

function uriFor(name) {
  return `anr://${capName}/${name}`;
}

const server = new Server(
  { name: capName, version: "0.0.0" },
  { capabilities: { tools: {}, resources: {} } },
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    inputSchema:
      t.input && typeof t.input === "object"
        ? t.input
        : { type: "object", properties: {} },
    annotations: {
      readOnlyHint: t.sideEffect === "read",
      destructiveHint: t.sideEffect === "destructive",
    },
    _meta: { sideEffect: t.sideEffect ?? "write" },
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    const result = await mod.execute(name, args ?? {});
    return { content: [{ type: "text", text: JSON.stringify(result ?? null) }] };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text", text: String(err?.message ?? err) }],
    };
  }
});

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: resources.map((r) => ({
    uri: uriFor(r.name),
    name: r.name,
    description: r.description ?? "",
    mimeType: "application/json",
  })),
}));

server.setRequestHandler(ReadResourceRequestSchema, async (req) => {
  const res = resources.find((r) => uriFor(r.name) === req.params.uri);
  const data = res && mod.readResource ? await mod.readResource(res.name) : null;
  return {
    contents: [
      { uri: req.params.uri, mimeType: "application/json", text: JSON.stringify(data) },
    ],
  };
});

await server.connect(new StdioServerTransport());
console.error(`[sandbox:${capName}] serving generated capability`);
