# Genie Canvas

> An agent-native computing environment. No app grid — just one adaptive canvas where you type what you want and the AI figures out the rest.

---

## What is this?

Genie Canvas is a local-first AI shell that replaces the traditional app-launcher model. Instead of opening apps, you describe an intent — *"add milk to my grocery list"*, *"what's the weather in Seoul this week"*, *"show me my tasks due today"* — and the LLM routes it to the right capability, generates a live UI on the fly, and dismisses it when you're done.

Everything runs on your machine. Your data stays local in SQLite. Your API keys never leave your `.env` file.

---

## Features

- **One canvas, no app grid** — type an intent; UI is generated on demand
- **Built-in capabilities** — Notes/Canvas, Tasks, Calendar, Gallery, Web search
- **Generative UI** — the AI draws the right screen for your request, not a fixed template
- **Saved canvases** — generated UIs auto-save and re-open; refine them with follow-up commands
- **Web search** — live Tavily search with fallback to DuckDuckGo scraping
- **Any OpenAI-compatible LLM** — OpenAI, Anthropic (via OpenRouter), GLM, Ollama, and more
- **Android app** — Capacitor APK that talks to the backend over a tunnel
- **Local-first** — SQLite storage, no cloud account required beyond your LLM key

---

## Quick Start

### Prerequisites

- **Node.js 20+** — [nodejs.org](https://nodejs.org)
- An API key for any OpenAI-compatible LLM (see [Supported Providers](#supported-llm-providers) below)

### 1. Clone

```bash
git clone https://github.com/YOUR_USERNAME/genie-canvas.git
cd genie-canvas
```

### 2. Run the setup wizard

```bash
node scripts/setup.mjs
```

The interactive wizard will:
- Check your Node.js and pnpm versions (installs pnpm if missing)
- Let you pick your LLM provider from a menu (OpenAI, Z.ai, OpenRouter, Ollama, etc.)
- Securely ask for your API key (masked input)
- Optionally set a Tavily key for better web search
- Write your `.env` file automatically
- Run `pnpm install` and start the app — all in one go

> **Manual setup**: if you prefer to configure by hand, copy `.env.example` → `.env` and fill in your keys, then `pnpm install && pnpm dev`.

### 3. Open the app

```
http://localhost:5173
```

### 4. Try it

Type anything in the command bar at the bottom:

| Intent | What happens |
|--------|-------------|
| `show me my tasks` | Renders a task list UI |
| `add "buy milk" to tasks` | Adds the task and confirms |
| `search the web for latest AI news` | Live web search with card layout |
| `draw me a monthly calendar` | Generates a calendar grid |
| `remember that my coffee order is oat latte` | Persists across sessions |

---

## Supported LLM Providers

Genie Canvas works with any OpenAI-compatible API. Switch providers by editing `.env` — no code changes needed.

| Provider | Base URL | Model example | Notes |
|---|---|---|---|
| **OpenAI** | `https://api.openai.com/v1` | `gpt-4o` | Recommended starting point |
| **Z.ai / GLM-5.2** | `https://api.z.ai/api/paas/v4` | `glm-5.2` | Originally built & tested with this |
| **OpenRouter** | `https://openrouter.ai/api/v1` | `openai/gpt-4o` | 200+ models with one key |
| **Anthropic** | via OpenRouter | `anthropic/claude-sonnet-4-5` | Use the OpenRouter endpoint |
| **Ollama** | `http://localhost:11434/v1` | `llama3.2` | Fully local, no API key needed |

See [docs/LLM_PROVIDERS.md](docs/LLM_PROVIDERS.md) for detailed per-provider setup.

---

## Web Search (optional)

Without a Tavily key, web search falls back to scraping DuckDuckGo (works, but slower and less reliable).

For clean results, add a free-tier key from [app.tavily.com](https://app.tavily.com):

```dotenv
TAVILY_API_KEY=tvly-...
```

---

## Project Structure

```
apps/
  orchestrator/   Node HTTP server — agent runtime, capability host, /api/* routes
  shell/          React + Vite web UI — command bar, canvas renderer, Android project

packages/
  protocol/       Zod schemas: UISpec (30-component vocabulary), capability contracts
  llm/            LLMProvider abstraction + OpenAI-compatible client
  agent/          Tool-calling loop, generative UI, canvas persistence, routing
  renderer/       UISpec → React component tree
  design-system/  30-component vocabulary + Liquid Glass CSS theme
  mcp/            MCP server/host helpers (capability transport layer)
  state/          SQLite store — memory, event log, settings, credentials

capabilities/     MCP servers: notes, tasks, calendar, gallery, web
sandbox/          Sandboxed capability runner (node --permission isolation)
tools/            genie-control/ — Mac menu-bar app to start/stop the stack
scripts/          build-apk.sh, tunnel.sh, web-mcp.sh
docs/             Setup guides: LLM providers, RunPod self-host, Android
```

---

## How it works

```
User types intent
      │
      ▼
Agent.runTurn()
      │
      ├── local intent? (tasks/notes/calendar/memory)
      │         └──► fast tool-calling loop (no extra LLM round-trip for actions)
      │
      └── web/research intent?
                └──► OpenClaw autonomous agent (optional) OR web capability
      │
      ▼
projectUI() — pick template OR generate a UISpec (guided JSON)
      │
      ▼
Shell renders via @anr/renderer + @anr/design-system
```

- **Destructive actions** return a `PendingAction` — the shell shows a confirmation overlay before executing.
- **Generated UIs** are saved as canvas items and persist between sessions.
- **Memory** (things you tell it to "remember") is injected into every system prompt, so context persists across sessions.

---

## Running Tests

```bash
pnpm test        # all packages (vitest)
pnpm typecheck   # TypeScript strict check across the workspace
```

---

## Android App

The shell is also a Capacitor Android app ("Genie Canvas"). The backend runs on your computer; the phone connects over a Cloudflare tunnel.

See [docs/ANDROID.md](docs/ANDROID.md) for build and install instructions.

---

## Configuration Reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `LLM_BASE_URL` | ✅ | — | OpenAI-compatible endpoint base URL |
| `LLM_API_KEY` | ✅ | — | API key for the LLM provider |
| `LLM_MODEL` | — | `gpt-4o` | Model name to use |
| `LLM_FLAVOR` | — | `openai` | `openai` or `vllm` (self-hosted vLLM only) |
| `TAVILY_API_KEY` | — | — | Web search; falls back to DuckDuckGo if unset |
| `ORCHESTRATOR_PORT` | — | `8787` | Backend server port |
| `OPENCLAW_ENABLED` | — | `0` | Set to `1` to enable OpenClaw autonomous agent |

---

## License

MIT — see [LICENSE](LICENSE).
