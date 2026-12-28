"""Upload a workout to Garmin Connect without piling up copies of it.

Sending the same workout again (a re-tap, or the next day's push of a plan that
was edited) replaces the template of that name in place and leaves the calendar
alone when the workout is already on that day.
"""

from __future__ import annotations

import asyncio
import contextvars
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

AsyncGarminCall = Callable[..., Awaitable[Any]]

PAGE = 100
MAX_PAGES = 5

_workout_locks: dict[str, tuple[asyncio.Lock, int]] = {}
_active_worker_future_holder: contextvars.ContextVar[
    list[asyncio.Future[Any]] | None
] = contextvars.ContextVar("garmin_workout_active_worker_future", default=None)


def track_active_workout_worker(worker_future: asyncio.Future[Any]) -> None:
    """Register an in-flight executor future so the enclosing workout lock stays held until it finishes."""
    holder = _active_worker_future_holder.get()
    if holder is not None:
        holder[:] = [worker_future]


@asynccontextmanager
async def _workout_publish_lock(key: str):
    """Serialize concurrent publishes targeting the same workout in-process.

    Held across find -> upload/update -> schedule while each individual Garmin
    API call still acquires and releases the global/class concurrency semaphores,
    preventing duplicate workout creation without blocking sync requests. If the
    coroutine is cancelled while a worker thread is still in flight, the lock
    stays held until that thread finishes so another publish cannot race it.
    """
    lock, waiters = _workout_locks.get(key, (None, 0))
    if lock is None:
        lock = asyncio.Lock()
    _workout_locks[key] = (lock, waiters + 1)

    released_ref = False

    def _decrement_ref() -> None:
        current_lock, remaining = _workout_locks[key]
        if remaining <= 1:
            _workout_locks.pop(key, None)
        else:
            _workout_locks[key] = (current_lock, remaining - 1)

    def _release_lock_and_ref(_fut=None) -> None:
        nonlocal released_ref
        if not released_ref:
            released_ref = True
            lock.release()
            _decrement_ref()

    acquired = False
    try:
        await lock.acquire()
        acquired = True
        holder: list[asyncio.Future[Any]] = []
        token = _active_worker_future_holder.set(holder)
        try:
            yield
        finally:
            _active_worker_future_holder.reset(token)
            active_future = holder[0] if holder else None
            if active_future is not None and not active_future.done():
                active_future.add_done_callback(_release_lock_and_ref)
                if active_future.done():
                    _release_lock_and_ref()
            else:
                _release_lock_and_ref()
    finally:
        if not acquired:
            _decrement_ref()


def _same_workout(entry: dict[str, Any], workout_id: int | str) -> bool:
    return str(entry.get("workoutId")) == str(workout_id)


async def find_workout_id(
    garmin: Any, name: str, call: AsyncGarminCall
) -> int | str | None:
    """The id of the person's own workout with exactly this name, if any."""
    for page in range(MAX_PAGES):
        workouts = await call(
            garmin.get_workouts, page * PAGE, PAGE, my_workouts_only=True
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


async def is_scheduled(
    garmin: Any, workout_id: int | str, day: str, call: AsyncGarminCall
) -> bool:
    """Whether the workout is already on the calendar on `day`."""
    entries = (
        await call(garmin.get_scheduled_workouts_by_period, day, day) or []
    )
    return any(_same_workout(entry, workout_id) for entry in entries)


async def _publish_workout_unlocked(
    garmin: Any,
    workout: dict[str, Any],
    day: str,
    call: AsyncGarminCall,
) -> dict[str, Any]:
    existing = await find_workout_id(garmin, workout["workoutName"], call)
    if existing is not None:
        await call(
            garmin.update_workout, existing, {**workout, "workoutId": existing}
        )
        workout_id: int | str = existing
    else:
        uploaded = await call(garmin.upload_workout, workout)
        found = uploaded.get("workoutId") if isinstance(uploaded, dict) else None
        if not found:
            raise ValueError("Garmin did not return a workout id.")
        workout_id = found
    already = existing is not None and await is_scheduled(
        garmin, workout_id, day, call
    )
    if not already:
        await call(garmin.schedule_workout, workout_id, day)
    return {
        "workout_id": workout_id,
        "replaced": existing is not None,
        "already_scheduled": already,
    }


async def publish_workout(
    garmin: Any,
    workout: dict[str, Any],
    day: str,
    call: AsyncGarminCall,
    lock_key: str | None = None,
) -> dict[str, Any]:
    """Create or replace the workout and schedule it on `day`, yielding slots between Garmin API calls."""
    async with _workout_publish_lock(lock_key or str(workout["workoutName"])):
        return await _publish_workout_unlocked(garmin, workout, day, call)


async def publish_workout_on_days(
    garmin: Any,
    workout: dict[str, Any],
    days: list[str],
    call: AsyncGarminCall,
    lock_key: str | None = None,
) -> dict[str, Any]:
    """Create or replace the workout once and schedule it on each of `days`.

    A day it is already on is left alone, so sending a plan again adds nothing.
    Releases and re-acquires a concurrency slot around every individual Garmin
    API call so long multi-day plan sends cannot monopolize a slot across
    dozens of sequential schedule writes.
    """
    if not days:
        raise ValueError("No days to schedule the workout on.")
    async with _workout_publish_lock(lock_key or str(workout["workoutName"])):
        first = await _publish_workout_unlocked(garmin, workout, days[0], call)
        workout_id = first["workout_id"]
        scheduled = [days[0]] if not first["already_scheduled"] else []
        if len(days) > 1:
            # One calendar read for the whole range instead of one per day.
            entries = (
                await call(
                    garmin.get_scheduled_workouts_by_period, min(days), max(days)
                )
                or []
            )
            on_calendar = {
                (str(entry.get("workoutId")), entry.get("date"))
                for entry in entries
            }
            on_calendar.add((str(workout_id), days[0]))
            for day in days[1:]:
                if (str(workout_id), day) in on_calendar:
                    continue
                await call(garmin.schedule_workout, workout_id, day)
                on_calendar.add((str(workout_id), day))
                scheduled.append(day)
        return {
            "workout_id": workout_id,
            "replaced": first["replaced"],
            "days": days,
            "scheduled": scheduled,
        }
