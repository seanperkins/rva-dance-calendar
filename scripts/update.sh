#!/usr/bin/env bash
# Run the pipeline, then commit and push data and any newly auto-repaired extractors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"
LOCK_DIR="$PROJECT_ROOT/.cache/update.lock"

# .venv and ~/.local/bin stay in front so playwright and claude work under launchd.
export PATH="$PROJECT_ROOT/.venv/bin:$HOME/.local/bin:$HOME/.claude/local:$HOME/.npm-global/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
PYTHON_BIN="$PROJECT_ROOT/.venv/bin/python"
[[ -x "$PYTHON_BIN" ]] || PYTHON_BIN=python3

# shellcheck disable=SC1091
source "$SCRIPT_DIR/notify.sh"

mkdir -p "$LOG_DIR" "$PROJECT_ROOT/.cache"
cd "$PROJECT_ROOT"

log() {
  echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG_FILE"
}

lock_held=0
cleanup() {
  local code=$?
  if [[ "$lock_held" -eq 1 ]]; then
    rm -rf "$LOCK_DIR"
  fi
  if [[ $code -ne 0 ]]; then
    notify_error "RVA Dance" "Update failed (exit $code)" "$LOG_FILE"
  fi
}
trap cleanup EXIT

# Serialize the entire update from pipeline execution through git push.
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  stale=0
  if [[ -f "$LOCK_DIR/pid" ]]; then
    old_pid="$(cat "$LOCK_DIR/pid" 2>/dev/null || echo "")"
    if [[ -n "$old_pid" ]] && ! kill -0 "$old_pid" 2>/dev/null; then
      stale=1
    fi
  fi
  if [[ "$stale" -eq 1 ]]; then
    rm -rf "$LOCK_DIR"
    mkdir "$LOCK_DIR" 2>/dev/null || { log "ERROR: another update holds $LOCK_DIR"; exit 1; }
  else
    log "ERROR: another update holds $LOCK_DIR"
    exit 1
  fi
fi
lock_held=1
printf '%s\n' "$$" > "$LOCK_DIR/pid"

if ! "$PYTHON_BIN" -c "import playwright" 2>/dev/null; then
  log "ERROR: playwright Python package not installed (pip install playwright)"
  exit 1
fi
if ! command -v claude &>/dev/null; then
  log "WARNING: 'claude' CLI not found — self-healing repair will not work"
fi

# Snapshot tracked extractor/source digests before the run so unrelated local edits are never committed.
before_repairs="$(git diff --raw -- scripts/extractors/ scripts/sources.json || true)"

status=0
"$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" 2>&1 | tee -a "$LOG_FILE" || status=$?
if [[ $status -ne 0 ]]; then
  log "ERROR: pipeline failed (exit $status)"
  exit "$status"
fi

paths=(site/data)
message="Update events $(date +%Y-%m-%d)"
after_repairs="$(git diff --raw -- scripts/extractors/ scripts/sources.json || true)"
if [[ "$after_repairs" != "$before_repairs" ]]; then
  repaired_files=()
  while IFS= read -r relpath; do
    [[ -n "$relpath" ]] && repaired_files+=("$relpath")
  done < <(comm -13 <(printf '%s\n' "$before_repairs" | awk 'NF{print $NF}' | sort) \
                     <(printf '%s\n' "$after_repairs" | awk 'NF{print $NF}' | sort))
  if [[ ${#repaired_files[@]} -gt 0 ]]; then
    paths+=("${repaired_files[@]}")
    message="$message [auto-repair]"
    log "Extractors were auto-repaired: ${repaired_files[*]}"
    notify_error "RVA Dance" "Extractors were auto-repaired; review the commit" "$LOG_FILE"
  fi
fi

git add -- "${paths[@]}"
if git diff --cached --quiet -- "${paths[@]}"; then
  log "No new changes to commit"
else
  git commit -m "$message" -- "${paths[@]}"
  log "Changes committed"
fi

# Push new commits or retry any previously stranded commit ahead of upstream.
ahead="$(git rev-list --count '@{u}..HEAD' 2>/dev/null || echo 0)"
if [[ "$ahead" -gt 0 ]]; then
  git push
  log "Changes pushed ($ahead commit(s))"
fi
