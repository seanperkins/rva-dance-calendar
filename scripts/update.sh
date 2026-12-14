#!/usr/bin/env bash
# Run the pipeline, then commit and push the data and any auto-repaired extractors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"

# .venv and ~/.local/bin stay in front so playwright and claude work under launchd.
export PATH="$PROJECT_ROOT/.venv/bin:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
PYTHON_BIN="$PROJECT_ROOT/.venv/bin/python"
[[ -x "$PYTHON_BIN" ]] || PYTHON_BIN=python3

# shellcheck disable=SC1091
source "$SCRIPT_DIR/notify.sh"

mkdir -p "$LOG_DIR"
cd "$PROJECT_ROOT"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_FILE"
}

trap 'code=$?; [[ $code -eq 0 ]] || notify_error "RVA Dance" "Update failed (exit $code)" "$LOG_FILE"' EXIT

if ! "$PYTHON_BIN" -c "import playwright" 2>/dev/null; then
  log "ERROR: playwright Python package not installed (pip install playwright)"
  exit 1
fi
if ! command -v claude &>/dev/null; then
  log "WARNING: 'claude' CLI not found — self-healing repair will not work"
fi

status=0
"$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" 2>&1 | tee -a "$LOG_FILE" || status=$?

# A failed run leaves the data alone, but a repaired extractor is still worth keeping.
paths=()
message="Update events $(date +%Y-%m-%d)"
[[ $status -ne 0 ]] || paths+=(site/data)
if [[ -n "$(git status --porcelain -- scripts/extractors/ scripts/sources.json)" ]]; then
  paths+=(scripts/extractors scripts/sources.json)
  message="$message [auto-repair]"
  log "Extractors were auto-repaired"
  notify_error "RVA Dance" "Extractors were auto-repaired; review the commit" "$LOG_FILE"
fi

if [[ ${#paths[@]} -gt 0 ]]; then
  git add -- "${paths[@]}"
  if git diff --cached --quiet -- "${paths[@]}"; then
    log "No changes to commit"
  else
    git commit -m "$message" -- "${paths[@]}"
    git push
    log "Changes committed and pushed"
  fi
fi

[[ $status -eq 0 ]] || log "ERROR: pipeline failed (exit $status)"
exit "$status"
