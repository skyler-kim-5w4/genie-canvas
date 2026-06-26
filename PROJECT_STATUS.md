# Agent-Native Runtime — Project Status & Roadmap

> Handoff doc for a fresh session. Read this first. It captures what exists, how
> to run/build it, the conventions/gotchas, and the post-v1 work. The full
> original spec is `AGENT_NATIVE_RUNTIME_PROMPT.md` (Korean) in this repo /
> `~/Downloads`. **§11 covers everything built after the 6 phases (2026-06).**

Repo: `~/agent-native-runtime` · pnpm monorepo, TypeScript strict, `any` banned.
Status: **all 6 phases done + real OpenClaw autonomous agent integrated + light
"Liquid Glass" UI redesign + a Mac menu-bar control app.** ~89 tests pass,
typecheck clean. The big post-v1 work is in **§11** (read it).

---

## 1. What it is

An "agent-native" computing environment: no apps to open. The user types/says an
intent on one adaptive canvas; the orchestrator (LLM) routes it to typed
**capabilities** (tools/resources), and the UI is **generated on demand** as a
declarative `UISpec` projection — rendered from a fixed component vocabulary,
saved as reusable **canvases**, and dismissed when done.

The whole thing also ships as an **Android app** (Capacitor APK named
"Genie Canvas") that talks to the backend over a Cloudflare tunnel.

---

## 2. Monorepo layout

```
packages/
  protocol      zod schemas + inferred types: UISpec (30-component vocab), CapabilityManifest,
                RuntimeCapability, IntentTurn/TurnResult (+canvasId, confirm), RefineRequest,
                EventLogEntry, PendingAction, permission policy. THE contract.
  llm           LLMProvider + GLMProvider (OpenAI SDK → Z.ai/vLLM) + OpenClawProvider
                (gateway /v1/chat/completions), createProviderFromEnv, createOpenClawFromEnv, smoke.
  agent         CapabilityRegistry, Agent (runTurn, projectUI, generative UI + cache, refine,
                runAction, confirmAndRun, saveCanvas, withCanvasToolbar, sandbox hook), prompts,
                generative, autonomous (isLocalIntent router + runAutonomous → OpenClaw, see §11).
  renderer      UISpec → React tree (unknown types ignored; onAction(action,node,payload)).
  design-system fixed component vocabulary (React) + styles.css (LIGHT "Liquid Glass" theme) +
                FormContext (Fields+Button = working form). Chart, Diagram(SVG), Calendar, Gallery.
  mcp           serveCapability / runStdioCapability (MCP server) + connectCapability /
                buildHostCapability (MCP host over stdio). SideEffect carried in _meta.
  state         StateStore (node:sqlite) = memory + event_log + settings + secrets tables;
                createMemoryCapability + createConfigCapability (setup/credentials, see §11.4).
apps/
  orchestrator  Node HTTP MCP host: spawns capability servers, /api/{home,turn,action,refine,
                confirm,cancel,health}, permission pending store, event logging, .env load.
                Creates the OpenClaw provider from env + reports it in /health.
  shell         React+Vite web UI (canvas, floating command bar w/ 🏠 home, OpenClaw indicator,
                settings ⚙, confirm overlay). ALSO the Capacitor Android project (apps/shell/android).
capabilities/   each = an MCP server (manifest + executor + src/server.ts entry):
  notes (displayName "Canvas"; seeds pinned setup/credentials canvases), tasks, calendar, gallery, web
sandbox/        ProcessSandbox + run-capability.mjs: runs GENERATED capabilities under
                `node --permission` (isolated). @anr/sandbox.
tools/          genie-control/ — Mac menu-bar app + genie-control.sh (start/stop the stack, §11.5).
scripts/        build-apk.sh, tunnel.sh, web-mcp.sh (Tavily web MCP for OpenClaw), serve-vllm.sh.
docs/           LLM_PROVIDERS.md, RUNPOD.md, ANDROID.md
```

OpenClaw itself is NOT in this repo — it's the global `openclaw` npm daemon, config at
`~/.openclaw/openclaw.json`, gateway on `:18789`. See §11.2.

Package names are `@anr/*`. Workspace cycles exist (cap → mcp → agent) but pnpm tolerates them.

