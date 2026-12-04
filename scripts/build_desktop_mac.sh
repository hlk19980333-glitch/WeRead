#!/usr/bin/env bash
# Build the macOS desktop app (微阅.app / dmg) with Tauri.
# Prerequisites: Rust (rustup), Node.js, Python 3.11+, Xcode Command Line Tools.
# Usage: ./scripts/build_desktop_mac.sh
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DESKTOP="$REPO_ROOT/desktop"

# Make cargo available when installed via rustup.
if [ -d "$HOME/.cargo/bin" ]; then
    export PATH="$HOME/.cargo/bin:$PATH"
fi

# 1) Build the Python sidecar for this machine.
"$REPO_ROOT/scripts/build_sidecar_mac.sh" "$(rustc -vV | awk '/^host:/{print $2}')"

# 2) Build the Tauri app.
cd "$DESKTOP"
if [ ! -d node_modules ]; then
    npm ci
fi
npm run tauri build

echo "Done. See $DESKTOP/src-tauri/target/release/bundle/"
