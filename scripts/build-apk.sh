#!/usr/bin/env bash
# Build the Android debug APK: web build -> Capacitor sync -> Gradle assemble.
# Run from anywhere; resolves the repo root from this script's location.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"

echo "[1/3] building web shell…"
pnpm --filter @anr/shell build

echo "[2/3] syncing Capacitor (web assets -> android)…"
pnpm --filter @anr/shell exec cap sync android

echo "[3/3] assembling debug APK…"
( cd apps/shell/android && ./gradlew assembleDebug --no-daemon )

APK="$ROOT/apps/shell/android/app/build/outputs/apk/debug/app-debug.apk"
echo ""
echo "✅ APK ready: $APK"
echo "   Install on a phone (USB debugging on):  adb install -r \"$APK\""
echo "   Or copy the .apk to the phone and open it."
