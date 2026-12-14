#!/usr/bin/env bash
# Run the pipeline, then commit and push data and any newly auto-repaired extractors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"
LOCK_FILE="$PROJECT_ROOT/.cache/update.flock"
PENDING_REPAIRS_FILE="$PROJECT_ROOT/.cache/pending-repairs.tsv"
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

# Acquire a kernel-enforced, crash-released exclusive lock on FD 9 spanning pipeline + git push.
exec 9>>"$LOCK_FILE"
if ! python3 -c 'import fcntl, sys
try: fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit(1)'; then
  log "ERROR: another update holds $LOCK_FILE"
  exit 1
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

# Capture clean tracked repairable files + digests before the run so pre-existing local edits are never swept in.
before_clean_snap="$(python3 -c '
import hashlib, subprocess
dirty = set(
    line[3:] for line in subprocess.check_output(
        ["git", "status", "--porcelain", "--", "scripts/extractors", "scripts/sources.json"], text=True
    ).splitlines() if line
)
for rel in sorted(subprocess.check_output(
    ["git", "ls-files", "scripts/extractors", "scripts/sources.json"], text=True
).splitlines()):
    if rel in dirty:
        continue
    try:
        digest = hashlib.sha256(open(rel, "rb").read()).hexdigest()
    except OSError:
        continue
    print(f"{rel}\t{digest}")
')"

status=0
"$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" 2>&1 | tee -a "$LOG_FILE" || status=$?

# Record exact post-repair SHA-256 digests for previously clean files modified by the pipeline (even if pipeline exited non-zero).
python3 -c '
import hashlib, os, sys
before = {}
for line in sys.argv[1].splitlines():
    if "\t" in line:
        rel, digest = line.split("\t", 1)
        before[rel] = digest
pending_path = sys.argv[2]
pending = {}
if os.path.exists(pending_path):
    for line in open(pending_path, encoding="utf-8"):
        line = line.rstrip("\n")
        if "\t" in line:
            rel, digest = line.split("\t", 1)
            pending[rel] = digest
changed = False
for rel, old_digest in before.items():
    if not os.path.isfile(rel):
        continue
    new_digest = hashlib.sha256(open(rel, "rb").read()).hexdigest()
    if new_digest != old_digest:
        pending[rel] = new_digest
        changed = True
if changed:
    with open(pending_path, "w", encoding="utf-8") as fh:
        for rel in sorted(pending):
            fh.write(f"{rel}\t{pending[rel]}\n")
' "$before_clean_snap" "$PENDING_REPAIRS_FILE"

if [[ $status -ne 0 ]]; then
  log "ERROR: pipeline failed (exit $status)"
  exit "$status"
fi

paths=(site/data)
message="Update events $(date +%Y-%m-%d)"
repaired_files=()
if [[ -f "$PENDING_REPAIRS_FILE" ]]; then
  while IFS= read -r relpath; do
    [[ -n "$relpath" ]] && repaired_files+=("$relpath")
  done < <(python3 -c '
import hashlib, os, subprocess, sys
pending_path = sys.argv[1]
remaining = {}
for line in open(pending_path, encoding="utf-8"):
    line = line.rstrip("\n")
    if "\t" not in line:
        continue
    rel, expected = line.split("\t", 1)
    if not os.path.isfile(rel):
        continue
    dirty = subprocess.check_output(["git", "status", "--porcelain", "--", rel], text=True).strip()
    if not dirty:
        continue
    actual = hashlib.sha256(open(rel, "rb").read()).hexdigest()
    if actual == expected:
        print(rel)
    else:
        # User modified the file after auto-repair: preserve their edit and drop from pending repairs.
        pass
' "$PENDING_REPAIRS_FILE")
fi

if [[ ${#repaired_files[@]} -gt 0 ]]; then
  paths+=("${repaired_files[@]}")
  message="$message [auto-repair]"
  log "Extractors were auto-repaired: ${repaired_files[*]}"
  notify_error "RVA Dance" "Extractors were auto-repaired; review the commit" "$LOG_FILE"
fi

git add -- "${paths[@]}"
if git diff --cached --quiet -- "${paths[@]}"; then
  log "No new changes to commit"
else
  git commit -m "$message" -- "${paths[@]}"
  git rev-parse HEAD > "$PENDING_PUSH_FILE"
  rm -f "$PENDING_REPAIRS_FILE"
  log "Changes committed"
fi

# Push only when HEAD matches a recorded automation commit, to its exact verified upstream ref.
if [[ -f "$PENDING_PUSH_FILE" ]] && [[ "$(cat "$PENDING_PUSH_FILE" 2>/dev/null || echo "")" == "$(git rev-parse HEAD)" ]]; then
  upstream="$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || true)"
  branch="$(git symbolic-ref --short HEAD 2>/dev/null || true)"
  remote="$(git config --get "branch.${branch}.remote" 2>/dev/null || true)"
  merge_ref="$(git config --get "branch.${branch}.merge" 2>/dev/null || true)"
  if [[ -z "$upstream" || -z "$remote" || -z "$merge_ref" ]]; then
    log "ERROR: no upstream branch configured for push"
    exit 1
  fi
  ahead="$(git rev-list --count "${upstream}..HEAD")"
  if [[ "$ahead" -gt 0 ]]; then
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
    head_sha="$(git rev-parse HEAD)"
    git push "$remote" "${head_sha}:${merge_ref}"
    rm -f "$PENDING_PUSH_FILE"
    log "Changes pushed ($ahead commit(s))"
  else
    rm -f "$PENDING_PUSH_FILE"
  fi
fi
