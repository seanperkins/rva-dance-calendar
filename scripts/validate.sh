#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# validate.sh — Validates a source JSON file for the RVA Dance Calendar
#
# Usage: ./scripts/validate.sh <json-file> [previous-events.json]
#
# Stages:
#   1. Syntax — jq empty confirms valid JSON
#   2. Schema — validate required fields, types, enums, dates, URLs
#   3. Regression (optional) — compare event counts against previous file
#
# Exit 0 on success, non-zero on failure.
# =============================================================================

if [[ $# -lt 1 || $# -gt 2 ]]; then
  echo "Usage: $0 <json-file> [previous-events.json]" >&2
  exit 1
fi

INPUT_FILE="$1"
PREVIOUS_FILE="${2:-}"

if [[ ! -f "$INPUT_FILE" ]]; then
  echo "ERROR: File not found: $INPUT_FILE" >&2
  exit 1
fi

ERRORS=0

error() {
  echo "ERROR: $*" >&2
  ERRORS=$((ERRORS + 1))
}

warn() {
  echo "WARNING: $*" >&2
}

# ─── Stage 1: Syntax ─────────────────────────────────────────────────────────

echo "Stage 1: Syntax check..."
if ! jq empty "$INPUT_FILE" 2>/dev/null; then
  echo "FAIL: Stage 1 — Invalid JSON syntax in $INPUT_FILE" >&2
  exit 1
fi
echo "  PASS: Valid JSON"

# ─── Stage 2: Schema ─────────────────────────────────────────────────────────

echo "Stage 2: Schema validation..."

# Confirm top-level is an array
TOP_TYPE=$(jq -r 'type' "$INPUT_FILE")
if [[ "$TOP_TYPE" != "array" ]]; then
  echo "FAIL: Stage 2 — Top-level value must be an array, got: $TOP_TYPE" >&2
  exit 1
fi

EVENT_COUNT=$(jq 'length' "$INPUT_FILE")
if [[ "$EVENT_COUNT" -eq 0 ]]; then
  echo "FAIL: Stage 2 — Events array is empty" >&2
  exit 1
fi

echo "  Found $EVENT_COUNT event(s) to validate"

# Allowed values
ALLOWED_EVENT_TYPES="class social workshop performance"
ALLOWED_DANCE_STYLES="salsa bachata kizomba west-coast-swing lindy-hop east-coast-swing ballroom contra two-step tango zouk hustle line-dancing hip-hop blues fusion carolina-shag other"
ALLOWED_LEVELS="beginner intermediate advanced all-levels"
ALLOWED_STATUSES="confirmed projected"

# Required string fields
REQUIRED_FIELDS="source title date startTime location address url sourceUrl description eventType level status"

# Per-source domain allowlist
declare -A DOMAIN_ALLOWLIST
DOMAIN_ALLOWLIST[dancespace]="sites.google.com"
DOMAIN_ALLOWLIST[rvaswing]="rvaswing.blogspot.com"
DOMAIN_ALLOWLIST[rvadance]="rvadance.net"
DOMAIN_ALLOWLIST[rvadance-fridays]="rvadance.net"
DOMAIN_ALLOWLIST[rvadance-saturdays]="rvadance.net"
DOMAIN_ALLOWLIST[tadams]="tadamsva.org"
DOMAIN_ALLOWLIST[westendballroom]="westendballroom.org"
DOMAIN_ALLOWLIST[eventbrite]="eventbrite.com"
DOMAIN_ALLOWLIST[arthurmurray]="arthurmurrayrichmond.com"
DOMAIN_ALLOWLIST[rigbysjig]="rigbysjig.com"
DOMAIN_ALLOWLIST[parkrva-salsa]="thepark.com"
DOMAIN_ALLOWLIST[parkrva-line]="thepark.com"

# Known venue names (for address validation fallback). When neither a
# Richmond-area ZIP (230xx-233xx) nor one of these names appears in the
# address, the event is rejected.
KNOWN_VENUES="The Dance Space|RVA Dance Studio|Lewis Ginter Recreation Center|Ginter Hall|Arthur Murray Richmond|West End Ballroom|Rigby's Jig|The Park|ALOFT Richmond|ALOFT"

# Helper: check if a value is in a space-separated list
in_list() {
  local value="$1"
  local list="$2"
  for item in $list; do
    if [[ "$item" == "$value" ]]; then
      return 0
    fi
  done
  return 1
}

# Helper: extract domain from URL
extract_domain() {
  local url="$1"
  # Remove protocol, then extract domain (everything before first /)
  echo "$url" | sed -E 's|^https?://||' | sed -E 's|^www\.||' | cut -d'/' -f1
}

# Helper: check if URL domain matches allowed domain (including subdomains)
domain_matches() {
  local url_domain="$1"
  local allowed_domain="$2"
  # Exact match or subdomain match (url_domain ends with .allowed_domain)
  if [[ "$url_domain" == "$allowed_domain" ]] || [[ "$url_domain" == *".$allowed_domain" ]]; then
    return 0
  fi
  return 1
}

# Validate each event
for i in $(seq 0 $((EVENT_COUNT - 1))); do
  EVENT=$(jq ".[$i]" "$INPUT_FILE")
  TITLE=$(echo "$EVENT" | jq -r '.title // ""')
  EVENT_LABEL="Event #$((i + 1)) (\"$TITLE\")"

  # --- Required string fields ---
  for field in $REQUIRED_FIELDS; do
    val=$(echo "$EVENT" | jq -r ".$field // \"\"")
    if [[ -z "$val" || "$val" == "null" ]]; then
      error "$EVENT_LABEL: Missing or empty required field '$field'"
    fi
  done

  # --- date format: YYYY-MM-DD ---
  DATE_VAL=$(echo "$EVENT" | jq -r '.date // ""')
  if [[ -n "$DATE_VAL" && "$DATE_VAL" != "null" ]]; then
    if [[ ! "$DATE_VAL" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]; then
      error "$EVENT_LABEL: date '$DATE_VAL' does not match YYYY-MM-DD format"
    else
      # Validate it is a real calendar date using the date command
      # macOS date -j silently rolls over invalid dates (Feb 30 -> Mar 2),
      # so we compare the output against the input to detect this.
      PARSED_DATE=$(date -j -f "%Y-%m-%d" "$DATE_VAL" "+%Y-%m-%d" 2>/dev/null || echo "INVALID")
      if [[ "$PARSED_DATE" != "$DATE_VAL" ]]; then
        error "$EVENT_LABEL: date '$DATE_VAL' is not a valid calendar date"
      fi
    fi
  fi

  # --- startTime format: HH:MM 24hr ---
  START_TIME=$(echo "$EVENT" | jq -r '.startTime // ""')
  if [[ -n "$START_TIME" && "$START_TIME" != "null" ]]; then
    if [[ ! "$START_TIME" =~ ^[0-2][0-9]:[0-5][0-9]$ ]]; then
      error "$EVENT_LABEL: startTime '$START_TIME' does not match HH:MM 24hr format"
    else
      HOUR=${START_TIME%%:*}
      if [[ "$HOUR" -gt 23 ]]; then
        error "$EVENT_LABEL: startTime '$START_TIME' has invalid hour"
      fi
    fi
  fi

  # --- eventType enum ---
  EVENT_TYPE=$(echo "$EVENT" | jq -r '.eventType // ""')
  if [[ -n "$EVENT_TYPE" && "$EVENT_TYPE" != "null" ]]; then
    if ! in_list "$EVENT_TYPE" "$ALLOWED_EVENT_TYPES"; then
      error "$EVENT_LABEL: eventType '$EVENT_TYPE' is not valid. Must be one of: $ALLOWED_EVENT_TYPES"
    fi
  fi

  # --- danceStyles array ---
  DS_TYPE=$(echo "$EVENT" | jq -r '.danceStyles | type')
  if [[ "$DS_TYPE" != "array" ]]; then
    error "$EVENT_LABEL: danceStyles must be an array, got '$DS_TYPE'"
  else
    DS_COUNT=$(echo "$EVENT" | jq '.danceStyles | length')
    for j in $(seq 0 $((DS_COUNT - 1))); do
      STYLE=$(echo "$EVENT" | jq -r ".danceStyles[$j]")
      if ! in_list "$STYLE" "$ALLOWED_DANCE_STYLES"; then
        error "$EVENT_LABEL: danceStyles contains invalid value '$STYLE'"
      fi
    done
  fi

  # --- level enum ---
  LEVEL=$(echo "$EVENT" | jq -r '.level // ""')
  if [[ -n "$LEVEL" && "$LEVEL" != "null" ]]; then
    if ! in_list "$LEVEL" "$ALLOWED_LEVELS"; then
      error "$EVENT_LABEL: level '$LEVEL' is not valid. Must be one of: $ALLOWED_LEVELS"
    fi
  fi

  # --- status enum ---
  STATUS=$(echo "$EVENT" | jq -r '.status // ""')
  if [[ -n "$STATUS" && "$STATUS" != "null" ]]; then
    if ! in_list "$STATUS" "$ALLOWED_STATUSES"; then
      error "$EVENT_LABEL: status '$STATUS' is not valid. Must be one of: $ALLOWED_STATUSES"
    fi
  fi

  # --- costValue: non-negative number or null ---
  COST_RAW=$(echo "$EVENT" | jq '.costValue')
  if [[ "$COST_RAW" != "null" ]]; then
    # Check it is a number
    COST_IS_NUM=$(echo "$EVENT" | jq '.costValue | type')
    if [[ "$COST_IS_NUM" != '"number"' ]]; then
      error "$EVENT_LABEL: costValue must be a non-negative number or null, got type $(echo "$COST_IS_NUM" | tr -d '"')"
    else
      # Check non-negative
      IS_NEGATIVE=$(echo "$EVENT" | jq '.costValue < 0')
      if [[ "$IS_NEGATIVE" == "true" ]]; then
        error "$EVENT_LABEL: costValue must be non-negative, got $COST_RAW"
      fi
    fi
  fi

  # --- address: Richmond metro ZIP code or known venue ---
  ADDRESS=$(echo "$EVENT" | jq -r '.address // ""')
  if [[ -n "$ADDRESS" && "$ADDRESS" != "null" ]]; then
    HAS_RICHMOND_ZIP=false
    if echo "$ADDRESS" | grep -qE '23[0-3][0-9]{2}'; then
      HAS_RICHMOND_ZIP=true
    fi
    HAS_KNOWN_VENUE=false
    if echo "$ADDRESS" | grep -qiE "$KNOWN_VENUES"; then
      HAS_KNOWN_VENUE=true
    fi
    if [[ "$HAS_RICHMOND_ZIP" == "false" && "$HAS_KNOWN_VENUE" == "false" ]]; then
      # Also check the location field for known venue names
      LOCATION=$(echo "$EVENT" | jq -r '.location // ""')
      if echo "$LOCATION" | grep -qiE "$KNOWN_VENUES"; then
        HAS_KNOWN_VENUE=true
      fi
    fi
    if [[ "$HAS_RICHMOND_ZIP" == "false" && "$HAS_KNOWN_VENUE" == "false" ]]; then
      error "$EVENT_LABEL: address '$ADDRESS' does not contain a Richmond metro ZIP (230xx-233xx) or known venue name"
    fi
  fi

  # --- URL domain allowlist ---
  SOURCE=$(echo "$EVENT" | jq -r '.source // ""')
  if [[ -n "$SOURCE" && "$SOURCE" != "null" && -n "${DOMAIN_ALLOWLIST[$SOURCE]+x}" ]]; then
    ALLOWED_DOMAIN="${DOMAIN_ALLOWLIST[$SOURCE]}"

    URL_VAL=$(echo "$EVENT" | jq -r '.url // ""')
    if [[ -n "$URL_VAL" && "$URL_VAL" != "null" ]]; then
      URL_DOMAIN=$(extract_domain "$URL_VAL")
      if ! domain_matches "$URL_DOMAIN" "$ALLOWED_DOMAIN"; then
        error "$EVENT_LABEL: url domain '$URL_DOMAIN' does not match allowed domain '$ALLOWED_DOMAIN' for source '$SOURCE'"
      fi
    fi

    SOURCE_URL_VAL=$(echo "$EVENT" | jq -r '.sourceUrl // ""')
    if [[ -n "$SOURCE_URL_VAL" && "$SOURCE_URL_VAL" != "null" ]]; then
      SOURCE_URL_DOMAIN=$(extract_domain "$SOURCE_URL_VAL")
      if ! domain_matches "$SOURCE_URL_DOMAIN" "$ALLOWED_DOMAIN"; then
        error "$EVENT_LABEL: sourceUrl domain '$SOURCE_URL_DOMAIN' does not match allowed domain '$ALLOWED_DOMAIN' for source '$SOURCE'"
      fi
    fi
  fi
done

if [[ "$ERRORS" -gt 0 ]]; then
  echo "FAIL: Stage 2 — $ERRORS schema error(s) found" >&2
  exit 1
fi
echo "  PASS: All $EVENT_COUNT event(s) valid"

# ─── Stage 3: Regression (optional) ──────────────────────────────────────────

if [[ -n "$PREVIOUS_FILE" ]]; then
  echo "Stage 3: Regression check against $PREVIOUS_FILE..."

  if [[ ! -f "$PREVIOUS_FILE" ]]; then
    warn "Previous file not found: $PREVIOUS_FILE — skipping regression check"
  else
    PREV_COUNT=$(jq 'length' "$PREVIOUS_FILE")
    NEW_COUNT=$EVENT_COUNT

    echo "  Previous count: $PREV_COUNT, New count: $NEW_COUNT"

    if [[ "$PREV_COUNT" -gt 0 ]]; then
      # Check total count drop > 50%
      THRESHOLD=$(( PREV_COUNT / 2 ))
      if [[ "$NEW_COUNT" -lt "$THRESHOLD" ]]; then
        echo "FAIL: Stage 3 — Event count dropped by more than 50% ($PREV_COUNT -> $NEW_COUNT)" >&2
        exit 1
      fi
    fi

    # Per-source count comparison
    PREV_SOURCES=$(jq -r '[.[].source] | sort | unique | .[]' "$PREVIOUS_FILE")
    NEW_SOURCES=$(jq -r '[.[].source] | sort | unique | .[]' "$INPUT_FILE")

    ALL_SOURCES=$(echo -e "$PREV_SOURCES\n$NEW_SOURCES" | sort | uniq)
    for src in $ALL_SOURCES; do
      PREV_SRC_COUNT=$(jq "[.[] | select(.source == \"$src\")] | length" "$PREVIOUS_FILE")
      NEW_SRC_COUNT=$(jq "[.[] | select(.source == \"$src\")] | length" "$INPUT_FILE")

      if [[ "$PREV_SRC_COUNT" -gt 0 && "$NEW_SRC_COUNT" -eq 0 ]]; then
        warn "Source '$src': all events removed ($PREV_SRC_COUNT -> 0)"
      elif [[ "$PREV_SRC_COUNT" -gt 0 ]]; then
        SRC_THRESHOLD=$(( PREV_SRC_COUNT / 2 ))
        if [[ "$NEW_SRC_COUNT" -lt "$SRC_THRESHOLD" ]]; then
          warn "Source '$src': count dropped by more than 50% ($PREV_SRC_COUNT -> $NEW_SRC_COUNT)"
        elif [[ "$NEW_SRC_COUNT" -ne "$PREV_SRC_COUNT" ]]; then
          echo "  Source '$src': $PREV_SRC_COUNT -> $NEW_SRC_COUNT"
        fi
      elif [[ "$NEW_SRC_COUNT" -gt 0 ]]; then
        echo "  Source '$src': new source with $NEW_SRC_COUNT event(s)"
      fi
    done

    echo "  PASS: Regression check"
  fi
else
  echo "Stage 3: Skipped (no previous file provided)"
fi

echo "PASS: All validation stages complete"
exit 0