---

## 3. Core flow

1. Shell POSTs `/api/turn { input:{kind,text}, sessionId }`.
2. `Agent.runTurn`: tool-calling loop (shallow, maxSteps 4, **thinking OFF** for routing),
   GLM-5.2 picks typed tools; results gathered. Destructive/sensitive tools are NOT executed —
   they return `confirm: PendingAction`; the shell shows an overlay; `/api/confirm` runs it.
   A `system.createCapability` meta-tool (when a sandbox is present) lets the LLM author a NEW
   capability → sandboxed → registered at runtime.
3. `projectUI`: pick a fixed **template** if one strongly fits the intent, else **generate** a
   vocabulary-constrained `UISpec` (guided JSON + schemaless fallback, always zod-validated),
   else a deterministic `dataToUISpec` fallback. Generated screens are auto-saved as **canvas**
   items (notes.create with a `spec`) and the `canvasId` is returned so the shell can persist edits.
4. Shell renders the `UISpec` via `@anr/renderer` + `@anr/design-system`.
5. Direct UI interactions (tapping a list item, buttons) → `/api/action { tool, args, view }` →
   `Agent.runAction` executes one tool WITHOUT an LLM round-trip and renders the `view` template.
6. **Refine**: command bar → `/api/refine { current, command }` → guided regeneration. While a
   canvas is open (`canvasId` set), the shell persists the refined spec back to that canvas.

---

## 4. LLM setup (important)

- **GLM-5.2 via Z.ai hosted**, OpenAI-compatible. `.env` (gitignored):
  `LLM_BASE_URL=https://api.z.ai/api/paas/v4`, `LLM_API_KEY=<z.ai key>`, `LLM_MODEL=glm-5.2`,
  `LLM_FLAVOR=openai`. Optional `TAVILY_API_KEY` for better web search.
- `GLMProvider` is **flavor-aware**: `openai` (hosted: standard `tools` + `response_format`
  json_schema; thinking via `thinking:{type}` param) vs `vllm` (self-host: `guided_json` +
  `chat_template_kwargs`). RunPod self-host path is documented but unused (cost).
- **Structured/generative output gotcha:** GLM thinking-on + low maxTokens returns empty JSON.
  Fixed: guided/refine/generate calls pass `thinking:false` + maxTokens 4096. Keep this.
- Routing loop uses `thinking:false` too (≈2-3× faster; ~9-20s vs 30-60s). Generative/codegen
  turns are still slow (~40-90s) — a Phase-5/perf concern (streaming/caching).

---

## 5. Component vocabulary (30) — `packages/protocol/src/uispec.ts`

layout: Screen Stack Row Grid Spacer Divider · display: Heading Text Badge Image Icon Avatar ·
container: Card Section Tabs Modal · collection: List ListItem Table · domain: CalendarView
Gallery Chart Diagram · input: Field TextInput TextArea Checkbox Select DatePicker Button.

- **Chart**: `props.kind` bar|line|pie, `props.data:[{label,value}]` → SVG (design-system).
- **Diagram**: `props.svg` = raw inline SVG the LLM draws (geometry/flowcharts). Rendered via
  sanitized `dangerouslySetInnerHTML` (strips script/onX/js:/foreignObject). This is how the
  Pythagoras-style "draw the figure" requests work — the LLM must fill `props.svg` (the prompt
  forces it with a concrete example).
- The `UISpec` tool action variant has an optional `view` (template id to render a tool result
  with) and the renderer threads a runtime `payload` to `onAction` (generic; used for dynamic data).

---

## 6. Capabilities

- **notes** (displayName **Canvas**): create/update/delete/search/get. A canvas item = title +
  body + optional `spec` (a saved generated UISpec). Templates: notes.list (compact: title +
  1-line snippet, uniform), notes.detail, notes.canvas (renders saved spec + id-tagged toolbar
  [← 목록][🗑 삭제] + edit hint). Generated UIs auto-save here; openable + editable.
- **tasks** add/complete/update/delete/query/get; templates tasks.list, tasks.detail.
- **calendar** create/update/delete/query/get; templates calendar.agenda + calendar.month
  (real month grid via CalendarView) with a 일정↔달력 switch row.
