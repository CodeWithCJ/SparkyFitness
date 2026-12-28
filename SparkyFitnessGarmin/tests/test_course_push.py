import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock

GARMIN_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(GARMIN_DIR))

from course_push import build_course, course_id_of, push_course

ROUTE = {
    "name": "Loop",
    "activity": "run",
    "points": [
        {"lat": 51.0, "lon": 0.0, "alt": 10},
        {"lat": 51.001, "lon": 0.0, "alt": 15},
        {"lat": 51.002, "lon": 0.0, "alt": 12},
    ],
}


class CoursePushTests(unittest.TestCase):
    def test_builds_distance_and_climb(self):
        course = build_course(ROUTE)
        self.assertEqual(course["courseName"], "Loop")
        self.assertEqual(course["activityTypePk"], 1)
        self.assertAlmostEqual(course["distanceMeter"], 222.4, delta=1)
        self.assertEqual(course["elevationGainMeter"], 5)
        self.assertEqual(course["elevationLossMeter"], 3)
        self.assertEqual(course["geoPoints"][0]["distance"], 0)
        self.assertEqual(course["startPoint"]["latitude"], 51.0)

    def test_thins_long_tracks_and_keeps_the_ends(self):
        points = [{"lat": 51 + i * 1e-5, "lon": 0.0} for i in range(5000)]
        course = build_course({"name": "Long", "points": points})
        self.assertEqual(len(course["geoPoints"]), 1500)
        self.assertEqual(course["geoPoints"][-1]["latitude"], points[-1]["lat"])

    def test_missing_altitude_is_left_null(self):
        course = build_course({"name": "Flat", "points": [{"lat": 1, "lon": 1}, {"lat": 1.001, "lon": 1}]})
        self.assertIsNone(course["geoPoints"][0]["elevation"])
        self.assertEqual(course["elevationGainMeter"], 0)

    def test_needs_two_points(self):
        with self.assertRaises(ValueError):
            build_course({"name": "x", "points": [{"lat": 1, "lon": 1}]})

    def test_activity_mapping_and_name_fallback(self):
        course = build_course({"name": "  ", "activity": "ride", "points": ROUTE["points"]})
        self.assertEqual(course["activityTypePk"], 2)
        self.assertEqual(course["courseName"], "Sparky route")

    def test_course_id_from_reply(self):
        self.assertEqual(course_id_of({"courseId": 123}), 123)
        self.assertEqual(course_id_of({"courseId": "456"}), 456)
        self.assertIsNone(course_id_of({}))
        self.assertIsNone(course_id_of(None))

    def test_push_calls_create_course(self):
        garmin = MagicMock()
        garmin.create_course.return_value = {"courseId": 9}
        self.assertEqual(push_course(garmin, ROUTE), 9)
        garmin.create_course.assert_called_once()


if __name__ == "__main__":
    unittest.main()
