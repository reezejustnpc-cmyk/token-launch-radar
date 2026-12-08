#!/usr/bin/env bash
# Screenshots for the hand-in: the board, one protocol open, a filtered view, and the phone layout.
# Chromium renders the built page from out/dashboard, so what is captured is what the judge receives.
set -euo pipefail

CHROME="${CHROME:-$HOME/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/out"
TMP="$OUT/.shots"
mkdir -p "$TMP"

shot() { # name width height hash
  local name="$1" w="$2" h="$3" hash="$4"
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --force-device-scale-factor=1 --window-size="$w,$h" --virtual-time-budget=3000 \
    --screenshot="$TMP/$name.png" "file://$OUT/dashboard/index.html$hash" >/dev/null 2>&1
}

shot board 1440 900 ""
shot detail 1440 1000 "#/p/steakhouse-financial"
shot filtered 1440 900 "#/q/lending"
shot narrow 900 1000 "#/p/steakhouse-financial"

# The hand-in copies screenshots/ into out/, so the source tree holds the images that ship.
DEST="$ROOT/screenshots"
rm -rf "$DEST"
mkdir -p "$DEST"
mv "$TMP/board.png" "$DEST/board.png"
mv "$TMP/detail.png" "$DEST/detail.png"
mv "$TMP/filtered.png" "$DEST/filtered.png"
mv "$TMP/narrow.png" "$DEST/narrow.png"
rmdir "$TMP"
ls -l "$DEST"
