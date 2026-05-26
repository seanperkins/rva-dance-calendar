#!/usr/bin/env python3
"""learn-source.py — Analyze a webpage with Claude to generate a JS extractor."""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from urllib.parse import urlparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
SOURCES_JSON = os.path.join(SCRIPT_DIR, "sources.json")
EXTRACTORS_DIR = os.path.join(SCRIPT_DIR, "extractors")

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

FIELD_RULES = """\
- **date**: Use YYYY-MM-DD format. Only include dates explicitly stated on the page.
- **startTime / endTime**: Use 24-hour format HH:MM. If end time is not listed, set endTime to null.
- **costValue**: Set to 0 for free events. Set to null if cost is unclear or not listed. Otherwise use the lowest numeric dollar amount.
- **cost**: Human-readable string exactly as shown on the page.
- **status**: Always set to "confirmed" for scraped events.
- **recurring**: Set to true if the event repeats on a regular schedule.
- **recurringSchedule**: Use patterns like "every-monday", "every-friday", "1st-saturday", "2nd-and-4th-saturday", etc. Set to null if not recurring.
- **danceStyles**: Use ONLY these values: salsa, bachata, kizomba, west-coast-swing, lindy-hop, east-coast-swing, ballroom, contra, two-step, tango, zouk, hustle, line-dancing, hip-hop, blues, fusion, carolina-shag, other.
- **eventType**: One of: class, social, workshop, performance.
- **level**: One of: beginner, intermediate, advanced, all-levels.
- **registrationStatus**: One of: available, waitlist, closed, sold-out, unknown. Default to "unknown".
- **url**: Direct link to the event details or registration page. Must be a real URL from the page.
- **address**: Must include a Richmond-area street address with ZIP code when available."""


def parse_args():
    parser = argparse.ArgumentParser(description="Analyze a webpage and generate a JS extractor using Claude")
    parser.add_argument("url", help="URL to analyze")
    parser.add_argument("--id", required=True, dest="source_id", help="Source identifier")
    parser.add_argument("--name", default=None, help="Display name (defaults to id)")
    parser.add_argument("--force", action="store_true", help="Overwrite existing extractor")
    parser.add_argument("--default-location", default=None, help="Default venue name")
    parser.add_argument("--default-address", default=None, help="Default street address")
    parser.add_argument("--best-effort", action="store_true", help="Mark source as best-effort")
    parser.add_argument("--allowed-domains", default=None, help="Comma-separated allowed domains (auto-detected if omitted)")
    parser.add_argument("--skip-verify", action="store_true", help="Skip verification step after writing extractor")
    return parser.parse_args()


def validate_js_body(body):
    """
    Wrap body as `(defaults) => { ... }` and parse with node --check.
    Returns (ok, error_message). If node is missing, returns (True, "").
    """
    if not body or not body.strip():
        return False, "Empty extractor body"

    wrapped = f"(defaults) => {{\n{body}\n}}\n"
    with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False) as f:
        f.write(wrapped)
        tmp_path = f.name
    try:
        result = subprocess.run(
            ["node", "--check", tmp_path],
            capture_output=True, text=True, timeout=10,
        )
    except FileNotFoundError:
        return True, ""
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


def detect_domains(url):
    """Extract the domain from the URL for the allowed domains list."""
    parsed = urlparse(url)
    hostname = parsed.hostname or ""
    # Strip www. prefix for the allowlist
    if hostname.startswith("www."):
        return [hostname[4:]]
    return [hostname]


def visit_page(url, source_id):
    """Visit the URL with Playwright, capture HTML, links, and screenshot."""
    from playwright.sync_api import sync_playwright

    print(f"  Visiting {url} ...")
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.set_default_timeout(30000)

        try:
            page.goto(url, wait_until="networkidle")
        except Exception:
            # Fallback to domcontentloaded if networkidle times out
            print("  networkidle timed out, retrying with domcontentloaded ...")
            page.goto(url, wait_until="domcontentloaded")

        html = page.content()
        links = page.evaluate("""() => {
            return Array.from(document.querySelectorAll('a[href]'))
                .map(a => a.href)
                .filter(h => h.startsWith('http'));
        }""")

        screenshot_path = f"/tmp/learn-{source_id}.png"
        page.screenshot(path=screenshot_path, full_page=True)

        browser.close()

    print(f"  Captured {len(html)} chars of HTML, {len(links)} links")
    return html, links, screenshot_path


