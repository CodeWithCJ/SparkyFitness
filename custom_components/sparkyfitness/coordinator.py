"""Polls the server once for everything the sensors show."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from homeassistant.util import dt as dt_util

from .api import SparkyFitnessClient, SparkyFitnessError
from .const import DEFAULT_SCAN_INTERVAL, DOMAIN

_LOGGER = logging.getLogger(__name__)


@dataclass
class SparkyFitnessData:
    """What one poll returns."""

    summary: dict[str, Any]
    fast: dict[str, Any] | None
    totals: dict[str, float]


def _scaled(entry: dict[str, Any], field: str) -> float:
    """A food entry's nutrient for the quantity eaten (same rule as the apps)."""
    try:
        serving = float(entry.get("serving_size") or 0)
        quantity = float(entry.get("quantity") or 0)
        value = float(entry.get(field) or 0)
    except (TypeError, ValueError):
        return 0.0
    return value * quantity / serving if serving > 0 else 0.0


class SparkyFitnessCoordinator(DataUpdateCoordinator[SparkyFitnessData]):
    """Fetches today's summary and the running fast."""

    def __init__(self, hass: HomeAssistant, client: SparkyFitnessClient) -> None:
        super().__init__(
            hass, _LOGGER, name=DOMAIN, update_interval=DEFAULT_SCAN_INTERVAL
        )
        self.client = client

    @staticmethod
    def today() -> str:
        return dt_util.now().date().isoformat()

    async def _async_update_data(self) -> SparkyFitnessData:
        try:
            summary = await self.client.get_daily_summary(self.today())
            fast = await self.client.get_current_fast()
        except SparkyFitnessError as err:
            raise UpdateFailed(str(err)) from err
        entries = summary.get("foodEntries") or []
        totals = {
            field: round(sum(_scaled(e, field) for e in entries), 1)
            for field in ("protein", "carbs", "fat")
        }
        return SparkyFitnessData(summary=summary, fast=fast, totals=totals)
