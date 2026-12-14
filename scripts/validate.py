#!/usr/bin/env python3
"""Validate a dance events file with the shared calendar core."""

import sys

from calendar_config import CONFIG
from rva_calendar_core.cli import main

if __name__ == "__main__":
    sys.exit(main(["validate", "--profile", "dance", *sys.argv[1:]], config=CONFIG))
