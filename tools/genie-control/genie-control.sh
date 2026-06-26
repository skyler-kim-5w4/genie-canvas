#!/bin/bash
# =====================================================================
# Genie Control — start/stop/status for the Agent-Native Runtime stack.
#
# Single source of truth for toggling the local services. The menu-bar
# app is a thin shell over this; everything here also works standalone:
#   ./genie-control.sh status
#   ./genie-control.sh start gateway backend shell
#   ./genie-control.sh stop tunnel
#   ./genie-control.sh start-all | stop-all | tunnel-url
#
# Written so it works when launched from a GUI app (which does NOT inherit
# your shell PATH): PATH is set explicitly and .env is sourced for secrets.
# =====================================================================
set -uo pipefail

REPO="${GENIE_REPO:-$HOME/agent-native-runtime}"
# Homebrew + node global bins first, so pnpm/openclaw/cloudflared/node resolve
# even under a bare GUI environment.
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

LOGDIR="$REPO/.genie-control/logs"
mkdir -p "$LOGDIR"
TUNNEL_LOG="$LOGDIR/tunnel.log"

GATEWAY_PORT=18789
BACKEND_PORT=8787
SHELL_PORT=5173

# --- helpers ---------------------------------------------------------
port_pid() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null | head -1; }
port_up()  { [ -n "$(port_pid "$1")" ] && echo up || echo down; }
proc_up()  { pgrep -f "$1" >/dev/null 2>&1 && echo up || echo down; }

# Detach a command so it survives this script (and the menu-bar app) exiting.
spawn() { ( cd "$REPO" && nohup bash -lc "$1" >"$2" 2>&1 & ) ; }

kill_port() { local p; p="$(port_pid "$1")"; [ -n "$p" ] && kill "$p" 2>/dev/null; return 0; }

# --- gateway (OpenClaw) ---------------------------------------------
start_gateway() {
  [ "$(port_up $GATEWAY_PORT)" = up ] && return 0
  # source .env for LLM_API_KEY → OpenClaw as ZAI_API_KEY; point the browser
  # automation plugin at the Brave debug session (CDP on 9222).
  spawn 'set -a; [ -f ./.env ] && . ./.env >/dev/null 2>&1; set +a; ZAI_API_KEY="${LLM_API_KEY:-}" OPENCLAW_BROWSER_CDP_URLS="http://127.0.0.1:9222" exec openclaw gateway run --force' "$LOGDIR/gateway.log"
}
stop_gateway() { kill_port $GATEWAY_PORT; pkill -f "openclaw gateway run" 2>/dev/null; return 0; }

# --- backend (orchestrator) -----------------------------------------
start_backend() {
  [ "$(port_up $BACKEND_PORT)" = up ] && return 0
  spawn 'exec pnpm --filter @anr/orchestrator dev' "$LOGDIR/backend.log"
}
stop_backend() { kill_port $BACKEND_PORT; pkill -f "@anr/orchestrator dev" 2>/dev/null; return 0; }

# --- web shell (vite) -----------------------------------------------
start_shell() {
  [ "$(port_up $SHELL_PORT)" = up ] && return 0
  spawn 'exec pnpm --filter @anr/shell dev' "$LOGDIR/shell.log"
}
stop_shell() { kill_port $SHELL_PORT; pkill -f "@anr/shell dev" 2>/dev/null; return 0; }

# --- cloudflare tunnel (for the phone) ------------------------------
start_tunnel() {
  [ "$(proc_up 'cloudflared tunnel')" = up ] && return 0
  : > "$TUNNEL_LOG"
  spawn "exec cloudflared tunnel --url http://localhost:$BACKEND_PORT" "$TUNNEL_LOG"
}
stop_tunnel() { pkill -f "cloudflared tunnel" 2>/dev/null; return 0; }
tunnel_url()  { grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$TUNNEL_LOG" 2>/dev/null | tail -1; }

# --- dispatch --------------------------------------------------------
case "${1:-status}" in
  status)
    echo "gateway:$(port_up $GATEWAY_PORT) backend:$(port_up $BACKEND_PORT) shell:$(port_up $SHELL_PORT) tunnel:$(proc_up 'cloudflared tunnel')"
    ;;
  tunnel-url) tunnel_url ;;
  start) shift; for s in "$@"; do "start_$s"; done ;;
  stop)  shift; for s in "$@"; do "stop_$s";  done ;;
  start-all) start_gateway; start_backend; start_shell ;;
  stop-all)  stop_shell; stop_backend; stop_gateway; stop_tunnel ;;
  brave)
    # Launch Brave with remote debugging on your real profile (all logins) so
    # OpenClaw can drive it (browser.profiles.brave → cdpPort 9333).
    if pgrep -f "Brave Browser" >/dev/null 2>&1; then
      echo "⚠️  Brave가 이미 실행 중입니다. CDP 연결을 위해 먼저 종료(Cmd+Q)한 뒤 다시 실행하세요:"
      echo "    osascript -e 'quit app \"Brave Browser\"'; sleep 1; $0 brave"
      exit 1
    fi
    open -a "Brave Browser" --args \
      --remote-debugging-port=9222 --remote-allow-origins=* >/dev/null 2>&1
    echo "✅ Brave를 디버그 모드(9222)로 열었습니다. 이제 OpenClaw가 이 브라우저를 제어합니다."
    ;;
  *) echo "usage: $0 {status|start <svc...>|stop <svc...>|start-all|stop-all|tunnel-url|brave}  (svc: gateway backend shell tunnel)"; exit 2 ;;
esac
