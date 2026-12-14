#!/usr/bin/env python3
"""Scrape, merge, validate and publish all dance sources."""

import sys

from calendar_config import CONFIG
from rva_calendar_core.cli import main

if __name__ == "__main__":
    sys.exit(main(["run", *sys.argv[1:]], config=CONFIG))
