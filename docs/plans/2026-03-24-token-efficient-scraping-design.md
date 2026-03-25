# Token-Efficient Scraping Pipeline — Design Doc

**Date:** 2026-03-24
**Status:** Draft

## Problem

The current scraping pipeline invokes Claude CLI once per source, passing the full 182-line scrape prompt and receiving the entire page HTML through the LLM context window. For 8 sources, this burns significant tokens on every run — even though these sites rarely change structure. The LLM re-discovers the same DOM layout every time.

## Design Goals

1. **Zero LLM tokens on the happy path.** Routine scrapes use Playwright directly with stored JS extractors.
2. **Self-healing.** When a site changes and extraction fails, a Sonnet agent diagnoses the problem, updates the extractor, and verifies the fix — up to 3 rounds.
3. **Discoverable.** A separate discovery script uses Claude + search to find new Richmond dance sources.
4. **Learnable.** A learn script visits any URL, figures out navigation and page structure, and writes the extractor — usable both manually and programmatically.

## Architecture Overview

```
                  One-time / on breakage              Every run (zero LLM)
                  ========================            ====================

  discover.py     learn-source.py                     scrape.py
  (Claude +       (Claude +            writes         (Playwright +
   search)         Playwright)  ───────────────►       JS extractors)
       │                                                    │
       │  new URL      sources.json                         │
       ▼               extractors/*.js                      ▼
  learn-source.py      ◄──────────────────         source .tmp.json
                       ◄── repair loop ──┐              │
                           (Sonnet,       │         validate.sh
                            3 rounds max) │              │
                                          │         on failure
                                          └──────────────┘
```

## File Structure (new files)

```
scripts/
├── scrape.py              # Playwright + JS extractors (replaces claude --print calls)
├── learn-source.py        # Claude-powered: visits URL, writes config + extractor
├── discover.py            # Claude-powered: searches for new RVA dance sources
├── extractors/            # Per-source JS extraction scripts (run in browser context)
│   ├── dancespace.js
│   ├── rvaswing.js
│   ├── rvadance.js
│   ├── tadams.js
│   ├── westendballroom.js
│   ├── eventbrite.js
│   ├── arthurmurray.js
│   └── rigbysjig.js
└── sources.json           # Source registry
```

Existing files (`update.sh`, `validate.sh`, `merge.py`) are modified but not replaced.

## Source Registry: `sources.json`

Central config file listing all sources and their extraction metadata.

```json
[
  {
    "id": "dancespace",
    "name": "The Dance Space",
    "startUrl": "https://sites.google.com/view/thedancespace",
    "navigation": [
      {"action": "goto", "url": "https://sites.google.com/view/thedancespace"}
    ],
    "pageType": "list",
    "eventLinkSelector": null,
    "extractor": "dancespace.js",
    "allowedDomains": ["sites.google.com"],
    "defaultLocation": "The Dance Space",
    "defaultAddress": "6004 West Broad St, Richmond, VA 23230",
    "bestEffort": false,
    "lastLearned": "2026-03-24T12:00:00Z"
  }
]
```

### Field Definitions

| Field | Type | Description |
|---|---|---|
| `id` | string | Source identifier, matches filenames and `source` field in events |
| `name` | string | Human-readable source name |
| `startUrl` | string | Entry point URL for scraping |
| `navigation` | array | Steps to reach the event listing: `goto`, `click`, `scroll`, `wait` actions |
| `pageType` | string | `"list"` (all events on one page) or `"detail"` (must follow links to individual event pages) |
| `eventLinkSelector` | string/null | For `"detail"` page type: CSS selector to find links to individual event pages |
| `extractor` | string | Filename in `scripts/extractors/` |
| `allowedDomains` | string[] | Domain allowlist for URL validation |
| `defaultLocation` | string/null | Static venue name (avoids re-extracting known values) |
| `defaultAddress` | string/null | Static venue address |
| `bestEffort` | boolean | If true, failure is a warning not an error |
| `lastLearned` | string | ISO timestamp of when the extractor was last generated/updated |

### Navigation Actions

Navigation steps execute in order before the extractor runs:

