#!/usr/bin/env bash
# Expose the local orchestrator over HTTPS via a Cloudflare quick tunnel so the
# phone app can reach it. Waits for the public URL, then shows it in a banner
# (and copies it to the Mac clipboard). Keep this window open while using the app.
set -u

PORT="${ORCHESTRATOR_PORT:-8787}"

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "cloudflared is not installed.  install:  brew install cloudflared"
  exit 1
fi

LOG="$(mktemp -t anr-tunnel)"
cloudflared tunnel --url "http://localhost:$PORT" >"$LOG" 2>&1 &
CF_PID=$!
cleanup() { kill "$CF_PID" 2>/dev/null; rm -f "$LOG"; }
trap cleanup INT TERM EXIT

echo "Starting Cloudflare tunnel for http://localhost:$PORT …"
echo "(The 'Thank you for trying Cloudflare Tunnel' notice is normal, not an error.)"
echo ""

URL=""
for _ in $(seq 1 40); do
  URL="$(grep -oE 'https://[a-z0-9.-]+\.trycloudflare\.com' "$LOG" 2>/dev/null | head -1)"
  if [ -n "$URL" ]; then break; fi
  if ! kill -0 "$CF_PID" 2>/dev/null; then break; fi
  sleep 1
done

if [ -n "$URL" ]; then
  echo "=================================================="
  echo "  📱  폰 앱의 톱니바퀴(⚙︎)에 이 주소를 붙여넣으세요:"
  echo ""
  echo "      $URL"
  echo ""
  echo "=================================================="
  if printf '%s' "$URL" | pbcopy 2>/dev/null; then
    echo "  (맥 클립보드에도 복사됨)"
  fi
  echo ""
  echo "  터널 실행 중 — 이 창을 닫지 마세요. (Ctrl+C 로 중지)"
else
  echo "URL을 찾지 못했어요. cloudflared 로그:"
  cat "$LOG"
fi

wait "$CF_PID"
