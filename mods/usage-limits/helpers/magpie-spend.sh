#!/bin/sh
# Writes today's magpie usage as CSV and exits.
#
# Runs your own `magpie` CLI (`magpie usage --csv today`). The CLI authenticates
# itself. This script reads no tokens or credential files.
#
# Local only: the mod must not run this on another machine. Remotes share spend
# by publishing data/usage-limits.json; they are read with readTextFile.
#
# Exit: 0 = wrote the CSV, 127 = magpie not found, other = magpie failed.
# Override the binary with HERDR_USAGE_MAGPIE_BIN.
#
# Optional first argument: write the CSV there instead of stdout. A full day is
# hundreds of KB; piping that through exec can fill the pipe and never exit,
# which sticks the status-bar refresh. The mod passes a file and reads it back.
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

out="${1:-}"
if [ -n "$out" ]; then
  dir=$(dirname "$out")
  mkdir -p "$dir" || exit 1
  tmp="${out}.tmp"
  "$MAGPIE" usage --csv today >"$tmp" 2>/dev/null
  status=$?
  if [ "$status" -eq 0 ]; then
    mv "$tmp" "$out"
  else
    rm -f "$tmp"
  fi
  exit "$status"
fi

"$MAGPIE" usage --csv today 2>/dev/null