def build_prompt(html, links):
    """Build the analysis prompt for Claude."""
    # Truncate HTML to ~30k chars to keep Claude CLI responsive
    max_html = 30000
    if len(html) > max_html:
        html = html[:max_html] + "\n<!-- truncated -->"

    # Deduplicate and limit links
    unique_links = list(dict.fromkeys(links))[:200]

    return f"""You are analyzing a webpage to create a JS extractor for a dance event calendar.

## Target Schema

Every event object must have ALL of these fields:

```
{EVENT_SCHEMA}
```

## Field Rules

{FIELD_RULES}

## Page HTML

<html>
{html}
</html>

## Links on page

{chr(10).join(unique_links)}

## Instructions

Analyze this page and respond with ONLY a JSON object (no markdown fences, no commentary):

{{
  "navigation": [array of navigation steps like {{"action": "goto", "url": "..."}}],
  "pageType": "list" or "detail",
  "eventLinkSelector": "CSS selector for event detail links" or null,
  "extractor": "JS function body code"
}}

The extractor is the BODY of a function that receives a `defaults` object with
{{source, sourceUrl, defaultLocation, defaultAddress}} and must return an array
of event objects matching the schema above. It runs inside page.evaluate() in a
browser — use only DOM APIs (document.querySelectorAll, etc).

The extractor file should look like:
```
const events = [];
// ... extraction logic ...
return events;
```

NOT a full function declaration — just the body.

The extractor should be robust: use optional chaining (?.), null checks, try/catch
around date parsing. Extract ALL events visible on the page.

For the "navigation" field: provide the steps needed to reach the page with event
listings. Usually just [{{"action": "goto", "url": "<the URL>"}}].

For "pageType": use "list" if events are all on one page, "detail" if you need to
click into individual event pages.

RESPOND WITH ONLY THE JSON OBJECT. No markdown fences, no explanation."""


def call_claude(prompt, timeout=300, max_retries=2):
    """
    Send the prompt to Claude CLI and parse the JSON response. Retries up to
    `max_retries` times if the response isn't a parseable JSON object — Sonnet
    sometimes prefixes prose ("Here's the JSON:") that breaks json.loads.
    """
    attempt_prompt = prompt
    last_error = None

    for attempt in range(max_retries + 1):
        print(f"  Analyzing page with Claude Sonnet (attempt {attempt + 1})...")
        try:
            result = subprocess.run(
                ["claude", "--print", "--model", "sonnet", "-p", attempt_prompt],
                capture_output=True, text=True, timeout=timeout,
            )
        except subprocess.TimeoutExpired:
            last_error = f"Claude CLI timed out after {timeout}s"
            print(f"  WARNING: {last_error}", file=sys.stderr)
            continue

        if result.returncode != 0:
            last_error = f"Claude CLI failed (exit {result.returncode}): {result.stderr[:500]}"
            print(f"  WARNING: {last_error}", file=sys.stderr)
            continue

        response = result.stdout.strip()
        response = re.sub(r'^```(?:json)?\s*\n?', '', response)
        response = re.sub(r'\n?```\s*$', '', response)

        try:
            data = json.loads(response)
        except json.JSONDecodeError as e:
            last_error = f"Response was not valid JSON: {e}"
            print(f"  WARNING: {last_error}", file=sys.stderr)
            print(f"  Response (first 300 chars): {response[:300]}", file=sys.stderr)
            # Re-prompt: tell Sonnet to strip its prose
            attempt_prompt = prompt + (
                f"\n\nYour previous response was not parseable JSON ({e}). "
                "Respond with ONLY the JSON object — no prefix text, no markdown "
                "fences, no trailing commentary. The first character must be `{`."
            )
            continue

        missing = [k for k in ("navigation", "pageType", "extractor") if k not in data]
        if missing:
            last_error = f"Response missing required fields: {missing}"
            print(f"  WARNING: {last_error}", file=sys.stderr)
            attempt_prompt = prompt + (
                f"\n\nYour previous response was missing required fields: {missing}. "
                "Include ALL of: navigation, pageType, eventLinkSelector, extractor."
            )
            continue

        return data

    print(f"  ERROR: Claude call failed after {max_retries + 1} attempts: {last_error}", file=sys.stderr)
    sys.exit(1)


def write_extractor(source_id, js_code):
    """Write the extractor JS to the extractors directory."""
    os.makedirs(EXTRACTORS_DIR, exist_ok=True)
    path = os.path.join(EXTRACTORS_DIR, f"{source_id}.js")
    with open(path, "w") as f:
        f.write(js_code)
    print(f"  Wrote extractor: scripts/extractors/{source_id}.js")
    return path


