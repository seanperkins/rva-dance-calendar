#!/usr/bin/env bash
# Run the pipeline, then commit and push configured generated data and verified auto-repaired extractors.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"
LOG_DIR="$HOME/.local/log"
LOG_FILE="$LOG_DIR/rva-dance-calendar.log"
LOCK_FILE="$PROJECT_ROOT/.cache/update.flock"
PENDING_REPAIRS_FILE="$PROJECT_ROOT/.cache/pending-repairs.tsv"
PENDING_PUSH_FILE="$PROJECT_ROOT/.cache/pending-push.tsv"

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

# Capture eligible tracked repairable files + digests before the run.
# Files are eligible if clean in git OR if their current digest still matches a prior pending auto-repair.
before_eligible_snap="$(python3 -c '
import hashlib, os, subprocess, sys
pending_path = sys.argv[1]
pending = {}
if os.path.exists(pending_path):
    for line in open(pending_path, encoding="utf-8"):
        line = line.rstrip("\n")
        if "\t" in line:
            rel, digest = line.split("\t", 1)
            pending[rel] = digest
dirty = set(
    line[3:] for line in subprocess.check_output(
        ["git", "status", "--porcelain", "--", "scripts/extractors", "scripts/sources.json"], text=True
    ).splitlines() if line
)
for rel in sorted(subprocess.check_output(
    ["git", "ls-files", "scripts/extractors", "scripts/sources.json"], text=True
).splitlines()):
    if not os.path.isfile(rel):
        continue
    digest = hashlib.sha256(open(rel, "rb").read()).hexdigest()
    if rel not in dirty or pending.get(rel) == digest:
        print(f"{rel}\t{digest}")
' "$PENDING_REPAIRS_FILE")"

status=0
"$PYTHON_BIN" "$SCRIPT_DIR/run_pipeline.py" 2>&1 | tee -a "$LOG_FILE" || status=$?

# Record exact post-repair SHA-256 digests for eligible files modified by the pipeline (even on failure).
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
' "$before_eligible_snap" "$PENDING_REPAIRS_FILE"

if [[ $status -ne 0 ]]; then
  log "ERROR: pipeline failed (exit $status)"
  exit "$status"
fi

# Build explicit list of configured generated outputs from scripts/calendar_config.py and scripts/sources.json
# so unrelated files under site/data/ (like notes.txt or personal.ics) are never staged or committed.
data_paths=()
while IFS= read -r relpath; do
  [[ -n "$relpath" ]] && data_paths+=("$relpath")
done < <(python3 -c '
import ast, json, os, sys

known = [
    "site/data/events.json",
    "site/data/venues.json",
    "site/data/health.json",
    "site/data/feeds.json",
]

# Read exact configured ICS filenames and rss_file from scripts/calendar_config.py without needing core imports.
rss_file = "feed.rss"
ics_files = []
try:
    tree = ast.parse(open("scripts/calendar_config.py", encoding="utf-8").read())
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
            if node.func.id == "FeedSpec":
                if len(node.args) >= 3 and isinstance(node.args[2], ast.Constant) and isinstance(node.args[2].value, str):
                    ics_files.append(node.args[2].value)
                for kw in node.keywords:
                    if kw.arg == "file" and isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str):
                        ics_files.append(kw.value.value)
            elif node.func.id == "VerticalConfig":
                for kw in node.keywords:
                    if kw.arg == "rss_file" and isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, str):
                        rss_file = kw.value.value
except OSError:
    pass

known.append(f"site/data/{rss_file}")
for name in ics_files:
    known.append(f"site/data/{name}")

try:
    sources = json.load(open("scripts/sources.json", encoding="utf-8"))
except OSError:
    sources = []
for src in sources:
    sid = src.get("id")
    if isinstance(sid, str) and sid:
        known.append(f"site/data/sources/{sid}.json")

seen = set()
for p in known:
    if p not in seen and os.path.isfile(p):
        seen.add(p)
        print(p)
')

