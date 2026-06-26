import type { z } from "zod";

export type Role = "system" | "user" | "assistant" | "tool";

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface Message {
  role: Role;
  content: string;
  /** present on assistant turns that requested tools */
  toolCalls?: ToolCall[];
  /** present on `tool` role messages: which call this responds to */
  toolCallId?: string;
  /** present on `tool` role messages: the tool's name */
  name?: string;
}

/** JSON-schema function definition handed to the model for tool calling. */
export interface ToolSchema {
  name: string;
  description: string;
  /** JSON Schema for the tool's arguments */
  parameters: Record<string, unknown>;
}

export interface GenerateOptions {
  system?: string;
  messages: Message[];
  /** tool-calling (orchestrator) */
  tools?: ToolSchema[];
  /** force structured output (UISpec etc.) — mapped to vLLM guided_json */
  guidedJson?: z.ZodTypeAny;
  /**
   * Per-call override of reasoning/thinking. For pure structured-output calls
   * (guided UISpec generation) set false so reasoning tokens don't consume the
   * budget before the JSON is emitted. Defaults to the provider's setting.
   */
  thinking?: boolean;
  /** thinking mode uses temperature 1.0 */
  temperature?: number;
  /** advisory cap on output tokens */
  maxTokens?: number;
}

export interface LLMResult {
  /** assistant text (may be empty when only tool calls were returned) */
  text: string;
  toolCalls: ToolCall[];
  /** raw provider response for debugging */
  raw?: unknown;
}

export interface LLMProvider {
  readonly name: string;
  generate(opts: GenerateOptions): Promise<LLMResult>;
}
