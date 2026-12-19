"""Diagnostics that help with a bug report without including health data."""

from __future__ import annotations

from typing import Any

from homeassistant.components.diagnostics import async_redact_data
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .const import CONF_API_KEY, CONF_URL

TO_REDACT = {CONF_API_KEY, CONF_URL, "unique_id"}


async def async_get_config_entry_diagnostics(
    hass: HomeAssistant, entry: ConfigEntry
) -> dict[str, Any]:
    coordinator = entry.runtime_data
    data = coordinator.data
    return {
        "entry": async_redact_data(entry.as_dict(), TO_REDACT),
        "last_update_success": coordinator.last_update_success,
        "update_interval_seconds": (
            coordinator.update_interval.total_seconds()
            if coordinator.update_interval
            else None
        ),
        # Which sources returned data, never what they said. A source that is
        # switched off, empty or not allowed for the key looks the same here.
        "sources_with_data": {
            "summary": bool(data.summary),
            "fast": data.fast is not None,
            "check_in": data.check_in is not None,
            "sleep": data.sleep is not None,
            "oral_care": data.oral_care is not None,
            "mood": data.mood is not None,
            "medications": data.medications_taken is not None,
        },
    }
