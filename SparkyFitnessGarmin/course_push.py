"""Build a Garmin course from a saved Sparky route and send it to the account.

The course body follows what Garmin Connect's own course editor posts. Garmin
documents none of it, so every field here is a best match to that traffic and
the request is built in one place to keep a correction to one edit.
"""
from __future__ import annotations

import math
from typing import Any

# Garmin's activityTypePk for each Sparky route activity.
ACTIVITY_TYPE_PK = {"run": 1, "ride": 2, "hike": 3, "walk": 9}

# Garmin's course editor keeps a few thousand points at most; more only slows the watch.
MAX_COURSE_POINTS = 1500

COURSE_NAME_MAX = 100


def _haversine_m(a: dict[str, Any], b: dict[str, Any]) -> float:
    radius = 6371000.0
    lat1, lat2 = math.radians(a["lat"]), math.radians(b["lat"])
    d_lat = lat2 - lat1
    d_lon = math.radians(b["lon"] - a["lon"])
    h = math.sin(d_lat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(d_lon / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(h))


def _thin(points: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Every n-th point, always keeping the first and last."""
    if len(points) <= limit:
        return points
    step = (len(points) - 1) / (limit - 1)
    return [points[round(i * step)] for i in range(limit)]


def build_course(route: dict[str, Any]) -> dict[str, Any]:
    """A Garmin course object for `route` (name, activity, points with lat/lon/alt)."""
    points = route.get("points") or []
    if len(points) < 2:
        raise ValueError("A course needs at least two points.")
    points = _thin(points, MAX_COURSE_POINTS)

    geo_points: list[dict[str, Any]] = []
    total = 0.0
    gain = 0.0
    loss = 0.0
    previous = None
    for point in points:
        if previous is not None:
            total += _haversine_m(previous, point)
            if point.get("alt") is not None and previous.get("alt") is not None:
                climb = point["alt"] - previous["alt"]
                gain += max(climb, 0)
                loss += max(-climb, 0)
        geo_points.append(
            {
                "latitude": point["lat"],
                "longitude": point["lon"],
                "elevation": point.get("alt"),
                "distance": round(total, 1),
                "speed": None,
                "timestamp": None,
            }
        )
        previous = point

    name = (route.get("name") or "Sparky route").strip()[:COURSE_NAME_MAX] or "Sparky route"
    return {
        "activityTypePk": ACTIVITY_TYPE_PK.get(route.get("activity", "run"), 1),
        "courseName": name,
        "description": "Sent from Sparky",
        "coordinateSystem": "WGS84",
        "distanceMeter": round(total, 1),
        "elevationGainMeter": round(gain, 1),
        "elevationLossMeter": round(loss, 1),
        "geoPoints": geo_points,
        "startPoint": geo_points[0],
        "rulePK": 2,  # private to the account
        "sourceTypeId": 3,  # created by hand rather than recorded
        "includeLaps": False,
        "coursePoints": [],
    }


def course_id_of(response: Any) -> int | None:
    """The new course's id from Garmin's reply, or None if it gave none."""
    if isinstance(response, dict):
        value = response.get("courseId")
        if isinstance(value, (int, float)):
            return int(value)
        if isinstance(value, str) and value.isdigit():
            return int(value)
    return None


def push_course(garmin: Any, route: dict[str, Any]) -> int | None:
    """Create the course on the account and return its id, if Garmin reported one."""
    return course_id_of(garmin.create_course(build_course(route)))