| Action | Fields | Description |
|---|---|---|
| `goto` | `url` | Navigate to URL |
| `click` | `selector` | Click an element |
| `scroll` | `direction`, `amount` | Scroll the page |
| `wait` | `selector` or `ms` | Wait for element or fixed delay |

## JS Extractors

Each extractor is a self-contained JS function that runs in the browser context via Playwright's `page.evaluate()`. It returns an array of event objects matching the event schema.

### Contract

```javascript
// scripts/extractors/example.js
//
// Runs inside page.evaluate(). Has access to `document` and browser APIs.
// Must return an array of event objects.
// Must NOT use Node.js APIs (fs, require, etc.).
// The `defaults` argument provides defaultLocation, defaultAddress, and source id.

(function(defaults) {
  const events = [];

  // ... DOM traversal and extraction logic ...

  document.querySelectorAll('.event-item').forEach(el => {
    events.push({
      source: defaults.source,
      sourceUrl: defaults.sourceUrl,
      title: el.querySelector('.title')?.textContent?.trim() || '',
      date: /* extracted and formatted as YYYY-MM-DD */,
      startTime: /* extracted and formatted as HH:MM 24hr */,
      endTime: null,
      location: defaults.defaultLocation || /* extracted */,
      address: defaults.defaultAddress || /* extracted */,
      cost: /* extracted */,
      costValue: /* parsed number or null */,
      url: /* extracted href */,
      description: /* extracted */,
      danceStyles: /* mapped to allowed values */,
      eventType: /* inferred: class|social|workshop|performance */,
      level: 'all-levels',
      status: 'confirmed',
      registrationStatus: 'unknown',
      recurring: false,
      recurringSchedule: null
    });
  });

  return events;
})(defaults)
```

### For `"detail"` Page Types

When `pageType` is `"detail"`, `scrape.py` first collects event page URLs using `eventLinkSelector`, then navigates to each and runs the extractor. The extractor handles a single event page and returns a one-element array.

## Script: `scrape.py` (Happy Path)

The main scraper. Uses Playwright directly — no LLM involvement.

### Flow

```
for each source in sources.json:
    1. Launch browser page
    2. Execute navigation steps (goto, click, wait, scroll)
    3. If pageType == "detail":
         a. Collect event URLs via eventLinkSelector
         b. For each URL: navigate, run extractor, collect result
       Else (pageType == "list"):
         a. Run extractor on current page
    4. Apply defaults (defaultLocation, defaultAddress)
    5. Write results to sources/<id>.tmp.json
    6. Run validate.sh on the tmp file
    7. On validation pass: mv to sources/<id>.json
    8. On failure (empty result or validation fail):
         → Trigger self-healing repair loop
```

### Dependencies

- `playwright` Python package (with chromium browser)
- Python 3 stdlib

### Invocation

```bash
# Scrape all sources
python3 scripts/scrape.py

# Scrape a single source
python3 scripts/scrape.py --source dancespace
```

## Script: `learn-source.py`

Uses Claude to analyze a source website and generate the navigation config + JS extractor.

### Flow

```
1. Accept URL (and optional source id)
2. Use Playwright to load the page, capture rendered HTML
3. Send HTML + event schema + instructions to Claude API (or Claude CLI)
4. Claude identifies:
   a. Whether this is a list page or needs navigation to sub-pages
   b. The navigation steps to reach event listings
   c. Whether events are all on one page (list) or require following links (detail)
   d. The JS extractor code
5. Write extractor to scripts/extractors/<id>.js
6. Update sources.json with new entry
7. Verify: run scrape.py --source <id> to confirm extraction works
8. If verification fails, send error + page HTML back to Claude for one retry
```

### Invocation

```bash
# Learn a new source
python3 scripts/learn-source.py https://tadamsva.org/dances/ --id tadams

# Re-learn an existing source (overwrites extractor)
python3 scripts/learn-source.py https://tadamsva.org/dances/ --id tadams --force
```

## Script: `discover.py`

Uses Claude + web search to find new Richmond dance event sources.

### Flow

```
1. Search for Richmond VA dance events/classes/socials
2. Claude evaluates results, filters to likely event listing pages
3. Cross-reference against existing sources.json to skip known sources
4. Output candidate list with URLs and reasoning
5. User approves candidates
6. For each approved candidate: invoke learn-source.py
```

