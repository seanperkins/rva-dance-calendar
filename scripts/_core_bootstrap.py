"""Put the shared ``rva_calendar_core`` package on ``sys.path``.

Precedence: ``RVA_CALENDAR_CORE_PATH``, an already importable package, then a
sibling ``rva-arts-hub`` checkout next to this checkout or its primary repo.
"""

import importlib.util
import os
import sys
from pathlib import Path

PACKAGE = "rva_calendar_core"


def _primary_root(root: Path):
    """Return the primary checkout of a linked worktree, or None."""
    try:
        gitdir = (root / ".git").read_text(encoding="utf-8").removeprefix("gitdir:").strip()
        gitdir = (root / gitdir).resolve()
        common = (gitdir / (gitdir / "commondir").read_text(encoding="utf-8").strip()).resolve()
    except OSError:  # not a linked worktree
        return None
    return common.parent


def _sibling_checkouts():
    root = Path(__file__).resolve().parents[1]
    for checkout in (root, _primary_root(root)):
        if checkout:
            yield checkout.parent / "rva-arts-hub"


def _bootstrap() -> None:
    override = os.environ.get("RVA_CALENDAR_CORE_PATH")
    if override:
        if not (Path(override) / PACKAGE).is_dir():
            sys.exit(f"ERROR: RVA_CALENDAR_CORE_PATH={override} has no {PACKAGE} package")
        sys.path.insert(0, str(Path(override).resolve()))
        return
    if importlib.util.find_spec(PACKAGE):
        return
    for candidate in _sibling_checkouts():
        if (candidate / PACKAGE).is_dir():
            sys.path.insert(0, str(candidate))
            return
    sys.exit(f"ERROR: {PACKAGE} not found. Clone rva-arts-hub next to this repository "
             "or set RVA_CALENDAR_CORE_PATH to its checkout.")


_bootstrap()
