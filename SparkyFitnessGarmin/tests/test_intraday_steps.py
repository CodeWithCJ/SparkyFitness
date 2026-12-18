import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import project_intraday_steps


class ProjectIntradayStepsTests(unittest.TestCase):
    def test_keeps_blocks_with_steps_and_their_length(self):
        payload = [
            {
                "startGMT": "2026-11-03T05:00:00.0",
                "endGMT": "2026-11-03T05:15:00.0",
                "steps": 1650,
                "primaryActivityLevel": "active",
            },
            {
                "startGMT": "2026-11-03T05:15:00.0",
                "endGMT": "2026-11-03T05:30:00.0",
                "steps": 0,
                "primaryActivityLevel": "sedentary",
            },
        ]
        self.assertEqual(
            project_intraday_steps(payload, "2026-11-03"),
            {
                "date": "2026-11-03",
                "Steps": [
                    {
                        "time": "2026-11-03T05:00:00+00:00",
                        "seconds": 900,
                        "steps": 1650,
                    }
                ],
            },
        )

    def test_skips_unreadable_blocks_and_returns_none_without_steps(self):
        payload = [
            {"startGMT": None, "endGMT": "2026-11-03T05:15:00.0", "steps": 10},
            {"startGMT": "2026-11-03T05:15:00.0", "endGMT": "bad", "steps": 10},
            {
                "startGMT": "2026-11-03T05:30:00.0",
                "endGMT": "2026-11-03T05:30:00.0",
                "steps": 10,
            },
            "not a block",
        ]
        self.assertIsNone(project_intraday_steps(payload, "2026-11-03"))
        self.assertIsNone(project_intraday_steps(None, "2026-11-03"))


if __name__ == "__main__":
    unittest.main()
