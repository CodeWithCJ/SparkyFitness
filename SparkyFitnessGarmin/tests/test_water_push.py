import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from water_push import PartialWaterPush, push_water_change


class PushWaterChangeTests(unittest.TestCase):
    def test_adds_the_change_to_the_day(self):
        garmin = MagicMock()
        self.assertEqual(
            push_water_change(garmin, {"date": "2026-12-04", "change_ml": 500}),
            "sent",
        )
        garmin.add_hydration_data.assert_called_once_with(
            value_in_ml=500.0, cdate="2026-12-04"
        )

    def test_a_negative_change_takes_water_away(self):
        garmin = MagicMock()
        push_water_change(garmin, {"date": "2026-12-04", "change_ml": -250})
        garmin.add_hydration_data.assert_called_once_with(
            value_in_ml=-250.0, cdate="2026-12-04"
        )

    def test_nothing_is_sent_for_no_change(self):
        garmin = MagicMock()
        self.assertEqual(
            push_water_change(garmin, {"date": "2026-12-04", "change_ml": 0.2}),
            "no_change",
        )
        garmin.add_hydration_data.assert_not_called()

    def test_a_change_above_the_library_limit_is_split(self):
        garmin = MagicMock()
        push_water_change(garmin, {"date": "2026-12-04", "change_ml": 12500})
        self.assertEqual(
            [c.kwargs["value_in_ml"] for c in garmin.add_hydration_data.call_args_list],
            [10000.0, 2500.0],
        )


    def test_a_later_part_failing_reports_what_garmin_took(self):
        garmin = MagicMock()
        garmin.add_hydration_data.side_effect = [None, RuntimeError("boom")]
        with self.assertRaises(PartialWaterPush) as caught:
            push_water_change(garmin, {"date": "2026-12-04", "change_ml": 12500})
        self.assertEqual(caught.exception.accepted_ml, 10000.0)

    def test_the_first_part_failing_raises_the_plain_error(self):
        garmin = MagicMock()
        garmin.add_hydration_data.side_effect = RuntimeError("boom")
        with self.assertRaises(RuntimeError):
            push_water_change(garmin, {"date": "2026-12-04", "change_ml": 500})


if __name__ == "__main__":
    unittest.main()
