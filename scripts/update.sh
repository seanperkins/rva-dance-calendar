#!/usr/bin/env bash
# Run the pipeline, then commit and push data and any newly auto-repaired extractors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"
LOCK_FILE="$PROJECT_ROOT/.cache/update.lock"
PENDING_REPAIRS_FILE="$PROJECT_ROOT/.cache/pending-repairs.txt"
PENDING_PUSH_FILE="$PROJECT_ROOT/.cache/pending-push.sha"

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

# Acquire a kernel-enforced, crash-released exclusive lock spanning pipeline + git publish.
if [[ "${RVA_UPDATE_LOCK_PATH:-}" != "$LOCK_FILE" ]]; then
  exec python3 -c '
import fcntl, os, sys
lock_path = sys.argv[1]
os.makedirs(os.path.dirname(lock_path), exist_ok=True)
fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o644)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.stderr.write(f"ERROR: another update holds {lock_path}\n")
    sys.exit(1)
os.set_inheritable(fd, True)
os.environ["RVA_UPDATE_LOCK_PATH"] = lock_path
os.execvp(sys.argv[2], sys.argv[2:])
' "$LOCK_FILE" "$0" "$@"
fi

cleanup() {
  local code=$?
  if [[ $code -ne 0 ]]; then
    notify_error "RVA Dance" "Update failed (exit $code)" "$LOG_FILE"
  fi
}
trap cleanup EXIT

if ! "$PYTHON_BIN" -c "import playwright" 2>/dev/null; then
  log "ERROR: playwright Python package not installed (pip install playwright)"
  exit 1
fi
if ! command -v claude &>/dev/null; then
  log "WARNING: 'claude' CLI not found — self-healing repair will not work"
fi

# Snapshot tracked extractor/source digests before the run so only pipeline-made repairs are tracked.
snapshot_repairables() {
  python3 -c '
import hashlib, subprocess, sys
files = subprocess.check_output(
    ["git", "ls-files", "scripts/extractors", "scripts/sources.json"], text=True
).splitlines()
for rel in sorted(files):
    try:
        digest = hashlib.sha256(open(rel, "rb").read()).hexdigest()
    except OSError:
        digest = "MISSING"
    print(f"{rel}\t{digest}")
'
}

before_snap="$(snapshot_repairables)"

status=0
"$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" 2>&1 | tee -a "$LOG_FILE" || status=$?

after_snap="$(snapshot_repairables)"
if [[ "$after_snap" != "$before_snap" ]]; then
  while IFS= read -r relpath; do
    [[ -n "$relpath" ]] || continue
    if [[ ! -f "$PENDING_REPAIRS_FILE" ]] || ! grep -Fxq "$relpath" "$PENDING_REPAIRS_FILE"; then
      printf '%s\n' "$relpath" >> "$PENDING_REPAIRS_FILE"
    fi
  done < <(comm -13 <(printf '%s\n' "$before_snap" | sort) <(printf '%s\n' "$after_snap" | sort) | cut -f1)
fi

if [[ $status -ne 0 ]]; then
  log "ERROR: pipeline failed (exit $status)"
  exit "$status"
fi

paths=(site/data)
message="Update events $(date +%Y-%m-%d)"
repaired_files=()
if [[ -f "$PENDING_REPAIRS_FILE" ]]; then
  while IFS= read -r relpath; do
    [[ -n "$relpath" ]] || continue
    if [[ -n "$(git status --porcelain -- "$relpath")" ]]; then
      repaired_files+=("$relpath")
    fi
  done < "$PENDING_REPAIRS_FILE"
fi

if [[ ${#repaired_files[@]} -gt 0 ]]; then
  paths+=("${repaired_files[@]}")
  message="$message [auto-repair]"
  log "Extractors were auto-repaired: ${repaired_files[*]}"
  notify_error "RVA Dance" "Extractors were auto-repaired; review the commit" "$LOG_FILE"
fi

committed=0
git add -- "${paths[@]}"
if git diff --cached --quiet -- "${paths[@]}"; then
  log "No new changes to commit"
else
  git commit -m "$message" -- "${paths[@]}"
  git rev-parse HEAD > "$PENDING_PUSH_FILE"
  rm -f "$PENDING_REPAIRS_FILE"
  committed=1
  log "Changes committed"
fi

# Push only verified automation-owned commits (including retries of a stranded automation commit).
should_push=0
if [[ "$committed" -eq 1 ]]; then
  should_push=1
elif [[ -f "$PENDING_PUSH_FILE" ]]; then
  pending_sha="$(cat "$PENDING_PUSH_FILE" 2>/dev/null || echo "")"
  if [[ -n "$pending_sha" ]] && [[ "$(git rev-parse HEAD)" == "$pending_sha" ]]; then
    should_push=1
  fi
fi

if [[ "$should_push" -eq 1 ]]; then
  upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)"
  if [[ -z "$upstream" ]]; then
    log "ERROR: no upstream branch configured for push"
    exit 1
  fi
  ahead="$(git rev-list --count "${upstream}..HEAD")"
  if [[ "$ahead" -gt 0 ]]; then
    # Verify every commit between upstream and HEAD is automation-owned before pushing.
    if ! python3 -c '
import re, subprocess, sys
upstream = sys.argv[1]
shas = subprocess.check_output(["git", "rev-list", f"{upstream}..HEAD"], text=True).splitlines()
for sha in shas:
    subject = subprocess.check_output(["git", "log", "-1", "--format=%s", sha], text=True).strip()
    if not re.match(r"^Update events \d{4}-\d{2}-\d{2}( \[auto-repair\])?$", subject):
        sys.exit(1)
    files = subprocess.check_output(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", sha], text=True).splitlines()
    for f in files:
        if not (f.startswith("site/data/") or f.startswith("scripts/extractors/") or f == "scripts/sources.json"):
            sys.exit(1)
' "$upstream"; then
      log "ERROR: unverified non-automation commit ahead of $upstream; refusing to push"
      exit 1
    fi
    git push
    rm -f "$PENDING_PUSH_FILE"
    log "Changes pushed ($ahead commit(s))"
  else
    rm -f "$PENDING_PUSH_FILE"
  fi
fi
