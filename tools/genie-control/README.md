# Genie Control

A macOS **menu-bar app** to start/stop the Agent-Native Runtime stack without
typing commands — and a shell script underneath it that does the real work.

Manages four local services:

| Service | Port | Command it runs |
|---|---|---|
| OpenClaw 게이트웨이 | 18789 | `openclaw gateway run --force` (sources `.env` → `ZAI_API_KEY`) |
| 백엔드 (orchestrator) | 8787 | `pnpm --filter @anr/orchestrator dev` |
| 웹 셸 | 5173 | `pnpm --filter @anr/shell dev` |
| 터널 (휴대폰용) | — | `cloudflared tunnel --url http://localhost:8787` |

> The **tunnel** exposes the backend to the internet, so it stays **off by
> default** — turn it on only when you want the phone to connect, then use
> "터널 URL 복사" to paste the URL into the app's ⚙ settings.

## Build / install

```bash
./build.sh --install      # compiles + bundles → ~/Applications/Genie Control.app
open ~/Applications/"Genie Control.app"
```

The icon appears at the right end of the menu bar (✨ when the gateway+backend
are up, 🌙 when not). Click it for status dots and toggles.

Requires the Swift toolchain (Xcode Command Line Tools) — already present.

## Use from the terminal

The app is a thin layer over `genie-control.sh`, which also works directly:

```bash
./genie-control.sh status
./genie-control.sh start gateway backend shell
./genie-control.sh stop tunnel
./genie-control.sh start-all          # gateway + backend + shell
./genie-control.sh stop-all
./genie-control.sh tunnel-url
```

Logs are written to `../../.genie-control/logs/`.

## Launch at login (optional)

System Settings → General → Login Items → **＋** → add
`~/Applications/Genie Control.app`.
