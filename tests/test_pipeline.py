"""Migration tests. Everything that writes runs on a temporary copy of the project."""

import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SCRIPTS = ROOT / "scripts"
DATA = ROOT / "site" / "data"
sys.path.insert(0, str(SCRIPTS))

import scrape  # noqa: E402
from calendar_config import CONFIG  # noqa: E402  (bootstraps the core)
from rva_calendar_core import (  # noqa: E402
    build_source_allowed_domains, dance_merge, merge_snapshots, resolve_effective_window,
    run_pipeline, validate_events,
)
from rva_calendar_core.drivers.playwright_js import denied_constructs, node_check  # noqa: E402
from rva_calendar_core.geocode import Geocoder, update_venues  # noqa: E402

SOURCES = json.loads((SCRIPTS / "sources.json").read_text(encoding="utf-8"))

COMBO_FEEDS = ["latin", "swing", "ballroom", "country"]
STYLE_FEEDS = [
    "salsa", "bachata", "kizomba", "zouk", "lindy-hop", "east-coast-swing",
    "west-coast-swing", "blues", "tango", "contra", "two-step", "line-dancing",
    "carolina-shag", "hip-hop", "hustle", "fusion",
]

# The committed rvadance-fridays snapshot from May 2026; update.sh overwrites the file.
MAY_FRIDAYS = dict(
    startTime="20:30", endTime="00:00", title="RVA Dance Studio LLC",
    location="ALOFT Richmond", address="3939 Duckling Drive, Glen Allen, VA 23060",
    recurring=True, recurringSchedule="every-friday")


