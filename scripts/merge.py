#!/usr/bin/env python3
"""
merge.py — Merge, deduplicate, project recurring events, and prune past events.

Reads all source JSON files from site/data/sources/*.json, merges them into a
single list, deduplicates using a deterministic composite key, projects recurring
events up to 4 weeks into the future, prunes past events, and writes the result
to site/data/events.json.

No external dependencies — stdlib only.
"""

import json
import glob
import os
import re
import string
from datetime import datetime, timedelta, timezone

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
SOURCES_DIR = os.path.join(PROJECT_ROOT, "site", "data", "sources")
OUTPUT_FILE = os.path.join(PROJECT_ROOT, "site", "data", "events.json")

# Source priority — lower index = higher priority
SOURCE_PRIORITY = [
    "dancespace",
    "rvaswing",
    "rvadance",
    "tadams",
    "westendballroom",
    "arthurmurray",
    "rigbysjig",
    "eventbrite",
]

PROJECTION_WEEKS = 4

# Day-of-week mapping (Monday=0 .. Sunday=6) matching Python's weekday()
DAY_MAP = {
    "monday": 0,
    "tuesday": 1,
    "wednesday": 2,
    "thursday": 3,
    "friday": 4,
    "saturday": 5,
    "sunday": 6,
}

# Ordinal word mapping
ORDINAL_MAP = {
    "1st": "first",
    "2nd": "second",
    "3rd": "third",
    "4th": "fourth",
}

# ---------------------------------------------------------------------------
# Normalization helpers
# ---------------------------------------------------------------------------

def normalize_ordinals(text: str) -> str:
    """Replace ordinal abbreviations with words: 1st->first, etc."""
    for abbr, word in ORDINAL_MAP.items():
        text = text.replace(abbr, word)
    return text


def normalize(text: str) -> str:
    """Lowercase, strip punctuation, collapse whitespace, normalize ordinals."""
    text = text.lower()
    text = normalize_ordinals(text)
    # Strip punctuation
    text = text.translate(str.maketrans("", "", string.punctuation))
    # Collapse whitespace
    text = re.sub(r"\s+", " ", text).strip()
    return text


def extract_street_number(address: str) -> str:
    """Return first sequence of digits in the address, or empty string."""
    if not address:
        return ""
    m = re.search(r"\d+", address)
    return m.group(0) if m else ""


def dedup_key(event: dict) -> str:
    """Build the deterministic composite dedup key for an event."""
    date = event.get("date", "") or ""
    start_time = event.get("startTime", "") or ""
    address = event.get("address", "") or ""
    location = event.get("location", "") or ""
    title = event.get("title", "") or ""

    street_num = extract_street_number(address)
    if not street_num:
        street_num = normalize(location)

    raw = date + start_time + street_num + title
    return normalize(raw)


def count_non_null_fields(event: dict) -> int:
    """Count fields that are not None/null."""
    return sum(1 for v in event.values() if v is not None)


def source_priority(source: str) -> int:
    """Return priority index for a source (lower = higher priority)."""
    try:
        return SOURCE_PRIORITY.index(source)
    except ValueError:
        return len(SOURCE_PRIORITY)  # unknown sources get lowest priority

# ---------------------------------------------------------------------------
# Read source files
# ---------------------------------------------------------------------------

def read_sources() -> list[dict]:
    """Read all source JSON files and return a flat list of events."""
    all_events = []
    pattern = os.path.join(SOURCES_DIR, "*.json")
    for filepath in sorted(glob.glob(pattern)):
        try:
            with open(filepath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, list):
                all_events.extend(data)
            else:
                print(f"WARNING: {filepath} is not a JSON array, skipping")
        except (json.JSONDecodeError, OSError) as e:
            print(f"WARNING: Could not read {filepath}: {e}")
    return all_events

# ---------------------------------------------------------------------------
# Deduplication
# ---------------------------------------------------------------------------

def deduplicate(events: list[dict]) -> list[dict]:
    """Deduplicate events using composite key, source priority, and field count."""
    seen: dict[str, dict] = {}
    for event in events:
        key = dedup_key(event)
        if key in seen:
            existing = seen[key]
            existing_pri = source_priority(existing.get("source", ""))
            new_pri = source_priority(event.get("source", ""))
            if new_pri < existing_pri:
                seen[key] = event
            elif new_pri == existing_pri:
                # Tiebreaker: prefer more non-null fields
                if count_non_null_fields(event) > count_non_null_fields(existing):
                    seen[key] = event
        else:
            seen[key] = event
    return list(seen.values())

# ---------------------------------------------------------------------------
# Recurring event projection
# ---------------------------------------------------------------------------

def parse_recurring_schedule(schedule: str):
    """
    Parse a recurringSchedule string.

    Returns:
        ("every", weekday_int) for "every-<day>"
        (nth_int, weekday_int) for "<nth>-<day>" e.g. "2nd-saturday"
        None if unparseable
    """
    if not schedule:
        return None
    schedule = schedule.lower().strip()

    # "every-friday" pattern
    m = re.match(r"every-(\w+)", schedule)
    if m:
        day_name = m.group(1)
        if day_name in DAY_MAP:
            return ("every", DAY_MAP[day_name])
        return None

    # "1st-monday", "2nd-saturday", etc.
    m = re.match(r"(\d+)(?:st|nd|rd|th)-(\w+)", schedule)
    if m:
        nth = int(m.group(1))
        day_name = m.group(2)
        if day_name in DAY_MAP and 1 <= nth <= 5:
            return (nth, DAY_MAP[day_name])
        return None

    return None


