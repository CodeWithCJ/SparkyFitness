import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import MAX_RANGE_DAYS, get_dates_in_range, validate_date_range


class DateRangeTests(unittest.TestCase):
    def test_single_day(self):
        self.assertEqual(get_dates_in_range("2026-03-01", "2026-03-01"), ["2026-03-01"])

    def test_seven_day_chunk(self):
        self.assertEqual(len(get_dates_in_range("2026-03-01", "2026-03-07")), 7)

    def test_longest_allowed_range(self):
        # 31 days inclusive
        self.assertEqual(len(get_dates_in_range("2026-03-01", "2026-03-31")), MAX_RANGE_DAYS)

    def test_range_over_the_limit_is_refused(self):
        with self.assertRaises(ValueError):
            get_dates_in_range("2026-03-01", "2026-04-01")

    def test_reversed_range_is_refused(self):
        with self.assertRaises(ValueError):
            validate_date_range("2026-03-05", "2026-03-01")

    def test_bad_format_is_refused(self):
        for start, end in (("03/01/2026", "2026-03-02"), ("2026-03-01", None), ("x", "y")):
            with self.assertRaises(ValueError):
                validate_date_range(start, end)

    def test_huge_range_is_refused_without_looping(self):
        with self.assertRaises(ValueError):
            get_dates_in_range("0001-01-01", "9999-12-31")


if __name__ == "__main__":
    unittest.main()
