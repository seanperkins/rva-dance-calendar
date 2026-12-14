# AGENTS.md — RVA Dance Calendar

## Project Description

RVA Dance Calendar is a static site that aggregates social dance events across Richmond, VA into a single filterable calendar. The scripts under `scripts/` are thin shims over `rva_calendar_core` (resolved from `RVA_CALENDAR_CORE_PATH`, an installed package, or the sibling `../rva-arts-hub` checkout), running per-source Playwright JS extractors with a gated Claude repair loop and serving zero-build vanilla HTML/CSS/JS on GitHub Pages.

## Architecture

```
Playwright + JS extractors (rva_calendar_core)  -->  site/data/sources/*.json  -->  events.json + 21 ICS + RSS + health.json  -->  GitHub Pages
```

- **Shared engine**: `scripts/*.py` and `scripts/validate.sh` are thin shims over `rva_calendar_core` in the sibling `rva-arts-hub` checkout (or `RVA_CALENDAR_CORE_PATH`). Scripts exit non-zero if the core is unavailable.
- **Scraping**: `scripts/run_pipeline.py` (or `scripts/scrape.py`) runs `PlaywrightJsDriver` over `scripts/sources.json` and `scripts/extractors/*.js`, writing validated snapshots under `site/data/sources/`.
- **Validation**: `scripts/validate.sh` delegates to `scripts/validate.py` -> `rva_calendar_core.validate` (JSON syntax, schema, enums, Richmond geo check, `allowedDomains`, and active-window 50% regression guard).
- **Merge & Feeds**: `rva_calendar_core` deduplicates, projects recurring events 4 weeks out, prunes ended events in UTC, writes `site/data/events.json`, 21 ICS feeds (`DANCE_FEEDS` in `scripts/calendar_config.py`), `feed.rss`, `venues.json`, and `health.json`.
- **Serving**: GitHub Pages serves the `site/` directory. No build step.

## Prerequisites

- **Python 3** (with `.venv` containing `playwright`)
- **`rva_calendar_core`** (sibling `../rva-arts-hub` checkout or `RVA_CALENDAR_CORE_PATH`)
- **`node`** (fail-closed `node --check` gate for extractor repair)
- **Claude CLI** (for self-healing extractor repair)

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
│   ├── update.sh                # Serialized orchestrator: run_pipeline.py -> commit -> push
│   ├── validate.sh              # Thin wrapper calling scripts/validate.py (rva_calendar_core)
│   └── merge.py                 # Thin shim delegating to rva_calendar_core merge + guard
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
- Deduplication, recurring event projection, and past-event pruning all live in `rva_calendar_core` (deterministic Python, invoked via `scripts/run_pipeline.py` and `scripts/merge.py`).
- The LLM (Claude) is NEVER involved in dedup or projection. Claude's only job is scraping and extracting what is on the page.
- This separation is intentional — LLM output is non-deterministic and must not be trusted for data pipeline logic.

### Other Conventions
- Use 24-hour time format (HH:MM) for all time fields.
- Dates are always YYYY-MM-DD.
- `costValue` is `0` for free events, `null` if unknown, or the lowest numeric dollar amount.
- `status` is `"confirmed"` for scraped events and `"projected"` for events materialized by merge.py from recurring schedules.

## Pipeline Safety

- **Atomic writes**: `rva_calendar_core.cache.atomic_write_batch` stages every file in its target directory and swaps under a fenced lock with rollback on error. A failed scrape never overwrites good data.
- **Partial failure tolerance**: If one source fails, the previous version of that source file is kept. The merge always uses the latest valid file for each source.
- **Regression guard**: Validation aborts if total event count drops by more than 50%.
- **URL allowlists**: Each source has an allowed domain list. Events with non-matching URLs are rejected during validation.
- **Eventbrite is best-effort**: If Eventbrite scraping fails, it is logged as a warning but does not fail the pipeline.
