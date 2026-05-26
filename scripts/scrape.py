#!/usr/bin/env python3
"""
scrape.py — Playwright-based scraper for RVA Dance Calendar.

Reads source configs from sources.json, executes navigation steps,
runs per-source JS extractors via page.evaluate(), validates output,
and promotes valid results to final JSON files.

Includes a self-healing repair loop: when an extractor fails, Sonnet
is called to fix the JS (up to 3 rounds).

Usage:
    python3 scripts/scrape.py              # scrape all sources
    python3 scripts/scrape.py --source id  # scrape a single source
"""

import argparse
import json
import os
import re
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

# ─── Event Schema (for repair prompts) ──────────────────────────────────────

EVENT_SCHEMA = """\
{
  "source": "<source-id>",
  "sourceUrl": "<url-you-scraped>",
  "title": "<event title>",
  "date": "YYYY-MM-DD",
  "startTime": "HH:MM",
  "endTime": "HH:MM or null",
  "location": "<venue name>",
  "address": "<full street address>",
  "cost": "<human-readable cost string>",
  "costValue": <number or null>,
  "url": "<direct link to event or registration>",
  "description": "<brief description>",
  "danceStyles": ["<style1>", "<style2>"],
  "eventType": "<class|social|workshop|performance>",
  "level": "<beginner|intermediate|advanced|all-levels>",
  "status": "confirmed",
  "registrationStatus": "<available|waitlist|closed|sold-out|unknown>",
  "recurring": <true|false>,
  "recurringSchedule": "<pattern or null>"
}"""


# ─── Logging ─────────────────────────────────────────────────────────────────

def log(msg):
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    print(f"[{timestamp}] {msg}", flush=True)


# ─── Helpers ─────────────────────────────────────────────────────────────────

def strip_markdown_fences(text):
    """Remove markdown code fences from Claude output if present."""
    text = text.strip()
    text = re.sub(r'^```(?:javascript|js)?\s*\n', '', text)
    text = re.sub(r'\n```\s*$', '', text)
    return text.strip()


def validate_js_body(body):
    """
    Wrap body as `(defaults) => { ... }` and ask Node to parse it.
    Returns (ok, error_message). If `node` is missing we return (True, "")
    so we don't block on environments without Node — page.evaluate will
    still surface the syntax error there.
    """
    if not body or not body.strip():
        return False, "Empty extractor body"

    wrapped = f"(defaults) => {{\n{body}\n}}\n"
    import tempfile
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(wrapped)
        tmp_path = f.name
    try:
        result = subprocess.run(
            ["node", "--check", tmp_path],
            capture_output=True, text=True, timeout=10,
        )
    except FileNotFoundError:
        return True, ""  # node not installed — skip the check
    except subprocess.TimeoutExpired:
        return False, "node --check timed out"
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass

    if result.returncode == 0:
        return True, ""
    return False, (result.stderr or result.stdout).strip()


def update_last_learned(source_id):
    """Update the lastLearned timestamp for a source in sources.json."""
    with open(SOURCES_JSON, "r") as f:
        sources = json.load(f)

    for s in sources:
        if s["id"] == source_id:
            s["lastLearned"] = datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
            break

    with open(SOURCES_JSON, "w") as f:
        json.dump(sources, f, indent=2)
        f.write("\n")


# ─── Source loading ──────────────────────────────────────────────────────────

def load_sources():
    with open(SOURCES_JSON, "r") as f:
        return json.load(f)


# ─── Navigation ──────────────────────────────────────────────────────────────

def goto_with_fallback(page, url, timeout=None):
    """page.goto with a networkidle → domcontentloaded fallback.

    Some pages keep long-polling connections open so networkidle never
    settles within our timeout. domcontentloaded is good enough for an
    extractor that reads the rendered DOM, so we degrade rather than fail.
    """
    t = timeout or NAV_TIMEOUT
    try:
        page.goto(url, wait_until="networkidle", timeout=t)
    except PlaywrightTimeout:
        log(f"  networkidle timed out for {url}, retrying with domcontentloaded")
        page.goto(url, wait_until="domcontentloaded", timeout=t)


