"""Polls the server once for everything the sensors show."""

from __future__ import annotations

import logging
from collections.abc import Awaitable
from dataclasses import dataclass
from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import (
    is_dose_taken,
    SparkyFitnessAuthError,
    SparkyFitnessClient,
    SparkyFitnessError,
)
from .const import CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL_MINUTES, DOMAIN

_LOGGER = logging.getLogger(__name__)

@dataclass
class SparkyFitnessData:
    """What one poll returns. Optional sources are None when unavailable."""

    summary: dict[str, Any]
    fast: dict[str, Any] | None
    totals: dict[str, float]
    check_in: dict[str, Any] | None = None
    sleep: dict[str, Any] | None = None
    oral_care: dict[str, Any] | None = None
    mood: dict[str, Any] | None = None
    medications_taken: int | None = None
    latest_check_in: dict[str, Any] | None = None
    last_workout: dict[str, Any] | None = None


def _scaled(entry: dict[str, Any], field: str) -> float:
    """A food entry's nutrient for the quantity eaten (same rule as the apps)."""
    try:
        serving = float(entry.get("serving_size") or 0)
        quantity = float(entry.get("quantity") or 0)
        value = float(entry.get(field) or 0)
    except (TypeError, ValueError):
        return 0.0
    return value * quantity / serving if serving > 0 else 0.0


def _number(value: Any) -> float:
    """A number from a server value, 0 when it is missing or not numeric."""
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _normalize_workout(session: Any) -> dict[str, Any] | None:
    """One shape for a standalone entry or a grouped workout."""
    if not isinstance(session, dict):
        return None
    if session.get("type") == "preset":
        exercises = [e for e in session.get("exercises") or [] if isinstance(e, dict)]
        minutes = session.get("total_duration_minutes")
        calories = sum(_number(e.get("calories_burned")) for e in exercises)
    else:
        minutes = session.get("duration_minutes")
        calories = session.get("calories_burned")
    return {
        "name": session.get("name") or session.get("exercise_name"),
        "date": session.get("entry_date"),
        "duration_minutes": minutes,
        "calories": calories,
    }


def _macro_totals(summary: dict[str, Any]) -> dict[str, float]:
    """Protein, carbs and fat eaten: food entries plus supplement doses.

    The Diary and calorieBalance.eaten both include supplements, so these must too.
    """
    entries = [e for e in summary.get("foodEntries") or [] if isinstance(e, dict)]
    supplements = summary.get("supplementTotals")
    supplements = supplements if isinstance(supplements, dict) else {}
    return {
        field: round(
            sum(_scaled(e, field) for e in entries) + _number(supplements.get(field)),
            1,
        )
        for field in ("protein", "carbs", "fat")
    }


def _latest_sleep(entries: list[dict[str, Any]]) -> dict[str, Any] | None:
    """The most recent night, by wake time."""
    entries = [e for e in entries if isinstance(e, dict)]
    return max(entries, key=lambda e: str(e.get("wake_time") or ""), default=None)


class SparkyFitnessCoordinator(DataUpdateCoordinator[SparkyFitnessData]):
    """Fetches today's summary, the running fast and the optional extras."""

    config_entry: ConfigEntry

    def __init__(
        self, hass: HomeAssistant, entry: ConfigEntry, client: SparkyFitnessClient
    ) -> None:
        minutes = entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL_MINUTES)
        super().__init__(
            hass,
            _LOGGER,
            name=DOMAIN,
            config_entry=entry,
            update_interval=timedelta(minutes=minutes),
        )
        self.client = client

    @staticmethod
    def today() -> str:
        return dt_util.now().date().isoformat()

    async def _optional(self, call: Awaitable[Any]) -> Any:
        """A source that may be switched off or not permitted: never fails the poll.

        A rejected key still fails it, so Home Assistant asks for a new one.
        """
        try:
            return await call
        except SparkyFitnessAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except SparkyFitnessError as err:
            _LOGGER.debug("Optional SparkyFitness source unavailable: %s", err)
            return None

    async def _async_update_data(self) -> SparkyFitnessData:
        today = self.today()
        yesterday = (dt_util.now().date() - timedelta(days=1)).isoformat()
        try:
            summary = await self.client.get_daily_summary(today)
            fast = await self.client.get_current_fast()
        except SparkyFitnessAuthError as err:
            raise ConfigEntryAuthFailed(str(err)) from err
        except SparkyFitnessError as err:
            raise UpdateFailed(str(err)) from err

        if not isinstance(summary, dict):
            raise UpdateFailed("Unexpected daily summary from the server")
        totals = _macro_totals(summary)

        check_in = await self._optional(self.client.get_check_in(today))
        sleep = await self._optional(self.client.get_sleep(yesterday, today))
        oral_care = await self._optional(self.client.get_oral_care_day(today))
        mood = await self._optional(self.client.get_mood(today))
        med_entries = await self._optional(self.client.get_medication_entries(today))
        latest_check_in = await self._optional(self.client.get_latest_check_in(today))
        last_workout = await self._optional(self.client.get_last_workout())

        taken = None
        if isinstance(med_entries, list):
            taken = sum(1 for e in med_entries if is_dose_taken(e))

        return SparkyFitnessData(
            summary=summary,
            fast=fast if isinstance(fast, dict) else None,
            totals=totals,
            check_in=check_in if isinstance(check_in, dict) and check_in else None,
            sleep=_latest_sleep(sleep) if isinstance(sleep, list) else None,
            oral_care=oral_care if isinstance(oral_care, dict) else None,
            mood=mood if isinstance(mood, dict) and mood else None,
            medications_taken=taken,
            latest_check_in=(
                latest_check_in
                if isinstance(latest_check_in, dict) and latest_check_in
                else None
            ),
            last_workout=_normalize_workout(last_workout),
        )
