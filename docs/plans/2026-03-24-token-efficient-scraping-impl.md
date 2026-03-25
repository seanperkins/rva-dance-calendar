# Token-Efficient Scraping Pipeline — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Replace per-run Claude CLI scraping with Playwright + stored JS extractors for zero LLM tokens on happy path, with self-healing Sonnet fallback.

**Architecture:** `sources.json` registry defines sources with navigation steps. `scrape.py` uses Playwright directly to run per-source JS extractors in browser context. `learn-source.py` uses Claude to generate extractors from page analysis. Repair loop uses Sonnet to fix broken extractors (3 rounds max).

**Tech Stack:** Python 3 + playwright, Claude CLI/API (Sonnet) for learning and repair, bash/jq for validation (existing).

**Design Doc:** `docs/plans/2026-03-24-token-efficient-scraping-design.md`

---

## Task 1: Install Playwright and create directory structure

**Files:**
- Create: `scripts/extractors/` (directory)
- Create: `requirements.txt`

**Step 1: Create requirements.txt**

```
playwright>=1.40.0
```

**Step 2: Install dependencies**

Run: `pip install -r requirements.txt && playwright install chromium`

**Step 3: Create extractors directory**

Run: `mkdir -p scripts/extractors`

**Step 4: Commit**

```bash
git add requirements.txt scripts/extractors/.gitkeep
git commit -m "Add playwright dependency and extractors directory"
```

---

## Task 2: Create sources.json registry

**Files:**
- Create: `scripts/sources.json`

**Step 1: Write sources.json**

Create `scripts/sources.json` with all 8 existing sources. Each entry needs: `id`, `name`, `startUrl`, `navigation`, `pageType`, `eventLinkSelector`, `extractor`, `allowedDomains`, `defaultLocation`, `defaultAddress`, `bestEffort`, `lastLearned`.

Use the source definitions from `scripts/scrape-prompt.md` (lines 63-158) for URLs, locations, addresses, and expected content. Key details:

| id | startUrl | defaultLocation | defaultAddress | bestEffort |
|---|---|---|---|---|
| dancespace | https://sites.google.com/view/thedancespace | The Dance Space | 6004 West Broad St, Richmond, VA 23230 | false |
| rvaswing | https://rvaswing.blogspot.com/ | null | null | false |
| rvadance | https://www.rvadance.net/events | RVA Dance Studio | null | false |
| tadams | https://tadamsva.org/dances/ | null | null | false |
| westendballroom | https://www.westendballroom.org/ | null | null | false |
| eventbrite | https://www.eventbrite.com/d/va--richmond/dance-classes/ | null | null | true |
| arthurmurray | https://arthurmurrayrichmond.com/ | Arthur Murray Richmond | 3983 Deep Rock Rd, Richmond, VA 23233 | false |
| rigbysjig | https://rigbysjig.com/ | null | null | false |

Set all `extractor` fields to `"<id>.js"`, all `navigation` to `[{"action": "goto", "url": "<startUrl>"}]`, all `pageType` to `"list"`, all `eventLinkSelector` to `null`, all `lastLearned` to `null`.

Use `allowedDomains` from the domain allowlist in `scripts/validate.sh` (lines 79-88).

**Step 2: Commit**

```bash
git add scripts/sources.json
git commit -m "Add sources.json registry for all 8 sources"
```

---

## Task 3: Build scrape.py core

**Files:**
- Create: `scripts/scrape.py`
- Reference: `scripts/sources.json`, `scripts/validate.sh`

This is the main scraper. It reads `sources.json`, launches Playwright, executes navigation steps, runs JS extractors, writes output to `site/data/sources/<id>.tmp.json`, and calls `validate.sh` to promote.

**Step 1: Write scrape.py**

The script must:

