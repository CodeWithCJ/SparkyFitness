"""Build a structured Garmin Connect strength workout from a Sparky workout preset."""

from __future__ import annotations

import hashlib
import re
from functools import lru_cache
from typing import Any

from garminconnect.exercises import BY_NAME, EXERCISES
from garminconnect.workout import (
    StrengthWorkout,
    WorkoutSegment,
    create_strength_exercise_step,
    create_strength_rest_step,
    create_strength_set,
    create_strength_timed_step,
)

STRENGTH_SPORT_TYPE = {
    "sportTypeId": 5,
    "sportTypeKey": "strength_training",
    "displayOrder": 5,
}

DEFAULT_REPS = 10
DEFAULT_REST_SECONDS = 90
# Used when nothing in Garmin's catalog fits; the Sparky name goes in the step note.
FALLBACK_CATEGORY = "TOTAL_BODY"

# When a Sparky name has no equipment, prefer the common gym variants over these.
_PENALISED = {
    "wrist",
    "jumping",
    "reverse",
    "assisted",
    "isometric",
    "sandbag",
    "kettlebell",
    "banded",
    "band",
    "suspension",
    "bosu",
    "stability",
    "smith",
    "slam",
    "medicine",
    "ball",
    "trx",
    "board",
    "circuit",
    # A qualifier the person did not type: "Chest Press" is not the alternating,
    # single-arm or weighted variant of it.
    "alternating",
    "single",
    "arm",
    "one",
    "static",
    "weighted",
    "partial",
    "triple",
}
_PREFERRED = ("barbell", "dumbbell", "cable", "machine")

# One word in Sparky, two in Garmin's names (or the other way round).
_SPLIT_WORDS = {"pulldown": "pull down", "pullup": "pull up", "pushup": "push up", "situp": "sit up", "chinup": "chin up", "pushdown": "press down", "pressdown": "press down"}


def _tokens(text: str) -> list[str]:
    lowered = re.sub(r"[^a-z0-9 ]+", " ", text.lower().replace("-", " "))
    for joined, split in _SPLIT_WORDS.items():
        lowered = re.sub(rf"\b{joined}", split, lowered)
    # Plural to singular, so "Squats" finds "Squat" and "Pull-ups" finds "Pull-up".
    return [
        w[:-1] if len(w) > 2 and w.endswith("s") and not w.endswith(("ss", "us", "is")) else w
        for w in lowered.split()
    ]


_CATALOG = [(entry, set(_tokens(entry["name"]))) for entry in EXERCISES]
_BY_NORMALISED = {" ".join(_tokens(entry["name"])): entry for entry, _ in _CATALOG}


# Machine and cable names Garmin's catalog has no entry for, by their normalised
# words. They land on the catalog's generic exercise of the right muscle group, so
# the step is a fly and not "Total Body"; the Sparky name stays in the step note.
_GENERIC_ALIASES = {
    "pec deck": ("FLYE", ""),
    "pec deck fly": ("FLYE", ""),
    "reverse pec deck fly": ("FLYE", ""),
    "reverse pec deck": ("FLYE", ""),
    "machine fly": ("FLYE", ""),
    "rear delt fly": ("FLYE", ""),
    "rear delt machine fly": ("FLYE", ""),
    "cable fly": ("FLYE", "CABLE_CROSSOVER"),
    "cable chest fly": ("FLYE", "CABLE_CROSSOVER"),
    "cable crossover": ("FLYE", "CABLE_CROSSOVER"),
    # Garmin has no machine chest press, and the dumbbell and cable variants it
    # does have are not the same exercise; its plain Bench Press is the nearest.
    "chest press": ("BENCH_PRESS", ""),
    "machine chest press": ("BENCH_PRESS", ""),
    "chest press machine": ("BENCH_PRESS", ""),
    "seated chest press": ("BENCH_PRESS", ""),
}

_BY_CATEGORY_AND_KEY = {(e["category"], e["exercise"]): e for e in EXERCISES}


@lru_cache(maxsize=1024)
def match_garmin_exercise(name: str) -> dict[str, str] | None:
    """The Garmin catalog entry that best fits a Sparky exercise name, or None."""
    return _match(name)


