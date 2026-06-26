import { z } from "zod";
import type { UISpec } from "./uispec.js";

/**
 * Side-effect classification for every tool. Drives the permission/confirmation
 * policy (see permission.ts).
 */
export const SideEffectSchema = z.enum([
  "read",
  "write",
  "destructive",
  "sensitive",
]);
export type SideEffect = z.infer<typeof SideEffectSchema>;

/**
 * A capability exposes typed tools. `input`/`output` are zod schemas so the
 * type IS the contract at the package boundary. These manifests are defined in
 * code (they carry runtime zod schemas), not produced by an LLM.
 */
export interface ToolDef {
  name: string; // e.g. "notes.create"
  description: string;
  input: z.ZodTypeAny;
  output: z.ZodTypeAny;
  sideEffect: SideEffect;
}

export interface ResourceDef {
  name: string; // e.g. "notes.all"
  description: string;
  schema: z.ZodTypeAny; // shape of the query result
}

export interface UITemplate {
  id: string; // e.g. "notes.list"
  intentHints: string[]; // which intents this template fits
  build: (data: unknown) => UISpec; // data -> UISpec
}

export interface CapabilityManifest {
  name: string; // "notes"
  displayName: string;
  tools: ToolDef[];
  resources: ResourceDef[];
  templates?: UITemplate[];
}

/**
 * The executable side of a capability. The manifest is the typed contract; this
 * interface is how the agent actually invokes tools and reads resources. In
 * Phase 1 capabilities implement this directly (hardcoded); from Phase 2 the MCP
 * host adapts connected servers to this same interface.
 */
export interface RuntimeCapability {
  manifest: CapabilityManifest;
  execute(tool: string, args: unknown): Promise<unknown>;
  readResource(name: string): Promise<unknown>;
}

/**
 * Lightweight runtime guard that a manifest is internally well-formed.
 * (Cannot validate zod schemas' contents, but catches structural mistakes.)
 */
export function assertManifest(m: CapabilityManifest): CapabilityManifest {
  if (!m.name) throw new Error("CapabilityManifest.name is required");
  const toolNames = new Set<string>();
  for (const t of m.tools) {
    if (toolNames.has(t.name))
      throw new Error(`duplicate tool name: ${t.name}`);
    toolNames.add(t.name);
  }
  return m;
}
