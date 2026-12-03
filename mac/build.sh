#!/bin/bash
# Builds AlfredLite.app into mac/build. `./build.sh --install` also copies it to ~/Applications and starts it.
set -euo pipefail
cd "$(dirname "$0")"
APP=build/AlfredLite.app
mkdir -p build
rm -rf "$APP" && mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
ARCH=$(uname -m)
# swiftc directly (no Xcode project needed; the Command Line Tools are enough). Some Command Line Tools installs ship a
# module map that defines SwiftBridging twice and stalls the compile; the overlay hides it.
OVERLAY=()
if [ -f /Library/Developer/CommandLineTools/usr/include/swift/module.modulemap ]; then
  mkdir -p build/toolfix && : > build/toolfix/empty.modulemap
  cat > build/toolfix/overlay.yaml <<YAML
{ "version": 0, "case-sensitive": "false",
  "roots": [ { "name": "/Library/Developer/CommandLineTools/usr/include/swift", "type": "directory",
    "contents": [ { "name": "module.modulemap", "type": "file", "external-contents": "$PWD/build/toolfix/empty.modulemap" } ] } ] }
YAML
  OVERLAY=(-vfsoverlay build/toolfix/overlay.yaml)
fi
swiftc -O -swift-version 5 "${OVERLAY[@]}" -target "$ARCH-apple-macos15.0" Sources/Alfred/*.swift -o "$APP/Contents/MacOS/AlfredLite"
cp Info.plist "$APP/Contents/Info.plist"
[ -f AppIcon.icns ] && cp AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
# Ad-hoc signature: fine for your own Mac (macOS may ask for Reminders again after a rebuild).
codesign --force --sign - "$APP" >/dev/null 2>&1
echo "Built $PWD/$APP"
if [ "${1:-}" = "--install" ]; then
  pkill -x AlfredLite 2>/dev/null || true
  mkdir -p ~/Applications && rm -rf ~/Applications/AlfredLite.app && cp -R "$APP" ~/Applications/AlfredLite.app
  open ~/Applications/AlfredLite.app
  echo "Installed and started ~/Applications/AlfredLite.app"
fi
