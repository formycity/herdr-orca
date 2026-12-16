#!/bin/sh
# Prints Antigravity's quota usage (one JSON object) and exits.
#
# Runs your own `agy` CLI (`agy usage --json`); the CLI authenticates itself.
# This script reads no tokens or credential files.
#
# Exit: 0 = printed the reply, 127 = agy CLI not found, 1 = failed to read usage.
# Override the binary with HERDR_USAGE_AGY_BIN.

if [ -n "${HERDR_USAGE_AGY_BIN:-}" ]; then
  AGY=$(command -v "$HERDR_USAGE_AGY_BIN" 2>/dev/null) || exit 127
else
  AGY=$(command -v agy 2>/dev/null) || {
    if [ -x "$HOME/.local/bin/agy" ]; then
      AGY="$HOME/.local/bin/agy"
    else
      exit 127
    fi
  }
fi

"$AGY" usage --json 2>/dev/null