def _match(name: str) -> dict[str, str] | None:
    exact = BY_NAME.get(name.strip())
    if exact:
        return exact
    normalised = _BY_NORMALISED.get(" ".join(_tokens(name)))
    if normalised:
        return normalised
    alias = _GENERIC_ALIASES.get(" ".join(_tokens(name)))
    if alias and alias in _BY_CATEGORY_AND_KEY:
        return _BY_CATEGORY_AND_KEY[alias]
    wanted = set(_tokens(name))
    if not wanted:
        return None

    best: tuple[tuple[int, int, int, int], dict[str, str]] | None = None
    for entry, tokens in _CATALOG:
        if not wanted <= tokens:
            continue
        extra = tokens - wanted
        penalised = len(extra & _PENALISED)
        # With no equipment named, the common ones win over an odd variant.
        equipment = [i for i, e in enumerate(_PREFERRED) if e in extra]
        preferred = 0 if wanted & set(_PREFERRED) else (
            min(equipment) if equipment else len(_PREFERRED)
        )
        score = (penalised, preferred, len(extra), len(entry["name"]))
        if best is None or score < best[0]:
            best = (score, entry)
    return best[1] if best else None


def garmin_matches(names: list[str]) -> list[dict[str, str] | None]:
    """What each exercise is on Garmin, in order; None goes up as a generic step.

    The server keeps these, so an exercise that comes back from Garmin under
    its code is logged as the one that was sent.
    """
    hits = [match_garmin_exercise(name) for name in names]
    return [
        {"category": hit["category"], "exercise": hit["exercise"]} if hit else None
        for hit in hits
    ]


def _int(value: Any, default: int) -> int:
    try:
        return int(value) if value is not None and int(value) > 0 else default
    except (TypeError, ValueError):
        return default


def _rest_seconds(value: Any) -> int:
    """Rest between sets: a missing value takes the default, an explicit 0 means no rest."""
    if value is None:
        return DEFAULT_REST_SECONDS
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return DEFAULT_REST_SECONDS


def garmin_workout_name(name: str) -> str:
    """Garmin's 80-character limit, keeping long names that start alike distinct."""
    if len(name) <= 80:
        return name
    digest = hashlib.sha1(name.encode("utf-8")).hexdigest()[:8]
    return f"{name[:71].rstrip()}-{digest}"


def _sets_signature(s: dict[str, Any]) -> tuple:
    return (s.get("reps"), s.get("weight_kg"), s.get("duration_seconds"), s.get("rest_seconds"))


def build_strength_workout(
    name: str, exercises: list[dict[str, Any]]
) -> tuple[dict[str, Any], list[str]]:
    """The Garmin workout JSON and the names of exercises Garmin had no match for."""
    if not exercises:
        raise ValueError("A workout needs at least one exercise.")

    steps: list[Any] = []
    unmatched: list[str] = []
    order = 1
    total_seconds = 0

    for exercise in exercises:
        sets = exercise.get("sets") or [{}]
        sparky_name = str(exercise.get("name") or "Exercise")
        match = match_garmin_exercise(sparky_name)
        if match is None:
            unmatched.append(sparky_name)
        category = match["category"] if match else FALLBACK_CATEGORY
        garmin_name = match["exercise"] if match else ""
        note = None if match and match["name"].lower() == sparky_name.lower() else sparky_name

        # Identical neighbouring sets become one "N sets" block, as in the Garmin editor.
        index = 0
        while index < len(sets):
            run = 1
            while index + run < len(sets) and _sets_signature(sets[index + run]) == _sets_signature(sets[index]):
                run += 1
            current = sets[index]
            weight = current.get("weight_kg") or None
            rest = _rest_seconds(current.get("rest_seconds"))
            duration = current.get("duration_seconds")
            is_last_block = index + run >= len(sets) and exercise is exercises[-1]

            if duration and not current.get("reps"):
                for rep in range(run):
                    steps.append(
                        create_strength_timed_step(
                            category, order, float(duration), garmin_name, weight, note
                        )
                    )
                    order += 1
                    total_seconds += int(duration)
                    if rest > 0 and not (is_last_block and rep == run - 1):
                        steps.append(create_strength_rest_step(float(rest), order))
                        order += 1
                        total_seconds += rest
            elif run == 1:
                steps.append(
                    create_strength_exercise_step(
                        category, order, _int(current.get("reps"), DEFAULT_REPS), garmin_name, weight, note
                    )
                )
                order += 1
                total_seconds += 40
                if rest > 0 and not is_last_block:
                    steps.append(create_strength_rest_step(float(rest), order))
                    order += 1
                    total_seconds += rest
            else:
                steps.append(
                    create_strength_set(
                        category,
                        order,
                        run,
                        _int(current.get("reps"), DEFAULT_REPS),
                        float(rest),
                        garmin_name,
                        weight,
                        note,
                    )
                )
                order += 3
                total_seconds += run * (40 + rest)
            index += run

    workout = StrengthWorkout(
        workoutName=garmin_workout_name(name),
        estimatedDurationInSecs=int(total_seconds),
        workoutSegments=[
            WorkoutSegment(segmentOrder=1, sportType=STRENGTH_SPORT_TYPE, workoutSteps=steps)
        ],
    )
    return workout.to_dict(), unmatched
