#!/bin/bash
# Double-click this file to start VOID Studio Manager on macOS.
cd "$(dirname "$0")" || exit 1
clear
echo ""
echo "  Starting VOID Studio Manager..."
echo ""
# Make Node.js installed by the official installer or Homebrew visible
export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js is not installed yet."
  echo "  1. Go to https://nodejs.org and download the LTS version for macOS."
  echo "  2. Install it, then double-click this file again."
  echo ""
  open "https://nodejs.org/en/download" 2>/dev/null
  read -r -p "  Press Enter to close this window..."
  exit 1
fi
node server.js
echo ""
read -r -p "  VOID Studio has stopped. Press Enter to close this window..."
