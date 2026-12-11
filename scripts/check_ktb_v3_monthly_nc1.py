"""Regression checks for source-backed noncompetitive I allotment reconciliation."""
import copy
import unittest

from collect_ktb_auction_v3 import apply_monthly_nc1


class MonthlyAllotmentChecks(unittest.TestCase):
    def setUp(self):
        self.report = dict(source="https://mofe.go.kr/monthly-report", entries=[
            dict(d="2026-11-09", nm="국고03625-2912", raw="1,250", month="2026-11", page=6)
        ])
        self.row = dict(t="nc1", d="2026-11-09", nm="국고03625-2912", status="unconfirmed")

    def test_explicit_amount_and_page_link(self):
        apply_monthly_nc1([self.row], [self.report])
        self.assertEqual(self.row["won"], 1250)
        self.assertEqual(self.row["status"], "result")
        self.assertTrue(self.row["monthlyResult"].endswith("#page=6"))

    def test_dash_or_footnote_is_not_zero_or_confirmed_amount(self):
        for raw in ["-", "–", "—", "-*", "1,250*", "미확정"]:
            with self.subTest(raw=raw):
                row = copy.deepcopy(self.row)
                report = copy.deepcopy(self.report)
                report["entries"][0]["raw"] = raw
                apply_monthly_nc1([row], [report])
                self.assertNotIn("won", row)
                self.assertEqual(row["status"], "unconfirmed")
                self.assertEqual(row["monthlyReview"]["raw"], raw)

    def test_explicit_zero_is_a_number(self):
        self.report["entries"][0]["raw"] = "0"
        apply_monthly_nc1([self.row], [self.report])
        self.assertEqual(self.row["won"], 0)

    def test_provisional_coupon_requires_unique_date_and_maturity_suffix(self):
        self.row["nm"] = "국고00000-2912"
        apply_monthly_nc1([self.row], [self.report])
        self.assertEqual(self.row["won"], 1250)
        self.assertEqual(self.row["monthlyReview"]["bondName"], "국고03625-2912")
        ambiguous = dict(t="nc1", d="2026-11-09", nm="국고00000-2912")
        self.report["entries"].append({**self.report["entries"][0], "nm":"국고03750-2912"})
        apply_monthly_nc1([ambiguous], [self.report])
        self.assertNotIn("won", ambiguous)
        wrong_date = dict(t="nc1", d="2026-11-10", nm="국고03625-2912")
        apply_monthly_nc1([wrong_date], [self.report])
        self.assertNotIn("won", wrong_date)

    def test_preserve_existing_amount_and_other_types(self):
        filled = {**self.row, "won":400}
        other = {**self.row, "t":"nc2"}
        expected = copy.deepcopy([filled, other])
        apply_monthly_nc1([filled, other], [self.report])
        self.assertEqual([filled, other], expected)


if __name__ == "__main__":
    unittest.main()
