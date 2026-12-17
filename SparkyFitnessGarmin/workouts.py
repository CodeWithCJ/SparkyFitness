"""Build a structured Garmin Connect running workout from Sparky run program steps."""

from __future__ import annotations

from typing import Any

from garminconnect.workout import (
    RunningWorkout,
    TargetType,
    WorkoutSegment,
    ConditionType,
    create_cooldown_step,
    create_distance_interval_step,
    create_interval_step,
    create_recovery_step,
    create_repeat_group,
    create_warmup_step,
)

RUNNING_SPORT_TYPE = {"sportTypeId": 1, "sportTypeKey": "running", "displayOrder": 1}

_PACE_TARGET = {
    "workoutTargetTypeId": TargetType.PACE_ZONE,
    "workoutTargetTypeKey": "pace.zone",
    "displayOrder": 1,
}
_HEART_RATE_TARGET = {
    "workoutTargetTypeId": TargetType.HEART_RATE_ZONE,
    "workoutTargetTypeKey": "heart.rate.zone",
    "displayOrder": 1,
}


def _target(step: dict[str, Any], indoor: bool = False) -> dict[str, Any]:
    """Target kwargs for create_interval_step.

    A pace band beats a heart-rate band outdoors. Indoors the watch's pace comes
    from the wrist or a foot pod and drifts, so pace bands are left off and only
    a heart-rate band (which a treadmill does not affect) steers the step.
    """
    pace_fast = step.get("pace_min_seconds_per_km")
    pace_slow = step.get("pace_max_seconds_per_km")
    if pace_fast and pace_slow and not indoor:
        # Garmin wants m/s; the slower pace is the lower limit.
        return {
            "target_type": _PACE_TARGET,
            "target_value_one": 1000.0 / pace_slow,
            "target_value_two": 1000.0 / pace_fast,
        }
    hr_min = step.get("heart_rate_min_bpm")
    hr_max = step.get("heart_rate_max_bpm")
    if hr_min and hr_max:
        return {
            "target_type": _HEART_RATE_TARGET,
            "target_value_one": float(hr_min),
            "target_value_two": float(hr_max),
        }
    return {}


_DISTANCE_END = {
    "conditionTypeId": ConditionType.DISTANCE,
    "conditionTypeKey": "distance",
    "displayOrder": 3,
    "displayable": True,
}


def _build_step(step: dict[str, Any], order: int, indoor: bool = False):
    """One Garmin step. A step with `meters` ends on distance, otherwise on time."""
    seconds = float(step["seconds"])
    meters = step.get("meters")
    kind = step["kind"]
    target = _target(step, indoor)
    if kind == "work":
        if meters:
            return create_distance_interval_step(float(meters), order, **target)
        return create_interval_step(seconds, order, **target)
    if kind == "warmup":
        built = create_warmup_step(seconds, order)
    elif kind == "cooldown":
        built = create_cooldown_step(seconds, order)
    elif kind == "recovery":
        built = create_recovery_step(seconds, order)
    else:
        raise ValueError(f"Unknown step kind: {kind}")
    if target:
        # Keep the step's own kind; only its target changes.
        built.targetType = target["target_type"]
        built.targetValueOne = target["target_value_one"]
        built.targetValueTwo = target["target_value_two"]
    if meters:
        built.endCondition = dict(_DISTANCE_END)
        built.endConditionValue = float(meters)
    return built


def _pair_repeats(steps: list[dict[str, Any]]) -> list[tuple[int, list[dict[str, Any]]]]:
    """Fold runs of identical work + recovery pairs into (iterations, steps) blocks.

    Everything else stays a single pass, so only a pattern that repeats at least
    twice (6 x 400 m, 8 x run/walk) becomes a Garmin repeat block.
    """
    blocks: list[tuple[int, list[dict[str, Any]]]] = []
    i = 0
    while i < len(steps):
        if (
            i + 1 < len(steps)
            and steps[i]["kind"] == "work"
            and steps[i + 1]["kind"] == "recovery"
        ):
            pair = [steps[i], steps[i + 1]]
            count = 1
            while steps[i + 2 * count : i + 2 * count + 2] == pair:
                count += 1
            if count >= 2:
                blocks.append((count, pair))
                i += 2 * count
                continue
        blocks.append((1, [steps[i]]))
        i += 1
    return blocks


def _build_steps(steps: list[dict[str, Any]], indoor: bool) -> list:
    built: list = []
    order = 1
    for iterations, group in _pair_repeats(steps):
        if iterations == 1:
            built.append(_build_step(group[0], order, indoor))
            order += 1
            continue
        children = [
            _build_step(step, order + 1 + offset, indoor)
            for offset, step in enumerate(group)
        ]
        built.append(create_repeat_group(iterations, children, order))
        order += 1 + len(group)
    return built


def _description(activity: str, indoor: bool) -> str | None:
    notes = []
    if activity == "walk":
        notes.append("Walking workout (Garmin has no walking workout type)")
    if indoor:
        notes.append("Treadmill: pace targets left off, heart-rate targets kept")
    return ". ".join(notes) or None


def build_running_workout(
    name: str,
    steps: list[dict[str, Any]],
    activity: str = "run",
    indoor: bool = False,
) -> dict[str, Any]:
    """The JSON Garmin Connect accepts for a workout made of these steps."""
    if not steps:
        raise ValueError("A workout needs at least one step.")
    # Garmin Connect has no walking workout type, so a walking program goes up
    # as a running-type workout and says so in its description.
    sport_type = RUNNING_SPORT_TYPE
    garmin_steps = _build_steps(steps, indoor)
    workout = RunningWorkout(
        workoutName=name[:80],
        sportType=sport_type,
        estimatedDurationInSecs=int(sum(float(s["seconds"]) for s in steps)),
        description=_description(activity, indoor),
        workoutSegments=[
            WorkoutSegment(
                segmentOrder=1, sportType=sport_type, workoutSteps=garmin_steps
            )
        ],
    )
    return workout.to_dict()
