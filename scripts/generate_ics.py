#!/usr/bin/env python3
"""Generate ICS calendar feeds from site/data/events.json.

Writes one master feed (calendar.ics) plus one feed per dance style and a
handful of curated combos (latin, swing, ballroom, country). The frontend
loads feeds.json to populate the subscribe picker, so adding a new feed
only requires editing the FEEDS table below.
"""
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EVENTS_PATH = ROOT / "site" / "data" / "events.json"
DATA_DIR = ROOT / "site" / "data"

# Feed definitions. `styles=None` means "include every event".
# Adding a new feed: append a row and re-run. The picker auto-updates.
FEEDS = [
    {"slug": None,            "name": "All events",         "file": "calendar.ics",            "styles": None},

    # Curated combos (broad scenes that often overlap)
    {"slug": "latin",         "name": "Latin (Salsa + Bachata + Kizomba + Zouk)",
                                                            "file": "calendar-latin.ics",      "styles": ["salsa", "bachata", "kizomba", "zouk"]},
    {"slug": "swing",         "name": "Swing (Lindy + ECS + WCS + Blues)",
                                                            "file": "calendar-swing.ics",      "styles": ["lindy-hop", "east-coast-swing", "west-coast-swing", "blues"]},
    {"slug": "ballroom",      "name": "Ballroom + Tango",   "file": "calendar-ballroom.ics",   "styles": ["ballroom", "tango"]},
    {"slug": "country",       "name": "Country (Two-Step + Line + Carolina Shag)",
                                                            "file": "calendar-country.ics",    "styles": ["two-step", "line-dancing", "carolina-shag"]},

    # Single-style feeds
    {"slug": "salsa",         "name": "Salsa only",         "file": "calendar-salsa.ics",      "styles": ["salsa"]},
    {"slug": "bachata",       "name": "Bachata only",       "file": "calendar-bachata.ics",    "styles": ["bachata"]},
    {"slug": "kizomba",       "name": "Kizomba only",       "file": "calendar-kizomba.ics",    "styles": ["kizomba"]},
    {"slug": "zouk",          "name": "Zouk only",          "file": "calendar-zouk.ics",       "styles": ["zouk"]},
    {"slug": "lindy-hop",     "name": "Lindy Hop only",     "file": "calendar-lindy-hop.ics",  "styles": ["lindy-hop"]},
    {"slug": "east-coast-swing", "name": "East Coast Swing only", "file": "calendar-east-coast-swing.ics", "styles": ["east-coast-swing"]},
    {"slug": "west-coast-swing", "name": "West Coast Swing only", "file": "calendar-west-coast-swing.ics", "styles": ["west-coast-swing"]},
    {"slug": "blues",         "name": "Blues only",         "file": "calendar-blues.ics",      "styles": ["blues"]},
    {"slug": "tango",         "name": "Tango only",         "file": "calendar-tango.ics",      "styles": ["tango"]},
    {"slug": "contra",        "name": "Contra only",        "file": "calendar-contra.ics",     "styles": ["contra"]},
    {"slug": "two-step",      "name": "Two-Step only",      "file": "calendar-two-step.ics",   "styles": ["two-step"]},
    {"slug": "line-dancing",  "name": "Line Dancing only",  "file": "calendar-line-dancing.ics", "styles": ["line-dancing"]},
    {"slug": "carolina-shag", "name": "Carolina Shag only", "file": "calendar-carolina-shag.ics", "styles": ["carolina-shag"]},
    {"slug": "hip-hop",       "name": "Hip-Hop only",       "file": "calendar-hip-hop.ics",    "styles": ["hip-hop"]},
    {"slug": "hustle",        "name": "Hustle only",        "file": "calendar-hustle.ics",     "styles": ["hustle"]},
    {"slug": "fusion",        "name": "Fusion only",        "file": "calendar-fusion.ics",     "styles": ["fusion"]},
]


def escape_ics(s):
    if not s:
        return ""
    return (s.replace("\\", "\\\\")
             .replace(";", "\\;")
             .replace(",", "\\,")
             .replace("\n", "\\n"))


def fold(line):
    """Fold long lines per RFC 5545 (75 octets max, continuation starts with space)."""
    max_len = 75
    if len(line) <= max_len:
        return line
    out = [line[:max_len]]
    pos = max_len
    while pos < len(line):
        out.append(" " + line[pos:pos + max_len - 1])
        pos += max_len - 1
    return "\r\n".join(out)


def fmt_date(d):
    return d.replace("-", "")


