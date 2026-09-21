# AGENTS.md — RVA Dance Calendar

## Project Description

RVA Dance Calendar is a static site that aggregates social dance events across Richmond, VA into a single filterable calendar. It uses Claude CLI with Playwright MCP to scrape 8 venue and aggregator websites, normalize events into a standard JSON schema, and serve the result via GitHub Pages. The frontend is zero-build vanilla HTML/CSS/JS with no frameworks or bundlers.

## Architecture

```
Claude CLI + Playwright MCP  -->  per-source JSON files  -->  merge.py  -->  events.json  -->  Static Site (GitHub Pages)
```

- **Scraping**: Claude CLI reads `scripts/scrape-prompt.md` and uses Playwright MCP to visit each source URL, extracting events into per-source JSON files under `site/data/sources/`.
- **Validation**: `scripts/validate.sh` checks syntax (jq), schema (required fields, enums, date validity, ZIP codes, URL allowlists), and regression (event count drops).
- **Merge**: `scripts/merge.py` merges all source files, deduplicates using a deterministic composite key, projects recurring events 4 weeks out, prunes past events, and writes `site/data/events.json`.
- **Serving**: GitHub Pages serves the `site/` directory. No build step.

## Prerequisites

- **Python 3** (ships with macOS)
- **jq** (`brew install jq`)
- **Claude CLI** with Playwright MCP configured

## Key Commands

```bash
# Local development server
cd site && python -m http.server 8000

# Run the full scrape/validate/merge pipeline
./scripts/update.sh

# Validate a single source file or events.json
./scripts/validate.sh site/data/sources/dancespace.json
./scripts/validate.sh site/data/events.json

# Run merge (dedup + projection + pruning)
python3 scripts/merge.py
```

## File Structure

```
rva-dance-calendar/
├── AGENTS.md                    # This file — project instructions
├── scripts/
│   ├── scrape-prompt.md         # Scraping instructions for Claude CLI
│   ├── update.sh                # Orchestrator: scrape -> validate -> merge -> commit -> push
│   ├── validate.sh              # Schema + regression validation (bash + jq + date)
│   └── merge.py                 # Merge, dedup, projection, pruning (Python 3)
├── site/
│   ├── index.html               # Main page
│   ├── app.js                   # Frontend rendering and filtering
│   ├── style.css                # Styles
│   └── data/
│       ├── events.json          # Merged, deduplicated event data
│       └── sources/             # Per-source scrape outputs
│           ├── dancespace.json
│           ├── rvaswing.json
│           ├── rvadance.json
│           ├── tadams.json
│           ├── westendballroom.json
│           ├── eventbrite.json
│           ├── arthurmurray.json
│           └── rigbysjig.json
└── docs/
    └── plans/                   # Design docs
```

## Event Schema (brief)

Each event in `events.json` has these fields: `source`, `sourceUrl`, `title`, `date` (YYYY-MM-DD), `startTime` (HH:MM 24hr), `endTime`, `location`, `address`, `cost`, `costValue`, `url`, `description`, `danceStyles`, `eventType`, `level`, `status`, `registrationStatus`, `recurring`, `recurringSchedule`.

See the PRD (`rva-dance-calendar.prd`) for full field definitions, allowed enum values, and the complete dance styles vocabulary.

## Code Conventions

### Vanilla JS only
No frameworks, no bundlers, no build step. All frontend code is plain HTML, CSS, and JavaScript.

### XSS Prevention — CRITICAL
- **ALWAYS use `textContent`** to render scraped data into the DOM. NEVER use `innerHTML` with scraped data.
- URLs rendered as `<a>` elements must be set via `element.href = url`, not string interpolation into HTML.
- This is the primary defense against XSS from scraped content.

### Link Safety — CRITICAL
- ALL outbound event links must have `rel="noopener noreferrer"` and `target="_blank"`.
- This applies to every `<a>` element that links to an external site.

### Deterministic Data Processing
- Deduplication, recurring event projection, and past-event pruning are all done in `merge.py` (deterministic Python code).
- The LLM (Claude) is NEVER involved in dedup or projection. Claude's only job is scraping and extracting what is on the page.
- This separation is intentional — LLM output is non-deterministic and must not be trusted for data pipeline logic.

### Other Conventions
- Use 24-hour time format (HH:MM) for all time fields.
- Dates are always YYYY-MM-DD.
- `costValue` is `0` for free events, `null` if unknown, or the lowest numeric dollar amount.
- `status` is `"confirmed"` for scraped events and `"projected"` for events materialized by merge.py from recurring schedules.

## Pipeline Safety

- **Atomic writes**: Scraper writes to `.tmp.json`, validation promotes to `.json`. A failed scrape never overwrites good data.
- **Partial failure tolerance**: If one source fails, the previous version of that source file is kept. The merge always uses the latest valid file for each source.
- **Regression guard**: Validation aborts if total event count drops by more than 50%.
- **URL allowlists**: Each source has an allowed domain list. Events with non-matching URLs are rejected during validation.
- **Eventbrite is best-effort**: If Eventbrite scraping fails, it is logged as a warning but does not fail the pipeline.
