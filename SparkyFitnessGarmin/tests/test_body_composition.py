import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import body_composition_record


class BodyCompositionRecordTests(unittest.TestCase):
    def test_uses_garmins_calendar_date_for_an_evening_weigh_in(self):
        # 6:06 pm in Perth. Garmin's `date` is that local clock time written as
        # an epoch, which reads as 2 Dec on a server set to Australia/Perth.
        entry = {
            "calendarDate": "2026-12-01",
            "date": 1796148367000,
            "weight": 77250.0,
            "bodyFat": 15.8,
            "bmi": 23.5,
            "bodyWater": 62.3,
            "boneMass": 2730,
            "muscleMass": 62319,
        }

        self.assertEqual(
            # Synced as part of the next day: the calendar date must still win.
            body_composition_record(entry, "2026-12-02"),
            {
                "date": "2026-12-01",
                "weight": 77.25,
                "body_fat_percentage": 15.8,
                "bmi": 23.5,
                "body_water_percentage": 62.3,
                "bone_mass": 2.73,
                "muscle_mass": 62.319,
            },
        )

    def test_falls_back_to_the_synced_day_without_a_calendar_date(self):
        record = body_composition_record({"weight": 80000}, "2026-11-30")

        self.assertEqual(record["date"], "2026-11-30")
        self.assertEqual(record["weight"], 80.0)


if __name__ == "__main__":
    unittest.main()