def add_hours(time_str, hours):
    h, m = (int(x) for x in time_str.split(":"))
    h = (h + hours) % 24
    return f"{h:02d}:{m:02d}"


def event_lines(event):
    date = event.get("date")
    if not date:
        return []

    lines = ["BEGIN:VEVENT"]
    uid_time = (event.get("startTime") or "0000").replace(":", "")
    source = event.get("source", "unknown")
    # Include a title hash so two events at the same source/date/time
    # (e.g. concurrent class tracks) get distinct UIDs. Otherwise calendar
    # apps treat them as duplicates and only keep one.
    title_slug = re.sub(r"[^a-z0-9]+", "", (event.get("title") or "").lower())[:24]
    title_hash = hashlib.sha1((event.get("title") or "").encode("utf-8")).hexdigest()[:6]
    lines.append(f"UID:{date}-{uid_time}-{source}-{title_slug}-{title_hash}@rvadance")
    lines.append(f"DTSTAMP:{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}")

    start_time = event.get("startTime")
    end_time = event.get("endTime")

    if start_time:
        if not end_time:
            end_time = add_hours(start_time, 2)
        lines.append(f"DTSTART:{fmt_date(date)}T{start_time.replace(':', '')}00")
        lines.append(f"DTEND:{fmt_date(date)}T{end_time.replace(':', '')}00")
    else:
        end_dt = datetime.strptime(date, "%Y-%m-%d") + timedelta(days=1)
        lines.append(f"DTSTART;VALUE=DATE:{fmt_date(date)}")
        lines.append(f"DTEND;VALUE=DATE:{end_dt.strftime('%Y%m%d')}")

    lines.append(fold(f"SUMMARY:{escape_ics(event['title'])}"))

    location = event.get("location") or ""
    if event.get("address"):
        location = f"{location}, {event['address']}" if location else event["address"]
    if location:
        lines.append(fold(f"LOCATION:{escape_ics(location)}"))

    desc_parts = []
    if event.get("description"):
        desc_parts.append(event["description"])

    meta = []
    if event.get("eventType"):
        meta.append(event["eventType"].title())
    styles = event.get("danceStyles") or []
    if styles:
        pretty = ", ".join(s.replace("-", " ").title() for s in styles)
        meta.append(pretty)
    if event.get("level") and event["level"] != "all-levels":
        meta.append(event["level"].title())
    if meta:
        desc_parts.append(" • ".join(meta))

    if event.get("cost"):
        desc_parts.append(f"Cost: {event['cost']}")
    if event.get("url"):
        desc_parts.append(f"More info: {event['url']}")

    if desc_parts:
        sep = escape_ics("\n\n")
        desc = sep.join(escape_ics(p) for p in desc_parts)
        lines.append(fold(f"DESCRIPTION:{desc}"))

    if event.get("url"):
        lines.append(f"URL:{event['url']}")

    if event.get("status") == "projected":
        lines.append("STATUS:TENTATIVE")
    else:
        lines.append("STATUS:CONFIRMED")

    lines.append("END:VEVENT")
    return lines


def event_matches(event, style_filter):
    """Return True if `event` should be included in a feed filtered to `style_filter`.

    `style_filter` is None (all events) or a list of dance style slugs.
    """
    if style_filter is None:
        return True
    event_styles = event.get("danceStyles") or []
    target = set(style_filter)
    return any(s in target for s in event_styles)


def render_feed(events, feed):
    cal_name = "RVA Dance"
    if feed["slug"]:
        cal_name = f"RVA Dance — {feed['name']}"

    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//RVA Dance Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{escape_ics(cal_name)}",
        "X-WR-CALDESC:Social dance events in Richmond, VA",
        "X-WR-TIMEZONE:America/New_York",
    ]

    count = 0
    for event in events:
        if not event_matches(event, feed["styles"]):
            continue
        block = event_lines(event)
        if block:
            lines.extend(block)
            count += 1

    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n", count


def main():
    data = json.loads(EVENTS_PATH.read_text())
    events = data.get("events", [])

    manifest = []
    for feed in FEEDS:
        body, count = render_feed(events, feed)
        out_path = DATA_DIR / feed["file"]
        out_path.write_text(body)
        manifest.append({
            "slug": feed["slug"],
            "name": feed["name"],
            "file": feed["file"],
            "count": count,
        })
        print(f"  {feed['file']:42s}  {count} event(s)")

    (DATA_DIR / "feeds.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"\nWrote {len(FEEDS)} ICS feeds + feeds.json")


if __name__ == "__main__":
    main()
