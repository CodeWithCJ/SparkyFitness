import unittest
from unittest.mock import MagicMock

from weight_push import push_weigh_in


def garmin_with(grams_list):
    garmin = MagicMock()
    garmin.get_daily_weigh_ins.return_value = {
        "dateWeightList": [{"weight": g} for g in grams_list]
    }
    return garmin


class WeightPushTests(unittest.TestCase):
    def test_sends_a_plain_weigh_in(self):
        garmin = garmin_with([])
        result = push_weigh_in(garmin, {"date": "2026-12-01", "weight_kg": 80.0})
        self.assertEqual(result, "sent")
        garmin.add_weigh_in.assert_called_once_with(80.0, "kg", "2026-12-01T07:00:00")
        garmin.add_body_composition.assert_not_called()

    def test_sends_body_composition_when_body_fat_is_known(self):
        garmin = garmin_with([])
        push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.0, "body_fat_percentage": 18.5},
        )
        garmin.add_body_composition.assert_called_once_with(
            "2026-12-01T07:00:00", 80.0, percent_fat=18.5
        )
        garmin.add_weigh_in.assert_not_called()

    def test_skips_a_weigh_in_garmin_already_has(self):
        garmin = garmin_with([80050])
        result = push_weigh_in(garmin, {"date": "2026-12-01", "weight_kg": 80.0})
        self.assertEqual(result, "already_on_garmin")
        garmin.add_weigh_in.assert_not_called()

    def test_sends_again_when_body_fat_changed(self):
        garmin = MagicMock()
        garmin.get_daily_weigh_ins.return_value = {
            "dateWeightList": [{"weight": 80000, "bodyFat": 18.0}]
        }
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.0, "body_fat_percentage": 19.0},
        )
        self.assertEqual(result, "sent")
        garmin.add_body_composition.assert_called_once()

    def test_skips_when_weight_and_body_fat_match(self):
        garmin = MagicMock()
        garmin.get_daily_weigh_ins.return_value = {
            "dateWeightList": [{"weight": 80000, "bodyFat": 18.0}]
        }
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.0, "body_fat_percentage": 18.0},
        )
        self.assertEqual(result, "already_on_garmin")

    def test_sends_again_when_body_fat_edited_slightly(self):
        garmin = MagicMock()
        garmin.get_daily_weigh_ins.return_value = {
            "dateWeightList": [{"weight": 80000, "bodyFat": 18.0}]
        }
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.0, "body_fat_percentage": 18.2},
        )
        self.assertEqual(result, "sent")

    def test_sends_an_edit_within_the_echo_tolerance(self):
        garmin = garmin_with([80000])
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.1, "previous_weight_kg": 80.0},
        )
        self.assertEqual(result, "sent")
        garmin.add_weigh_in.assert_called_once()

    def test_sends_a_tiny_weight_edit(self):
        garmin = garmin_with([80000])
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.04, "previous_weight_kg": 80.0},
        )
        self.assertEqual(result, "sent")

    def test_sends_a_body_fat_only_edit(self):
        garmin = MagicMock()
        garmin.get_daily_weigh_ins.return_value = {
            "dateWeightList": [{"weight": 80000, "bodyFat": 18.0}]
        }
        result = push_weigh_in(
            garmin,
            {
                "date": "2026-12-01",
                "weight_kg": 80.0,
                "body_fat_percentage": 18.02,
                "previous_weight_kg": 80.0,
            },
        )
        self.assertEqual(result, "sent")

    def test_skips_a_body_fat_that_float_math_would_miss(self):
        # int(18.4 * 100) is 1839 but round(18.4 * 100) is 1840: Garmin holds
        # either the truncated echo (18.39) or its own reading (18.4).
        for held in (18.39, 18.4):
            garmin = MagicMock()
            garmin.get_daily_weigh_ins.return_value = {
                "dateWeightList": [{"weight": 80000, "bodyFat": held}]
            }
            result = push_weigh_in(
                garmin,
                {"date": "2026-12-01", "weight_kg": 80.0, "body_fat_percentage": 18.4},
            )
            self.assertEqual(result, "already_on_garmin")
            garmin.add_body_composition.assert_not_called()

    def test_skips_an_edit_garmin_already_holds(self):
        garmin = garmin_with([80100])
        result = push_weigh_in(
            garmin,
            {"date": "2026-12-01", "weight_kg": 80.1, "previous_weight_kg": 80.0},
        )
        self.assertEqual(result, "already_on_garmin")

    def test_sends_when_garmin_weight_differs(self):
        garmin = garmin_with([85000])
        self.assertEqual(
            push_weigh_in(garmin, {"date": "2026-12-01", "weight_kg": 80.0}), "sent"
        )


if __name__ == "__main__":
    unittest.main()
