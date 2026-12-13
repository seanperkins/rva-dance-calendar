---
schemaVersion: 1
slug: rva-dance-calendar
title: "RVA Dance Calendar"
tagline: "Self-healing social dance calendar for Richmond, VA with per-style ICS feeds."
why: "Richmond's social dance scene spans salsa, swing, ballroom, and contra across dozens of venues whose event pages constantly change markup. I built per-source Playwright extractors with an automated repair loop so the calendar stays fresh without babysitting."
kind: data
tags: ["rva", "calendar", "playwright", "python"]
launched: 2026-03-19
links:
  play: https://seanperkins.github.io/rva-dance-calendar/
  repo: https://github.com/seanperkins/rva-dance-calendar
facts:
  platform: ["web", "ICS", "RSS"]
  tech: ["Python", "Playwright", "GitHub Pages"]
  builtWith: "Python and Playwright, written with Claude Code"
---

- Aggregates Richmond social dance events using per-source headless Playwright extractors and deduplicated recurring-event projection.
- Runs a self-healing repair loop guarded by `node --check` whenever a venue changes its page markup.
- Publishes a zero-build web calendar, RSS feed, and per-style subscribable ICS feeds (Latin, Swing, Ballroom, Contra, and individual dances).
