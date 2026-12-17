import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from workouts import build_running_workout


def steps_of(workout):
    return workout["workoutSegments"][0]["workoutSteps"]


class BuildRunningWorkoutTests(unittest.TestCase):
    def test_builds_ordered_steps_with_durations(self):
        workout = build_running_workout(
            "Week 1 Day 1",
            [
                {"kind": "warmup", "seconds": 300},
                {"kind": "work", "seconds": 60},
                {"kind": "recovery", "seconds": 90},
                {"kind": "cooldown", "seconds": 300},
            ],
        )
        steps = steps_of(workout)
        self.assertEqual([s["stepOrder"] for s in steps], [1, 2, 3, 4])
        self.assertEqual(
            [s["stepType"]["stepTypeKey"] for s in steps],
            ["warmup", "interval", "recovery", "cooldown"],
        )
        self.assertEqual(workout["estimatedDurationInSecs"], 750)
        self.assertEqual(workout["sportType"]["sportTypeKey"], "running")

    def test_pace_band_becomes_metres_per_second_slow_end_lower(self):
        workout = build_running_workout(
            "Tempo",
            [
                {
                    "kind": "work",
                    "seconds": 600,
                    "pace_min_seconds_per_km": 300,
                    "pace_max_seconds_per_km": 330,
                }
            ],
        )
        step = steps_of(workout)[0]
        self.assertEqual(step["targetType"]["workoutTargetTypeKey"], "pace.zone")
        self.assertAlmostEqual(step["targetValueOne"], 1000 / 330)
        self.assertAlmostEqual(step["targetValueTwo"], 1000 / 300)

    def test_heart_rate_band_is_used_when_there_is_no_pace(self):
        workout = build_running_workout(
            "Zone 2",
            [
                {
                    "kind": "work",
                    "seconds": 1800,
                    "heart_rate_min_bpm": 130,
                    "heart_rate_max_bpm": 145,
                }
            ],
        )
        step = steps_of(workout)[0]
        self.assertEqual(step["targetType"]["workoutTargetTypeKey"], "heart.rate.zone")
        self.assertEqual((step["targetValueOne"], step["targetValueTwo"]), (130, 145))

    def test_recovery_with_a_heart_rate_band_stays_a_recovery_step(self):
        workout = build_running_workout(
            "Easy",
            [
                {
                    "kind": "recovery",
                    "seconds": 90,
                    "heart_rate_min_bpm": 110,
                    "heart_rate_max_bpm": 125,
                }
            ],
        )
        step = steps_of(workout)[0]
        self.assertEqual(step["stepType"]["stepTypeKey"], "recovery")
        self.assertEqual(step["targetType"]["workoutTargetTypeKey"], "heart.rate.zone")

    def test_walk_goes_up_as_a_running_type_workout_and_says_so(self):
        workout = build_running_workout(
            "Brisk", [{"kind": "work", "seconds": 600}], activity="walk"
        )
        self.assertEqual(workout["sportType"]["sportTypeKey"], "running")
        self.assertIn("Walking", workout["description"])

    def test_rejects_empty_and_unknown_steps(self):
        with self.assertRaises(ValueError):
            build_running_workout("x", [])
        with self.assertRaises(ValueError):
            build_running_workout("x", [{"kind": "sprint", "seconds": 10}])

    def test_indoor_drops_pace_band_and_keeps_heart_rate_band(self):
        both = {
            "kind": "work",
            "seconds": 600,
            "pace_min_seconds_per_km": 300,
            "pace_max_seconds_per_km": 330,
            "heart_rate_min_bpm": 150,
            "heart_rate_max_bpm": 165,
        }
        outdoor = steps_of(build_running_workout("Tempo", [both]))[0]
        indoor_workout = build_running_workout("Tempo", [both], indoor=True)
        indoor = steps_of(indoor_workout)[0]
        self.assertEqual(outdoor["targetType"]["workoutTargetTypeKey"], "pace.zone")
        self.assertEqual(
            indoor["targetType"]["workoutTargetTypeKey"], "heart.rate.zone"
        )
        self.assertEqual(indoor["targetValueOne"], 150.0)
        self.assertEqual(indoor["targetValueTwo"], 165.0)
        self.assertIn("Treadmill", indoor_workout["description"])

    def test_indoor_pace_only_step_goes_up_as_time_only(self):
        pace_only = {
            "kind": "work",
            "seconds": 600,
            "pace_min_seconds_per_km": 300,
            "pace_max_seconds_per_km": 330,
        }
        step = steps_of(build_running_workout("Tempo", [pace_only], indoor=True))[0]
        self.assertEqual(step["targetType"]["workoutTargetTypeKey"], "no.target")

    def test_meters_makes_a_distance_step(self):
        steps = steps_of(
            build_running_workout(
                "400s",
                [
                    {"kind": "warmup", "seconds": 300},
                    {"kind": "work", "seconds": 90, "meters": 400},
                    {"kind": "recovery", "seconds": 120, "meters": 200},
                ],
            )
        )
        work, recovery = steps[1], steps[2]
        self.assertEqual(work["endCondition"]["conditionTypeKey"], "distance")
        self.assertEqual(work["endConditionValue"], 400.0)
        self.assertEqual(work["stepType"]["stepTypeKey"], "interval")
        self.assertEqual(recovery["endCondition"]["conditionTypeKey"], "distance")
        self.assertEqual(recovery["endConditionValue"], 200.0)
        self.assertEqual(recovery["stepType"]["stepTypeKey"], "recovery")

    def test_identical_work_recovery_pairs_become_a_repeat_block(self):
        work = {"kind": "work", "seconds": 60}
        rest = {"kind": "recovery", "seconds": 90}
        steps = steps_of(
            build_running_workout(
                "Intervals",
                [{"kind": "warmup", "seconds": 300}]
                + [work, rest] * 6
                + [{"kind": "cooldown", "seconds": 300}],
            )
        )
        self.assertEqual(
            [s["stepType"]["stepTypeKey"] for s in steps],
            ["warmup", "repeat", "cooldown"],
        )
        block = steps[1]
        self.assertEqual(block["numberOfIterations"], 6)
        self.assertEqual([s["stepOrder"] for s in block["workoutSteps"]], [3, 4])
        self.assertEqual(steps[2]["stepOrder"], 5)

    def test_a_single_or_uneven_pair_stays_flat(self):
        steps = steps_of(
            build_running_workout(
                "Mixed",
                [
                    {"kind": "work", "seconds": 60},
                    {"kind": "recovery", "seconds": 90},
                    {"kind": "work", "seconds": 120},
                    {"kind": "recovery", "seconds": 90},
                ],
            )
        )
        self.assertEqual(len(steps), 4)
        self.assertNotIn("repeat", [s["stepType"]["stepTypeKey"] for s in steps])

    def test_a_trailing_work_step_after_repeats_is_kept(self):
        work = {"kind": "work", "seconds": 60}
        rest = {"kind": "recovery", "seconds": 60}
        steps = steps_of(build_running_workout("Run walk", [work, rest] * 3 + [work]))
        self.assertEqual(
            [s["stepType"]["stepTypeKey"] for s in steps], ["repeat", "interval"]
        )
        self.assertEqual(steps[0]["numberOfIterations"], 3)


if __name__ == "__main__":
    unittest.main()
