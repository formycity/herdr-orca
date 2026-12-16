#!/bin/sh
# Prints today's magpie usage as CSV and exits.
#
# Runs your own `magpie` CLI (`magpie usage --csv today`). The CLI authenticates
# itself. This script reads no tokens or credential files.
#
# Local only: the mod must not run this on another machine. Remotes share spend
# by publishing data/usage-limits.json; they are read with readTextFile.
#
# Exit: 0 = printed the CSV, 127 = magpie not found, other = magpie failed.
# Override the binary with HERDR_USAGE_MAGPIE_BIN.
if [ -n "${HERDR_USAGE_MAGPIE_BIN:-}" ]; then
  MAGPIE=$(command -v "$HERDR_USAGE_MAGPIE_BIN" 2>/dev/null) || exit 127
else
  MAGPIE=$(command -v magpie 2>/dev/null) || {
    if [ -x "$HOME/.local/bin/magpie" ]; then
      MAGPIE="$HOME/.local/bin/magpie"
    else
      exit 127
    fi
  }
fi

"$MAGPIE" usage --csv today 2>/dev/null
