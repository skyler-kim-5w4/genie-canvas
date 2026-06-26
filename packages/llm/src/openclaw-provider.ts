import OpenAI from "openai";
import type {
  GenerateOptions,
  LLMProvider,
  LLMResult,
  Message,
} from "./provider.js";

/**
 * OpenClawProvider — a thin client over a self-hosted **OpenClaw** gateway.
 *
 * OpenClaw (openclaw.ai) is an autonomous agent that runs its OWN deep,
 * multi-step planning/execution loop and exposes an OpenAI-compatible
 * `/v1/chat/completions` endpoint on its local gateway (default port 18789).
 * So from our side it looks like an ordinary LLMProvider — but a single
 * `generate()` call hands OpenClaw a high-level goal and gets back the result
 * of its whole agentic run, not just one model turn.
 *
 * We use it for "heavy" intents (research / multi-step analysis); simple
 * intents stay on the fast GLM routing loop. Tool schemas and guided JSON are
 * ignored here: OpenClaw uses its own configured tools/skills internally.
 *
 * Config (env, see createOpenClawFromEnv):
 *   OPENCLAW_URL            gateway base url (default http://127.0.0.1:18789)
 *   OPENCLAW_GATEWAY_TOKEN  bearer token for the gateway
 *   OPENCLAW_MODEL          gateway model id (default "openclaw")
 *   OPENCLAW_ENABLED        "1"/"true" to turn the integration on
 *   OPENCLAW_TIMEOUT_MS     per-request timeout (default 120000)
 */
export interface OpenClawProviderConfig {
  /** gateway base url, e.g. http://127.0.0.1:18789 (no trailing /v1) */
  url: string;
  /** gateway bearer token (the OpenAI SDK requires a non-empty key) */
  token?: string;
  /** gateway model id; default "openclaw" */
  model?: string;
  /** per-request timeout in ms; default 120000 (agentic runs are slow) */
  timeoutMs?: number;
}

export class OpenClawProvider implements LLMProvider {
  readonly name: string;
  /** gateway origin, e.g. http://127.0.0.1:18789 (no trailing slash) */
  readonly url: string;
  private readonly client: OpenAI;
  private readonly model: string;
  private readonly timeoutMs: number;

  constructor(config: OpenClawProviderConfig) {
    if (!config.url) throw new Error("OpenClawProvider: url is required");
    this.url = config.url.replace(/\/+$/, "");
    this.model = config.model ?? "openclaw";
    this.timeoutMs = config.timeoutMs ?? 120_000;
    this.name = `openclaw:${this.model}`;
    this.client = new OpenAI({
      baseURL: `${this.url}/v1`,
      // localhost gateways may not require a token; the SDK still needs a value.
      apiKey: config.token && config.token.length > 0 ? config.token : "openclaw-local",
      timeout: this.timeoutMs,
    });
  }

  /**
   * Is the gateway reachable? Any HTTP response (even 401/404) means the daemon
   * is listening; only a network/connect failure counts as "down". Used so the
   * orchestrator can report availability and the agent can fall back cleanly.
   */
  async health(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      await fetch(`${this.url}/`, { method: "GET", signal: controller.signal });
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async generate(opts: GenerateOptions): Promise<LLMResult> {
    const messages = toGatewayMessages(opts);
    const res = (await this.client.chat.completions.create({
      model: this.model,
      messages,
      ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
      ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}),
    })) as OpenAI.Chat.Completions.ChatCompletion;

    const msg = res.choices[0]?.message;
    return { text: msg?.content ?? "", toolCalls: [], raw: res };
  }
}

function toGatewayMessages(
  opts: GenerateOptions,
): OpenAI.Chat.Completions.ChatCompletionMessageParam[] {
  const out: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [];
  if (opts.system) out.push({ role: "system", content: opts.system });
  for (const m of opts.messages) out.push(toGatewayMessage(m));
  return out;
}

function toGatewayMessage(
  m: Message,
): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  // OpenClaw drives its own tools; we only ever exchange plain text turns.
  switch (m.role) {
    case "system":
      return { role: "system", content: m.content };
    case "assistant":
      return { role: "assistant", content: m.content };
    case "tool":
      return { role: "assistant", content: m.content };
    case "user":
    default:
      return { role: "user", content: m.content };
  }
}

/**
 * Build an OpenClawProvider from environment, or return undefined when the
 * integration is not enabled/configured. Never throws — a missing/disabled
 * OpenClaw must leave the rest of the backend working unchanged.
 */
export function createOpenClawFromEnv(
  env: Record<string, string | undefined> = process.env,
): OpenClawProvider | undefined {
  const enabled = /^(1|true|yes|on)$/i.test(env.OPENCLAW_ENABLED ?? "");
  if (!enabled) return undefined;
  const url = (env.OPENCLAW_URL ?? "http://127.0.0.1:18789").trim();
  if (!url) return undefined;
  const timeoutMs = Number(env.OPENCLAW_TIMEOUT_MS);
  return new OpenClawProvider({
    url,
    token: env.OPENCLAW_GATEWAY_TOKEN,
    model: env.OPENCLAW_MODEL,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : undefined,
  });
}
