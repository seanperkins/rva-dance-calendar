#!/usr/bin/env python3
"""Scrape dance sources into site/data/sources/ with the Playwright+JS driver.

Usage:
    python3 scripts/scrape.py              # scrape all sources
    python3 scripts/scrape.py --source id  # scrape a single source
"""

import argparse
import sys

from calendar_config import CONFIG
from rva_calendar_core.cache import ScraperCache, atomic_write_json, read_json
from rva_calendar_core.cli import default_scraper
from rva_calendar_core.drivers import run_sources
from rva_calendar_core.lock import PipelineLock


def main(argv=None, *, config=CONFIG, scrape=None) -> int:
    parser = argparse.ArgumentParser(description="Scrape dance event sources")
    parser.add_argument("--source", help="Scrape a single source by ID")
    args = parser.parse_args(argv)

    sources = read_json(config.sources_path, [])
    if args.source:
        sources = [s for s in sources if s["id"] == args.source]
    if not sources:
        print(f"ERROR: no source to scrape (--source {args.source})", file=sys.stderr)
        return 1

    scrape = scrape or default_scraper(config)
    succeeded = 0
    with PipelineLock(config.cache_dir / "pipeline.lock"):
        # merge.py only trusts snapshots whose success time is recorded here.
        cache = ScraperCache(config.cache_dir / "scraper_cache.json")
        for source in sources:
            result = run_sources([source], scrape)[0]
            if result.error:
                print(f"  {result.source_id}: failed ({result.error})", file=sys.stderr)
                continue
            atomic_write_json(
                config.data_dir / "sources" / f"{result.source_id}.json", result.events)
            cache.set(result.source_id, result.events, url=source["startUrl"])
            print(f"  {result.source_id}: {len(result.events)} event(s)")
            succeeded += 1
    return 0 if succeeded else 1


if __name__ == "__main__":
    sys.exit(main())
