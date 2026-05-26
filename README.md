# RVA Dance Calendar

A filterable calendar of social dance events around Richmond, Virginia.

**Live site:** https://seanperkins.github.io/rva-dance-calendar/

**Subscribe (ICS feed):** https://seanperkins.github.io/rva-dance-calendar/data/calendar.ics — works with Apple Calendar, Google Calendar, Outlook, and Fantastical. The site has Subscribe / Copy URL buttons at the top, plus a picker for filtered feeds (Latin, Swing, Ballroom, Contra, plus per-style feeds like Salsa or Lindy Hop). See `scripts/generate_ics.py` for the full list — add a row to `FEEDS` to introduce a new bundle.

**RSS feed:** https://seanperkins.github.io/rva-dance-calendar/data/feed.rss — one item per upcoming event, sorted by date. Useful for feed readers (NetNewsWire, Feedly, Miniflux, etc.).

The site aggregates events from venue websites and event aggregators across the
Richmond metro area into a single feed. The frontend is zero-build vanilla
HTML, CSS, and JavaScript served from GitHub Pages.

## How it works

```
Playwright + JS extractors  →  per-source JSON  →  merge.py  →  events.json  →  GitHub Pages
```

- `scripts/scrape.py` drives a headless browser through each source defined in
  `scripts/sources.json`, running a per-source JS extractor against the page.
- When an extractor fails, a self-healing repair loop asks Claude Sonnet to
  patch it (with a `node --check` guard so prose responses can't corrupt the
  extractor file).
- `scripts/learn-source.py` bootstraps a new source: visits the URL, asks
  Claude to design a navigation plan and extractor, and writes both into
  `scripts/extractors/` and `sources.json`.
- `scripts/merge.py` deduplicates, projects recurring events four weeks
  forward, prunes the past, and writes `site/data/events.json`.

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

Requires Python 3, `jq`, `node` (for the extractor syntax check), the Claude
CLI, and a Python venv with `playwright` installed.

## Adding a venue

1. Run `learn-source.py` against the venue's event page.
2. Inspect the generated extractor in `scripts/extractors/<id>.js`.
3. Run `scrape.py --source <id>` to verify it produces valid events.

See `CLAUDE.md` for the full event schema and conventions.
