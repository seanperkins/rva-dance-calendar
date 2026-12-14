# RVA Dance Calendar

A filterable calendar of social dance events around Richmond, Virginia.

**Live site:** https://seanperkins.github.io/rva-dance-calendar/

**Subscribe (ICS feed):** https://seanperkins.github.io/rva-dance-calendar/data/calendar.ics — works with Apple Calendar, Google Calendar, Outlook, and Fantastical. The site has Subscribe / Copy URL buttons at the top, plus a picker for filtered feeds (Latin, Swing, Ballroom, Contra, plus per-style feeds like Salsa or Lindy Hop). See `DANCE_FEEDS` in `scripts/calendar_config.py` for the full list — add a `FeedSpec` row there to introduce a new bundle.

**RSS feed:** https://seanperkins.github.io/rva-dance-calendar/data/feed.rss — one item per upcoming event, sorted by date. Useful for feed readers (NetNewsWire, Feedly, Miniflux, etc.).

The site aggregates events from venue websites and event aggregators across the
Richmond metro area into a single feed. The frontend is zero-build vanilla
HTML, CSS, and JavaScript served from GitHub Pages.

## How it works

```
Playwright + JS extractors  →  per-source JSON  →  merge.py  →  events.json  →  GitHub Pages
```

- The scripts under `scripts/` are thin shims over `rva_calendar_core` in the sibling `rva-arts-hub` checkout (or `RVA_CALENDAR_CORE_PATH` / installed package).
- `scripts/scrape.py` and `scripts/run_pipeline.py` drive headless Playwright through each source in `scripts/sources.json`, running per-source JS extractors with a gated Claude Sonnet self-healing repair loop (`node --check` + static deny-list + `page.route` containment).
- `scripts/learn-source.py` bootstraps a new source: visits the URL, asks Claude to design a navigation plan and extractor, and writes both into `scripts/extractors/` and `sources.json`.
- `scripts/merge.py` delegates to `rva_calendar_core` to deduplicate, project recurring events four weeks forward, prune ended events in UTC, enforce the active-window 50% regression guard, and write `site/data/events.json`.

## Local development

```bash
# Serve the site locally
cd site && python -m http.server 8000

# Run the full scrape → validate → merge pipeline
./scripts/update.sh

# Scrape a single source
.venv/bin/python scripts/scrape.py --source tadams

# Add a new source (Claude figures out the selectors)
.venv/bin/python scripts/learn-source.py "<url>" --id <slug> --name "<display>"
```

Requires Python 3, `rva_calendar_core` (sibling `../rva-arts-hub` checkout or `RVA_CALENDAR_CORE_PATH`), `node` (for the extractor syntax check), the Claude CLI, and a Python venv with `playwright` installed.

## Adding a venue

1. Run `learn-source.py` against the venue's event page.
2. Inspect the generated extractor in `scripts/extractors/<id>.js`.
3. Run `scrape.py --source <id>` to verify it produces valid events.

See `CLAUDE.md` for the full event schema and conventions.