- **gallery** list/get/search/tag; gallery.grid + gallery.detail. Seeded with picsum images.
- **web** (network, NOT sandboxed): web.search (Tavily if key, else DuckDuckGo HTML scrape),
  web.fetch (page→text). Template web.results (cards).
- **memory** (in-process, shares the SQLite store): remember/recall/list/forget. The orchestrator
  injects stored facts into the routing system prompt (cross-session). Ambient home greets by name.
- Click-to-open is uniform across all list/grid capabilities (`<cap>.get` + `<cap>.detail`).

---

## 7. Generated capabilities + sandbox (Phase 4)

`system.createCapability` → `Agent.generateCapabilityCode` (CAPABILITY_CODEGEN_SYSTEM) →
`validateGeneratedCode` (static scan: rejects imports/network/eval/process) → `@anr/sandbox`
`ProcessSandbox` runs the generated `.mjs` as a `node --permission` child (blocks child_process +
fs-write, scoped fs-read) speaking MCP via `sandbox/src/run-capability.mjs` → discovered + registered.
**Gotcha:** `generatedDir` MUST be inside the repo — macOS /var tmp is a symlink that breaks
ESM realpath under `--permission`.

---

## 8. Android app (Capacitor)

- `apps/shell` + Capacitor 8. `appId com.anr.shell`, name **Genie Canvas**, adaptive vector icon
  (gradient + magic sparkle, `drawable/ic_launcher_*`). `MainActivity.java` forces WHITE system-bar
  icons (WindowInsetsControllerCompat in onCreate+onResume+postDelayed). Theme/colors = #0A0C12.
- **Backend can't run on the phone.** The app is a frontend; backend runs on the Mac. The shell's
  API base is runtime-configurable (`src/api.ts` + ⚙ settings → localStorage), so paste the tunnel
  URL in-app; no rebuild when the URL changes.
- Build/run on this Mac (JDK 21 + Android SDK at ~/Library/Android/sdk present):
  - `./scripts/build-apk.sh` → `apps/shell/android/app/build/outputs/apk/debug/app-debug.apk` (~4MB)
  - install: `~/Library/Android/sdk/platform-tools/adb install -r <apk>` (USB debugging on the phone).
  - **Only rebuild the APK for shell/design-system/native changes.** Backend (agent/prompts/
    capabilities/orchestrator) changes take effect by restarting the orchestrator — no rebuild.

---

## 9. Run / dev

```bash
pnpm install
pnpm dev                              # orchestrator :8787 + shell :5173 (localhost only)
pnpm --filter @anr/orchestrator dev   # backend only (what the phone needs)
pnpm -r test                          # 68 tests (vitest)
pnpm -r typecheck
pnpm --filter @anr/llm smoke          # verify the GLM-5.2 endpoint
./scripts/tunnel.sh                   # cloudflared tunnel → prints the https URL for the phone ⚙
```

`vite.config.ts` is `host:"localhost"` (LAN off by design — user repeatedly wanted it off).
In-memory capability stores reset on restart (SQLite only persists memory + event_log).

---

## 10. Conventions & gotchas