def read_events(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    return data["events"] if isinstance(data, dict) else data


def latest_end(events):
    return max(resolve_effective_window(e)[3] for e in events)


def make_event(source, day, title="Social", **extra):
    url = next(s["startUrl"] for s in SOURCES if s["id"] == source)
    return {
        "source": source, "sourceUrl": url, "title": title, "date": day.isoformat(),
        "startTime": "20:00", "endTime": "22:00", "location": "The Dance Space",
        "address": "6004 West Broad St, Richmond, VA 23230", "cost": "", "costValue": None,
        "url": url, "description": "Dancing", "danceStyles": ["salsa"],
        "eventType": "social", "level": "all-levels", "status": "confirmed",
        "registrationStatus": "unknown", "recurring": False, "recurringSchedule": None,
        **extra,
    }


def upcoming(source, now, count):
    return [make_event(source, now.date() + timedelta(days=2 + i % 20), f"Night {i}")
            for i in range(count)]


class TempProject(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        shutil.copytree(SCRIPTS, self.root / "scripts",
                        ignore=shutil.ignore_patterns("__pycache__"))
        (self.root / "site" / "data" / "sources").mkdir(parents=True)
        self.data = self.root / "site" / "data"
        self.config = replace(CONFIG, root=self.root)

    def write_json(self, name, value):
        path = self.data / name
        path.write_text(json.dumps(value), encoding="utf-8")
        return path

    def script(self, name, *args):
        core = sys.modules["rva_calendar_core"].__file__
        env = {**os.environ, "RVA_CALENDAR_CORE_PATH": str(Path(core).parents[1])}
        return subprocess.run(
            [sys.executable, "-B", str(self.root / "scripts" / name), *args],
            capture_output=True, text=True, env=env, timeout=60)


class ExtractorTests(unittest.TestCase):
    def test_every_extractor_parses_and_passes_the_deny_list(self):
        extractors = sorted((SCRIPTS / "extractors").glob("*.js"))
        self.assertEqual([p.name for p in extractors], sorted(s["extractor"] for s in SOURCES))
        self.assertEqual(len(extractors), 11)
        for path in extractors:
            with self.subTest(path.name):
                body = path.read_text(encoding="utf-8")
                self.assertIsNone(node_check(body, shutil.which("node")))
                self.assertEqual(denied_constructs(body), [])


class LiveDataTests(unittest.TestCase):
    def test_committed_data_has_no_violations(self):
        domains = build_source_allowed_domains(SOURCES)
        for path in [DATA / "events.json", *sorted((DATA / "sources").glob("*.json"))]:
            with self.subTest(path.name):
                result = validate_events(
                    read_events(path), "dance", source_allowed_domains=domains,
                    strict=True, allow_empty=True)
                self.assertEqual(result.quarantined, [])
                self.assertTrue(result.ok, result.errors)


class PipelineTests(TempProject):
    def run_with(self, rows_by_source, now):
        def fake_scrape(source):
            if source["id"] not in rows_by_source:
                raise RuntimeError("site is down")
            return rows_by_source[source["id"]]

        return run_pipeline(self.config, SOURCES, fake_scrape, now_utc=now)

    def statuses(self, result):
        return {entry["id"]: entry["status"] for entry in result.sources}

    def test_expired_baseline_does_not_block_a_fresh_scrape(self):
        baseline = read_events(DATA / "events.json")
        self.write_json("events.json", {"events": baseline})
        now = latest_end(baseline) + timedelta(days=1)

        result = self.run_with({"dancespace": upcoming("dancespace", now, 25)}, now)

        self.assertTrue(result.ok, result.errors)
        self.assertEqual(len(read_events(self.data / "events.json")), 25)

    def test_guard_still_blocks_a_drop_while_the_baseline_is_active(self):
        now = datetime(2027, 1, 4, 12, tzinfo=timezone.utc)
        baseline = upcoming("dancespace", now, 25)
        self.write_json("events.json", {"events": baseline})
        before = (self.data / "events.json").read_bytes()

        result = self.run_with({"dancespace": baseline[:10]}, now)

        self.assertFalse(result.ok)
        self.assertEqual((self.data / "events.json").read_bytes(), before)

    def cold_cache_run(self, snapshot, now, last_success=None):
        """Run with rvadance-fridays failing and only a committed snapshot."""
        path = self.write_json("sources/rvadance-fridays.json", snapshot)
        os.utime(path)  # a fresh clone: mtime is now, and must be ignored
        if last_success:
            self.write_json("health.json", {"sources": [{
                "id": "rvadance-fridays",
                "lastSuccessAt": last_success.strftime("%Y-%m-%dT%H:%M:%SZ")}]})
        result = self.run_with({"dancespace": upcoming("dancespace", now, 3)}, now)
        self.assertTrue(result.ok, result.errors)
        rows = [e for e in result.events if e["source"] == "rvadance-fridays"]
        standalone = [e for e in merge_snapshots(self.config, SOURCES, now_utc=now)
                      if e["source"] == "rvadance-fridays"]
        return self.statuses(result)["rvadance-fridays"], rows, standalone

    def test_may_snapshot_does_not_project_into_december(self):
        snapshot = [make_event("rvadance-fridays", date(2026, 5, 29), **MAY_FRIDAYS)]
        may = latest_end(snapshot)

        outcome = self.cold_cache_run(snapshot, may + timedelta(days=200), last_success=may)

        self.assertEqual(outcome, ("failed", [], []))

    def future_snapshot(self, now):
        return [make_event("rvadance-fridays", now.date() + timedelta(days=30))]

    def test_future_row_older_than_14_days_is_rejected(self):
        now = datetime(2027, 1, 4, 12, tzinfo=timezone.utc)

        outcome = self.cold_cache_run(
            self.future_snapshot(now), now, last_success=now - timedelta(days=15))

        self.assertEqual(outcome, ("failed", [], []))

    def test_future_row_within_14_days_is_kept(self):
        now = datetime(2027, 1, 4, 12, tzinfo=timezone.utc)

        status, rows, standalone = self.cold_cache_run(
            self.future_snapshot(now), now, last_success=now - timedelta(days=13))

        self.assertEqual((status, len(rows), len(standalone)), ("cached-fallback", 1, 1))

    def test_fresh_mtime_without_recorded_success_is_rejected(self):
        now = datetime(2027, 1, 4, 12, tzinfo=timezone.utc)

        outcome = self.cold_cache_run(self.future_snapshot(now), now)

        self.assertEqual(outcome, ("failed", [], []))

    def test_scrape_shim_records_success_so_merge_keeps_the_rows(self):
        now = datetime.now(timezone.utc)
        rows = upcoming("dancespace", now, 2)

        code = scrape.main(["--source", "dancespace"], config=self.config,
                           scrape=lambda source: rows)

        self.assertEqual(code, 0)
        saved = read_events(self.data / "sources" / "dancespace.json")
        self.assertEqual([{k: v for k, v in row.items() if k != "endDate"} for row in saved], rows)
        self.assertEqual(len(merge_snapshots(self.config, SOURCES)), 2)

    def test_scrape_shim_fails_when_every_source_fails(self):
        def down(source):
            raise RuntimeError("site is down")

        self.assertEqual(scrape.main([], config=self.config, scrape=down), 1)
        self.assertEqual(list((self.data / "sources").iterdir()), [])


class RecurrenceTests(unittest.TestCase):
    # schedule -> (confirmed seed date, projections in the 4 weeks from seed + 14 days)
    EXPECTED = {
        "1st-saturday": (date(2027, 1, 2), ["2027-02-06"]),
        "2nd-sunday": (date(2027, 1, 10), ["2027-02-14"]),
        "3rd-friday": (date(2027, 1, 15), ["2027-02-19"]),
        "4th-saturday": (date(2027, 1, 23), ["2027-02-27"]),
        "every-other-wednesday": (date(2027, 1, 6), ["2027-01-20", "2027-02-03", "2027-02-17"]),
    }

    def merge(self, rows, reference):
        now = datetime(reference.year, reference.month, reference.day, 12, tzinfo=timezone.utc)
        return dance_merge(rows, now_utc=now, reference_date=reference)

    def test_schedules_written_by_the_extractors(self):
        found = set()
        for name in ("tadams.js", "parkrva-salsa.js"):
            body = (SCRIPTS / "extractors" / name).read_text(encoding="utf-8")
            found |= set(re.findall(r"recurringSchedule\s*[=:]\s*'([^']+)'", body))
        self.assertEqual(found, set(self.EXPECTED))

        for schedule, (seed_date, expected) in self.EXPECTED.items():
            with self.subTest(schedule):
                seed = make_event("tadams", seed_date, recurring=True,
                                  recurringSchedule=schedule)
                merged = self.merge([seed], seed_date + timedelta(days=14))
                self.assertEqual(
                    [e["date"] for e in merged if e["status"] == "projected"], expected)

    def test_cancelled_occurrence_reserves_its_slot(self):
        seed = make_event("tadams", date(2027, 1, 6), recurring=True,
                          recurringSchedule="every-wednesday")
        cancelled = make_event("tadams", date(2027, 1, 13), status="cancelled")

        merged = self.merge([seed, cancelled], date(2027, 1, 6))

        self.assertEqual([e["status"] for e in merged if e["date"] == "2027-01-13"],
                         ["cancelled"])


class FeedTests(TempProject):
    def generate(self):
        for name in ("generate_ics.py", "generate_rss.py"):
            result = self.script(name)
            self.assertEqual(result.returncode, 0, result.stderr)
        return {p.name: p.read_bytes() for p in self.data.iterdir() if p.is_file()}

    @staticmethod
    def vevents(content):
        unfolded = content.decode("utf-8").replace("\r\n ", "")
        blocks = re.findall(r"BEGIN:VEVENT\r\n(.*?)END:VEVENT", unfolded, re.S)
        return {re.search(r"^UID:(.*)\r$", block, re.M)[1]: block for block in blocks}

    def test_feeds_manifest_uids_and_idempotency(self):
        shutil.copy(DATA / "events.json", self.data)
        events = read_events(DATA / "events.json")

        first = self.generate()
        self.assertEqual(self.generate(), first)

        manifest = json.loads(first["feeds.json"])
        self.assertEqual([f["slug"] for f in manifest], [None, *COMBO_FEEDS, *STYLE_FEEDS])
        master = self.vevents(first["calendar.ics"])
        self.assertEqual(len(master), len(events))
        for feed in manifest:
            with self.subTest(feed["file"]):
                self.assertEqual(set(feed), {"slug", "name", "file", "count"})
                slug = feed["slug"]
                self.assertEqual(feed["file"],
                                 f"calendar-{slug}.ics" if slug else "calendar.ics")
                blocks = self.vevents(first[feed["file"]])
                self.assertEqual(len(blocks), feed["count"])
                self.assertEqual(blocks, {uid: master[uid] for uid in blocks})
        guids = re.findall(r'<guid isPermaLink="false">(.*?)</guid>',
                           first["feed.rss"].decode("utf-8"))
        self.assertEqual(sorted(guids), sorted(master))
        self.assertTrue(all(uid.endswith("@rvadance") for uid in guids))

    def test_geocoder_receives_unescaped_addresses(self):
        queries = []

        def fetcher(url, headers):
            queries.append(url)
            return [{"lat": "37.5", "lon": "-77.4"}]

        venues = update_venues(
            [{"address": "1 A &amp; B St, Richmond, VA 23220", "location": "Hall"}],
            self.data / "venues.json", Geocoder(fetcher=fetcher, delay=0))

        self.assertEqual(list(venues), ["1 A & B St, Richmond, VA 23220"])
        self.assertNotIn("amp", queries[0])


class ValidateShellTests(TempProject):
    def run_validate(self, *args):
        return subprocess.run(
            [str(SCRIPTS / "validate.sh"), *map(str, args)],
            capture_output=True, text=True, timeout=60)

    def test_exit_codes(self):
        rows = upcoming("dancespace", datetime.now(timezone.utc), 10)
        good = self.write_json("good.json", rows)
        shrunk = self.write_json("shrunk.json", rows[:2])
        foreign = self.write_json("foreign.json", [{**rows[0], "url": "https://evil.example/"}])
        wrapped = self.write_json("wrapped.json", {"events": rows})
        broken = self.data / "broken.json"
        broken.write_text("{", encoding="utf-8")
        cases = [
            ((good,), 0), ((good, good), 0), ((good, wrapped), 0), ((shrunk, good), 1),
            ((foreign,), 1), ((wrapped,), 1), ((broken,), 1), ((), 1),
            ((self.data / "absent.json",), 1),
        ]
        for args, expected in cases:
            with self.subTest(args=[Path(a).name for a in args]):
                result = self.run_validate(*args)
                self.assertEqual(result.returncode, expected, result.stderr)

    def test_missing_previous_file_only_warns(self):
        good = self.write_json("good.json", upcoming("dancespace", datetime.now(timezone.utc), 2))

        result = self.run_validate(good, self.data / "absent.json")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("WARNING", result.stderr)


class UpdateScriptTests(TempProject):
    def setUp(self):
        super().setUp()
        self.remote = self.root.parent / f"{self.root.name}.git"
        self.addCleanup(shutil.rmtree, self.remote, True)
        self.notices = self.root / "notices"
        core_root = str(Path(sys.modules["rva_calendar_core"].__file__).resolve().parents[1])
        self.env = {
            **os.environ, "HOME": str(self.root / "home"),
            "RVA_CALENDAR_CORE_PATH": core_root,
            "GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.invalid",
            "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.invalid",
        }
        (self.root / ".gitignore").write_text(".venv/\nhome/\nnotices\n.cache/\n", encoding="utf-8")
        self.stub("terminal-notifier", f'echo "$*" >> "{self.notices}"')
        self.git("init", "--bare", str(self.remote))
        self.git("init", "-b", "main")
        self.write_json("events.json", {"events": []})
        self.git("add", "-A")
        self.git("commit", "-m", "base")
        self.git("remote", "add", "origin", str(self.remote))
        self.git("push", "-u", "origin", "main")

    def stub(self, name, body):
        path = self.root / ".venv" / "bin" / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(f"#!/bin/bash\n{body}\n", encoding="utf-8")
        path.chmod(0o755)

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, env=self.env, check=True,
                              capture_output=True, text=True).stdout

    def update(self, pipeline):
        self.stub("python", f'[[ "$1" == "-c" ]] && exit 0\n{pipeline}')
        return subprocess.run(
            ["bash", str(self.root / "scripts" / "update.sh")], env=self.env,
            capture_output=True, text=True, timeout=60)

    def test_repaired_extractor_is_committed_with_the_data(self):
        result = self.update("echo x >> site/data/events.json\n"
                             "echo '// fixed' >> scripts/extractors/tadams.js")

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertRegex(self.git("log", "-1", "--format=%s", "origin/main"),
                         r"^Update events \d{4}-\d{2}-\d{2} \[auto-repair\]")
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertIn("auto-repaired", self.notices.read_text(encoding="utf-8"))

    def test_clean_run_is_silent(self):
        result = self.update("echo x >> site/data/events.json")

        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertNotIn("auto-repair", self.git("log", "-1", "--format=%s"))
        self.assertFalse(self.notices.exists())

    def test_failed_run_notifies_and_keeps_data_and_local_drafts_uncommitted(self):
        (self.root / "scripts" / "extractors" / "local-draft.js").write_text("local draft")
        result = self.update("echo x >> site/data/events.json\n"
                             "echo '// fixed' >> scripts/extractors/tadams.js\nexit 1")

        self.assertEqual(result.returncode, 1)
        self.assertEqual(self.git("log", "--oneline", "origin/main").splitlines().__len__(), 1)
        self.assertIn("local-draft.js", self.git("status", "--porcelain"))
        self.assertIn("site/data/events.json", self.git("status", "--porcelain"))
        self.assertIn("Update failed", self.notices.read_text(encoding="utf-8"))

    def test_overlapping_updates_are_rejected_by_lock(self):
        import fcntl

        # Leftover legacy directory .cache/update.lock/pid never breaks new flock file
        legacy_dir = self.root / ".cache" / "update.lock"
        legacy_dir.mkdir(parents=True, exist_ok=True)
        (legacy_dir / "pid").write_text("999999\n", encoding="utf-8")

        # Running from scripts/ with relative path works cleanly
        self.stub("python", '[[ "$1" == "-c" ]] && exit 0\nexit 0')
        from_scripts = subprocess.run(
            ["/bin/bash", "update.sh"], cwd=self.root / "scripts", env=self.env,
            capture_output=True, text=True, timeout=60,
        )
        self.assertEqual(from_scripts.returncode, 0, from_scripts.stdout + from_scripts.stderr)

        lock_file = self.root / ".cache" / "update.flock"
        # Active flock rejects an overlapping run
        with open(lock_file, "r+") as fh:
            fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.update("echo x >> site/data/events.json")
        self.assertEqual(result.returncode, 1)
        self.assertIn("another update holds", result.stdout + result.stderr)

    def test_local_user_commit_is_never_pushed_even_with_new_data(self):
        (self.root / "draft.txt").write_text("unpublished draft\n", encoding="utf-8")
        self.git("add", "draft.txt")
        self.git("commit", "-m", "local draft")
        res_clean = self.update("exit 0")
        self.assertEqual(res_clean.returncode, 0, res_clean.stdout + res_clean.stderr)
        show = subprocess.run(
            ["git", "show", "origin/main:draft.txt"], cwd=self.root, env=self.env,
            capture_output=True, text=True,
        )
        self.assertNotEqual(show.returncode, 0)

        # Real data update atop an unpublished local commit must refuse to push and leave remote unchanged
        before_remote = self.git("rev-parse", "origin/main").strip()
        res_dirty = self.update("echo new >> site/data/events.json")
        self.assertNotEqual(res_dirty.returncode, 0)
        self.assertIn("non-automation commit", res_dirty.stdout + res_dirty.stderr)
        self.assertEqual(self.git("rev-parse", "origin/main").strip(), before_remote)

    def test_push_targets_only_verified_upstream_ref(self):
        # Seed tracked feed.rss + all 21 CONFIG.feeds on main before enabling push.default/followTags
        (self.root / "site" / "data" / "feed.rss").write_text("<rss>old</rss>\n", encoding="utf-8")
        for feed in CONFIG.feeds:
            (self.root / "site" / "data" / feed.file).write_text("OLD\n", encoding="utf-8")
        self.git("add", "site/data/feed.rss", *[f"site/data/{f.file}" for f in CONFIG.feeds])
        self.git("commit", "-m", "seed feeds")
        self.git("push", "origin", "main")

        # Create a matching draft branch + annotated tag with push.default=matching & push.followTags=true
        self.git("tag", "-a", "v-local-draft", "-m", "unpublished local tag")
        self.git("checkout", "-b", "draft")
        self.git("push", "-u", "origin", "draft")
        (self.root / "draft.txt").write_text("unpublished draft\n", encoding="utf-8")
        self.git("add", "draft.txt")
        self.git("commit", "-m", "draft branch work")
        self.git("checkout", "main")
        self.git("config", "push.default", "matching")
        self.git("config", "push.followTags", "true")

        # Unrelated untracked files under site/data/ (notes.txt, personal.ics) must never be staged
        (self.root / "site" / "data" / "notes.txt").write_text("unpublished notes\n", encoding="utf-8")
        (self.root / "site" / "data" / "personal.ics").write_text("BEGIN:VCALENDAR\n", encoding="utf-8")

        write_all = "\n".join(
            f"echo 'NEW-{f.file}' > site/data/{f.file}" for f in CONFIG.feeds
        )
        res = self.update(f"echo x >> site/data/events.json\necho '<rss>new</rss>' > site/data/feed.rss\n{write_all}")
        self.assertEqual(res.returncode, 0, res.stdout + res.stderr)
        show_draft = subprocess.run(
            ["git", "show", "origin/draft:draft.txt"], cwd=self.root, env=self.env,
            capture_output=True, text=True,
        )
        self.assertNotEqual(show_draft.returncode, 0)
        remote_tags = self.git("ls-remote", "--tags", "origin")
        self.assertNotIn("v-local-draft", remote_tags)
        for forbidden in ("site/data/notes.txt", "site/data/personal.ics"):
            show_bad = subprocess.run(
                ["git", "show", f"origin/main:{forbidden}"], cwd=self.root, env=self.env,
                capture_output=True, text=True,
            )
            self.assertNotEqual(show_bad.returncode, 0, forbidden)
        self.assertEqual(self.git("show", "origin/main:site/data/feed.rss").strip(), "<rss>new</rss>")
        for feed in CONFIG.feeds:
            self.assertEqual(
                self.git("show", f"origin/main:site/data/{feed.file}").strip(),
                f"NEW-{feed.file}",
                feed.file,
            )

    def test_missing_upstream_fails_visibly(self):
        self.git("branch", "--unset-upstream")
        res = self.update("echo new >> site/data/events.json")
        self.assertNotEqual(res.returncode, 0)
        self.assertIn("no upstream", res.stdout + res.stderr)

    def test_repair_made_during_failed_run_commits_exact_digest_only(self):
        failed = self.update("echo '// fixed' >> scripts/extractors/tadams.js\nexit 1")
        self.assertEqual(failed.returncode, 1)
        self.assertEqual(self.git("log", "--oneline", "origin/main").splitlines().__len__(), 1)

        # Hand-editing the repaired file before retry must prevent pushing the user's edit
        tadams = self.root / "scripts" / "extractors" / "tadams.js"
        tadams.write_text(tadams.read_text(encoding="utf-8") + "// my unpublished edits\n", encoding="utf-8")
        retry_edited = self.update("echo x >> site/data/events.json")
        self.assertEqual(retry_edited.returncode, 0, retry_edited.stdout + retry_edited.stderr)
        remote_tadams = self.git("show", "origin/main:scripts/extractors/tadams.js")
        self.assertNotIn("my unpublished edits", remote_tadams)

        # Two consecutive repairs (repair1 on failed run, then repair2 on next successful run) both land cleanly
        self.git("checkout", "--", "scripts/extractors/tadams.js")
        failed2 = self.update("echo '// repair1' >> scripts/extractors/tadams.js\nexit 1")
        self.assertEqual(failed2.returncode, 1)
        recovered = self.update("echo '// repair2' >> scripts/extractors/tadams.js\necho y >> site/data/events.json")
        self.assertEqual(recovered.returncode, 0, recovered.stdout + recovered.stderr)
        self.assertRegex(self.git("log", "-1", "--format=%s", "origin/main"),
                         r"^Update events \d{4}-\d{2}-\d{2} \[auto-repair\]")
        remote_repaired = self.git("show", "origin/main:scripts/extractors/tadams.js")
        self.assertIn("// repair1", remote_repaired)
        self.assertIn("// repair2", remote_repaired)
        self.assertEqual(self.git("status", "--porcelain"), "")
        self.assertIn("auto-repaired", self.notices.read_text(encoding="utf-8"))

    def test_stranded_commit_is_pushed_on_clean_retry(self):
        # Create a second tracked draft branch at the same base to test branch-switch isolation
        self.git("checkout", "-b", "draft")
        self.git("push", "-u", "origin", "draft")
        self.git("checkout", "main")
        draft_base = self.git("rev-parse", "origin/draft").strip()

        hook = self.remote / "hooks" / "pre-receive"
        hook.write_text("#!/bin/bash\nexit 1\n", encoding="utf-8")
        hook.chmod(0o755)
        first = self.update("echo x >> site/data/events.json")
        self.assertNotEqual(first.returncode, 0)
        hook.unlink()

        # Switching to draft and running a real data update on draft must NOT clobber main's pending push marker
        self.git("checkout", "draft")
        draft_update = self.update("echo draft-data >> site/data/events.json")
        self.assertEqual(draft_update.returncode, 0, draft_update.stdout + draft_update.stderr)
        self.assertNotEqual(self.git("rev-parse", "origin/draft").strip(), draft_base)
        self.assertIn("draft-data", self.git("show", "origin/draft:site/data/events.json"))
        self.assertNotIn("x\n", self.git("show", "origin/draft:site/data/events.json"))

        # Retargeting main's upstream to origin/draft after commit must refuse BOTH clean and nonempty retries!
        self.git("checkout", "main")
        draft_sha_before = self.git("rev-parse", "origin/draft").strip()
        self.git("branch", "--set-upstream-to=origin/draft", "main")
        retargeted = self.update("exit 0")
        self.assertNotEqual(retargeted.returncode, 0)
        self.assertIn("upstream destination changed", retargeted.stdout + retargeted.stderr)
        retargeted_dirty = self.update("echo second >> site/data/events.json")
        self.assertNotEqual(retargeted_dirty.returncode, 0)
        self.assertIn("upstream destination changed", retargeted_dirty.stdout + retargeted_dirty.stderr)
        self.assertEqual(self.git("rev-parse", "origin/draft").strip(), draft_sha_before)
        self.git("checkout", "--", "site/data/events.json")
        self.git("branch", "--set-upstream-to=origin/main", "main")

        # Malformed sources.json during output enumeration must fail closed and leave origin/main untouched
        main_before_bad = self.git("rev-parse", "origin/main").strip()
        bad_enum = self.update("echo '{bad json' > scripts/sources.json\necho z >> site/data/events.json")
        self.assertNotEqual(bad_enum.returncode, 0)
        self.assertIn("failed to enumerate", bad_enum.stdout + bad_enum.stderr)
        self.assertEqual(self.git("rev-parse", "origin/main").strip(), main_before_bad)
        self.git("checkout", "--", "scripts/sources.json", "site/data/events.json")
        (self.root / ".cache" / "pending-repairs.tsv").unlink(missing_ok=True)

        # Switching back to main with original upstream pushes the exact pinned commit cleanly (even with interleaved commit)
        real_git = shutil.which("git")
        marker = self.root / ".cache" / "interleaved"
        self.stub("git", (
            f'if [[ "$1" == "diff-tree" ]] && [[ ! -f "{marker}" ]]; then\n'
            f'  touch "{marker}"\n'
            f'  "{real_git}" "$@"\n'
            f'  echo "local-only" > "{self.root}/draft.txt"\n'
            f'  "{real_git}" add draft.txt\n'
            f'  "{real_git}" commit -q -m "concurrent local draft"\n'
            f'  exit 0\n'
            f'fi\n'
            f'exec "{real_git}" "$@"\n'
        ))
        retry = self.update("exit 0")
        self.assertEqual(retry.returncode, 0, retry.stdout + retry.stderr)
        show_draft = subprocess.run(
            ["git", "show", "origin/main:draft.txt"], cwd=self.root, env=self.env,
            capture_output=True, text=True,
        )
        self.assertNotEqual(show_draft.returncode, 0)
        self.assertIn("x", self.git("show", "origin/main:site/data/events.json"))

    def test_scrape_and_merge_enforce_regression_guard_and_atomic_snapshot(self):
        import scrape as scrape_mod
        from rva_calendar_core.cache import ScraperCache

        config = replace(CONFIG, root=self.root)
        source_file = self.root / "site" / "data" / "sources" / "dancespace.json"
        source_file.parent.mkdir(parents=True, exist_ok=True)
        six = [
            make_event(
                "dancespace", date.today() + timedelta(days=5 + i),
                title=f"Class {i}", startTime=f"{10 + i:02d}:00", endTime=f"{12 + i:02d}:00",
            )
            for i in range(6)
        ]
        source_file.write_text(json.dumps(six), encoding="utf-8")
        events_file = self.root / "site" / "data" / "events.json"
        events_file.write_text(
            json.dumps({"lastUpdated": "2026-12-14T12:00:00Z", "events": six}),
            encoding="utf-8",
        )
        cache = ScraperCache(self.root / ".cache" / "scraper_cache.json")
        cache.set("dancespace", six, url="https://sites.google.com/view/thedancespace/calendar")

        # 6 -> 1 drop rejected by scrape.py regression guard
        rc = scrape_mod.main(["--source", "dancespace"], config=config,
                             scrape=lambda s: [six[0]])
        self.assertEqual(rc, 1)
        self.assertEqual(len(json.loads(source_file.read_text())), 6)

        # Mid-batch cache write failure rolls back snapshot cleanly
        real_replace = os.replace
        swaps = [0]

        def fail_second(src, dst):
            swaps[0] += 1
            if swaps[0] == 2:
                raise OSError("disk full")
            return real_replace(src, dst)

        four = six[:4]
        with mock.patch("rva_calendar_core.cache.os.replace", side_effect=fail_second):
            with self.assertRaises(OSError):
                scrape_mod.main(["--source", "dancespace"], config=config,
                                scrape=lambda s: four)
        self.assertEqual(len(json.loads(source_file.read_text())), 6)

        # Subprocess merge.py refuses 6 -> 1 drop and leaves events.json byte-unchanged
        before_bytes = events_file.read_bytes()
        source_file.write_text(json.dumps([six[0]]), encoding="utf-8")
        refused = self.script("merge.py")
        self.assertEqual(refused.returncode, 1, refused.stdout + refused.stderr)
        self.assertEqual(events_file.read_bytes(), before_bytes)

        # Subprocess merge.py succeeds for valid 6 -> 4 update and writes events.json
        source_file.write_text(json.dumps(four), encoding="utf-8")
        accepted = self.script("merge.py")
        self.assertEqual(accepted.returncode, 0, accepted.stdout + accepted.stderr)
        self.assertEqual(len(json.loads(events_file.read_text())["events"]), 4)

    def test_single_event_ics_handles_cancelled_overnight_dst_and_octet_folding(self):
        app_js = (ROOT / "site" / "app.js").read_text(encoding="utf-8")
        fn_block = re.search(
            r"  function safeHref\(url\) \{.*?\n  function buildGoogleCalUrl\(event\) \{.*?\n  \}\n",
            app_js, re.S,
        )
        self.assertIsNotNone(fn_block)
        ev_overnight = {
            "source": "tadams", "title": "É" * 50, "date": "2027-01-03",
            "startTime": "23:00", "endTime": "01:00", "status": "cancelled",
            "location": "Hall", "address": "1 Main St, Richmond, VA 23220",
            "url": "https://tadamsva.org/" + "a" * 80,
        }
        ev_spring = {
            "source": "tadams", "title": "Spring Forward", "date": "2027-03-14",
            "startTime": "01:30", "endTime": None, "status": "confirmed",
            "location": "Hall", "address": "1 Main St", "url": "https://tadamsva.org/s",
        }
        ev_fallback = {
            "source": "tadams", "title": "Fall Back", "date": "2027-11-07",
            "startTime": "00:30", "endTime": None, "status": "confirmed",
            "location": "Hall", "address": "1 Main St", "url": "https://tadamsva.org/f",
        }
        script = (
            'let lastUpdated = new Date("2026-12-14T12:00:00Z");\n'
            f"{fn_block[0]}\n"
            f"const evOver = {json.dumps(ev_overnight)};\n"
            f"const evSpring = {json.dumps(ev_spring)};\n"
            f"const evFall = {json.dumps(ev_fallback)};\n"
            "console.log(JSON.stringify({\n"
            "  ics1: buildSingleEventICS(evOver),\n"
            "  ics2: buildSingleEventICS(evOver),\n"
            "  gcalOver: buildGoogleCalUrl(evOver),\n"
            "  icsSpring: buildSingleEventICS(evSpring),\n"
            "  gcalSpring: buildGoogleCalUrl(evSpring),\n"
            "  icsFall: buildSingleEventICS(evFall),\n"
            "  gcalFall: buildGoogleCalUrl(evFall),\n"
            "}));\n"
        )
        res = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
        out = json.loads(res.stdout)
        self.assertEqual(out["ics1"], out["ics2"])
        self.assertIn("DTSTAMP:20261214T120000Z\r\n", out["ics1"])
        self.assertIn("STATUS:CANCELLED\r\n", out["ics1"])
        self.assertIn("DTSTART:20270104T040000Z\r\n", out["ics1"])
        self.assertIn("DTEND:20270104T060000Z\r\n", out["ics1"])
        for line in out["ics1"].split("\r\n"):
            self.assertLessEqual(len(line.encode("utf-8")), 75)
        self.assertIn("20270104T040000Z%2F20270104T060000Z", out["gcalOver"])
        self.assertIn("DTSTART:20270314T063000Z\r\n", out["icsSpring"])
        self.assertIn("DTEND:20270314T083000Z\r\n", out["icsSpring"])
        self.assertIn("20270314T063000Z%2F20270314T083000Z", out["gcalSpring"])
        self.assertIn("DTSTART:20271107T043000Z\r\n", out["icsFall"])
        self.assertIn("DTEND:20271107T063000Z\r\n", out["icsFall"])
        self.assertIn("20271107T043000Z%2F20271107T063000Z", out["gcalFall"])


class SiteTests(unittest.TestCase):
    APP = (ROOT / "site" / "app.js").read_text(encoding="utf-8")

    def test_app_parses_and_never_injects_html(self):
        result = subprocess.run(["node", "--check", str(ROOT / "site" / "app.js")],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotRegex(self.APP, r"innerHTML|outerHTML|insertAdjacentHTML|document\.write")

    def test_event_urls_only_pass_through_safe_href(self):
        unguarded = re.sub(r"safeHref\((event|ev)\.url\)", "", self.APP)
        self.assertNotRegex(unguarded, r"\b(event|ev)\.(url|sourceUrl)\b")
        anchors = re.findall(r"href(?: =|:) link\b[^\n]*(?:\n[^\n]*){0,2}", self.APP)
        self.assertEqual(len(anchors), 2)
        for anchor in anchors:
            self.assertIn("_blank", anchor)
            self.assertIn("noopener noreferrer", anchor)

    def test_safe_href_allows_only_http(self):
        function = re.search(r"  function safeHref\(url\) \{.*?\n  \}\n", self.APP, re.S)[0]
        urls = ["https://a.example/x", "http://a.example/", "javascript:alert(1)",
                "JaVaScRiPt:alert(1)", " javascript:alert(1)", "data:text/html,x",
                "//a.example/x", "/relative", "", None]
        script = f"{function}console.log(JSON.stringify({json.dumps(urls)}.map(safeHref)))"

        result = subprocess.run(["node", "-e", script], capture_output=True, text=True,
                                timeout=30)

        self.assertEqual(json.loads(result.stdout),
                         ["https://a.example/x", "http://a.example/", *[None] * 8])

    def test_hub_cross_link(self):
        html = (ROOT / "site" / "index.html").read_text(encoding="utf-8")
        self.assertIn('class="hub-banner"', html)
        self.assertIn('href="https://seanperkins.github.io/rva-arts-hub/?scenes=dance"', html)


class ExtractorRolloverTests(unittest.TestCase):
    def _run_extractor(self, filename, setup_js, defaults):
        body = (SCRIPTS / "extractors" / filename).read_text(encoding="utf-8")
        harness = f"""
const RealDate = Date;
const FIXED = new RealDate("2026-12-14T17:00:00Z").getTime();
globalThis.Date = class extends RealDate {{
  constructor(...args) {{ super(...(args.length ? args : [FIXED])); }}
  static now() {{ return FIXED; }}
}};
{setup_js}
const defaults = {json.dumps(defaults)};
const fn = new Function("defaults", {json.dumps(body)});
console.log(JSON.stringify(fn(defaults)));
"""
        result = subprocess.run(["node", "-e", harness], capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)

    def test_rvaswing_rolls_january_dates_from_december_2026_into_2027(self):
        setup = """
function makeDiv(text, { title = false, href = null } = {}) {
  return {
    textContent: text,
    querySelector(sel) {
      if (sel === 'a[href]' && href) return { href };
      return null;
    },
    querySelectorAll(sel) {
      if (sel === ':scope > b' && title) return [{ getAttribute: () => 'font-size: large;', querySelectorAll: () => [] }];
      return [];
    },
  };
}
const divs = [
  makeDiv('January 2027 classes:'),
  makeDiv('Collegiate Shag', { title: true }),
  makeDiv('Mondays at 8:15pm starting Jan 4th', { href: 'https://rvaswing.blogspot.com/p/shag.html' }),
  makeDiv('Lindy 2A', { title: true }),
  makeDiv('Tuesdays at 7pm starting Jan 5th'),
];
globalThis.document = {
  querySelector(sel) {
    if (sel === '.post-body') return { querySelectorAll: () => divs };
    return null;
  },
};
"""
        events = self._run_extractor(
            "rvaswing.js", setup,
            {"source": "rvaswing", "sourceUrl": "https://rvaswing.blogspot.com/",
             "defaultLocation": "RVA Swing", "defaultAddress": "6114 Lakeside Ave Suite C, Henrico, VA 23228"},
        )
        self.assertEqual([e["date"] for e in events], ["2027-01-04", "2027-01-05"])
        self.assertEqual([e["startTime"] for e in events], ["20:15", "19:00"])

    def test_dancespace_rolls_january_slash_dates_from_december_2026_into_2027(self):
        setup = """
globalThis.document = {
  body: {
    innerText: [
      'Upcoming Dances/DJs:',
      '12/20 - Holiday Mix with Bing Bing Brown',
      '01/03 - New Year Mix with Mike Recant',
      '_________________________________________________',
      'Country Dance with Becky',
      'Friday Jan 15, 7-9pm',
      'Cost: $10 per person',
    ].join('\\n'),
  },
};
"""
        events = self._run_extractor(
            "dancespace.js", setup,
            {"source": "dancespace", "sourceUrl": "https://sites.google.com/view/thedancespace/home",
             "defaultLocation": "The Dance Space", "defaultAddress": "6004 West Broad St, Richmond, VA 23230"},
        )
        by_date = {e["date"]: e for e in events}
        self.assertIn("2026-12-20", by_date)
        self.assertIn("2027-01-03", by_date)
        self.assertIn("2027-01-15", by_date)

    def test_tadams_skips_zoom_board_meetings_without_venue(self):
        ld = json.dumps([
            {"name": "TADAMS Meeting 12/14/2026", "startDate": "2026-12-14T19:00:00",
             "endDate": "2026-12-14T20:45:00", "url": "https://tadamsva.org/dance/tadams-board-meeting-12-14/"},
            {"name": "Saturday Contra Dance (WEB)", "startDate": "2026-12-26T19:30:00",
             "endDate": "2026-12-26T22:30:00", "url": "https://tadamsva.org/dance/dec-26/",
             "location": {"name": "West End Ballroom", "address": {"streetAddress": "2300 John Rolfe Pkwy",
                          "addressLocality": "Richmond", "addressRegion": "VA", "postalCode": "23233"}}},
        ])
        setup = f"globalThis.document = {{ querySelector: () => ({{ textContent: {json.dumps(ld)} }}) }};"
        events = self._run_extractor(
            "tadams.js", setup,
            {"source": "tadams", "sourceUrl": "https://tadamsva.org/dances/",
             "defaultLocation": None, "defaultAddress": None},
        )
        self.assertEqual([e["title"] for e in events], ["Saturday Contra Dance (WEB)"])

    def test_arthurmurray_parses_dmy_dates(self):
        setup = """
const card = {
  querySelector(sel) {
    const map = {
      '.event-title': 'Beginners Level Group Class',
      '.event-date': 'Tuesday, 5 January, 2027',
      '.event-time': '07:00 pm',
      '.event-location': '3983 Deep Rock Rd, Richmond, VA 23233',
      '.event-intro': 'Beginners level group class.',
    };
    return map[sel] ? { textContent: map[sel] } : null;
  },
};
globalThis.document = { querySelectorAll: () => [card] };
"""
        events = self._run_extractor(
            "arthurmurray.js", setup,
            {"source": "arthurmurray", "sourceUrl": "https://arthurmurrayrichmond.com/events.php",
             "defaultLocation": "Arthur Murray Richmond", "defaultAddress": "3983 Deep Rock Rd, Richmond, VA 23233"},
        )
        self.assertEqual(len(events), 1)
        self.assertEqual(events[0]["date"], "2027-01-05")
        self.assertEqual(events[0]["startTime"], "19:00")


class LaunchdTests(unittest.TestCase):
    def test_plist_runs_update_with_local_bins_on_path(self):
        with open(SCRIPTS / "launchd" / "com.rva-dance.update.plist", "rb") as stream:
            plist = plistlib.load(stream)

        self.assertTrue(plist["ProgramArguments"][-1].endswith("/scripts/update.sh"))
        path = plist["EnvironmentVariables"]["PATH"].split(":")
        self.assertTrue(path[0].endswith("/.venv/bin"))
        self.assertTrue(path[1].endswith("/.local/bin"))
        self.assertEqual(len(plist["StartCalendarInterval"]), 2)


if __name__ == "__main__":
    unittest.main()
