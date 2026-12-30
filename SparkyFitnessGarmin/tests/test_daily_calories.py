import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import (
    ALL_HEALTH_METRICS,
    extract_daily_calories,
    extract_step_goal,
    project_daily_calorie_metrics,
    totals_captured_at,
)


class ExtractStepGoalTests(unittest.TestCase):
    def test_reads_the_days_goal(self):
        self.assertEqual(extract_step_goal({"dailyStepGoal": 7430}), 7430)
        self.assertEqual(extract_step_goal({"stepGoal": "8120"}), 8120)

    def test_no_goal_is_none_not_zero(self):
        for summary in ({}, {"dailyStepGoal": None}, {"dailyStepGoal": 0}):
            with self.subTest(summary=summary):
                self.assertIsNone(extract_step_goal(summary))


class ExtractDailyCaloriesTests(unittest.TestCase):
    def test_extracts_canonical_garmin_daily_calorie_fields(self):
        summary = {
            "activeKilocalories": 2180,
            "bmrKilocalories": 2414,
            "totalKilocalories": 4594,
        }

        self.assertEqual(
            extract_daily_calories(summary),
            {
                "active_calories": 2180.0,
                "bmr_calories": 2414.0,
                "total_calories": 4594.0,
            },
        )

    def test_uses_known_fallback_aliases(self):
        summary = {
            "activeCalories": "540",
            "bmrCalories": "1800",
            "totalCalories": "2340",
        }

        self.assertEqual(
            extract_daily_calories(summary),
            {
                "active_calories": 540.0,
                "bmr_calories": 1800.0,
                "total_calories": 2340.0,
            },
        )

    def test_preserves_zero_and_omits_missing_or_invalid_values(self):
        summary = {
            "activeKilocalories": 0,
            "bmrKilocalories": None,
            "bmrCalories": float("inf"),
            "totalKilocalories": "not-a-number",
        }

        self.assertEqual(extract_daily_calories(summary), {"active_calories": 0.0})


class ProjectDailyCalorieMetricsTests(unittest.TestCase):
    def test_daily_calorie_metrics_are_enabled_by_default(self):
        self.assertTrue(
            {"active_calories", "bmr_calories", "total_calories"}.issubset(
                ALL_HEALTH_METRICS
            )
        )

    def test_projects_only_requested_available_metrics(self):
        summary = {
            "activeKilocalories": 2180,
            "bmrKilocalories": 2414,
            "totalKilocalories": 4594,
        }

        self.assertEqual(
            project_daily_calorie_metrics(
                summary,
                "2026-08-02",
                {"active_calories", "total_calories"},
            ),
            {
                "active_calories": [{"date": "2026-08-02", "value": 2180.0}],
                "total_calories": [{"date": "2026-08-02", "value": 4594.0}],
            },
        )

    def test_omits_requested_metric_when_garmin_did_not_return_it(self):
        self.assertEqual(
            project_daily_calorie_metrics(
                {"activeKilocalories": 300},
                "2026-08-02",
                {"bmr_calories"},
            ),
            {},
        )


class TotalsCapturedAtTests(unittest.TestCase):
    FETCHED_AT = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)  # 11 pm Perth
    DAY_START = "2026-11-30T16:00:00.0"  # midnight Perth, 1 Dec

    def test_uses_the_watch_upload_time_for_a_day_in_progress(self):
        # Watch last uploaded at 5:46 pm Perth, sync ran at 11 pm.
        summary = {
            "wellnessStartTimeGmt": self.DAY_START,
            "wellnessEndTimeGmt": "2026-12-01T09:46:00.0",
        }

        self.assertEqual(
            totals_captured_at(summary, self.FETCHED_AT),
            datetime(2026, 12, 1, 9, 46, tzinfo=timezone.utc),
        )

    def test_keeps_the_fetch_time_once_the_day_is_over(self):
        # Synced after midnight: the day is final, so a stamp at its end
        # would lose to any older fetch-time stamp already stored.
        fetched_after_midnight = datetime(2026, 12, 1, 16, 15, tzinfo=timezone.utc)
        complete = {
            "wellnessStartTimeGmt": self.DAY_START,
            "wellnessEndTimeGmt": "2026-12-01T16:00:00.0",
        }
        # Watch died at 9 pm, so the past day never reaches 24 hours.
        partial = {
            "wellnessStartTimeGmt": self.DAY_START,
            "wellnessEndTimeGmt": "2026-12-01T13:00:00.0",
        }

        for summary in (complete, partial):
            with self.subTest(summary=summary):
                self.assertEqual(
                    totals_captured_at(summary, fetched_after_midnight),
                    fetched_after_midnight,
                )

    def test_uses_local_midnight_on_a_daylight_saving_day(self):
        # Sydney, 4 Oct 2026: clocks go forward, so the day is 23 hours long
        # and ends at 13:00 UTC, an hour before a 24 hour cutoff would.
        summary = {
            "wellnessStartTimeGmt": "2026-10-03T14:00:00.0",
            "wellnessStartTimeLocal": "2026-10-04T00:00:00.0",
            "wellnessEndTimeGmt": "2026-10-04T10:00:00.0",
            "wellnessEndTimeLocal": "2026-10-04T21:00:00.0",
        }
        before_midnight = datetime(2026, 10, 4, 12, 45, tzinfo=timezone.utc)
        after_midnight = datetime(2026, 10, 4, 13, 15, tzinfo=timezone.utc)

        self.assertEqual(
            totals_captured_at(summary, before_midnight),
            datetime(2026, 10, 4, 10, 0, tzinfo=timezone.utc),
        )
        self.assertEqual(totals_captured_at(summary, after_midnight), after_midnight)

    def test_falls_back_to_the_fetch_time_when_garmin_omits_it(self):
        self.assertEqual(totals_captured_at({}, self.FETCHED_AT), self.FETCHED_AT)
        self.assertEqual(totals_captured_at(None, self.FETCHED_AT), self.FETCHED_AT)
        self.assertEqual(
            totals_captured_at(
                {"wellnessEndTimeGmt": "2026-12-01T09:46:00.0"}, self.FETCHED_AT
            ),
            self.FETCHED_AT,
        )

    def test_falls_back_to_the_fetch_time_for_unusable_values(self):
        for raw in ("not a date", 1796118360000, ""):
            with self.subTest(raw=raw):
                summary = {"wellnessStartTimeGmt": self.DAY_START, "wellnessEndTimeGmt": raw}
                self.assertEqual(
                    totals_captured_at(summary, self.FETCHED_AT), self.FETCHED_AT
                )

    def test_never_returns_a_time_after_the_fetch(self):
        summary = {
            "wellnessStartTimeGmt": self.DAY_START,
            "wellnessEndTimeGmt": "2026-12-01T15:30:00.0",
        }
        fetched_earlier = datetime(2026, 12, 1, 15, 0, tzinfo=timezone.utc)

        self.assertEqual(totals_captured_at(summary, fetched_earlier), fetched_earlier)

if __name__ == "__main__":
    unittest.main()
