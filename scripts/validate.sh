#!/usr/bin/env bash
# Usage: ./scripts/validate.sh <json-file> [previous-events.json]
# Exit 0 on success, non-zero on failure. Checks live in rva_calendar_core.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
PYTHON_BIN="$PROJECT_ROOT/.venv/bin/python"
[[ -x "$PYTHON_BIN" ]] || PYTHON_BIN=python3

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 <json-file> [previous-events.json]" >&2
  exit 1
fi
if [[ ! -f "$1" ]]; then
  echo "ERROR: File not found: $1" >&2
  exit 1
fi

args=("$1")
if [[ -n "${2:-}" ]]; then
  if [[ -f "$2" ]]; then
    args+=("$2")
  else
    echo "WARNING: Previous file not found: $2 — skipping regression check" >&2
  fi
fi

exec "$PYTHON_BIN" "$SCRIPT_DIR/validate.py" --profile dance --require-array --strict "${args[@]}"
