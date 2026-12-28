import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from workout_publish import publish_workout, publish_workout_on_days


async def direct_call(fn, *args, **kwargs):
    return fn(*args, **kwargs)


class FakeGarmin:
    def __init__(self, workouts=None, scheduled=None):
        self.workouts = workouts or []
        self.scheduled = scheduled or []
        self.calls = []

    def get_workouts(self, start, limit, **kwargs):
        self.calls.append(("get_workouts", start))
        return self.workouts[start : start + limit]

    def get_scheduled_workouts_by_period(self, start, end):
        return self.scheduled

    def upload_workout(self, workout):
        self.calls.append(("upload", workout["workoutName"]))
        return {"workoutId": 900}

    def update_workout(self, workout_id, workout):
        self.calls.append(("update", workout_id, workout["workoutId"]))
        return {}

    def schedule_workout(self, workout_id, day):
        self.calls.append(("schedule", workout_id, day))
        return {}


WORKOUT = {"workoutName": "Plan W1D1"}


class PublishWorkoutTests(unittest.IsolatedAsyncioTestCase):
    async def test_new_workout_is_uploaded_and_scheduled(self):
        garmin = FakeGarmin()
        result = await publish_workout(garmin, WORKOUT, "2026-12-06", direct_call)
        self.assertEqual(
            result,
            {"workout_id": 900, "replaced": False, "already_scheduled": False},
        )
        self.assertIn(("upload", "Plan W1D1"), garmin.calls)
        self.assertIn(("schedule", 900, "2026-12-06"), garmin.calls)

    async def test_same_name_is_replaced_in_place_and_scheduled_once(self):
        garmin = FakeGarmin(
            workouts=[{"workoutName": "Plan W1D1", "workoutId": 7}],
            scheduled=[{"workoutId": 7, "date": "2026-12-06"}],
        )
        result = await publish_workout(garmin, WORKOUT, "2026-12-06", direct_call)
        self.assertEqual(
            result, {"workout_id": 7, "replaced": True, "already_scheduled": True}
        )
        self.assertIn(("update", 7, 7), garmin.calls)
        self.assertFalse([c for c in garmin.calls if c[0] in ("upload", "schedule")])

    async def test_replaced_workout_not_on_that_day_is_scheduled(self):
        garmin = FakeGarmin(
            workouts=[{"workoutName": "Plan W1D1", "workoutId": 7}],
            scheduled=[{"workoutId": 8}],
        )
        result = await publish_workout(garmin, WORKOUT, "2026-12-07", direct_call)
        self.assertTrue(result["replaced"])
        self.assertFalse(result["already_scheduled"])
        self.assertIn(("schedule", 7, "2026-12-07"), garmin.calls)

    async def test_finds_the_workout_on_a_later_page(self):
        many = [{"workoutName": f"Other {i}", "workoutId": i} for i in range(100)]
        many += [{"workoutName": "Plan W1D1", "workoutId": 555}]
        garmin = FakeGarmin(workouts=many)
        result = await publish_workout(garmin, WORKOUT, "2026-12-06", direct_call)
        self.assertEqual(result["workout_id"], 555)

    async def test_missing_workout_id_from_garmin_is_an_error(self):
        garmin = FakeGarmin()
        garmin.upload_workout = lambda workout: {}
        with self.assertRaises(ValueError):
            await publish_workout(garmin, WORKOUT, "2026-12-06", direct_call)


class PublishOnDaysTests(unittest.IsolatedAsyncioTestCase):
    async def test_uploads_once_and_schedules_every_day(self):
        garmin = FakeGarmin()
        result = await publish_workout_on_days(
            garmin, WORKOUT, ["2026-12-07", "2026-12-14", "2026-12-21"], direct_call
        )
        self.assertEqual(
            [c for c in garmin.calls if c[0] in ("upload", "update")],
            [("upload", "Plan W1D1")],
        )
        self.assertEqual(
            [c[2] for c in garmin.calls if c[0] == "schedule"],
            ["2026-12-07", "2026-12-14", "2026-12-21"],
        )
        self.assertEqual(result["scheduled"], ["2026-12-07", "2026-12-14", "2026-12-21"])
        self.assertFalse(result["replaced"])

    async def test_a_day_already_on_the_calendar_is_not_scheduled_again(self):
        garmin = FakeGarmin(
            workouts=[{"workoutName": "Plan W1D1", "workoutId": 7}],
            scheduled=[
                {"workoutId": 7, "date": "2026-12-07"},
                {"workoutId": 7, "date": "2026-12-14"},
            ],
        )
        result = await publish_workout_on_days(
            garmin, WORKOUT, ["2026-12-07", "2026-12-14"], direct_call
        )
        self.assertEqual([c for c in garmin.calls if c[0] == "schedule"], [])
        self.assertEqual(result["scheduled"], [])
        self.assertTrue(result["replaced"])

    async def test_duplicate_input_days_are_not_scheduled_twice(self):
        garmin = FakeGarmin()
        result = await publish_workout_on_days(
            garmin,
            WORKOUT,
            ["2026-12-07", "2026-12-07", "2026-12-14", "2026-12-14"],
            direct_call,
        )
        self.assertEqual(
            [c[2] for c in garmin.calls if c[0] == "schedule"],
            ["2026-12-07", "2026-12-14"],
        )
        self.assertEqual(result["scheduled"], ["2026-12-07", "2026-12-14"])

    async def test_needs_a_day(self):
        with self.assertRaises(ValueError):
            await publish_workout_on_days(FakeGarmin(), WORKOUT, [], direct_call)


if __name__ == "__main__":
    unittest.main()
