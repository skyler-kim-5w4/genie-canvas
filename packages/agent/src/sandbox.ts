import type { ToolSchema } from "@anr/llm";
import type { HostCapability } from "./registry.js";

export interface GeneratedCapabilityRequest {
  name: string;
  purpose: string;
  /** the generated ES-module source code */
  code: string;
}

/** Runs generated capability code in isolation and exposes it as a HostCapability. */
export interface Sandbox {
  run(req: GeneratedCapabilityRequest): Promise<HostCapability>;
}

/** The meta-tool offered to the orchestrator LLM when a sandbox is available. */
export const CREATE_CAPABILITY_TOOL: ToolSchema = {
  name: "system.createCapability",
  description:
    "Create a BRAND-NEW capability when NO existing tool can fulfill the user's intent. " +
    "Provide a one-word lowercase name and a purpose describing the tools it should offer. " +
    "Use this only as a last resort, after confirming no existing tool fits.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "one-word lowercase capability name" },
      purpose: {
        type: "string",
        description: "what the capability should do and which tools it should expose",
      },
    },
    required: ["name", "purpose"],
    additionalProperties: false,
  },
};

/**
 * Static safety scan of generated capability code. The process sandbox is the
 * real enforcement (no child process, scoped fs), but the permission model does
 * not cover the network, so we reject any code that reaches for I/O, dynamic
 * evaluation, or Node built-ins here as defense-in-depth.
 */
const FORBIDDEN: { pattern: RegExp; why: string }[] = [
  { pattern: /\b(require|import)\s*\(?\s*['"`]?\s*(node:)?(fs|net|http|https|child_process|worker_threads|dns|os|vm|module|cluster|tls|dgram|repl|inspector|perf_hooks|v8|process)\b/i, why: "imports a Node built-in" },
  { pattern: /\bimport\s+[^;]*\bfrom\s+['"`](?!\.)/i, why: "imports an external module" },
  { pattern: /\bprocess\s*\./i, why: "accesses process" },
  { pattern: /\bglobalThis\b/i, why: "accesses globalThis" },
  { pattern: /\beval\s*\(/i, why: "uses eval" },
  { pattern: /\bnew\s+Function\s*\(/i, why: "uses new Function" },
  { pattern: /\bfetch\s*\(/i, why: "uses fetch (network)" },
  { pattern: /\bXMLHttpRequest\b/i, why: "uses XMLHttpRequest (network)" },
  { pattern: /\bWebSocket\b/i, why: "uses WebSocket (network)" },
];

export function validateGeneratedCode(code: string): void {
  if (!code || code.trim().length === 0) throw new Error("empty generated code");
  if (!/export\s+(const\s+tools|async\s+function\s+execute|function\s+execute)/.test(code)) {
    throw new Error("generated code must export `tools` and `execute`");
  }
  for (const { pattern, why } of FORBIDDEN) {
    if (pattern.test(code)) {
      throw new Error(`generated code rejected — ${why}`);
    }
  }
}