def update_sources_json(args, analysis):
    """Add or update the source entry in sources.json."""
    if os.path.exists(SOURCES_JSON):
        with open(SOURCES_JSON) as f:
            sources = json.load(f)
    else:
        sources = []

    allowed_domains = (
        [d.strip() for d in args.allowed_domains.split(",")]
        if args.allowed_domains
        else detect_domains(args.url)
    )

    from datetime import date
    new_entry = {
        "id": args.source_id,
        "name": args.name or args.source_id,
        "startUrl": args.url,
        "navigation": analysis.get("navigation", [{"action": "goto", "url": args.url}]),
        "pageType": analysis.get("pageType", "list"),
        "eventLinkSelector": analysis.get("eventLinkSelector"),
        "extractor": f"{args.source_id}.js",
        "allowedDomains": allowed_domains,
        "defaultLocation": args.default_location,
        "defaultAddress": args.default_address,
        "bestEffort": args.best_effort,
        "lastLearned": date.today().isoformat(),
    }

    # Update existing or append
    updated = False
    for i, s in enumerate(sources):
        if s["id"] == args.source_id:
            sources[i] = new_entry
            updated = True
            break

    if not updated:
        sources.append(new_entry)

    with open(SOURCES_JSON, "w") as f:
        json.dump(sources, f, indent=2)
        f.write("\n")

    action = "Updated" if updated else "Added"
    print(f"  {action} '{args.source_id}' in sources.json")


def verify_extractor(source_id):
    """Run scrape.py to verify the extractor works. Returns True on success."""
    scrape_py = os.path.join(SCRIPT_DIR, "scrape.py")
    if not os.path.exists(scrape_py):
        print("  SKIP verification: scrape.py not found yet")
        return True  # Can't verify, assume ok

    print(f"  Verifying extractor with scrape.py --source {source_id} ...")
    result = subprocess.run(
        [sys.executable, scrape_py, "--source", source_id],
        capture_output=True, text=True, timeout=120
    )

    if result.stdout:
        for line in result.stdout.strip().split("\n"):
            print(f"    {line}")

    if result.returncode == 0:
        # Check output file exists and has events
        output_file = os.path.join(PROJECT_DIR, "site", "data", "sources", f"{source_id}.json")
        if os.path.exists(output_file):
            with open(output_file) as f:
                events = json.load(f)
            print(f"  Verification OK: {len(events)} events extracted")
            return True

    if result.stderr:
        for line in result.stderr.strip().split("\n")[:10]:
            print(f"    {line}")
    print("  Verification FAILED")
    return False


def main():
    args = parse_args()

    # Check if extractor already exists
    extractor_path = os.path.join(EXTRACTORS_DIR, f"{args.source_id}.js")
    if os.path.exists(extractor_path) and not args.force:
        print(f"ERROR: Extractor already exists: {extractor_path}")
        print("  Use --force to overwrite")
        sys.exit(1)

    print(f"Learning source: {args.source_id} from {args.url}")

    # Step 1: Visit the page
    html, links, screenshot_path = visit_page(args.url, args.source_id)

    # Step 2: Analyze with Claude. Re-call up to MAX_RETRIES times if the
    # returned extractor isn't valid JavaScript — better to retry than to
    # overwrite a working extractor with prose.
    prompt = build_prompt(html, links)
    analysis = call_claude(prompt)

    MAX_RETRIES = 2
    for attempt in range(MAX_RETRIES + 1):
        ok, syntax_error = validate_js_body(analysis["extractor"])
        if ok:
            break
        if attempt == MAX_RETRIES:
            print("  ERROR: Could not get valid JS from Claude after retries", file=sys.stderr)
            sys.exit(1)
        preview = analysis["extractor"][:120].replace("\n", " ")
        print(f"  Returned extractor is not valid JS (attempt {attempt + 1}): {syntax_error}")
        print(f"    preview: {preview!r}")
        retry_prompt = prompt + (
            f"\n\nYour previous response contained invalid JavaScript "
            f"(node --check: {syntax_error}). "
            "Respond with ONLY the JSON object. The `extractor` field must be "
            "raw JavaScript code that starts with a statement like `const events = [];` — "
            "no prose, no markdown, no headings."
        )
        analysis = call_claude(retry_prompt)

    # Step 3: Write outputs
    write_extractor(args.source_id, analysis["extractor"])
    update_sources_json(args, analysis)

    # Step 4: Verify
    if args.skip_verify:
        print("  Skipping verification (--skip-verify)")
    elif not verify_extractor(args.source_id):
        # Retry once with error context
        print("  Retrying analysis ...")
        prompt_retry = prompt + "\n\nThe previous extractor failed verification. Please try a different approach. Be more careful with selectors and date parsing."
        analysis = call_claude(prompt_retry)
        write_extractor(args.source_id, analysis["extractor"])
        update_sources_json(args, analysis)
        if not verify_extractor(args.source_id):
            print(f"WARNING: Extractor for '{args.source_id}' failed verification after retry")
            print("  You may need to manually edit scripts/extractors/{}.js".format(args.source_id))

    # Cleanup screenshot
    if os.path.exists(screenshot_path):
        os.remove(screenshot_path)

    print(f"Done learning source: {args.source_id}")


if __name__ == "__main__":
    main()
