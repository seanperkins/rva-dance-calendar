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
- Runs on the shared `rva_calendar_core` package, whose repair loop checks each rewritten extractor before it is saved.
- Records per-source health and refreshes twice a week under launchd, with failure and auto-repair notifications.
- Publishes a zero-build web calendar, RSS feed, and per-style subscribable ICS feeds (Latin, Swing, Ballroom, Contra, and individual dances).
- Part of the RVA Indie Arts Hub alongside the burlesque and figure drawing calendars.
