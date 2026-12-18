#!/usr/bin/env bash
# Install or update FondPeace AI Agent (.vsix) directly from GitHub Releases.
set -euo pipefail

VSIX_URL="https://github.com/jastfan/Fondpeace/releases/latest/download/fondpeace-agent.vsix"
TMP_VSIX="$(mktemp -t fondpeace-agent.XXXXXX).vsix"
trap 'rm -f "$TMP_VSIX"' EXIT

echo "Downloading FondPeace extension from GitHub Releases..."
curl -fsSL "$VSIX_URL" -o "$TMP_VSIX"

installed=0
for cli in code cursor codium; do
  if command -v "$cli" >/dev/null 2>&1; then
    echo "Installing FondPeace into $cli..."
    "$cli" --install-extension "$TMP_VSIX" --force && installed=1
  fi
done

if [ "$installed" -eq 0 ]; then
  echo "No code/cursor/codium CLI found in PATH."
  echo "Download directly: https://github.com/jastfan/Fondpeace/releases/latest"
  exit 1
fi

echo "Done! Press Ctrl+L inside your editor to launch FondPeace."
