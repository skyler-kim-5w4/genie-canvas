# Agent-Native Runtime

An agent-first application runtime + adaptive UI shell. Apps are exposed not as
pixels but as typed **capabilities** (tools/resources). There is no app grid —
you speak or type on a single adaptive canvas, UI is generated on demand as a
projection of state, and dismissed when done.

> This repo is the runtime + adaptive shell on top of Linux (not an OS kernel).
> See `AGENT_NATIVE_RUNTIME_PROMPT.md` for the full specification.
>
> **📍 New here? Read [`PROJECT_STATUS.md`](PROJECT_STATUS.md) first** — the current
> handoff doc: what's built, how to run/build the Android app, conventions/gotchas,
> and the post-v1 work (real **OpenClaw** integration, light "Liquid Glass" UI
> redesign, and the **Genie Control** Mac menu-bar app) — see its §11.

## Status

- **Phase 0 — Skeleton & contracts ✅**
  - pnpm monorepo, all section-6 schemas in `@anr/protocol` (+ tests)
  - `@anr/llm`: `LLMProvider` + `GLMProvider` (OpenAI SDK → vLLM, `guided_json`)
  - `@anr/design-system`: fixed 28-component vocabulary
  - `@anr/renderer`: `UISpec` → React (unknown types safely ignored)
  - `pnpm dev` boots shell + orchestrator; a hardcoded `UISpec` renders.

## Layout

```
apps/shell           web front: home canvas, input bar, renderer mount
apps/orchestrator    agent runtime (Node), serves turns / UISpec
packages/protocol    shared zod schemas + inferred types (the contract)
packages/llm         LLMProvider + GLMProvider (RunPod GLM-5.1, guided JSON)
packages/renderer    UISpec -> React tree
packages/design-system  fixed component vocabulary
capabilities/*       MCP servers (Phase 2+)
sandbox/             generated-capability isolated runner (Phase 4)
```

## Develop

```bash
pnpm install
pnpm dev         # orchestrator :8787 + shell :5173
pnpm test        # all package tests (vitest)
pnpm typecheck   # tsc --noEmit across the workspace
```

## Configuration

Copy `.env.example` → `.env`. The LLM (GLM-5.1 on RunPod via vLLM) is wired in
Phase 1; Phase 0 runs without it. Secrets live only in env vars — never in code,
UISpecs, URLs, or logs.