def execute_navigation(page, steps):
    """Execute a sequence of navigation steps on the page."""
    for step in steps:
        action = step["action"]
        if action == "goto":
            goto_with_fallback(page, step["url"])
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
            goto_with_fallback(page, link)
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
    """Run validate.sh on a file. Returns (success, error_output)."""
    result = subprocess.run(
        [VALIDATE_SCRIPT, filepath],
        capture_output=True, text=True,
    )
    error_output = result.stderr.strip() + "\n" + result.stdout.strip()
    if result.returncode != 0:
        log(f"  Validation failed:\n{result.stderr.strip()}")
        return False, error_output.strip()
    return True, ""


# ─── Single-source extraction (callable for repair loop) ────────────────────

def run_single_source(browser, source):
    """
    Run extraction for a single source. Used by the repair loop to re-verify
    after updating an extractor.

    Returns (success: bool, error_output: str).
    """
    source_id = source["id"]
    extractor_file = os.path.join(EXTRACTORS_DIR, source["extractor"])

    if not os.path.isfile(extractor_file):
        return False, f"Extractor not found: {extractor_file}"

    with open(extractor_file, "r") as f:
        extractor_body = f.read()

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
        execute_navigation(page, source["navigation"])

        page.set_default_timeout(EVAL_TIMEOUT)

        if source["pageType"] == "detail" and source.get("eventLinkSelector"):
            events = scrape_detail(page, source, extractor_body, defaults)
        else:
            events = scrape_list(page, extractor_body, defaults)

        if not isinstance(events, list):
            return False, f"Extractor returned {type(events).__name__}, expected list"

        if len(events) == 0:
            return False, "Extractor returned 0 events"

        log(f"  Re-extraction got {len(events)} event(s)")

        os.makedirs(OUTPUT_DIR, exist_ok=True)
        with open(tmp_file, "w") as f:
            json.dump(events, f, indent=2)

        valid, error_output = validate_file(tmp_file)
        if valid:
            os.replace(tmp_file, final_file)
            log(f"  Validated and promoted to {os.path.basename(final_file)}")
            return True, ""
        else:
            try:
                os.remove(tmp_file)
            except OSError:
                pass
            return False, error_output

    except PlaywrightTimeout as e:
        return False, f"Timeout: {e}"
    except Exception as e:
        return False, str(e)
    finally:
        try:
            os.remove(tmp_file)
        except OSError:
            pass
        page.close()


# ─── Self-healing repair loop ───────────────────────────────────────────────

def repair_extractor(browser, source, page_html, current_js, error_output,
                     round_num=1, max_rounds=3):
    """
    Send page HTML + broken extractor + error to Sonnet for repair.
    Write updated extractor, re-run extraction to verify.
    Returns True if fixed within max_rounds.
    """
    if round_num > max_rounds:
        return False

    log(f"  Repair round {round_num}/{max_rounds}: calling Sonnet...")

    prompt = f"""You are fixing a broken JS extractor for a dance event calendar scraper.

## Target Schema
{EVENT_SCHEMA}

## Current Extractor (broken)
```javascript
{current_js}
```

## Error Output
{error_output}

## Page HTML
<html>
{page_html[:50000]}
</html>

## Instructions
The extractor above failed. Write a FIXED version.
Respond with ONLY the corrected JS function body (no markdown fences, no explanation).
The function receives a `defaults` object with {{source, sourceUrl, defaultLocation, defaultAddress}}
and must return an array of event objects.
"""

    result = subprocess.run(
        ["claude", "--print", "--model", "sonnet", "-p", prompt],
        capture_output=True, text=True,
    )

    if result.returncode != 0:
        log(f"  Repair round {round_num}: Claude call failed")
        return False

    new_js = strip_markdown_fences(result.stdout.strip())

    # Guard against Sonnet returning prose instead of JS. If we wrote prose
    # to the .js file, the next run would blow up before it could even try
    # to repair (and we lose the previous working extractor forever).
    ok, syntax_error = validate_js_body(new_js)
    if not ok:
        preview = new_js[:120].replace("\n", " ")
        log(f"  Repair round {round_num}: Sonnet output is not valid JS — discarding")
        log(f"    preview: {preview!r}")
        log(f"    node:    {syntax_error}")
        # Retry with the SAME current_js, telling Sonnet what went wrong.
        next_error = (
            f"Your previous response was not valid JavaScript "
            f"(node --check error: {syntax_error}). "
            "Respond with ONLY JavaScript code — no prose, no markdown, no headings. "
            "The response must start with a JS statement like `const events = [];`."
        )
        return repair_extractor(browser, source, page_html, current_js, next_error,
                                round_num + 1, max_rounds)

    # Write updated extractor (only after syntax validation passes)
    extractor_path = os.path.join(EXTRACTORS_DIR, source["extractor"])
    with open(extractor_path, "w") as f:
        f.write(new_js)

    # Update lastLearned in sources.json
    update_last_learned(source["id"])

    # Re-run extraction with new extractor
    success, new_error = run_single_source(browser, source)
    if success:
        log(f"  Repair round {round_num}: Fixed!")
        return True
    else:
        log(f"  Repair round {round_num}: Still failing, trying again...")
        return repair_extractor(browser, source, page_html, new_js, new_error,
                                round_num + 1, max_rounds)