1. **Parse args**: `--source <id>` (optional, scrapes all if omitted)
2. **Read `sources.json`** from `scripts/sources.json`
3. **For each source** (or single source if `--source`):
   a. Launch Playwright chromium browser (headless)
   b. Execute navigation steps in order:
      - `goto`: `page.goto(url, wait_until="networkidle")`
      - `click`: `page.click(selector)`
      - `scroll`: `page.evaluate("window.scrollBy(0, amount)")`
      - `wait`: `page.wait_for_selector(selector)` or `page.wait_for_timeout(ms)`
   c. If `pageType == "detail"` and `eventLinkSelector` is set:
      - Collect all hrefs matching `eventLinkSelector`
      - For each href: navigate, run extractor, collect results
   d. If `pageType == "list"`:
      - Run extractor JS on current page via `page.evaluate()`
   e. Read the extractor JS file from `scripts/extractors/<extractor>`
   f. Call `page.evaluate()` passing the JS with a `defaults` object:
      ```python
      defaults = {
          "source": source["id"],
          "sourceUrl": source["startUrl"],
          "defaultLocation": source.get("defaultLocation"),
          "defaultAddress": source.get("defaultAddress"),
      }
      js = extractor_code + f"\n//# defaults={json.dumps(defaults)}"
      # Actually, wrap it:
      result = page.evaluate(f"""
          (function() {{
              const defaults = {json.dumps(defaults)};
              {extractor_code}
          }})()
      """)
      ```
      Wait — the extractor is an IIFE that takes `defaults` as argument. The wrapping should be:
      ```python
      result = page.evaluate(f"""
          (defaults) => {{
              {extractor_body}
          }}
      """, defaults)
      ```
      Where `extractor_body` is the content inside the IIFE from the `.js` file. To keep it simple, the extractor file should export a function body that `scrape.py` wraps. Convention: extractor files contain the **body** of a function that receives `defaults` and returns an array. `scrape.py` wraps it in an arrow function and calls `page.evaluate()`.
   g. Validate result is a list of dicts
   h. Write to `site/data/sources/<id>.tmp.json`
   i. Run `validate.sh` on the tmp file
   j. On pass: `mv` tmp to final `.json`
   k. On fail: trigger repair (Task 5) if extractor exists, else log warning
4. **Handle errors**: catch Playwright timeouts, navigation errors, extractor errors. Per-source isolation — one source failing doesn't stop others.
5. **Browser reuse**: launch one browser, create a new page per source, close pages after each source.
6. **Logging**: print structured log lines like `update.sh` does.

Important implementation details:
- Use `sync_playwright` (sync API), not async — keeps the script simple.
- Set a 30-second timeout for page navigation.
- Set a 10-second timeout for `page.evaluate()` extractor execution.
- If the extractor file doesn't exist, skip that source with a warning (it hasn't been learned yet).
- Exit code: 0 if at least one source succeeded, 1 if all failed.

**Step 2: Make executable**

```bash
chmod +x scripts/scrape.py
```

**Step 3: Test with a stub extractor**

Create a minimal test extractor `scripts/extractors/_test.js`:
```javascript
// Test extractor - returns a hardcoded event
const events = [{
  source: defaults.source,
  sourceUrl: defaults.sourceUrl,
  title: "Test Event",
  date: "2026-04-01",
  startTime: "19:00",
  endTime: null,
  location: defaults.defaultLocation || "Test Venue",
  address: defaults.defaultAddress || "123 Test St, Richmond, VA 23220",
  cost: "Free",
  costValue: 0,
  url: defaults.sourceUrl,
  description: "A test event",
  danceStyles: ["other"],
  eventType: "social",
  level: "all-levels",
  status: "confirmed",
  registrationStatus: "unknown",
  recurring: false,
  recurringSchedule: null
}];
return events;
```

Add a `_test` entry to `sources.json` pointing to a known static page (e.g., `https://example.com`) and verify `scrape.py --source _test` produces valid JSON and passes validation.

Then remove the test entry.

**Step 4: Commit**

```bash
git add scripts/scrape.py
git commit -m "Add scrape.py: Playwright-based scraper with JS extractor support"
```

---

## Task 4: Build learn-source.py