repaired_files=()
if [[ -f "$PENDING_REPAIRS_FILE" ]]; then
  while IFS= read -r relpath; do
    [[ -n "$relpath" ]] && repaired_files+=("$relpath")
  done < <(python3 -c '
import hashlib, os, subprocess, sys
pending_path = sys.argv[1]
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
' "$PENDING_REPAIRS_FILE")
fi

# Stage only configured generated outputs and digest-verified repairs, then verify staged repair blobs
# directly from the Git index before committing strictly from the index (never re-reading worktree bytes).
paths=("${data_paths[@]}")
message="Update events $(date +%Y-%m-%d)"
if [[ ${#repaired_files[@]} -gt 0 ]]; then
  paths+=("${repaired_files[@]}")
  message="$message [auto-repair]"
fi

if ! git diff --cached --quiet; then
  log "ERROR: pre-existing staged changes in index; refusing to commit"
  exit 1
fi

if [[ ${#paths[@]} -gt 0 ]]; then
  git add -- "${paths[@]}"
fi

if [[ ${#repaired_files[@]} -gt 0 ]]; then
  if ! python3 -c '
import hashlib, subprocess, sys
pending = {}
for line in open(sys.argv[1], encoding="utf-8"):
    line = line.rstrip("\n")
    if "\t" in line:
        rel, digest = line.split("\t", 1)
        pending[rel] = digest
for rel in sys.argv[2:]:
    staged = subprocess.check_output(["git", "show", f":{rel}"])
    if hashlib.sha256(staged).hexdigest() != pending.get(rel):
        sys.exit(1)
' "$PENDING_REPAIRS_FILE" "${repaired_files[@]}"; then
    git reset -q HEAD -- "${paths[@]}"
    log "ERROR: repaired file changed while staging; aborting commit to preserve local edits"
    exit 1
  fi
fi

if git diff --cached --quiet; then
  log "No new changes to commit"
else
  git commit -m "$message"
  commit_sha="$(git rev-parse HEAD)"
  commit_branch="$(git symbolic-ref --short HEAD 2>/dev/null || true)"
  commit_remote="$(git config --get "branch.${commit_branch}.remote" 2>/dev/null || true)"
  commit_merge_ref="$(git config --get "branch.${commit_branch}.merge" 2>/dev/null || true)"
  if [[ ${#repaired_files[@]} -gt 0 ]]; then
    log "Extractors were auto-repaired: ${repaired_files[*]}"
    notify_error "RVA Dance" "Extractors were auto-repaired; review the commit" "$LOG_FILE"
  fi
  printf '%s\t%s\t%s\t%s\n' "$commit_sha" "$commit_branch" "$commit_remote" "$commit_merge_ref" > "$PENDING_PUSH_FILE"
  rm -f "$PENDING_REPAIRS_FILE"
  log "Changes committed"
fi

# Pin the exact pending (SHA, branch, remote, merge_ref) once; refuse branch-mismatched retries without deleting the marker.
if [[ -f "$PENDING_PUSH_FILE" ]]; then
  IFS=$'\t' read -r target_sha pending_branch pending_remote pending_merge_ref < "$PENDING_PUSH_FILE" || true
  if [[ -n "${target_sha:-}" ]] && git rev-parse --verify --quiet "${target_sha}^{commit}" >/dev/null; then
    current_branch="$(git symbolic-ref --short HEAD 2>/dev/null || true)"
    if [[ -n "${pending_branch:-}" && "$current_branch" != "$pending_branch" ]]; then
      log "Skipping pending push for branch $pending_branch while on $current_branch"
      exit 0
    fi
    upstream="$(git rev-parse --abbrev-ref --symbolic-full-name "${pending_branch}@{u}" 2>/dev/null || true)"
    remote="${pending_remote:-$(git config --get "branch.${current_branch}.remote" 2>/dev/null || true)}"
    merge_ref="${pending_merge_ref:-$(git config --get "branch.${current_branch}.merge" 2>/dev/null || true)}"
    if [[ -z "$upstream" || -z "$remote" || -z "$merge_ref" ]]; then
      log "ERROR: no upstream branch configured for push"
      exit 1
    fi
    ahead="$(git rev-list --count "${upstream}..${target_sha}")"
    if [[ "$ahead" -gt 0 ]]; then
      if ! python3 -c '
import re, subprocess, sys
upstream, target_sha = sys.argv[1], sys.argv[2]
shas = subprocess.check_output(["git", "rev-list", f"{upstream}..{target_sha}"], text=True).splitlines()
for sha in shas:
    subject = subprocess.check_output(["git", "log", "-1", "--format=%s", sha], text=True).strip()
    if not re.match(r"^Update events \d{4}-\d{2}-\d{2}( \[auto-repair\])?$", subject):
        sys.exit(1)
    files = subprocess.check_output(["git", "diff-tree", "--no-commit-id", "--name-only", "-r", sha], text=True).splitlines()
    for f in files:
        if not (f.startswith("site/data/") or f.startswith("scripts/extractors/") or f == "scripts/sources.json"):
            sys.exit(1)
' "$upstream" "$target_sha"; then
        log "ERROR: unverified non-automation commit ahead of $upstream; refusing to push"
        exit 1
      fi
      git push --no-follow-tags "$remote" "${target_sha}:${merge_ref}"
      rm -f "$PENDING_PUSH_FILE"
      log "Changes pushed ($ahead commit(s))"
    else
      rm -f "$PENDING_PUSH_FILE"
    fi
  fi
fi
