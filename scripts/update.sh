#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# update.sh — Main orchestrator for the RVA Dance Calendar pipeline
#
# Scrapes all sources via Playwright + JS extractors (scrape.py), validates,
# merges into events.json, and commits/pushes to git.
# =============================================================================

# ─── Configuration ───────────────────────────────────────────────────────────

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SOURCES_DIR="$PROJECT_ROOT/site/data/sources"
EVENTS_FILE="$PROJECT_ROOT/site/data/events.json"
LOCKDIR="/tmp/rva-dance-calendar.lock"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"
SCRAPE_LOG="$PROJECT_ROOT/scrape.log"
STALE_LOCK_SECONDS=3600  # 1 hour

# ─── PATH Setup ──────────────────────────────────────────────────────────────

export PATH="$HOME/.claude/local:$HOME/.npm-global/bin:/usr/local/bin:/opt/homebrew/bin:$PATH"

# ─── Logging ─────────────────────────────────────────────────────────────────

mkdir -p "$LOG_DIR"

log() {
  local timestamp
  timestamp="$(date '+%Y-%m-%d %H:%M:%S')"
  echo "[$timestamp] $*" | tee -a "$LOG_FILE"
}

# ─── Dependency Check ────────────────────────────────────────────────────────

for cmd in jq python3; do
  if ! command -v "$cmd" &>/dev/null; then
    log "ERROR: Required command '$cmd' not found in PATH"
    exit 1
  fi
done

if ! python3 -c "import playwright" 2>/dev/null; then
  log "ERROR: playwright Python package not installed (pip install playwright)"
  exit 1
fi

if ! command -v claude &>/dev/null; then
  log "WARNING: 'claude' CLI not found — self-healing repair will not work"
fi

log "All dependencies found"

# ─── Lockfile ────────────────────────────────────────────────────────────────

cleanup() {
  if [[ -d "$LOCKDIR" ]]; then
    rmdir "$LOCKDIR" 2>/dev/null || true
    log "Lock released"
  fi
}

trap cleanup EXIT

# Staleness check: if lock is older than 1 hour, remove it
if [[ -d "$LOCKDIR" ]]; then
  lock_age=0
  if [[ "$(uname)" == "Darwin" ]]; then
    lock_created=$(stat -f '%m' "$LOCKDIR" 2>/dev/null || echo 0)
  else
    lock_created=$(stat -c '%Y' "$LOCKDIR" 2>/dev/null || echo 0)
  fi
  now=$(date +%s)
  lock_age=$(( now - lock_created ))

  if [[ "$lock_age" -gt "$STALE_LOCK_SECONDS" ]]; then
    log "WARNING: Removing stale lock (age: ${lock_age}s)"
    rmdir "$LOCKDIR" 2>/dev/null || true
  fi
fi

if ! mkdir "$LOCKDIR" 2>/dev/null; then
  log "ERROR: Another instance is already running (lock exists: $LOCKDIR)"
  exit 1
fi

log "Lock acquired"

# ─── Ensure directories exist ────────────────────────────────────────────────

mkdir -p "$SOURCES_DIR"

# ─── Scraping via Playwright + JS extractors ─────────────────────────────

log "Starting scrape via scrape.py"

cd "$PROJECT_ROOT"

scrape_exit=0
python3 "$SCRIPT_DIR/scrape.py" 2>>"$SCRAPE_LOG" || scrape_exit=$?

if [[ "$scrape_exit" -ne 0 ]]; then
  log "WARNING: scrape.py exited with code $scrape_exit (some sources may have failed)"
fi

log "Scraping complete"

# ─── Merge ───────────────────────────────────────────────────────────────────

log "Running merge..."

# Save a backup of previous events.json for regression check
PREV_EVENTS=""
if [[ -f "$EVENTS_FILE" ]]; then
  PREV_EVENTS="$EVENTS_FILE.prev"
  cp "$EVENTS_FILE" "$PREV_EVENTS"
fi

if ! python3 "$SCRIPT_DIR/merge.py"; then
  log "ERROR: merge.py failed"
  # Restore previous events.json if we had a backup
  if [[ -n "$PREV_EVENTS" && -f "$PREV_EVENTS" ]]; then
    mv "$PREV_EVENTS" "$EVENTS_FILE"
  fi
  exit 1
fi

log "Merge complete"

# ─── Regression Check ────────────────────────────────────────────────────────

log "Running regression check on merged events.json..."

# merge.py writes {lastUpdated, events} — validate.sh expects an array,
# so extract the events array for validation
EVENTS_ARRAY_TMP="$EVENTS_FILE.validate.tmp"
jq '.events' "$EVENTS_FILE" > "$EVENTS_ARRAY_TMP"

validate_args=("$EVENTS_ARRAY_TMP")
if [[ -n "$PREV_EVENTS" && -f "$PREV_EVENTS" ]]; then
  # Extract events array from previous file too if it has the wrapper format
  PREV_ARRAY_TMP="$EVENTS_FILE.prev_array.tmp"
  if jq -e '.events' "$PREV_EVENTS" &>/dev/null; then
    jq '.events' "$PREV_EVENTS" > "$PREV_ARRAY_TMP"
  else
    cp "$PREV_EVENTS" "$PREV_ARRAY_TMP"
  fi
  validate_args+=("$PREV_ARRAY_TMP")
fi

if ! "$SCRIPT_DIR/validate.sh" "${validate_args[@]}"; then
  log "ERROR: Regression check failed on merged events.json"
  # Restore previous events.json
  if [[ -n "$PREV_EVENTS" && -f "$PREV_EVENTS" ]]; then
    mv "$PREV_EVENTS" "$EVENTS_FILE"
  fi
  rm -f "$EVENTS_ARRAY_TMP" "${PREV_ARRAY_TMP:-}"
  exit 1
fi

rm -f "$EVENTS_ARRAY_TMP" "${PREV_ARRAY_TMP:-}" "$PREV_EVENTS"

log "Regression check passed"

# ─── ICS Feed ────────────────────────────────────────────────────────────────

log "Geocoding any new venues..."

if ! python3 "$SCRIPT_DIR/geocode.py"; then
  log "WARNING: geocode.py failed — map view may miss new venues"
fi

log "Generating calendar.ics..."

if ! python3 "$SCRIPT_DIR/generate_ics.py"; then
  log "WARNING: generate_ics.py failed — ICS feed will be stale"
fi

log "Generating feed.rss..."

if ! python3 "$SCRIPT_DIR/generate_rss.py"; then
  log "WARNING: generate_rss.py failed — RSS feed will be stale"
fi

# ─── Git Commit and Push ────────────────────────────────────────────────────

log "Committing changes..."

cd "$PROJECT_ROOT"
git add site/data/

if git diff --cached --quiet; then
  log "No changes to commit"
else
  git commit -m "Update events $(date +%Y-%m-%d)"
  log "Changes committed"

  git push
  log "Changes pushed"
fi

# ─── Done ────────────────────────────────────────────────────────────────────

log "Pipeline complete at $(date '+%Y-%m-%d %H:%M:%S')"
