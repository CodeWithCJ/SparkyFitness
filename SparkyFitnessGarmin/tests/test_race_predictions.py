import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import project_race_predictions


class ProjectRacePredictionsTests(unittest.TestCase):
    def test_flat_shape(self):
        payload = {
            "time5K": 1500,
            "time10K": 3150,
            "timeHalfMarathon": 7000,
            "timeMarathon": 14900,
        }
        self.assertEqual(
            project_race_predictions(payload, "2026-12-17"),
            {
                "date": "2026-12-17",
                "race_prediction_5k": 1500,
                "race_prediction_10k": 3150,
                "race_prediction_half_marathon": 7000,
                "race_prediction_marathon": 14900,
            },
        )

    def test_legacy_list_shape(self):
        payload = {
            "racePredictionList": [
                {"raceType": "FIVE_K", "predictedTime": 1500},
                {"raceType": "MARATHON", "predictedTime": 14900},
                {"raceType": "UNKNOWN", "predictedTime": 1},
            ]
        }
        self.assertEqual(
            project_race_predictions(payload, "2026-12-17"),
            {
                "date": "2026-12-17",
                "race_prediction_5k": 1500,
                "race_prediction_marathon": 14900,
            },
        )

    def test_flat_value_wins_over_legacy_list(self):
        payload = {
            "time5K": 1500,
            "racePredictionList": [{"raceType": "FIVE_K", "predictedTime": 1600}],
        }
        result = project_race_predictions(payload, "2026-12-17")
        self.assertEqual(result["race_prediction_5k"], 1500)

    def test_drops_zero_none_and_non_numeric_values(self):
        payload = {
            "time5K": 0,
            "time10K": None,
            "timeHalfMarathon": "7000",
            "timeMarathon": 14900,
        }
        self.assertEqual(
            project_race_predictions(payload, "2026-12-17"),
            {"date": "2026-12-17", "race_prediction_marathon": 14900},
        )

    def test_nothing_positive_returns_none(self):
        self.assertIsNone(
            project_race_predictions({"time5K": 0, "time10K": None}, "2026-12-17")
        )
        self.assertIsNone(project_race_predictions({}, "2026-12-17"))
        self.assertIsNone(project_race_predictions(None, "2026-12-17"))
        self.assertIsNone(
            project_race_predictions({"racePredictionList": [None, {}]}, "2026-12-17")
        )


if __name__ == "__main__":
    unittest.main()