**Files:**
- Create: `scripts/learn-source.py`
- Reference: `scripts/sources.json`, `scripts/scrape-prompt.md` (for schema reference)

This script visits a URL, captures the rendered HTML, sends it to Claude Sonnet to generate a JS extractor and navigation config, then verifies the extractor works.

**Step 1: Write learn-source.py**

The script must:

1. **Parse args**:
   - Positional: `url` (required)
   - `--id <source-id>` (required)
   - `--name <display-name>` (optional, defaults to id)
   - `--force` (overwrite existing extractor)
   - `--default-location <name>` (optional)
   - `--default-address <address>` (optional)
   - `--best-effort` (optional flag)
   - `--allowed-domains <domain1,domain2>` (optional, auto-detected from URL if omitted)

2. **Visit the URL** with Playwright:
   - Navigate to URL, wait for networkidle
   - Capture the rendered HTML via `page.content()`
   - Also capture a list of all links on the page (`page.evaluate` to get all `<a>` hrefs)
   - Take a screenshot for reference (save to `/tmp/learn-<id>.png`)

3. **Analyze with Claude**:
   - Use `claude` CLI in `--print` mode with Sonnet model: `claude --print --model sonnet -p "..."`
   - Prompt structure:
     ```
     You are analyzing a webpage to create a JS extractor for a dance event calendar.

     ## Target Schema
     [Include the event schema from scrape-prompt.md lines 16-37]

     ## Field Rules
     [Include field rules from scrape-prompt.md lines 42-56]

     ## Page HTML
     <html>
     [rendered HTML, truncated to ~50k chars if needed]
     </html>

     ## Links on page
     [list of hrefs]

     ## Instructions
     Analyze this page and respond with ONLY a JSON object (no markdown fences):
     {
       "navigation": [array of navigation steps to reach event listings],
       "pageType": "list" or "detail",
       "eventLinkSelector": "CSS selector" or null,
       "extractor": "JS code body"
     }

     The extractor is the body of a function that receives a `defaults` object with
     {source, sourceUrl, defaultLocation, defaultAddress} and must return an array
     of event objects. It runs inside page.evaluate() — use only browser APIs.

     The extractor should be robust: use optional chaining, null checks, try/catch
     around date parsing. Extract all events visible on the page.
     ```
   - Parse the JSON response
   - Extract `navigation`, `pageType`, `eventLinkSelector`, `extractor` (JS code)

4. **Write outputs**:
   - Write extractor JS to `scripts/extractors/<id>.js`
   - Update `scripts/sources.json`: add or update the source entry

5. **Verify**:
   - Run `python3 scripts/scrape.py --source <id>`
   - Check exit code and that the output file exists and is non-empty
   - If verification fails and this is the initial learn (not a retry): send error + HTML back to Claude for one more attempt
   - Print summary: number of events extracted, any warnings

6. **Cleanup**: remove temp screenshot

**Step 2: Make executable**

```bash
chmod +x scripts/learn-source.py
```

**Step 3: Test against one simple source**

Run: `python3 scripts/learn-source.py https://tadamsva.org/dances/ --id tadams`

TADAMS is likely the simplest/most structured source. Verify it produces a working extractor and valid event JSON.

**Step 4: Commit**

```bash
git add scripts/learn-source.py
git commit -m "Add learn-source.py: Claude-powered extractor generator"
```

---

## Task 5: Add self-healing repair loop to scrape.py

**Files:**
- Modify: `scripts/scrape.py`

**Step 1: Add repair function to scrape.py**

When a source fails extraction (empty result or validation failure), `scrape.py` should call a `repair_extractor()` function:

```python
def repair_extractor(source, page_html, current_js, error_output, round_num=1, max_rounds=3):
    """
    Send page HTML + broken extractor + error to Sonnet for repair.
    Write updated extractor, return True if fixed.
    """
    if round_num > max_rounds:
        return False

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

    # Call claude CLI with Sonnet
    result = subprocess.run(
        ["claude", "--print", "--model", "sonnet", "-p", prompt],
        capture_output=True, text=True
    )

    if result.returncode != 0:
        log(f"  Repair round {round_num}: Claude call failed")
        return False

    new_js = result.stdout.strip()
    # Strip markdown fences if present
    new_js = strip_markdown_fences(new_js)

    # Write updated extractor
    extractor_path = os.path.join(EXTRACTORS_DIR, source["extractor"])
    with open(extractor_path, "w") as f:
        f.write(new_js)

    # Update lastLearned in sources.json
    update_last_learned(source["id"])

    # Re-run extraction with new extractor
    success, new_error = run_single_source(source)
    if success:
        log(f"  Repair round {round_num}: Fixed!")
        return True
    else:
        log(f"  Repair round {round_num}: Still failing, trying again...")
        return repair_extractor(source, page_html, new_js, new_error, round_num + 1, max_rounds)
```

Key details:
- `strip_markdown_fences()`: remove ```javascript and ``` wrappers if Claude includes them
- `run_single_source()`: refactor the per-source scraping logic into a callable function that returns `(success: bool, error_output: str)`
- `update_last_learned()`: update the source's `lastLearned` timestamp in `sources.json`
- The repair loop captures the rendered page HTML before the first repair attempt (the page is still loaded in the browser)
- `EVENT_SCHEMA`: a constant string with the schema definition (extracted from scrape-prompt.md)

**Step 2: Wire repair into the main scrape loop**

In the main scrape loop, after extraction fails:
```python
if not success and extractor_exists:
    page_html = page.content()
    current_js = read_file(extractor_path)
    repaired = repair_extractor(source, page_html, current_js, error_output)
    if not repaired:
        log(f"  Repair failed after 3 rounds for {source['id']}")
        if source.get("bestEffort"):
            log(f"  {source['id']} is best-effort, continuing")
        else:
            failures.append(source["id"])
```

**Step 3: Test repair loop**

Create a deliberately broken extractor for `_test` source, run `scrape.py --source _test`, verify repair loop activates and the Sonnet call is made. (This requires Claude CLI to be available.)

**Step 4: Commit**

```bash
git add scripts/scrape.py
git commit -m "Add self-healing repair loop to scrape.py (Sonnet, 3 rounds max)"
```

---

## Task 6: Build discover.py

**Files:**
- Create: `scripts/discover.py`
- Reference: `scripts/sources.json`, `scripts/learn-source.py`

**Step 1: Write discover.py**

The script must:

1. **Read existing sources** from `sources.json` to know what's already tracked
2. **Search for new sources** using Claude CLI:
   - Prompt Claude (Sonnet) to search for Richmond VA dance events, classes, socials
   - Include the current source list so Claude skips known sources
   - Ask for: URL, source name, expected dance styles, reasoning for why this is a good source
   ```
   Search for Richmond, VA social dance event sources that are NOT already in our list.

   Known sources (skip these):
   {list of existing startUrls}

   Find websites that list dance events, classes, or socials in the Richmond VA area.
   Look for: studio websites, dance organization pages, community calendars, meetup groups.

   For each candidate, respond with a JSON array:
   [
     {
       "url": "https://...",
       "name": "Source Name",
       "expectedStyles": ["salsa", "swing"],
       "reasoning": "Why this is a good source"
     }
   ]
   ```
3. **Present candidates** to the user for approval (interactive prompt)
4. **For approved candidates**: optionally invoke `learn-source.py` if `--auto-learn` flag is set

**Step 2: Make executable**

```bash
chmod +x scripts/discover.py
```

**Step 3: Commit**

```bash
git add scripts/discover.py
git commit -m "Add discover.py: Claude-powered source discovery"
```

---

## Task 7: Update update.sh to use scrape.py

**Files:**
- Modify: `scripts/update.sh`

**Step 1: Replace Claude CLI loop with scrape.py call**

In `update.sh`, replace lines 89-134 (the per-source scraping loop) with:

