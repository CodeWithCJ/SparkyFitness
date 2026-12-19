"""Upload a workout to Garmin Connect without piling up copies of it.

Sending the same workout again (a re-tap, or the next day's push of a plan that
was edited) replaces the template of that name in place and leaves the calendar
alone when the workout is already on that day.
"""

from __future__ import annotations

from typing import Any

PAGE = 100
MAX_PAGES = 5


def _same_workout(entry: dict[str, Any], workout_id: int | str) -> bool:
    return str(entry.get("workoutId")) == str(workout_id)


def find_workout_id(garmin: Any, name: str) -> int | str | None:
    """The id of the person's own workout with exactly this name, if any."""
    for page in range(MAX_PAGES):
        workouts = garmin.get_workouts(
            page * PAGE, PAGE, my_workouts_only=True
        )
        for workout in workouts or []:
            if workout.get("workoutName") == name and workout.get("workoutId"):
                return workout["workoutId"]
        if not workouts or len(workouts) < PAGE:
            return None
    # Never report "not found" past the pages we read: that would upload a copy.
    raise ValueError(
        f"Could not tell whether the workout already exists: more than {MAX_PAGES * PAGE} workouts on Garmin Connect."
    )


def is_scheduled(garmin: Any, workout_id: int | str, day: str) -> bool:
    """Whether the workout is already on the calendar on `day`."""
    entries = garmin.get_scheduled_workouts_by_period(day, day) or []
    return any(_same_workout(entry, workout_id) for entry in entries)


def publish_workout(garmin: Any, workout: dict[str, Any], day: str) -> dict[str, Any]:
    """Create or replace the workout and make sure it is scheduled on `day`."""
    existing = find_workout_id(garmin, workout["workoutName"])
    if existing is not None:
        garmin.update_workout(existing, {**workout, "workoutId": existing})
        workout_id: int | str = existing
    else:
        uploaded = garmin.upload_workout(workout)
        found = uploaded.get("workoutId") if isinstance(uploaded, dict) else None
        if not found:
            raise ValueError("Garmin did not return a workout id.")
        workout_id = found
    already = existing is not None and is_scheduled(garmin, workout_id, day)
    if not already:
        garmin.schedule_workout(workout_id, day)
    return {
        "workout_id": workout_id,
        "replaced": existing is not None,
        "already_scheduled": already,
    }


def publish_workout_on_days(
    garmin: Any, workout: dict[str, Any], days: list[str]
) -> dict[str, Any]:
    """Create or replace the workout once and schedule it on each of `days`.

    A day it is already on is left alone, so sending a plan again adds nothing.
    """
    if not days:
        raise ValueError("No days to schedule the workout on.")
    first = publish_workout(garmin, workout, days[0])
    workout_id = first["workout_id"]
    scheduled = [days[0]] if not first["already_scheduled"] else []
    if len(days) > 1:
        # One calendar read for the whole range instead of one per day.
        on_calendar = {
            (str(entry.get("workoutId")), entry.get("date"))
            for entry in garmin.get_scheduled_workouts_by_period(min(days), max(days))
            or []
        }
        for day in days[1:]:
            if (str(workout_id), day) in on_calendar:
                continue
            garmin.schedule_workout(workout_id, day)
            scheduled.append(day)
    return {
        "workout_id": workout_id,
        "replaced": first["replaced"],
        "days": days,
        "scheduled": scheduled,
    }
