"""Send weigh-ins to Garmin Connect without duplicating what it already has."""

from typing import Any, Optional

# A weigh-in already on Garmin within this many kilograms counts as the same
# one: a scale or this app's own earlier sync put it there.
SAME_WEIGHT_KG = 0.15

# For a day this app already sent, an edited weight must itself be on Garmin:
# only rounding noise counts as the same, never the echo tolerance above.
EDITED_WEIGHT_KG = 0.05

# Body fat within this many percentage points (rounding only) counts as the
# same reading, so an edited value is always sent again.
SAME_FAT_PERCENT = 0.05

# Garmin stamps a weigh-in with a time; a day's single entry gets this one.
WEIGH_IN_TIME = "07:00:00"


def garmin_has_weight(
    garmin: Any,
    day: str,
    weight_kg: float,
    body_fat: Optional[float] = None,
    tolerance_kg: float = SAME_WEIGHT_KG,
) -> bool:
    """True when Garmin already holds a weigh-in for `day` near `weight_kg`.

    When `body_fat` is given, Garmin's reading must carry a matching body fat
    too, so a changed or newly added body fat is sent again."""
    daily = garmin.get_daily_weigh_ins(day) or {}
    for item in daily.get("dateWeightList") or []:
        grams = item.get("weight")
        if not (
            isinstance(grams, (int, float))
            and abs(grams / 1000.0 - weight_kg) <= tolerance_kg
        ):
            continue
        if body_fat is None:
            return True
        garmin_fat = item.get("bodyFat")
        if (
            isinstance(garmin_fat, (int, float))
            and abs(garmin_fat - body_fat) <= SAME_FAT_PERCENT
        ):
            return True
    return False


def push_weigh_in(garmin: Any, entry: dict) -> str:
    """Send one day's weigh-in. Returns 'sent' or 'already_on_garmin'."""
    day = entry["date"]
    weight = float(entry["weight_kg"])
    fat = entry.get("body_fat_percentage")
    previous = entry.get("previous_weight_kg")
    edited = previous is not None and abs(float(previous) - weight) > 1e-9
    if garmin_has_weight(
        garmin,
        day,
        weight,
        None if fat is None else float(fat),
        EDITED_WEIGHT_KG if edited else SAME_WEIGHT_KG,
    ):
        return "already_on_garmin"
    timestamp = f"{day}T{WEIGH_IN_TIME}"
    if fat is not None:
        garmin.add_body_composition(timestamp, weight, percent_fat=float(fat))
    else:
        garmin.add_weigh_in(weight, "kg", timestamp)
    return "sent"
