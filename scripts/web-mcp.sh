#!/bin/bash
# Web search/crawl MCP capability (Tavily-backed) for OpenClaw to spawn.
# Speaks MCP over stdio — OpenClaw connects and exposes web.search / web.fetch
# to the agent. Runs from apps/orchestrator (where tsx resolves) and sources the
# repo .env so TAVILY_API_KEY is available (no secret in OpenClaw's config).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/apps/orchestrator" || exit 1
set -a
[ -f "$ROOT/.env" ] && . "$ROOT/.env" >/dev/null 2>&1
set +a
NODE="$(command -v node || echo /opt/homebrew/bin/node)"
exec "$NODE" --import tsx "$ROOT/capabilities/web/src/server.ts"