- `node:sqlite` is loaded via `createRequire` (Vite can't resolve it statically); type via `import type`.
- Keep recursive schemas (UISpec) OUT of LLM-facing tool input schemas — use a loose
  `z.record(z.string(), z.unknown())` for fields like `notes.create.spec` (agent fills them
  programmatically) so the tool schema sent to the LLM stays small.
- Permission gate: destructive/sensitive tools return `confirm`; only `/api/confirm` runs them.
  Any autonomous agent MUST keep going through this gate.
- The preview/automation harness reloads the page on resize → multi-instance state quirks; verify
  state-dependent flows via API, not only screenshots.
- Commit only when asked; this repo currently is `git init` with (likely) no commits — confirm
  before committing.

---

## 11. Post-v1 work (2026-06) — OpenClaw, UI redesign, Mac control app

Everything below was built after the 6 phases. **OpenClaw is now the real product, not a
hand-rolled clone**, and it is the **default engine for web/informational intents**.

### 11.1 UI redesign → light "iOS Liquid Glass"
Reskinned the whole UI from the old dark glassmorphic theme to **light Liquid Glass** (iOS-26 style),
CSS-only (no logic changes):
- `packages/design-system/src/styles.css` — luminous translucent surfaces, specular rim, soft float
  shadow, concentric radii, spring motion.
- `apps/shell/src/shell.css` — light mesh background; a **floating capsule command bar** that content
  scrolls under (input is full-width on its own row, buttons on the row below).
- `apps/shell/index.html` theme-color/color-scheme → light; Android native theme is light too.
- Scroll gotcha: removed `background-attachment:fixed` (mobile jank) and use a generous
  `.shell-canvas` padding-bottom so content clears the taller mobile floating bar.

### 11.2 OpenClaw (real product) — gateway, browser, web crawling
- **What it is now:** the actual **OpenClaw** (openclaw.ai, Peter Steinberger; npm `openclaw`,
  renamed from Clawdbot Jan-2026). It runs as a **local gateway** on `:18789` exposing an
  OpenAI-compatible `/v1/chat/completions`, and runs its own deep agentic loop.
- **Provider side (`@anr/llm`):** `OpenClawProvider` + `createOpenClawFromEnv()` talk to the gateway.
  `.env`: `OPENCLAW_ENABLED=1`, `OPENCLAW_URL=http://127.0.0.1:18789`, `OPENCLAW_MODEL=openclaw`.
  Endpoint requires model `"openclaw"`.
- **Gateway config** (`~/.openclaw/openclaw.json`, edit via `openclaw config set/patch`): `gateway.mode=local`,
  `bind=loopback`, `auth.mode=none`, `http.endpoints.chatCompletions.enabled=true`; model provider
  `models.providers.zai` → **GLM-5.2** via Z.ai (apiKey `${ZAI_API_KEY}`), `agents.defaults.model.primary=zai/glm-5.2`.
- **Browser control = the user's real Brave (existing logins).** Needs the `openclaw-browser-automation`
  ClawHub plugin (the built-in `browser.*` config alone gives the agent no tool → it improvised
  AppleScript→Chrome). `browser.profiles.{brave,user}` both `{ driver:"existing-session",
  cdpUrl:"http://127.0.0.1:9222" }`; gateway env `OPENCLAW_BROWSER_CDP_URLS=http://127.0.0.1:9222`.
  **Brave must be launched with `--remote-debugging-port=9222`** (use `genie-control.sh brave`) for
  OpenClaw to attach. The manual-once-login model avoids Google's automation block; no stored passwords.
- **Tavily web crawling → OpenClaw.** OpenClaw's built-in `web_fetch` gets 403'd; our Tavily-backed
  `web` capability is wired in as an **MCP server**: `mcp.servers.webcrawl = { command:"bash",
  args:["scripts/web-mcp.sh"] }` (the wrapper runs `node --import tsx capabilities/web/src/server.ts`
  from `apps/orchestrator` where tsx resolves, sourcing `.env` for `TAVILY_API_KEY`). Exposed to the
  agent as `webcrawl__web-search` / `webcrawl__web-fetch`. Verify with `openclaw mcp probe`.

### 11.3 Routing — OpenClaw is the default
`Agent.runTurn` now routes on **`!isLocalIntent(text)`** (`packages/agent/src/autonomous.ts`):
- **Fast GLM path:** local-data ops (tasks/calendar/notes·canvas/gallery/memory) + trivial greetings.
- **OpenClaw path (default):** everything else (web/research/current-info/mail) → `runAutonomous()`
  delegates to the gateway, which actively crawls (Brave + Tavily), and we run a **generative visual
  pass** (`generateUI`) on the findings → an infographic canvas (not a wall of text).
- **Graceful fallback** to the normal GLM loop (still has the web cap) if OpenClaw fails/is down.
- Destructive writes still hit the **confirm gate** — `runAutonomous` only researches/synthesizes.
- The shell mirrors `isLocalIntent` to show a "🦞 OpenClaw 작동중" badge + a rotating glow on the
  floating bar. (`AUTONOMOUS_SYSTEM` prompt tells OpenClaw to actively crawl, never use stale knowledge.)

### 11.4 Setup / Credentials / Pinned canvases + working forms
- **Form context** (`design-system`): a Screen provides a value store; inputs (incl. `type:"password"`)
  write by node id; a Button submits the whole map as the action payload → any canvas of Fields+Button
  is a working form. `doAction` merges `{...payload, ...action.args}` (explicit args win, so a 🗑
  button's `{id}` isn't clobbered by empty form fields).
- **Pinned canvases** (notes capability, `seedCanvases()` + `pinned` field): 📌 **초기 설정** (API key,
  language…) and 📌 **OpenClaw 계정** always sort first under a "고정" section.
- **Config capability** (`@anr/state` `createConfigCapability`, in-process): `config.saveSetup` →
  `settings` table; `config.saveCredential`/`deleteCredential`/`listCredentials` → `secrets` table.
  The 📌 OpenClaw 계정 item opens a **live** `config.credentials` view: saved-accounts list + per-row
  🗑 delete + add/update form; passwords never rendered. (⚠️ secrets are plaintext in `data/anr.sqlite`.)
- **Canvas toolbar consistency** (`agent.ts withCanvasToolbar`): generated/OpenClaw canvases get the
  ← 목록 / 🗑 삭제 toolbar on FIRST creation too (id-tagged `canvas-toolbar`, never doubled on reopen).
- **Refine-save fix:** `runAction` returns the note id as `canvasId` for `notes.create/update`; the
  shell `persistCanvas` updates-or-creates so a refined screen always saves.

### 11.5 Genie Control — Mac menu-bar app  (`tools/genie-control/`)
Native Swift `MenuBarExtra` app over `genie-control.sh` to start/stop/status the stack without typing:
**OpenClaw gateway (18789), backend (8787), web shell (5173), Cloudflare tunnel** — plus a `brave`
command (launches Brave debug on 9222), "Open Web App", "Copy Tunnel URL". Build: `./build.sh --install`
→ `~/Applications/Genie Control.app`. Status dots: 🟢 up / ⚪️ down / 🟡 only while actually changing.

### 11.6 Android
Light theme finished: `MainActivity.java` sets DARK system-bar icons, `colors.xml` `anr_bg=#EEF2FB`,
`styles.xml` light bars. APK rebuilt (`scripts/build-apk.sh`). Only **shell/design-system/native**
changes need an APK rebuild; backend + gateway changes are live on restart.

### 11.7 Operational caveats
- The **OpenClaw gateway dies with the launching session** (foreground bg process). For always-on:
  `openclaw daemon install && start` (launchd) — but the service needs `ZAI_API_KEY` in its env (or a
  literal apiKey in config). Today it's brought up by `genie-control.sh` / `gateway run --force`.
- Browser turns need **Brave running on 9222** (`genie-control.sh brave`; quit Brave first if open).
- OpenClaw web/research turns are **slow (~15–90s)** — the trade-off for one consistent crawl path.
- Useful CLIs: `openclaw config get/set/patch`, `openclaw mcp probe/doctor/list/reload`,
  `openclaw skills/plugins list`, `openclaw gateway run --force`.

---

## 12. History (condensed)

Phases 0–5: contracts → GLM-5.2 wired → MCP-ify + 4 seed apps + cross-capability → generative UI +
refine + cache → generated capability + sandbox + permission gate → perf (thinking-off routing) +
SQLite memory + ambient home. Extras: web capability, click-to-open everywhere, calendar month view,
note→**canvas** rename + auto-save generated UI + canvas edit, **Diagram** (AI SVG) fixing
"draw the figure" requests, mobile-portrait optimization, glassmorphic UI overhaul + animations,
**Android APK** (Genie Canvas) + tunnel workflow, app icon/name.

Post-v1 (2026-06, see §11): **light Liquid Glass UI redesign** · **real OpenClaw integration**
(gateway + GLM-5.2 + Brave browser control + Tavily MCP web crawling) · **routing inverted** so
OpenClaw is the default for web/informational intents (local ops stay fast) · setup/credentials/pinned
**canvases + working forms** · refine-save + canvas-toolbar consistency fixes · **Genie Control**
Mac menu-bar app · Android light theme + APK reinstall.
