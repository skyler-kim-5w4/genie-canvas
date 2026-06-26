import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SideEffectSchema, type SideEffect, type UITemplate } from "@anr/protocol";
import type { HostCapability, HostTool, HostResource } from "@anr/agent";

export interface ConnectOptions {
  /** logical capability name (used for logging / template attachment) */
  name: string;
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** UI templates live host-side (code can't travel over MCP) */
  templates?: UITemplate[];
}

export interface ConnectedCapability {
  capability: HostCapability;
  client: Client;
  close(): Promise<void>;
}

/** Build the spawn command for a tsx-run capability server entry. */
export function tsxStdio(serverEntry: string): { command: string; args: string[] } {
  return { command: process.execPath, args: ["--import", "tsx", serverEntry] };
}

/** Spawn a capability MCP server over stdio and discover its tools/resources. */
export async function connectCapability(
  opts: ConnectOptions,
): Promise<ConnectedCapability> {
  const transport = new StdioClientTransport({
    command: opts.command,
    args: opts.args,
    env: { ...sanitizedEnv(), ...(opts.env ?? {}) },
  });
  const client = new Client(
    { name: `anr-host:${opts.name}`, version: "0.0.0" },
    { capabilities: {} },
  );
  await client.connect(transport);

  const capability = await buildHostCapability(opts.name, client, opts.templates);

  return {
    capability,
    client,
    async close() {
      await client.close();
    },
  };
}

/**
 * Discover an already-connected MCP client's tools/resources and adapt them to a
 * HostCapability. UI templates are attached host-side. Exposed for testing with
 * any transport (e.g. in-memory).
 */
export async function buildHostCapability(
  name: string,
  client: Pick<Client, "listTools" | "listResources" | "callTool" | "readResource">,
  templates?: UITemplate[],
): Promise<HostCapability> {
  const { tools } = await client.listTools();
  const hostTools: HostTool[] = tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    parameters: (t.inputSchema as Record<string, unknown>) ?? {
      type: "object",
      properties: {},
    },
    sideEffect: sideEffectOf(t),
  }));

  const { resources } = await client.listResources();
  const hostResources: HostResource[] = resources.map((r) => ({
    name: r.name,
    uri: r.uri,
  }));
  const uriByName = new Map(hostResources.map((r) => [r.name, r.uri]));

  return {
    name,
    tools: hostTools,
    resources: hostResources,
    templates,
    async execute(tool, args) {
      const res = await client.callTool({
        name: tool,
        arguments: (args as Record<string, unknown>) ?? {},
      });
      if (res.isError) throw new Error(`tool ${tool} failed: ${textOf(res)}`);
      return parseJson(textOf(res));
    },
    async readResource(resourceName) {
      const uri = uriByName.get(resourceName);
      if (!uri) throw new Error(`unknown resource: ${resourceName}`);
      const res = await client.readResource({ uri });
      const first = res.contents[0] as { text?: string } | undefined;
      return parseJson(typeof first?.text === "string" ? first.text : "");
    },
  };
}

function sideEffectOf(tool: {
  _meta?: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}): SideEffect {
  const metaSe = SideEffectSchema.safeParse(tool._meta?.sideEffect);
  if (metaSe.success) return metaSe.data;
  if (tool.annotations?.destructiveHint) return "destructive";
  if (tool.annotations?.readOnlyHint) return "read";
  return "write";
}

function textOf(res: unknown): string {
  const content = (res as { content?: Array<{ type?: string; text?: string }> })
    .content;
  if (!Array.isArray(content)) return "";
  const part = content.find((c) => c?.type === "text");
  return typeof part?.text === "string" ? part.text : "";
}

function parseJson(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function sanitizedEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === "string") out[k] = v;
  }
  return out;
}
