import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from collect_ktb_auction_v3 import Fetcher, merge_incremental


class IncrementalTests(unittest.TestCase):
    def test_merges_corrections_and_preserves_history(self):
        old = {"asOf": "2026-12-11", "rows": [
            {"id": "old", "d": "2026-01-01", "nm": "old", "won": 100},
            {"id": "recent", "d": "2026-12-01", "nm": "recent", "won": 200, "notice": "source"}],
            "competition": [], "monthlyNc1Reports": ["evidence"]}
        new = merge_incremental(old, [
            {"id": "recent", "d": "2026-12-01", "nm": "recent", "won": 250},
            {"id": "new", "d": "2026-12-14", "nm": "new"}], [])
        by_id = {row["id"]: row for row in new["rows"]}
        self.assertEqual(by_id["old"]["won"], 100)
        self.assertEqual(by_id["recent"]["won"], 250)
        self.assertEqual(by_id["recent"]["notice"], "source")
        self.assertEqual(new["monthlyNc1Reports"], ["evidence"])
        self.assertEqual(old["rows"][1]["won"], 200)

    def test_unchanged_check_keeps_snapshot_identical(self):
        old = {"asOf": "2026-12-11", "rows": [], "competition": []}
        self.assertIs(merge_incremental(old, [], []), old)

    def test_corrected_result_replaces_renamed_row(self):
        old = {"asOf": "2026-12-11", "competition": [], "rows": [
            {"id": "old-name", "d": "2026-12-01", "nm": "old", "result": "source"}]}
        result = merge_incremental(old, [
            {"id": "new-name", "d": "2026-12-01", "nm": "new", "result": "source"}], [])
        self.assertEqual([row["id"] for row in result["rows"]], ["new-name"])

    def test_conditional_request_reuses_body_on_304(self):
        with tempfile.TemporaryDirectory() as directory:
            cache = Path(directory)
            (cache / "notice.pdf").write_bytes(b"%PDF-existing")
            (cache / "notice.pdf.http.json").write_text('{"etag":"v1","modified":"date"}')
            with patch("collect_ktb_auction_v3.urlopen",
                       side_effect=HTTPError("https://example.org", 304, "unchanged", {}, None)) as request:
                fetch = Fetcher(cache, revalidate=True)
                self.assertEqual(fetch.get("https://example.org", "notice.pdf"), b"%PDF-existing")
                self.assertEqual(fetch.get("https://example.org", "notice.pdf"), b"%PDF-existing")
            self.assertEqual(request.call_count, 1)
            self.assertEqual(request.call_args.args[0].get_header("If-none-match"), "v1")

    def test_result_only_scan_preserves_event_notice_metadata(self):
        event = {"id": "event", "t": "ex", "d": "2026-11-18", "nm": "event",
                 "children": [{"name": "bond", "coupon": 3.25, "won": 100},
                              {"name": "unallocated", "coupon": 2.5}],
                 "issue": {"name": "issue", "coupon": 4.5, "rate": 4.0}}
        old = {"asOf": "2026-12-15", "rows": [event], "competition": []}
        fresh = {**event, "children": [{"name": "bond", "won": 100}],
                 "issue": {"name": "issue", "rate": 4.0}}
        self.assertIs(merge_incremental(old, [fresh], []), old)


if __name__ == "__main__":
    unittest.main()
