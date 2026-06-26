import OpenAI from "openai";
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from "openai/resources/chat/completions";
import type {
  GenerateOptions,
  LLMProvider,
  LLMResult,
  Message,
  ToolCall,
} from "./provider.js";
import { toGuidedJsonSchema } from "./guided.js";

/**
 * Where GLM-5.1 is being served, which decides how structured-output and
 * thinking are expressed:
 *   "vllm"   — self-hosted vLLM (RunPod). Uses vLLM extras: `guided_json` and
 *              `chat_template_kwargs: { enable_thinking }` (extra_body).
 *   "openai" — a hosted OpenAI-compatible API (Z.ai, OpenRouter, …). Uses only
 *              standard OpenAI params: `tools` and `response_format` json_schema.
 *              vLLM-specific extras are NOT sent (hosted APIs may reject them).
 */
export type GLMFlavor = "vllm" | "openai";

export interface GLMProviderConfig {
  baseURL: string;
  apiKey: string;
  /** served model name. vLLM default "glm-5.1-fp8"; hosted is usually "glm-5.1". */
  model?: string;
  /** how the endpoint is served. Default "openai". */
  flavor?: GLMFlavor;
  /**
   * Preserved Thinking for multi-turn agent loops. On vLLM this emits
   * chat_template_kwargs: { enable_thinking: true }. On hosted "openai" flavor
   * thinking is provider-controlled, so this flag is a no-op there. Default true.
   */
  enableThinking?: boolean;
}

/**
 * GLMProvider — the single default provider. Just the OpenAI SDK pointed at an
 * OpenAI-compatible GLM-5.1 endpoint. Two flavors (see GLMFlavor):
 *
 *   hosted "openai":  https://api.z.ai/api/paas/v4         (model "glm-5.1")
 *   self "vllm" pod:  http://<POD_HOST>:8000/v1            (model "glm-5.1-fp8")
 *   self "vllm" srvls: https://api.runpod.ai/v2/<ID>/openai/v1
 *
 * - `tools`     -> OpenAI function-call format (vLLM runs the glm47 parser)
 * - `guidedJson`-> vLLM `guided_json` (vllm) or `response_format` json_schema (openai)
 */
export class GLMProvider implements LLMProvider {
  readonly name: string;
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly flavor: GLMFlavor;
  private readonly enableThinking: boolean;

  constructor(config: GLMProviderConfig) {
    if (!config.baseURL) throw new Error("GLMProvider: baseURL is required");
    if (!config.apiKey) throw new Error("GLMProvider: apiKey is required");
    this.client = new OpenAI({
      baseURL: config.baseURL,
      apiKey: config.apiKey,
    });
    this.flavor = config.flavor ?? "openai";
    this.model =
      config.model ?? (this.flavor === "vllm" ? "glm-5.1-fp8" : "glm-5.1");
    this.enableThinking = config.enableThinking ?? true;
    this.name = this.model; // label reflects the actual served model
  }

  /**
   * Build the raw request body, including flavor-specific structured-output and
   * thinking handling. Exposed for unit testing without a network round-trip.
   */
  buildBody(opts: GenerateOptions): Record<string, unknown> {
    const messages = toOpenAIMessages(opts);
    const tools = opts.tools ? toOpenAITools(opts.tools) : undefined;

    // Resolve thinking: per-call override wins, else provider default. For
    // guided/structured output the caller passes thinking:false so reasoning
    // tokens don't eat the budget before the JSON is produced.
    const thinking = opts.thinking ?? this.enableThinking;

    // GLM-5.x thinking mode wants temperature 1.0; non-thinking can be cooler.
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      temperature: opts.temperature ?? (thinking ? 1.0 : 0.6),
    };
    if (tools) {
      body.tools = tools;
      body.tool_choice = "auto";
    }
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;

    if (opts.guidedJson) {
      const schema = toGuidedJsonSchema(opts.guidedJson);
      if (this.flavor === "vllm") {
        // vLLM extension: structurally unviolable output.
        body.guided_json = schema;
      } else {
        // Standard OpenAI structured outputs (Z.ai / OpenRouter / …).
        body.response_format = {
          type: "json_schema",
          json_schema: { name: "structured_output", schema, strict: false },
        };
      }
    }

    if (this.flavor === "vllm") {
      // vLLM Preserved Thinking is an extra_body flag.
      body.chat_template_kwargs = { enable_thinking: thinking };
    } else {
      // Z.ai-style hosted thinking control.
      body.thinking = { type: thinking ? "enabled" : "disabled" };
    }

    return body;
  }

  async generate(opts: GenerateOptions): Promise<LLMResult> {
    const body = this.buildBody(opts);

    const res = (await this.client.chat.completions.create(
      body as unknown as Parameters<
        typeof this.client.chat.completions.create
      >[0],
    )) as OpenAI.Chat.Completions.ChatCompletion;

    const choice = res.choices[0];
    const msg = choice?.message;
    const toolCalls: ToolCall[] = (msg?.tool_calls ?? []).flatMap((tc) => {
      if (tc.type !== "function") return [];
      return [
        {
          id: tc.id,
          name: tc.function.name,
          arguments: safeParseArgs(tc.function.arguments),
        },
      ];
    });

    return {
      text: msg?.content ?? "",
      toolCalls,
      raw: res,
    };
  }
}

function toOpenAIMessages(opts: GenerateOptions): ChatCompletionMessageParam[] {
  const out: ChatCompletionMessageParam[] = [];
  if (opts.system) out.push({ role: "system", content: opts.system });
  for (const m of opts.messages) out.push(toOpenAIMessage(m));
  return out;
}

function toOpenAIMessage(m: Message): ChatCompletionMessageParam {
  switch (m.role) {
    case "system":
      return { role: "system", content: m.content };
    case "user":
      return { role: "user", content: m.content };
    case "tool":
      return {
        role: "tool",
        content: m.content,
        tool_call_id: m.toolCallId ?? "",
      };
    case "assistant": {
      if (m.toolCalls && m.toolCalls.length > 0) {
        return {
          role: "assistant",
          content: m.content,
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: "function" as const,
            function: {
              name: tc.name,
              arguments: JSON.stringify(tc.arguments),
            },
          })),
        };
      }
      return { role: "assistant", content: m.content };
    }
  }
}

function toOpenAITools(
  tools: NonNullable<GenerateOptions["tools"]>,
): ChatCompletionTool[] {
  return tools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

function safeParseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}
