import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import project_workout_effort


def summary(rating):
    return {"summaryDTO": {"directWorkoutRpe": rating}}


class ProjectWorkoutEffortTests(unittest.TestCase):
    def test_garmins_times_ten_becomes_one_to_ten(self):
        self.assertEqual(project_workout_effort(summary(10)), 1)
        self.assertEqual(project_workout_effort(summary(70)), 7)
        self.assertEqual(project_workout_effort(summary(100)), 10)

    def test_an_unrated_activity_has_no_effort(self):
        for value in (None, {}, {"summaryDTO": None}, {"summaryDTO": {}}):
            self.assertIsNone(project_workout_effort(value))
        for rating in (None, 0, 110, "hard"):
            self.assertIsNone(project_workout_effort(summary(rating)))


if __name__ == "__main__":
    unittest.main()
