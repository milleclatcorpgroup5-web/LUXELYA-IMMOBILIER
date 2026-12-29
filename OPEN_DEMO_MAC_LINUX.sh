#!/usr/bin/env bash
set -e
if command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$(dirname "$0")/index.html"
elif command -v open >/dev/null 2>&1; then
  open "$(dirname "$0")/index.html"
else
  echo "Ouvrez index.html avec Google Chrome."
fi