### Invocation

```bash
# Discover new sources (interactive approval)
python3 scripts/discover.py

# Discover and auto-learn approved sources
python3 scripts/discover.py --auto-learn
```

## Self-Healing Repair Loop

When `scrape.py` fails to extract data for a source (empty result or validation failure), it triggers an automated repair cycle.

### Flow

```
for round in 1..3:
    1. Capture current page HTML (rendered, not source)
    2. Read current extractor JS
    3. Read error output (validation errors or empty result)
    4. Send to Claude Sonnet:
       - "Here is the page HTML, the current extractor, and the error.
          Write an updated extractor that fixes the issue."
    5. Write updated extractor to scripts/extractors/<id>.js
    6. Re-run scrape.py --source <id> with new extractor
    7. If validation passes: update lastLearned timestamp, break
    8. If still fails: continue to next round

if all 3 rounds fail:
    - Log error
    - Keep previous source file (existing partial-failure behavior)
    - If bestEffort: warn and continue
    - Else: flag as failure in pipeline output
```

### Model Choice

- **Repair loop**: Claude Sonnet (fast, cheap, good at focused code fixes)
- **learn-source.py**: Claude Sonnet (page analysis + code generation)
- **discover.py**: Claude Sonnet (search + reasoning about results)

Sonnet is sufficient for all three — the tasks are well-scoped and don't need Opus-level reasoning.

## Changes to Existing Files

### `update.sh`

Replace the per-source Claude CLI loop with a single call to `scrape.py`:

```bash
# Before (current):
for source in "${SOURCES[@]}"; do
  claude --print -p "Scrape ONLY the $source source. ..." > "$tmp_file"
  ...
done

# After:
python3 "$SCRIPT_DIR/scrape.py" 2>>"$SCRAPE_LOG"
```

The scrape/validate/promote cycle moves into `scrape.py`. `update.sh` still handles locking, merge, regression check, git commit/push.

### `validate.sh`

No changes. Still validates per-source JSON files and merged events.json.

### `merge.py`

No changes. Still reads from `site/data/sources/*.json`.

### `scrape-prompt.md`

Retained for reference but no longer used in the happy path. Could be useful as context for `learn-source.py` when teaching Claude what schema to target.

### `sources.json` replaces hardcoded source lists

The `SOURCES` array in `update.sh` and the source sections in `scrape-prompt.md` are replaced by `sources.json` as the single source of truth. `update.sh` reads source IDs from `sources.json` (via jq) instead of a hardcoded bash array.

## Token Cost Comparison

| Scenario | Current Pipeline | New Pipeline |
|---|---|---|
| Happy path (all sources work) | ~8 Claude CLI calls, full page HTML in context each time | 0 LLM tokens |
| One source breaks | Same as above (no detection) | 1-3 Sonnet calls for repair |
| New source added | Manual prompt editing + Claude CLI | 1 Sonnet call (learn-source.py) |
| Discovery | Manual research | 1 Sonnet call (discover.py) |

Estimated token savings on happy path: **~100%** (from ~50-100k tokens/run to zero).

## Dependencies

New Python dependency: `playwright`

```bash
pip install playwright
playwright install chromium
```

This is the only new dependency. All other code remains stdlib Python + bash + jq.

## Migration Plan

1. Install playwright, create `scripts/extractors/` directory and `sources.json`
2. Run `learn-source.py` for each of the 8 existing sources to generate extractors
3. Test `scrape.py` against all sources, compare output to current Claude CLI output
4. Update `update.sh` to call `scrape.py` instead of the Claude CLI loop
5. Verify full pipeline: scrape -> validate -> merge -> events.json
6. Remove Claude CLI scraping from `update.sh` (keep `scrape-prompt.md` as reference)

## Success Criteria

- All 8 existing sources produce valid JSON via Playwright + JS extractors with zero LLM tokens
- Self-healing repair loop successfully fixes a deliberately broken extractor within 3 rounds
- `learn-source.py` can onboard a new source from just a URL
- `discover.py` can find at least one source not in the current list
- Full pipeline runs end-to-end: scrape.py -> validate.sh -> merge.py -> events.json
- No regressions in event data quality vs current Claude CLI output
