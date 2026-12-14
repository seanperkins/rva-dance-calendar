#!/usr/bin/env python3
"""Scrape dance sources into site/data/sources/ with the Playwright+JS driver.

Usage:
    python3 scripts/scrape.py              # scrape all sources
    python3 scripts/scrape.py --source id  # scrape a single source
"""

import argparse
import sys
from datetime import datetime, timezone

from calendar_config import CONFIG
from rva_calendar_core.cache import (
    ScraperCache, atomic_write_batch, dump_json, read_json, safe_path, validate_source_id,
)
from rva_calendar_core.cli import default_scraper
from rva_calendar_core.drivers import run_sources
from rva_calendar_core.lock import PipelineLock
from rva_calendar_core.validate import build_source_allowed_domains, validate_events


def main(argv=None, *, config=CONFIG, scrape=None, allow_regression: bool = False) -> int:
    parser = argparse.ArgumentParser(description="Scrape dance event sources")
    parser.add_argument("--source", help="Scrape a single source by ID")
    parser.add_argument("--allow-regression", action="store_true",
                        help="Allow >50% active event drop vs previous snapshot")
    args = parser.parse_args(argv)
    allow_regression = allow_regression or args.allow_regression

    all_sources = read_json(config.sources_path, [])
    sources = all_sources
    if args.source:
        sources = [s for s in sources if s["id"] == args.source]
    if not sources:
        print(f"ERROR: no source to scrape (--source {args.source})", file=sys.stderr)
        return 1

    domains = build_source_allowed_domains(all_sources)
    scrape = scrape or default_scraper(config)
    succeeded = 0
    now_utc = datetime.now(timezone.utc)
    with PipelineLock(config.cache_dir / "pipeline.lock") as lock:
        cache = ScraperCache(config.cache_dir / "scraper_cache.json", autosave=False)
        for source in sources:
            source_id = validate_source_id(source["id"])
            result = run_sources([source], scrape)[0]
            if result.error:
                print(f"  {source_id}: failed ({result.error})", file=sys.stderr)
                continue
            snapshot_path = safe_path(config.data_dir, "sources", f"{source_id}.json")
            prior = read_json(snapshot_path, [])
            prior_rows = prior if isinstance(prior, list) else []
            checked = validate_events(
                result.events, config.profile,
                source_allowed_domains={source_id: domains[source_id]},
                previous_events=prior_rows, now_utc=now_utc,
                allow_empty=bool(source.get("bestEffort")),
                allow_regression=allow_regression,
                strict=True, compare_projected=False)
            if not checked.ok:
                print(f"  {source_id}: rejected ({'; '.join(checked.errors)})", file=sys.stderr)
                continue
            cache.set(source_id, checked.events, url=source["startUrl"], now_utc=now_utc)
            batch = {
                snapshot_path: dump_json(checked.events),
                cache.path: cache.dumps(),
            }
            lock.run_fenced(lambda: atomic_write_batch(batch))
            print(f"  {source_id}: {len(checked.events)} event(s)")
            succeeded += 1
    return 0 if succeeded else 1


if __name__ == "__main__":
    sys.exit(main())
