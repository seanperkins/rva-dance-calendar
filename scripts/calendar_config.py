"""RVA Dance Calendar settings for the shared calendar core.

Adding a new feed: append a row to DANCE_FEEDS. The picker updates itself.
"""

from pathlib import Path

import _core_bootstrap  # noqa: F401  (must precede the core import)
from rva_calendar_core import FeedSpec, VerticalConfig

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SITE_URL = "https://seanperkins.github.io/rva-dance-calendar/"


def _feed(slug: str, name: str, *styles: str) -> FeedSpec:
    return FeedSpec(slug, name, f"calendar-{slug}.ics", styles or (slug,))


DANCE_FEEDS = (
    FeedSpec(None, "All events", "calendar.ics"),
    # Curated combos (broad scenes that often overlap)
    _feed("latin", "Latin (Salsa + Bachata + Kizomba + Zouk)",
          "salsa", "bachata", "kizomba", "zouk"),
    _feed("swing", "Swing (Lindy + ECS + WCS + Blues)",
          "lindy-hop", "east-coast-swing", "west-coast-swing", "blues"),
    _feed("ballroom", "Ballroom + Tango", "ballroom", "tango"),
    _feed("country", "Country (Two-Step + Line + Carolina Shag)",
          "two-step", "line-dancing", "carolina-shag"),
    # Single-style feeds
    _feed("salsa", "Salsa only"),
    _feed("bachata", "Bachata only"),
    _feed("kizomba", "Kizomba only"),
    _feed("zouk", "Zouk only"),
    _feed("lindy-hop", "Lindy Hop only"),
    _feed("east-coast-swing", "East Coast Swing only"),
    _feed("west-coast-swing", "West Coast Swing only"),
    _feed("blues", "Blues only"),
    _feed("tango", "Tango only"),
    _feed("contra", "Contra only"),
    _feed("two-step", "Two-Step only"),
    _feed("line-dancing", "Line Dancing only"),
    _feed("carolina-shag", "Carolina Shag only"),
    _feed("hip-hop", "Hip-Hop only"),
    _feed("hustle", "Hustle only"),
    _feed("fusion", "Fusion only"),
)

CONFIG = VerticalConfig(
    profile="dance",
    root=PROJECT_ROOT,
    uid_domain="rvadance",
    prodid="-//RVA Dance Calendar//Calendar//EN",
    calendar_name="RVA Dance Calendar",
    calendar_description=(
        "Social dance events in Richmond, VA — salsa, swing, ballroom, contra, and more."),
    site_url=SITE_URL,
    feed_url=f"{SITE_URL}data/feed.rss",
    rss_file="feed.rss",
    feeds=DANCE_FEEDS,
    write_feeds_manifest=True,
    future_only=False,
)
