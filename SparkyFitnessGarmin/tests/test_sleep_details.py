import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import extract_sleep_details


def night(**extra):
    payload = {
        "dailySleepDTO": {
            "sleepScores": {
                "overall": {"value": 93, "qualifierKey": "EXCELLENT"},
                "totalDuration": {
                    "qualifierKey": "GOOD",
                    "optimalStart": 28800.0,
                    "optimalEnd": 28800.0,
                },
                "remPercentage": {
                    "value": 24,
                    "qualifierKey": "EXCELLENT",
                    "optimalStart": 21.0,
                    "optimalEnd": 31.0,
                },
                "stress": {"qualifierKey": "EXCELLENT"},
                "unknownPart": {"value": 1},
            },
            "sleepScoreFeedback": "POSITIVE_LONG_AND_DEEP",
            "sleepScoreInsight": "NONE",
            "sleepNeed": {
                "baseline": 480,
                "actual": 500,
                "feedback": "INCREASED",
                "trainingFeedback": "HIGH",
                "hrvAdjustment": "NO_CHANGE",
                "napAdjustment": "NO_CHANGE",
                "userProfilePk": 123,
            },
            "napTimeSeconds": 1200,
            "breathingDisruptionSeverity": "MINIMAL",
        },
        "sleepMovement": [
            {
                "startGMT": "2026-12-09T03:17:00.0",
                "endGMT": "2026-12-09T03:18:00.0",
                "activityLevel": 1.2,
            },
            {"startGMT": "2026-12-09T03:16:00.0", "activityLevel": 2.5},
            {"startGMT": None, "activityLevel": 1},
        ],
        "sleepRestlessMoments": [{"startGMT": 1796786400000, "value": 1}],
        "wellnessEpochRespirationDataDTOList": [
            {"startTimeGMT": 1796786400000, "respirationValue": 13.0},
            {"startTimeGMT": 1796786520000, "respirationValue": None},
        ],
        "wellnessEpochSPO2DataDTOList": [
            {"epochTimestamp": "2026-12-09T03:20:00.0", "spo2Reading": 96}
        ],
        "avgSkinTempDeviationC": -0.234,
    }
    payload.update(extra)
    return payload


class ExtractSleepDetailsTests(unittest.TestCase):
    def test_score_breakdown_keeps_known_parts_and_their_bounds(self):
        details = extract_sleep_details(night())["details"]
        self.assertEqual(
            details["score_breakdown"]["overall"],
            {"value": 93, "qualifier": "EXCELLENT"},
        )
        self.assertEqual(
            details["score_breakdown"]["remPercentage"],
            {
                "value": 24,
                "qualifier": "EXCELLENT",
                "optimal_start": 21.0,
                "optimal_end": 31.0,
            },
        )
        self.assertNotIn("unknownPart", details["score_breakdown"])
        self.assertEqual(details["score_feedback"], "POSITIVE_LONG_AND_DEEP")

    def test_sleep_need_naps_breathing_and_skin_temperature(self):
        details = extract_sleep_details(night())["details"]
        self.assertEqual(
            details["sleep_need"],
            {
                "baseline": 480,
                "actual": 500,
                "feedback": "INCREASED",
                "trainingFeedback": "HIGH",
                "hrvAdjustment": "NO_CHANGE",
                "napAdjustment": "NO_CHANGE",
            },
        )
        self.assertEqual(details["nap_seconds"], 1200)
        self.assertEqual(details["breathing_disruption_severity"], "MINIMAL")
        self.assertEqual(details["skin_temp_deviation_c"], -0.23)

    def test_series_are_sorted_utc_and_drop_unreadable_rows(self):
        series = extract_sleep_details(night())["series"]
        self.assertEqual(
            series["movement"],
            [
                {"t": "2026-12-09T03:16:00Z", "v": 2.5},
                {
                    "t": "2026-12-09T03:17:00Z",
                    "v": 1.2,
                    "end": "2026-12-09T03:18:00Z",
                },
            ],
        )
        self.assertEqual(
            series["respiration"], [{"t": "2026-12-09T03:20:00Z", "v": 13.0}]
        )
        self.assertEqual(series["spo2"], [{"t": "2026-12-09T03:20:00Z", "v": 96}])
        self.assertEqual(series["restless"], [{"t": "2026-12-09T03:20:00Z", "v": 1}])

    def test_nothing_to_keep_is_none(self):
        self.assertIsNone(extract_sleep_details({"dailySleepDTO": {}}))
        self.assertIsNone(extract_sleep_details(None))


if __name__ == "__main__":
    unittest.main()
