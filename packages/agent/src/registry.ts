import type {
  CapabilityManifest,
  RuntimeCapability,
  SideEffect,
  UITemplate,
} from "@anr/protocol";
import { toGuidedJsonSchema, type ToolSchema } from "@anr/llm";

/** A tool as the host sees it: name + JSON-schema params + side-effect class. */
export interface HostTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  sideEffect: SideEffect;
}

export interface HostResource {
  name: string;
  uri?: string;
}

/**
 * Host-side view of a capability. Tools are already JSON-schema (whether the
 * capability is in-process or discovered over MCP), so the registry never needs
 * the authoring zod schemas. UI templates are attached host-side (they are code
 * and don't travel over MCP).
 */
export interface HostCapability {
  name: string;
  tools: HostTool[];
  resources: HostResource[];
  templates?: UITemplate[];
  execute(tool: string, args: unknown): Promise<unknown>;
  readResource(name: string): Promise<unknown>;
}

/** Adapt an in-process RuntimeCapability (zod manifest) to a HostCapability. */
export function runtimeToHost(cap: RuntimeCapability): HostCapability {
  const m: CapabilityManifest = cap.manifest;
  return {
    name: m.name,
    tools: m.tools.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: toGuidedJsonSchema(t.input),
      sideEffect: t.sideEffect,
    })),
    resources: m.resources.map((r) => ({ name: r.name })),
    templates: m.templates,
    execute: (tool, args) => cap.execute(tool, args),
    readResource: (name) => cap.readResource(name),
  };
}

export interface ResolvedTool {
  capability: HostCapability;
  tool: HostTool;
}

/**
 * Holds the connected capabilities and presents their tools to the LLM as
 * OpenAI-style function schemas. Capabilities may be in-process or MCP-backed.
 */
export class CapabilityRegistry {
  private readonly caps: HostCapability[] = [];
  private readonly toolIndex = new Map<string, ResolvedTool>();

  register(cap: HostCapability | RuntimeCapability): this {
    const host = isHostCapability(cap) ? cap : runtimeToHost(cap);
    this.caps.push(host);
    for (const tool of host.tools) {
      this.toolIndex.set(tool.name, { capability: host, tool });
    }
    return this;
  }

  capabilities(): readonly HostCapability[] {
    return this.caps;
  }

  toolSchemas(): ToolSchema[] {
    return [...this.toolIndex.values()].map(({ tool }) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));
  }

  resolve(toolName: string): ResolvedTool | undefined {
    return this.toolIndex.get(toolName);
  }

  async execute(toolName: string, args: unknown): Promise<unknown> {
    const resolved = this.toolIndex.get(toolName);
    if (!resolved) throw new Error(`unknown tool: ${toolName}`);
    return resolved.capability.execute(toolName, args);
  }

  capabilityForTool(toolName: string): HostCapability | undefined {
    return this.toolIndex.get(toolName)?.capability;
  }

  sideEffectOf(toolName: string): SideEffect | undefined {
    return this.toolIndex.get(toolName)?.tool.sideEffect;
  }
}

function isHostCapability(
  cap: HostCapability | RuntimeCapability,
): cap is HostCapability {
  return Array.isArray((cap as HostCapability).tools);
}
