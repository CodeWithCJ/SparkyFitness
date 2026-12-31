import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from strength import (
    build_strength_workout,
    garmin_matches,
    garmin_workout_name,
    match_garmin_exercise,
)


def steps_of(workout):
    return workout["workoutSegments"][0]["workoutSteps"]


class MatchGarminExerciseTests(unittest.TestCase):
    def test_exact_and_loose_names(self):
        self.assertEqual(match_garmin_exercise("Barbell Bench Press")["exercise"], "BARBELL_BENCH_PRESS")
        self.assertEqual(match_garmin_exercise("Lat Pulldown")["name"], "Lat Pull-down")
        self.assertEqual(match_garmin_exercise("Pull-ups")["name"], "Pull-up")
        self.assertEqual(match_garmin_exercise("Walking Lunges")["name"], "Walking Lunge")

    def test_prefers_common_equipment_over_odd_variants(self):
        self.assertEqual(match_garmin_exercise("Overhead Press")["name"], "Barbell Overhead Press")
        self.assertEqual(match_garmin_exercise("Dumbbell Curl")["name"], "Dumbbell Biceps Curl")

    def test_pushdown_and_machine_fly_names_find_a_catalog_entry(self):
        self.assertEqual(match_garmin_exercise("Triceps Pushdown")["exercise"], "TRICEPS_PRESSDOWN")
        for name in ("Reverse Pec Deck Fly", "Pec Deck Fly"):
            self.assertEqual(match_garmin_exercise(name)["category"], "FLYE")

    def test_garmins_own_pressdown_spelling_finds_the_same_entry(self):
        for name, key in (
            ("Rope Pressdown", "ROPE_PRESSDOWN"),
            ("Triceps Pressdown", "TRICEPS_PRESSDOWN"),
            ("Reverse Grip Pressdown", "REVERSE_GRIP_PRESSDOWN"),
        ):
            self.assertEqual(match_garmin_exercise(name)["exercise"], key)

    def test_matches_are_listed_in_the_order_sent(self):
        self.assertEqual(
            garmin_matches(["Rope Press-down", "Zzz Madeup", "Pec Deck"]),
            [
                {"category": "TRICEPS_EXTENSION", "exercise": "ROPE_PRESSDOWN"},
                None,
                {"category": "FLYE", "exercise": ""},
            ],
        )

    def test_a_plain_chest_press_is_not_the_alternating_dumbbell_one(self):
        for name in ("Chest Press", "Machine Chest Press"):
            hit = match_garmin_exercise(name)
            self.assertEqual((hit["category"], hit["exercise"]), ("BENCH_PRESS", ""))
        # A named variant still finds its own entry.
        self.assertEqual(
            match_garmin_exercise("Alternating Dumbbell Chest Press")["exercise"],
            "ALTERNATING_DUMBBELL_CHEST_PRESS",
        )

    def test_no_match(self):
        self.assertIsNone(match_garmin_exercise("Zzz Madeup"))


class BuildStrengthWorkoutTests(unittest.TestCase):
    def test_identical_sets_become_one_repeat_block_with_weight(self):
        workout, unmatched = build_strength_workout(
            "Push A",
            [
                {
                    "name": "Bench Press",
                    "sets": [{"reps": 8, "weight_kg": 60, "rest_seconds": 120}] * 3,
                }
            ],
        )
        self.assertEqual(unmatched, [])
        (block,) = steps_of(workout)
        self.assertEqual(block["numberOfIterations"], 3)
        exercise, rest = block["workoutSteps"]
        self.assertEqual(exercise["category"], "BENCH_PRESS")
        self.assertEqual(exercise["endConditionValue"], 8.0)
        self.assertEqual(exercise["weightValue"], 60.0)
        self.assertEqual(rest["endConditionValue"], 120.0)
        self.assertEqual(workout["sportType"]["sportTypeKey"], "strength_training")

    def test_different_sets_stay_separate_and_the_last_has_no_rest(self):
        workout, _ = build_strength_workout(
            "Ramp",
            [
                {
                    "name": "Squat",
                    "sets": [
                        {"reps": 5, "weight_kg": 60, "rest_seconds": 90},
                        {"reps": 5, "weight_kg": 80, "rest_seconds": 90},
                    ],
                }
            ],
        )
        steps = steps_of(workout)
        self.assertEqual(
            [s["stepType"]["stepTypeKey"] for s in steps],
            ["interval", "rest", "interval"],
        )
        self.assertEqual([s["stepOrder"] for s in steps], [1, 2, 3])

    def test_timed_sets_and_unmatched_exercises(self):
        workout, unmatched = build_strength_workout(
            "Core",
            [
                {"name": "Plank", "sets": [{"duration_seconds": 45, "rest_seconds": 60}] * 2},
                {"name": "Zzz Madeup", "sets": [{"reps": 12}]},
            ],
        )
        self.assertEqual(unmatched, ["Zzz Madeup"])
        steps = steps_of(workout)
        self.assertEqual(steps[0]["endCondition"]["conditionTypeKey"], "time")
        self.assertEqual(steps[0]["endConditionValue"], 45.0)
        self.assertEqual(steps[-1]["category"], "TOTAL_BODY")
        self.assertEqual(steps[-1]["description"], "Zzz Madeup")
        orders = [s["stepOrder"] for s in steps]
        self.assertEqual(orders, sorted(set(orders)))

    def test_long_names_that_start_alike_stay_distinct(self):
        short = "Upper body"
        a = "x" * 90 + "A"
        b = "x" * 90 + "B"
        self.assertEqual(garmin_workout_name(short), short)
        self.assertLessEqual(len(garmin_workout_name(a)), 80)
        self.assertNotEqual(garmin_workout_name(a), garmin_workout_name(b))
        self.assertEqual(garmin_workout_name(a), garmin_workout_name(a))

    def test_an_explicit_zero_rest_adds_no_rest_step(self):
        sets = [{"reps": 8, "rest_seconds": 0}]
        workout, _ = build_strength_workout(
            "x", [{"name": "Squat", "sets": sets}, {"name": "Deadlift", "sets": sets}]
        )
        keys = [s.get("stepType", {}).get("stepTypeKey") for s in steps_of(workout)]
        self.assertNotIn("rest", keys)

    def test_rejects_an_empty_workout(self):
        with self.assertRaises(ValueError):
            build_strength_workout("x", [])


if __name__ == "__main__":
    unittest.main()
