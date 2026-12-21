"""Send changes to a day's water to Garmin Connect.

Garmin keeps one running hydration total per day, and every log adds to it
(a negative value takes away). So the server sends the difference between
the water logged in this app and what it sent before, never a total.
"""

from typing import Any

# The library refuses a single log larger than this (10 litres).
MAX_LOG_ML = 10000.0


class PartialWaterPush(Exception):
    """A later part of a split change failed after Garmin took `accepted_ml`."""

    def __init__(self, accepted_ml: float, cause: Exception):
        super().__init__(str(cause))
        self.accepted_ml = accepted_ml
        self.cause = cause


def push_water_change(garmin: Any, entry: dict) -> str:
    """Add `change_ml` to Garmin's total for `date`. Returns 'sent' or 'no_change'."""
    day = entry["date"]
    remaining = float(entry["change_ml"])
    if abs(remaining) < 0.5:
        return "no_change"
    accepted = 0.0
    while abs(remaining) >= 0.5:
        step = max(-MAX_LOG_ML, min(MAX_LOG_ML, remaining))
        try:
            garmin.add_hydration_data(value_in_ml=step, cdate=day)
        except Exception as error:  # noqa: BLE001
            # Garmin already took the earlier parts: say how much, so the
            # server records it and never sends that part again.
            if accepted != 0:
                raise PartialWaterPush(accepted, error) from error
            raise
        accepted += step
        remaining -= step
    return "sent"
