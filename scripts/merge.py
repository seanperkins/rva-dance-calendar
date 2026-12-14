#!/usr/bin/env python3
"""Rebuild site/data/events.json from the per-source snapshots."""

import sys

from calendar_config import CONFIG
from rva_calendar_core.cli import main

if __name__ == "__main__":
    sys.exit(main(["merge", *sys.argv[1:]], config=CONFIG))
