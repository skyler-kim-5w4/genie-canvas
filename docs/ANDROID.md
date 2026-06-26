# Android app (Capacitor APK + Mac backend)

The Android app is the **shell** wrapped as a native APK (Capacitor). It is a
frontend only — the **orchestrator backend runs on the Mac** and the app talks
to it over the network. You set the backend URL inside the app (⚙︎), so you
never have to rebuild the APK when the tunnel URL changes.

```
 ┌─────────────┐   HTTPS (Cloudflare tunnel)   ┌──────────────────────────┐
 │ Android app │ ───────────────────────────▶ │ Mac: orchestrator :8787  │
 │ (com.anr.   │   /api/turn, /api/action…     │  + MCP servers + sandbox │
 │  shell)     │ ◀─────────────────────────── │  + GLM-5.2 (Z.ai)        │
 └─────────────┘        TurnResult JSON        └──────────────────────────┘
```

## One-time: build the APK

Requirements (already present on this Mac): JDK 21, Android SDK at
`~/Library/Android/sdk` (platform 36 + build-tools), Android Studio.

```bash
./scripts/build-apk.sh
# -> apps/shell/android/app/build/outputs/apk/debug/app-debug.apk  (~4 MB)
```

Install it on the phone, either:
- **USB:** enable Developer Options → USB debugging, then
  `~/Library/Android/sdk/platform-tools/adb install -r <path-to>/app-debug.apk`
- **File:** copy the `.apk` to the phone (AirDrop-style / cloud / cable) and tap
  it to install (allow "install from unknown sources").

(Debug APKs are unsigned for Play Store but install fine for personal use.)

## Each session: run backend + tunnel

1. Start the backend on the Mac:
   ```bash
   pnpm dev        # or: pnpm --filter @anr/orchestrator dev
   ```
2. Expose it over HTTPS:
   ```bash
   brew install cloudflared      # one-time
   ./scripts/tunnel.sh           # prints https://<random>.trycloudflare.com
   ```
3. On the phone, open the **Agent Native Runtime** app → tap **⚙︎** → paste the
   `https://….trycloudflare.com` URL → **저장**. Done — it loads the home screen.

The tunnel URL changes each run (quick tunnel). Just paste the new one into ⚙︎;
no rebuild needed. For a permanent URL, set up a named Cloudflare tunnel with
your own domain (out of scope here).

## Notes & limits

- The **Mac must stay on** with both the orchestrator and the tunnel running.
- CORS is open on the orchestrator (`Access-Control-Allow-Origin: *`), so the
  app's WebView can call it cross-origin.
- The generated-capability **sandbox** runs on the Mac (Node permission model),
  not on the phone — fine, since all backend work happens on the Mac.
- This is a **debug** build. For a shareable signed release APK you'd add a
  keystore and run `assembleRelease` (not set up here).

## Rebuilding after code changes

Only needed when the **shell UI** changes (backend changes don't need a rebuild):
```bash
./scripts/build-apk.sh && adb install -r <path-to>/app-debug.apk
```
