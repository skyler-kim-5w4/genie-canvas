import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import type { RuntimeCapability, ToolDef } from "@anr/protocol";

export function resourceUri(capName: string, resourceName: string): string {
  return `anr://${capName}/${resourceName}`;
}

function rawShape(input: ToolDef["input"]): Record<string, z.ZodTypeAny> {
  // registerTool wants a ZodRawShape; our tool inputs are ZodObjects.
  const maybe = input as unknown as { shape?: Record<string, z.ZodTypeAny> };
  return maybe.shape ?? {};
}

/**
 * Build an MCP server that exposes a capability's tools and resources.
 * Tool results and resource contents are JSON text. The capability's
 * SideEffect is carried precisely in `_meta.sideEffect` (and mirrored to the
 * standard read-only / destructive annotation hints).
 */
export function createCapabilityServer(cap: RuntimeCapability): McpServer {
  const m = cap.manifest;
  const server = new McpServer({ name: m.name, version: "0.0.0" });

  for (const tool of m.tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: rawShape(tool.input),
        annotations: {
          readOnlyHint: tool.sideEffect === "read",
          destructiveHint: tool.sideEffect === "destructive",
        },
        _meta: { sideEffect: tool.sideEffect },
      },
      async (args: unknown) => {
        const result = await cap.execute(tool.name, args);
        return {
          content: [{ type: "text" as const, text: JSON.stringify(result) }],
        };
      },
    );
  }

  for (const resource of m.resources) {
    server.registerResource(
      resource.name,
      resourceUri(m.name, resource.name),
      { description: resource.description, mimeType: "application/json" },
      async (uri: URL) => {
        const data = await cap.readResource(resource.name);
        return {
          contents: [{ uri: uri.href, text: JSON.stringify(data) }],
        };
      },
    );
  }

  return server;
}

/** Run a capability as a stdio MCP server (the process entry for a capability). */
export async function runStdioCapability(cap: RuntimeCapability): Promise<void> {
  const server = createCapabilityServer(cap);
  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr is safe for logs; stdout is the MCP channel.
  console.error(`[mcp:${cap.manifest.name}] serving over stdio`);
}
