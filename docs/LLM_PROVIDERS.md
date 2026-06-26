# LLM Provider Setup

Genie Canvas talks to any OpenAI-compatible API through a single abstraction (`@anr/llm`).
Switching providers means changing `.env`, not code.

## Quick reference

| Provider | `LLM_BASE_URL` | `LLM_MODEL` example | `LLM_FLAVOR` |
|---|---|---|---|
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` | `openai` |
| Z.ai / GLM-5.2 | `https://api.z.ai/api/paas/v4` | `glm-5.2` | `openai` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o` | `openai` |
| Ollama (local) | `http://localhost:11434/v1` | `llama3.2` | `openai` |
| RunPod vLLM pod | `http://<host>:8000/v1` | `glm-5.2-fp8` | `vllm` |

---

## Option A — OpenAI (recommended starting point)

1. Get a key at [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
2. In `.env`:
   ```dotenv
   LLM_BASE_URL=https://api.openai.com/v1
   LLM_API_KEY=sk-...
   LLM_MODEL=gpt-4o
   LLM_FLAVOR=openai
   ```
3. Verify:
   ```bash
   pnpm --filter @anr/llm smoke
   ```

`gpt-4o-mini` works too and is cheaper; generative UI quality is slightly lower.

---

## Option B — Z.ai / GLM-5.2 (originally built with this)

Z.ai is the official hosted API for GLM models, made by Zhipu AI.

1. Create an account at [z.ai](https://z.ai) and generate an API key.
2. In `.env`:
   ```dotenv
   LLM_BASE_URL=https://api.z.ai/api/paas/v4
   LLM_API_KEY=<your z.ai key>
   LLM_MODEL=glm-5.2
   LLM_FLAVOR=openai
   ```

GLM-5.2 is a strong model for structured/tool-calling tasks. The system was originally designed and tested with it.

---

## Option C — OpenRouter (200+ models, one key)

OpenRouter lets you access OpenAI, Anthropic, Google, Meta, and more with a single key.

1. Create an account at [openrouter.ai](https://openrouter.ai) and top up credit.
2. In `.env`:
   ```dotenv
   LLM_BASE_URL=https://openrouter.ai/api/v1
   LLM_API_KEY=sk-or-...
   LLM_MODEL=openai/gpt-4o          # or anthropic/claude-sonnet-4-5, google/gemini-2.0-flash, etc.
   LLM_FLAVOR=openai
   ```

---

## Option D — Ollama (fully local, no API key)

Run models entirely on your machine.

1. Install [Ollama](https://ollama.com) and pull a model:
   ```bash
   ollama pull llama3.2
   ```
2. In `.env`:
   ```dotenv
   LLM_BASE_URL=http://localhost:11434/v1
   LLM_API_KEY=ollama
   LLM_MODEL=llama3.2
   LLM_FLAVOR=openai
   ```

Note: smaller local models may produce weaker generative UI and tool-calling quality.

---

## Option E — Self-hosted vLLM (RunPod)

For running large models (GLM-5.2, Llama 3.3, etc.) on a GPU pod. See [RUNPOD.md](RUNPOD.md) for the full setup guide.

```dotenv
LLM_BASE_URL=http://<POD_HOST>:8000/v1
LLM_API_KEY=<vLLM --api-key value>
LLM_MODEL=glm-5.2-fp8
LLM_FLAVOR=vllm
```

> `LLM_FLAVOR=vllm` uses vLLM-specific parameters (`guided_json`, `chat_template_kwargs`).
> For all hosted endpoints, always use `LLM_FLAVOR=openai`.

---

## Verifying your setup

```bash
pnpm --filter @anr/llm smoke
```

You should see a `PONG` completion, a `notes.create` tool call, and a valid structured JSON object.
If it errors, check your `LLM_BASE_URL` and `LLM_API_KEY` in `.env`.
