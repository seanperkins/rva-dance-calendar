#!/usr/bin/env python3
"""
scrape.py — Playwright-based scraper for RVA Dance Calendar.

Reads source configs from sources.json, executes navigation steps,
runs per-source JS extractors via page.evaluate(), validates output,
and promotes valid results to final JSON files.

Usage:
    python3 scripts/scrape.py              # scrape all sources
    python3 scripts/scrape.py --source id  # scrape a single source
"""

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeout

# ─── Paths ───────────────────────────────────────────────────────────────────

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
SOURCES_JSON = os.path.join(SCRIPT_DIR, "sources.json")
EXTRACTORS_DIR = os.path.join(SCRIPT_DIR, "extractors")
OUTPUT_DIR = os.path.join(PROJECT_ROOT, "site", "data", "sources")
VALIDATE_SCRIPT = os.path.join(SCRIPT_DIR, "validate.sh")

NAV_TIMEOUT = 30_000   # 30s for navigation
EVAL_TIMEOUT = 10_000  # 10s for page.evaluate


# ─── Logging ─────────────────────────────────────────────────────────────────

def log(msg):
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] {msg}", flush=True)


# ─── Source loading ──────────────────────────────────────────────────────────

def load_sources():
    with open(SOURCES_JSON, "r") as f:
        return json.load(f)


# ─── Navigation ──────────────────────────────────────────────────────────────

def execute_navigation(page, steps):
    """Execute a sequence of navigation steps on the page."""
    for step in steps:
        action = step["action"]
        if action == "goto":
            page.goto(step["url"], wait_until="networkidle", timeout=NAV_TIMEOUT)
        elif action == "click":
            page.click(step["selector"], timeout=NAV_TIMEOUT)
        elif action == "scroll":
            amount = step.get("amount", 500)
            page.evaluate(f"window.scrollBy(0, {amount})")
        elif action == "wait":
            if "selector" in step:
                page.wait_for_selector(step["selector"], timeout=NAV_TIMEOUT)
            elif "ms" in step:
                page.wait_for_timeout(step["ms"])
        else:
            log(f"  WARNING: Unknown navigation action '{action}', skipping")


# ─── Extraction ──────────────────────────────────────────────────────────────

def run_extractor(page, extractor_body, defaults):
    """Run a JS extractor on the page and return the result."""
    wrapper = f"(defaults) => {{\n{extractor_body}\n}}"
    return page.evaluate(wrapper, defaults)


def scrape_list(page, extractor_body, defaults):
    """Scrape events from a list page."""
    return run_extractor(page, extractor_body, defaults)


def scrape_detail(page, source, extractor_body, defaults):
    """Scrape events by visiting individual detail pages."""
    selector = source["eventLinkSelector"]
    links = page.evaluate(f"""
        () => Array.from(document.querySelectorAll({json.dumps(selector)}))
                   .map(a => a.href)
                   .filter(h => h && h.startsWith('http'))
    """)

    log(f"  Found {len(links)} detail links")
    all_events = []

    for link in links:
        try:
            page.goto(link, wait_until="networkidle", timeout=NAV_TIMEOUT)
            detail_defaults = {**defaults, "sourceUrl": link}
            events = run_extractor(page, extractor_body, detail_defaults)
            if isinstance(events, list):
                all_events.extend(events)
        except (PlaywrightTimeout, Exception) as e:
            log(f"  WARNING: Failed to scrape detail page {link}: {e}")
            continue

    return all_events


# ─── Validation ──────────────────────────────────────────────────────────────

def validate_file(filepath):
    """Run validate.sh on a file. Returns True on success."""
    result = subprocess.run(
        [VALIDATE_SCRIPT, filepath],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        log(f"  Validation failed:\n{result.stderr.strip()}")
        return False
    return True


# ─── Per-source scraping ─────────────────────────────────────────────────────

def scrape_source(browser, source):
    """
    Scrape a single source. Returns True on success.
    """
    source_id = source["id"]
    extractor_file = os.path.join(EXTRACTORS_DIR, source["extractor"])

    # Check extractor exists
    if not os.path.isfile(extractor_file):
        log(f"  WARNING: Extractor not found: {extractor_file} — skipping")
        return False

    # Read extractor JS
    with open(extractor_file, "r") as f:
        extractor_body = f.read()

    # Build defaults object
    defaults = {
        "source": source_id,
        "sourceUrl": source["startUrl"],
        "defaultLocation": source.get("defaultLocation"),
        "defaultAddress": source.get("defaultAddress"),
    }

    tmp_file = os.path.join(OUTPUT_DIR, f"{source_id}.tmp.json")
    final_file = os.path.join(OUTPUT_DIR, f"{source_id}.json")

    page = browser.new_page()
    page.set_default_timeout(NAV_TIMEOUT)

    try:
        # Navigate
        log(f"  Navigating to {source['startUrl']}")
        execute_navigation(page, source["navigation"])

        # Extract
        log(f"  Running extractor")
        page.set_default_timeout(EVAL_TIMEOUT)

        if source["pageType"] == "detail" and source.get("eventLinkSelector"):
            events = scrape_detail(page, source, extractor_body, defaults)
        else:
            events = scrape_list(page, extractor_body, defaults)

        # Validate result shape
        if not isinstance(events, list):
            log(f"  ERROR: Extractor returned {type(events).__name__}, expected list")
            # TODO: trigger repair loop here
            return False

        if len(events) == 0:
            log(f"  WARNING: Extractor returned 0 events")
            # TODO: trigger repair loop here
            return False

        log(f"  Extracted {len(events)} event(s)")

        # Write tmp file
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        with open(tmp_file, "w") as f:
            json.dump(events, f, indent=2)

        # Validate
        if validate_file(tmp_file):
            os.replace(tmp_file, final_file)
            log(f"  Validated and promoted to {os.path.basename(final_file)}")
            return True
        else:
            log(f"  WARNING: Validation failed — keeping previous version")
            # TODO: trigger repair loop here
            try:
                os.remove(tmp_file)
            except OSError:
                pass
            return False

    except PlaywrightTimeout as e:
        log(f"  ERROR: Timeout — {e}")
        return False
    except Exception as e:
        log(f"  ERROR: {e}")
        return False
    finally:
        try:
            os.remove(tmp_file)
        except OSError:
            pass
        page.close()


# ─── Main ────────────────────────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="Scrape dance event sources")
    parser.add_argument("--source", help="Scrape a single source by ID")
    args = parser.parse_args()

    sources = load_sources()

    # Filter to single source if requested
    if args.source:
        sources = [s for s in sources if s["id"] == args.source]
        if not sources:
            log(f"ERROR: Unknown source '{args.source}'")
            sys.exit(1)

    log(f"Starting scrape of {len(sources)} source(s)")

    succeeded = 0
    failed = 0

    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)

        try:
            for source in sources:
                source_id = source["id"]
                log(f"Scraping: {source['name']} ({source_id})")

                ok = scrape_source(browser, source)

                if ok:
                    succeeded += 1
                else:
                    failed += 1
                    if source.get("bestEffort"):
                        log(f"  {source_id} is best-effort — continuing")
                    else:
                        log(f"  {source_id} failed")
        finally:
            browser.close()

    log(f"Done: {succeeded} succeeded, {failed} failed")

    if succeeded == 0 and len(sources) > 0:
        log("ERROR: All sources failed")
        sys.exit(1)

    sys.exit(0)


if __name__ == "__main__":
    main()
