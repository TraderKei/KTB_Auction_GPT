"""Verify pending option matching and the official II/III result evidence."""
import copy
import html
import json
import unittest
from pathlib import Path

from collect_ktb_auction_v3 import apply_noncomp_results, parse_noncomp, period_end


class NoncompReconciliationChecks(unittest.TestCase):
    def setUp(self):
        self.row = dict(t="nc2", d="2026-08-04", end="2026-08-07", nm="국고00000-5609",
                        status="unconfirmed", id="original", notice="https://www.bok.or.kr/notice")
        self.result = dict(t="nc2", d="2026-08-04", end="2026-08-07", nm="국고04500-5609",
                           status="result", cap=3350, won=50, exerciseRate=1.5, count=2,
                           result="https://mofe.go.kr/result")

    def test_provisional_name_preserves_notice_and_uses_confirmed_result(self):
        apply_noncomp_results([self.row], [self.result])
        self.assertEqual(self.row["nm"], "국고04500-5609")
        self.assertEqual(self.row["noticeBondName"], "국고00000-5609")
        self.assertEqual(self.row["notice"], "https://www.bok.or.kr/notice")
        self.assertEqual(self.row["count"], 2)
        self.assertEqual(self.row["status"], "result")

    def test_reject_different_type_date_period_and_ambiguous_results(self):
        for change in [dict(t="nc3"), dict(d="2026-08-05"), dict(end="2026-08-08")]:
            row = copy.deepcopy(self.row)
            apply_noncomp_results([row], [{**self.result, **change}])
            self.assertEqual(row, self.row)
        row = copy.deepcopy(self.row)
        apply_noncomp_results([row], [self.result, {**self.result, "nm":"국고03750-5609"}])
        self.assertEqual(row, self.row)

    def test_period_end_without_final_dot(self):
        self.assertEqual(period_end("2026.6.30.(화) ~ 7.3(금)", "2026-06-30"), "2026-07-03")

    def test_snapshot_matches_saved_official_bodies(self):
        snapshot = json.loads((Path(__file__).resolve().parents[1] / "data/ktb-v3-p2.json").read_text(encoding="utf-8"))
        rows = {r["id"]: r for r in snapshot["rows"]}
        matched = []
        for source in snapshot["nc23Reconciliation"]:
            key = source["url"].split("searchSn=")[1]
            content = "<p>" + html.escape(source["text"]) + "</p>"
            page = '<input id="cn" value="' + html.escape(content, quote=True) + '">'
            parsed = parse_noncomp(page, key, "2026-08-01")
            for row_id in source["matchedIds"]:
                row = rows[row_id]
                result = next(r for r in parsed if r["t"] == row["t"] and r["d"] == row["d"] and r["nm"] == row["nm"])
                for field in ["cap","won","exerciseRate","count","status","result"]:
                    self.assertEqual(row.get(field), result.get(field), (row_id, field))
                self.assertTrue(row["notice"].startswith("https://www.bok.or.kr/"))
                if row["status"] == "noExercise":
                    self.assertEqual(row["won"], 0)
                    self.assertIsNone(row.get("count"))
                else:
                    self.assertLess(abs(row["won"] / row["cap"] * 100 - row["exerciseRate"]), 0.051)
                matched.append(row_id)
        self.assertEqual(len(set(matched)), 13)
        self.assertFalse(any(r["t"] in ("nc2","nc3") and r["status"]=="unconfirmed" for r in rows.values()))


if __name__ == "__main__":
    unittest.main()