def nth_weekday_of_month(year: int, month: int, weekday: int, nth: int):
    """
    Return the date of the nth occurrence of weekday in the given month.
    weekday: 0=Monday .. 6=Sunday.  nth: 1-based.
    Returns None if the nth occurrence doesn't exist.
    """
    # Find the first occurrence of the weekday in the month
    first_day = datetime(year, month, 1).date()
    # Days until the target weekday
    diff = (weekday - first_day.weekday()) % 7
    first_occurrence = first_day + timedelta(days=diff)
    target = first_occurrence + timedelta(weeks=nth - 1)
    if target.month != month:
        return None
    return target


def project_recurring(events: list[dict], today) -> list[dict]:
    """
    For each recurring event, generate projected instances up to
    PROJECTION_WEEKS into the future. Original events keep status "confirmed";
    projected copies get status "projected".
    """
    end_date = today + timedelta(weeks=PROJECTION_WEEKS)
    projected = []

    for event in events:
        if not event.get("recurring"):
            continue
        schedule = event.get("recurringSchedule")
        parsed = parse_recurring_schedule(schedule)
        if parsed is None:
            continue

        existing_dates = set()
        orig_date_str = event.get("date", "")
        if orig_date_str:
            existing_dates.add(orig_date_str)

        if parsed[0] == "every":
            weekday = parsed[1]
            # Start from today, find the next occurrence of this weekday
            d = today
            while d <= end_date:
                if d.weekday() == weekday:
                    date_str = d.isoformat()
                    if date_str not in existing_dates:
                        proj = dict(event)
                        proj["date"] = date_str
                        proj["status"] = "projected"
                        projected.append(proj)
                        existing_dates.add(date_str)
                d += timedelta(days=1)
        else:
            nth, weekday = parsed
            # Check each month in the projection window
            current_month_start = today.replace(day=1)
            while current_month_start <= end_date:
                target = nth_weekday_of_month(
                    current_month_start.year,
                    current_month_start.month,
                    weekday,
                    nth,
                )
                if target and today <= target <= end_date:
                    date_str = target.isoformat()
                    if date_str not in existing_dates:
                        proj = dict(event)
                        proj["date"] = date_str
                        proj["status"] = "projected"
                        projected.append(proj)
                        existing_dates.add(date_str)
                # Advance to next month
                if current_month_start.month == 12:
                    current_month_start = current_month_start.replace(
                        year=current_month_start.year + 1, month=1
                    )
                else:
                    current_month_start = current_month_start.replace(
                        month=current_month_start.month + 1
                    )

    return projected

# ---------------------------------------------------------------------------
# Collect existing dates per dedup key (to avoid re-projecting on top of
# already-confirmed events)
# ---------------------------------------------------------------------------

def add_existing_dates_to_recurring(events: list[dict]):
    """
    Build a set of all existing (confirmed) dates for each recurring schedule
    so projection skips dates that already have a confirmed event.
    This is handled inside project_recurring via existing_dates.
    """
    pass  # Logic is inline in project_recurring

# ---------------------------------------------------------------------------
# Pruning
# ---------------------------------------------------------------------------

def prune_past(events: list[dict], today) -> list[dict]:
    """Discard events with date more than 1 day in the past."""
    cutoff = today - timedelta(days=1)
    result = []
    for event in events:
        date_str = event.get("date", "")
        if not date_str:
            continue
        try:
            event_date = datetime.strptime(date_str, "%Y-%m-%d").date()
        except ValueError:
            continue
        if event_date >= cutoff:
            result.append(event)
    return result

# ---------------------------------------------------------------------------
# Sorting
# ---------------------------------------------------------------------------

def sort_events(events: list[dict]) -> list[dict]:
    """Sort by date, then startTime."""
    def sort_key(e):
        return (e.get("date", ""), e.get("startTime", "") or "")
    return sorted(events, key=sort_key)

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    today = datetime.now(timezone.utc).date()

    # 1. Read all source files
    all_events = read_sources()
    print(f"Read {len(all_events)} events from source files")

    # 2. Deduplicate
    events = deduplicate(all_events)
    print(f"After dedup: {len(events)} events (removed {len(all_events) - len(events)} duplicates)")

    # 3. Project recurring events
    projected = project_recurring(events, today)
    print(f"Projected {len(projected)} recurring event instances")

    # Merge projected with originals, then deduplicate again to handle overlap
    events.extend(projected)
    events = deduplicate(events)
    print(f"After merging projections: {len(events)} events")

    # 4. Prune past events
    events = prune_past(events, today)
    print(f"After pruning past events: {len(events)} events")

    # 5. Sort
    events = sort_events(events)

    # 6. Write output
    output = {
        "lastUpdated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "events": events,
    }

    os.makedirs(os.path.dirname(OUTPUT_FILE), exist_ok=True)
    with open(OUTPUT_FILE, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)
        f.write("\n")

    print(f"Wrote {len(events)} events to {OUTPUT_FILE}")


if __name__ == "__main__":
    main()