# ─── Per-source scraping ─────────────────────────────────────────────────────

def scrape_source(browser, source):
    """
    Scrape a single source. On failure, attempts self-healing repair
    if an extractor file exists. Returns True on success.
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

    page_html = None  # Captured for repair loop if needed

    try:
        # Navigate
        log(f"  Navigating to {source['startUrl']}")
        execute_navigation(page, source["navigation"])

        # Capture page HTML before extraction (for repair loop)
        page_html = page.content()

        # Extract
        log(f"  Running extractor")
        page.set_default_timeout(EVAL_TIMEOUT)

        error_output = ""

        if source["pageType"] == "detail" and source.get("eventLinkSelector"):
            events = scrape_detail(page, source, extractor_body, defaults)
        else:
            events = scrape_list(page, extractor_body, defaults)

        # Validate result shape
        if not isinstance(events, list):
            error_output = f"Extractor returned {type(events).__name__}, expected list"
            log(f"  ERROR: {error_output}")
            return self_heal_or_fail(browser, source, extractor_body,
                                     page_html, error_output)

        if len(events) == 0:
            error_output = "Extractor returned 0 events"
            log(f"  WARNING: {error_output}")
            return self_heal_or_fail(browser, source, extractor_body,
                                     page_html, error_output)

        log(f"  Extracted {len(events)} event(s)")

        # Write tmp file
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        with open(tmp_file, "w") as f:
            json.dump(events, f, indent=2)

        # Validate
        valid, val_error = validate_file(tmp_file)
        if valid:
            os.replace(tmp_file, final_file)
            log(f"  Validated and promoted to {os.path.basename(final_file)}")
            return True
        else:
            log(f"  WARNING: Validation failed — attempting repair")
            try:
                os.remove(tmp_file)
            except OSError:
                pass
            return self_heal_or_fail(browser, source, extractor_body,
                                     page_html, val_error)

    except PlaywrightTimeout as e:
        log(f"  ERROR: Timeout — {e}")
        return False
    except Exception as e:
        error_msg = str(e)
        log(f"  ERROR: {error_msg}")
        if page_html:
            return self_heal_or_fail(browser, source, extractor_body,
                                     page_html, error_msg)
        return False
    finally:
        try:
            os.remove(tmp_file)
        except OSError:
            pass
        page.close()


def self_heal_or_fail(browser, source, current_js, page_html, error_output):
    """Attempt repair if page HTML is available, otherwise fail.

    Skip the repair loop for best-effort sources when the failure is
    just "0 events" — those sources frequently legitimately have no
    matching events (e.g. Eventbrite filtered to Richmond metro), and
    we don't want to burn 10+ minutes of Sonnet calls each run trying
    to "fix" a working extractor.
    """
    if not page_html:
        return False
    if source.get("bestEffort") and "0 events" in (error_output or ""):
        log(f"  Skipping repair for best-effort source with 0 events")
        return False
    return repair_extractor(browser, source, page_html, current_js, error_output)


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
