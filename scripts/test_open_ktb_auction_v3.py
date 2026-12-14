"""Check that startup refresh only replaces a complete changed snapshot."""
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import open_ktb_auction_v3 as opener


class StartupRefreshTests(unittest.TestCase):
    def test_unchanged_snapshot_skips_build(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot = root / "snapshot.json"
            snapshot.write_text(json.dumps({"asOf": "2026-12-14", "rows": []}), encoding="utf-8")

            def collect(command, **_):
                Path(command[command.index("--output") + 1]).write_bytes(snapshot.read_bytes())
                return type("Result", (), {"returncode": 0, "stdout": "", "stderr": ""})()

            with patch.object(opener, "ROOT", root), patch.object(opener, "SNAPSHOT", snapshot), \
                    patch("subprocess.run", side_effect=collect) as run:
                self.assertFalse(opener.refresh())
                self.assertEqual(run.call_count, 1)

    def test_changed_snapshot_replaces_both_files_after_build(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot, page = root / "snapshot.json", root / "page.html"
            snapshot.write_text('{"rows":[]}', encoding="utf-8")
            page.write_text("old page", encoding="utf-8")

            def run(command, **_):
                if "--output" in command:
                    Path(command[command.index("--output") + 1]).write_text('{"rows":[1]}', encoding="utf-8")
                else:
                    Path(command[-1]).write_text("new page" * 200, encoding="utf-8")
                return type("Result", (), {"returncode": 0, "stdout": "", "stderr": ""})()

            with patch.object(opener, "ROOT", root), patch.object(opener, "SNAPSHOT", snapshot), \
                    patch.object(opener, "PAGE", page), patch("subprocess.run", side_effect=run):
                self.assertTrue(opener.refresh())
            self.assertEqual(json.loads(snapshot.read_text(encoding="utf-8")), {"rows": [1]})
            self.assertTrue(page.read_text(encoding="utf-8").startswith("new page"))

    def test_failed_collection_preserves_existing_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            snapshot, page = root / "snapshot.json", root / "page.html"
            snapshot.write_text('{"rows":[1]}', encoding="utf-8")
            page.write_text("old page", encoding="utf-8")
            failed = type("Result", (), {"returncode": 1, "stdout": "", "stderr": "missing PDF"})()
            with patch.object(opener, "ROOT", root), patch.object(opener, "SNAPSHOT", snapshot), \
                    patch.object(opener, "PAGE", page), patch("subprocess.run", return_value=failed):
                with self.assertRaisesRegex(RuntimeError, "missing PDF"):
                    opener.refresh()
            self.assertEqual(snapshot.read_text(encoding="utf-8"), '{"rows":[1]}')
            self.assertEqual(page.read_text(encoding="utf-8"), "old page")


if __name__ == "__main__":
    unittest.main()
