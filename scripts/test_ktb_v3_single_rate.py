"""The 50-year single award rate must not become a reported rate range."""
import unittest

from collect_ktb_auction_v3 import parse_competitive


class SingleRateChecks(unittest.TestCase):
    def test_fifty_year_result(self):
        text = ("50년물(국고04625-7609) 입찰금액 : 1,500억원 "
                "응찰금리 : 2.500 ~ 3.870% 낙찰금액 : 1,500억원 "
                "낙찰금리 : 3.740% 부분낙찰률 : 80.0%")
        row = parse_competitive(text, "MOSF_000000000080217", "2026-12-11")
        self.assertEqual(row["singleRate"], 3.74)
        self.assertIsNone(row["wavg"])
        self.assertIsNone(row["hi"])
        self.assertIsNone(row["lo"])
        self.assertEqual((row["bidLo"], row["bidHi"]), (2.5, 3.87))

    def test_other_tenor_keeps_reported_average_and_range(self):
        text = ("3년물(국고03625-2912) 입찰금액 : 5,000억원 "
                "낙찰금액 : 5,000억원 최저낙찰금리 : 3.600% "
                "최고낙찰금리 : 3.700% 가중평균낙찰금리 : 3.650%")
        row = parse_competitive(text, "MOSF_000000000080156", "2026-12-07")
        self.assertIsNone(row["singleRate"])
        self.assertEqual((row["lo"], row["wavg"], row["hi"]), (3.6, 3.65, 3.7))


if __name__ == "__main__":
    unittest.main()