```bash
# ─── Scraping via Playwright + JS extractors ─────────────────────────────
log "Starting scrape via scrape.py"

scrape_exit=0
python3 "$SCRIPT_DIR/scrape.py" 2>>"$SCRAPE_LOG" || scrape_exit=$?

if [[ "$scrape_exit" -ne 0 ]]; then
  log "WARNING: scrape.py exited with code $scrape_exit (some sources may have failed)"
fi

log "Scraping complete"
```

**Step 2: Remove hardcoded SOURCES array**

Remove the `SOURCES=( ... )` array from `update.sh` (line 23). The source list now comes from `sources.json`.

**Step 3: Add python3 playwright check**

Add to the dependency check section:
```bash
# Check playwright is installed
if ! python3 -c "import playwright" 2>/dev/null; then
  log "ERROR: playwright Python package not installed"
  exit 1
fi
```

**Step 4: Commit**

```bash
git add scripts/update.sh
git commit -m "Update update.sh to use scrape.py instead of Claude CLI loop"
```

---

## Task 8: Generate extractors for all 8 sources

**Depends on:** Tasks 3 and 4 (scrape.py and learn-source.py must be working)

**Step 1: Run learn-source.py for each source**

Run in order (simplest to most complex):

```bash
python3 scripts/learn-source.py https://tadamsva.org/dances/ --id tadams
python3 scripts/learn-source.py https://rvaswing.blogspot.com/ --id rvaswing
python3 scripts/learn-source.py https://www.westendballroom.org/ --id westendballroom
python3 scripts/learn-source.py https://arthurmurrayrichmond.com/ --id arthurmurray
python3 scripts/learn-source.py https://rigbysjig.com/ --id rigbysjig
python3 scripts/learn-source.py https://www.rvadance.net/events --id rvadance
python3 scripts/learn-source.py https://sites.google.com/view/thedancespace --id dancespace
python3 scripts/learn-source.py https://www.eventbrite.com/d/va--richmond/dance-classes/ --id eventbrite --best-effort
```

**Step 2: Verify all sources**

Run: `python3 scripts/scrape.py`

Check that each source produces valid JSON. Review event counts per source.

**Step 3: Run full pipeline**

```bash
python3 scripts/scrape.py
python3 scripts/merge.py
```

Verify `site/data/events.json` is populated with real events.

**Step 4: Commit all extractors**

```bash
git add scripts/extractors/ scripts/sources.json site/data/sources/ site/data/events.json
git commit -m "Generate extractors for all 8 sources via learn-source.py"
```

---

## Task 9: End-to-end integration test

**Step 1: Run full pipeline via update.sh**

```bash
./scripts/update.sh
```

Verify: scraping, validation, merge, and git commit all succeed.

**Step 2: Test self-healing**

Deliberately break one extractor (e.g., change a CSS selector in `scripts/extractors/tadams.js`), then run:

```bash
python3 scripts/scrape.py --source tadams
```

Verify: repair loop activates, Sonnet fixes the extractor, events are extracted.

**Step 3: Test partial failure**

Temporarily rename one extractor file so it's missing, run full scrape, verify other sources still work and the missing source is logged as a warning.

**Step 4: Commit any fixes**

```bash
git add -A
git commit -m "Fix integration issues from end-to-end testing"
```

---

## Task Dependencies

```
Task 1 (install playwright)
  └─► Task 2 (sources.json)
       ├─► Task 3 (scrape.py core)
       │    ├─► Task 5 (repair loop) ─────────────────┐
       │    └─► Task 8 (generate extractors) ◄────────┤
       ├─► Task 4 (learn-source.py) ──────────────────►┤
       ├─► Task 6 (discover.py)                        │
       └─► Task 7 (update.sh) ◄───────────────────────┘
                                                        │
                                          Task 9 (e2e test) ◄──┘
```

**Parallelizable after Task 2:**
- Tasks 3, 4, 6 can run in parallel
- Task 5 depends on Task 3
- Task 7 depends on Task 3
- Task 8 depends on Tasks 3 + 4
- Task 9 depends on all others
