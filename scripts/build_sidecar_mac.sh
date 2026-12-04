#!/usr/bin/env bash
# Build the Python sidecar (gzhreader-core) for macOS.
# Usage: ./scripts/build_sidecar_mac.sh [target-triple]
#   default target: derived from `uname -m` (aarch64 or x86_64 Apple Silicon / Intel)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [ -n "${1:-}" ]; then
    TARGET_TRIPLE="$1"
else
    case "$(uname -m)" in
        arm64)  TARGET_TRIPLE="aarch64-apple-darwin" ;;
        x86_64) TARGET_TRIPLE="x86_64-apple-darwin" ;;
        *) echo "Unsupported macOS architecture: $(uname -m)" >&2; exit 1 ;;
    esac
fi

PYTHON="${PYTHON:-python3}"

# Prefer a project venv if it exists.
if [ -x "$REPO_ROOT/.venv/bin/python" ]; then
    PYTHON="$REPO_ROOT/.venv/bin/python"
fi

DIST="$REPO_ROOT/build/sidecar-dist"
WORK="$REPO_ROOT/build/sidecar-work"
SPEC="$REPO_ROOT/build/sidecar-spec"
BINARY_DIR="$REPO_ROOT/desktop/src-tauri/binaries"
mkdir -p "$DIST" "$WORK" "$SPEC" "$BINARY_DIR"

"$PYTHON" -m pip install --quiet -e "$REPO_ROOT[build]" 2>/dev/null || \
    "$PYTHON" -m pip install --quiet pyinstaller>=6.12

"$PYTHON" -m PyInstaller \
    --noconfirm \
    --clean \
    --onefile \
    --console \
    --name "gzhreader-core" \
    --paths "$REPO_ROOT/src" \
    --collect-all readability \
    --collect-all chardet \
    --collect-all tzdata \
    --hidden-import playwright.sync_api \
    --distpath "$DIST" \
    --workpath "$WORK" \
    --specpath "$SPEC" \
    "$REPO_ROOT/src/gzhreader_core/sidecar.py"

TARGET="$BINARY_DIR/gzhreader-core-$TARGET_TRIPLE"
cp -f "$DIST/gzhreader-core" "$TARGET"
chmod +x "$TARGET"
echo "Sidecar generated: $TARGET"
