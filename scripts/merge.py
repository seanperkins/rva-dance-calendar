#!/usr/bin/env python3
"""Rebuild site/data/events.json from validated per-source snapshots."""

import argparse
import sys
from datetime import datetime, timezone

from calendar_config import CONFIG
from rva_calendar_core.cache import atomic_write_batch, dump_json, read_json
from rva_calendar_core.lock import PipelineLock
from rva_calendar_core.pipeline import merge_snapshots
from rva_calendar_core.validate import build_source_allowed_domains, validate_events


def main(argv=None, *, config=CONFIG, now_utc=None) -> int:
    parser = argparse.ArgumentParser(description="Merge dance source snapshots into events.json")
    parser.add_argument("--allow-regression", action="store_true")
    parser.add_argument("--allow-empty", action="store_true")
    args = parser.parse_args(argv)

    now_utc = now_utc or datetime.now(timezone.utc)
    sources = read_json(config.sources_path, [])
    if not isinstance(sources, list):
        print("ERROR: invalid sources.json", file=sys.stderr)
        return 1
    events_path = config.data_dir / "events.json"
    with PipelineLock(config.cache_dir / "pipeline.lock") as lock:
        existing_data = read_json(events_path, {})
        previous = existing_data.get("events", []) if isinstance(existing_data, dict) else []
        merged = merge_snapshots(config, sources, now_utc=now_utc)
        checked = validate_events(
            merged, config.profile,
            source_allowed_domains=build_source_allowed_domains(sources),
            previous_events=previous, now_utc=now_utc,
            allow_empty=args.allow_empty, allow_regression=args.allow_regression,
            compare_projected=True)
        if not checked.ok:
            for err in checked.errors:
                print(f"ERROR: {err}", file=sys.stderr)
            return 1
        payload = {
            "lastUpdated": now_utc.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "events": checked.events,
        }
        lock.run_fenced(lambda: atomic_write_batch({events_path: dump_json(payload)}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
