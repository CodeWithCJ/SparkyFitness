import sys
import unittest
from pathlib import Path

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from service import project_naps


def nap(start, end, offset=60):
    return {
        "napStartTimestampGMT": start,
        "napEndTimestampGMT": end,
        "napStartTimeOffset": offset,
        "napTimeSec": 1800,
        "calendarDate": "2026-12-04",
    }


class ProjectNapsTests(unittest.TestCase):
    def test_one_nap_becomes_an_unstaged_session(self):
        records = project_naps(
            [nap("2026-12-04T13:00:00.0", "2026-12-04T13:30:00.0")], "2026-12-04"
        )
        self.assertEqual(len(records), 1)
        record = records[0]
        self.assertEqual(record["entry_date"], "2026-12-04")
        self.assertEqual(record["bedtime"], "2026-12-04T13:00:00+00:00")
        self.assertEqual(record["wake_time"], "2026-12-04T13:30:00+00:00")
        self.assertEqual(record["duration_in_seconds"], 1800)
        self.assertEqual(record["time_asleep_in_seconds"], 1800)
        self.assertEqual(record["source"], "garmin")
        self.assertEqual(record["stage_events"], [])
        self.assertTrue(record["is_nap"])
        self.assertEqual(record["record_utc_offset_minutes"], 60)

    def test_epoch_milliseconds_are_accepted(self):
        records = project_naps(
            [{"napStartTimestampGMT": 1764853200000, "napEndTimestampGMT": 1764855000000}],
            "2026-12-04",
        )
        self.assertEqual(records[0]["duration_in_seconds"], 1800)
        self.assertNotIn("record_utc_offset_minutes", records[0])

    def test_bad_naps_are_left_out(self):
        records = project_naps(
            [
                nap("2026-12-04T13:00:00.0", None),
                nap("not a time", "2026-12-04T13:30:00.0"),
                nap("2026-12-04T13:00:00.0", "2026-12-04T13:00:30.0"),
                nap("2026-12-04T08:00:00.0", "2026-12-04T15:00:00.0"),
                nap("2026-12-04T13:30:00.0", "2026-12-04T13:00:00.0"),
                "garbage",
            ],
            "2026-12-04",
        )
        self.assertEqual(records, [])

    def test_repeated_start_is_kept_once_and_naps_are_ordered(self):
        records = project_naps(
            [
                nap("2026-12-04T16:00:00.0", "2026-12-04T16:20:00.0"),
                nap("2026-12-04T13:00:00.0", "2026-12-04T13:30:00.0"),
                nap("2026-12-04T13:00:00.0", "2026-12-04T13:30:00.0"),
            ],
            "2026-12-04",
        )
        self.assertEqual(
            [r["bedtime"] for r in records],
            ["2026-12-04T13:00:00+00:00", "2026-12-04T16:00:00+00:00"],
        )

    def test_out_of_range_offset_is_dropped(self):
        records = project_naps(
            [nap("2026-12-04T13:00:00.0", "2026-12-04T13:30:00.0", offset=5000)],
            "2026-12-04",
        )
        self.assertNotIn("record_utc_offset_minutes", records[0])

    def test_not_a_list(self):
        self.assertEqual(project_naps(None, "2026-12-04"), [])
        self.assertEqual(project_naps({"naps": []}, "2026-12-04"), [])


if __name__ == "__main__":
    unittest.main()
