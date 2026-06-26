#!/bin/bash
# Compile GenieControl.swift and bundle it into "Genie Control.app".
# Usage: ./build.sh        → builds into this folder
#        ./build.sh --install → also copies the app into ~/Applications
set -euo pipefail
cd "$(dirname "$0")"

APP="Genie Control.app"
BIN="GenieControl"

echo "→ compiling ($(swiftc --version | head -1))"
swiftc -parse-as-library -O GenieControl.swift -o "$BIN" \
  -framework SwiftUI -framework AppKit

echo "→ bundling $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
mv "$BIN" "$APP/Contents/MacOS/$BIN"

cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Genie Control</string>
  <key>CFBundleDisplayName</key><string>Genie Control</string>
  <key>CFBundleIdentifier</key><string>com.anr.genie-control</string>
  <key>CFBundleVersion</key><string>1.0</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleExecutable</key><string>GenieControl</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <!-- menu-bar-only agent: no Dock icon, no main window -->
  <key>LSUIElement</key><true/>
</dict>
</plist>
PLIST

# Ad-hoc sign so Gatekeeper lets a locally-built app run.
codesign --force --deep --sign - "$APP" >/dev/null 2>&1 || true

echo "✓ built: $(pwd)/$APP"
if [ "${1:-}" = "--install" ]; then
  mkdir -p "$HOME/Applications"
  rm -rf "$HOME/Applications/$APP"
  cp -R "$APP" "$HOME/Applications/$APP"
  echo "✓ installed: $HOME/Applications/$APP"
fi
