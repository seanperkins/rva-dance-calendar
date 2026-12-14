#!/usr/bin/env python3
"""Write site/data/feed.rss from site/data/events.json."""

import sys

from calendar_config import CONFIG
from rva_calendar_core.cli import main

if __name__ == "__main__":
    sys.exit(main(["rss", *sys.argv[1:]], config=CONFIG))
