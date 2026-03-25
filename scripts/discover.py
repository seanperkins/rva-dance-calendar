#!/usr/bin/env python3
"""Discover new Richmond VA dance event sources using Claude CLI."""

import argparse
import json
import os
import subprocess
import sys
from urllib.parse import urlparse

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SOURCES_PATH = os.path.join(SCRIPT_DIR, "sources.json")


def load_sources():
    with open(SOURCES_PATH) as f:
        return json.load(f)


def search_for_sources(existing_urls):
    url_list = "\n".join(f"  - {u}" for u in existing_urls)
    prompt = f"""Search for Richmond, VA social dance event sources that are NOT already in our list.

Known sources (skip these):
{url_list}

Find websites that list dance events, classes, or socials in the Richmond VA area.
Look for: studio websites, dance organization pages, community calendars, meetup groups.

For each candidate, respond with ONLY a JSON array (no markdown fences, no explanation):
[
  {{
    "url": "https://...",
    "name": "Source Name",
    "expectedStyles": ["salsa", "swing"],
    "reasoning": "Why this is a good source"
  }}
]"""

    result = subprocess.run(
        ["claude", "--print", "--model", "sonnet", "-p", prompt],
        capture_output=True, text=True
    )
    if result.returncode != 0:
        print(f"Error: Claude CLI failed (exit {result.returncode})", file=sys.stderr)
        if result.stderr:
            print(result.stderr, file=sys.stderr)
        sys.exit(1)

    output = result.stdout.strip()
    # Strip markdown fences if present
    if output.startswith("```"):
        lines = output.split("\n")
        lines = [l for l in lines if not l.startswith("```")]
        output = "\n".join(lines)

    try:
        candidates = json.loads(output)
    except json.JSONDecodeError as e:
        print(f"Error: Failed to parse Claude response as JSON: {e}", file=sys.stderr)
        print(f"Raw output:\n{result.stdout[:500]}", file=sys.stderr)
        sys.exit(1)

    if not isinstance(candidates, list):
        print("Error: Expected JSON array from Claude", file=sys.stderr)
        sys.exit(1)

    return candidates


def generate_id(url):
    """Generate a source ID from a URL's domain name."""
    domain = urlparse(url).hostname or ""
    # Remove www. prefix and TLD
    domain = domain.removeprefix("www.")
    parts = domain.split(".")
    if len(parts) > 1:
        return parts[0].replace("-", "")
    return domain.replace("-", "")


def present_interactive(candidates, auto_learn):
    """Present candidates interactively and return approved ones."""
    approved = []
    for i, c in enumerate(candidates, 1):
        print(f"\n--- Candidate {i}/{len(candidates)} ---")
        print(f"  Name:   {c.get('name', 'Unknown')}")
        print(f"  URL:    {c.get('url', 'N/A')}")
        print(f"  Styles: {', '.join(c.get('expectedStyles', []))}")
        print(f"  Why:    {c.get('reasoning', 'N/A')}")
        try:
            answer = input("\nApprove? [y/N] ").strip().lower()
        except (EOFError, KeyboardInterrupt):
            print("\nAborted.")
            break
        if answer == "y":
            approved.append(c)

    if approved and auto_learn:
        print(f"\nAuto-learning {len(approved)} approved source(s)...")
        for c in approved:
            source_id = generate_id(c["url"])
            print(f"\n  Learning {source_id} from {c['url']}...")
            cmd = ["python3", os.path.join(SCRIPT_DIR, "learn-source.py"), c["url"], "--id", source_id]
            subprocess.run(cmd)

    return approved


def main():
    parser = argparse.ArgumentParser(description="Discover new dance event sources for RVA Dance Calendar")
    parser.add_argument("--json", action="store_true", help="Output candidates as JSON instead of interactive mode")
    parser.add_argument("--auto-learn", action="store_true", help="Auto-invoke learn-source.py for approved candidates")
    args = parser.parse_args()

    sources = load_sources()
    existing_urls = [s["startUrl"] for s in sources]

    print("Searching for new Richmond VA dance event sources...")
    candidates = search_for_sources(existing_urls)

    if not candidates:
        print("No new candidates found.")
        return

    print(f"Found {len(candidates)} candidate(s).")

    if args.json:
        print(json.dumps(candidates, indent=2))
        return

    approved = present_interactive(candidates, args.auto_learn)
    if approved:
        print(f"\nApproved {len(approved)} source(s).")
    else:
        print("\nNo sources approved.")


if __name__ == "__main__":
    main()
