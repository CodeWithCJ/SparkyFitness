"""The SparkyFitness integration."""

from __future__ import annotations

import logging
import math
import re
from typing import Any

import voluptuous as vol
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.service import verify_domain_control

from .api import SparkyFitnessClient, SparkyFitnessError
from .const import (
    ATTR_AMOUNT_ML,
    ATTR_CARE_TYPE,
    ATTR_CONTAINER,
    ATTR_DRINKS,
    ATTR_FASTING_TYPE,
    ATTR_HOURS,
    ATTR_MEDICATION,
    ATTR_MOOD_VALUE,
    ATTR_NOTES,
    ATTR_ONCE_PER_DAY,
    ATTR_WEIGHT_KG,
    CONF_API_KEY,
    CONF_URL,
    DOMAIN,
    SERVICE_END_FAST,
    SERVICE_LOG_DRINK,
    SERVICE_LOG_MEDICATION,
    SERVICE_LOG_MOOD,
    SERVICE_LOG_ORAL_CARE,
    SERVICE_LOG_WATER,
    SERVICE_LOG_WEIGHT,
    SERVICE_START_FAST,
)
from .coordinator import SparkyFitnessCoordinator

_LOGGER = logging.getLogger(__name__)

PLATFORMS = ["sensor", "binary_sensor"]

_WHOLE_NUMBER = re.compile(r"^\d+(?:\.0+)?$")


def _validate_container(value: Any) -> str | int:
    """Keep positive integer container ids as ints and string names as strings."""
    if isinstance(value, bool):
        raise vol.Invalid("Container must be a name or numeric id")
    if isinstance(value, int):
        if value <= 0:
            raise vol.Invalid("Container id must be a positive integer")
        return value
    if isinstance(value, str):
        if not value.strip():
            raise vol.Invalid("Container name or id is required")
        return value
    raise vol.Invalid("Container must be a name or numeric id")


def _validate_drinks(value: Any) -> int:
    """Accept whole drink counts from 1 to 20 (including integral floats from UI selectors)."""
    if isinstance(value, bool):
        raise vol.Invalid("Drinks must be a whole number from 1 to 20")
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            raise vol.Invalid("Drinks must be a whole number from 1 to 20")
        parsed = int(value)
    elif isinstance(value, str):
        raw = value.strip()
        if not raw.isascii() or not _WHOLE_NUMBER.fullmatch(raw):
            raise vol.Invalid("Drinks must be a whole number from 1 to 20")
        parsed = int(raw.split(".", 1)[0])
    else:
        raise vol.Invalid("Drinks must be a whole number from 1 to 20")
    if not 1 <= parsed <= 20:
        raise vol.Invalid("Drinks must be a whole number from 1 to 20")
    return parsed

type SparkyFitnessConfigEntry = ConfigEntry[SparkyFitnessCoordinator]


async def async_setup_entry(hass: HomeAssistant, entry: SparkyFitnessConfigEntry) -> bool:
    client = SparkyFitnessClient(
        async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_API_KEY]
    )
    coordinator = SparkyFitnessCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator

    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_reload_on_options))
    _register_services(hass)
    return True


async def _async_reload_on_options(
    hass: HomeAssistant, entry: SparkyFitnessConfigEntry
) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: SparkyFitnessConfigEntry) -> bool:
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded and not hass.config_entries.async_loaded_entries(DOMAIN):
        for service in (
            SERVICE_LOG_WATER,
            SERVICE_LOG_DRINK,
            SERVICE_LOG_MEDICATION,
            SERVICE_LOG_ORAL_CARE,
            SERVICE_LOG_WEIGHT,
            SERVICE_LOG_MOOD,
            SERVICE_START_FAST,
            SERVICE_END_FAST,
        ):
            hass.services.async_remove(DOMAIN, service)
    return unloaded


def _coordinator(hass: HomeAssistant) -> SparkyFitnessCoordinator:
    entries = hass.config_entries.async_loaded_entries(DOMAIN)
    if not entries:
        raise HomeAssistantError("SparkyFitness is not set up")
    return entries[0].runtime_data


def _register_services(hass: HomeAssistant) -> None:
    """Register the actions once, for the first (and normally only) server."""
    if hass.services.has_service(DOMAIN, SERVICE_LOG_WATER):
        return

    async def run(coro_factory) -> None:
        coordinator = _coordinator(hass)
        try:
            await coro_factory(coordinator)
        except SparkyFitnessError as err:
            raise HomeAssistantError(str(err)) from err
        await coordinator.async_request_refresh()

    @verify_domain_control(DOMAIN)
    async def log_water(call: ServiceCall) -> None:
        await run(
            lambda c: c.client.log_water(c.today(), call.data[ATTR_AMOUNT_ML])
        )

    @verify_domain_control(DOMAIN)
    async def log_drink(call: ServiceCall) -> None:
        async def go(c: SparkyFitnessCoordinator) -> None:
            container_id = await c.client.resolve_container_id(
                call.data[ATTR_CONTAINER]
            )
            await c.client.log_drink(
                c.today(), container_id, call.data[ATTR_DRINKS]
            )

        await run(go)

    @verify_domain_control(DOMAIN)
    async def log_medication(call: ServiceCall) -> None:
        async def go(c: SparkyFitnessCoordinator) -> None:
            med_id = await c.client.resolve_medication_id(call.data[ATTR_MEDICATION])
            if call.data[ATTR_ONCE_PER_DAY] and await c.client.medication_taken_today(
                med_id, c.today()
            ):
                _LOGGER.debug("Dose already logged today; skipping")
                return
            await c.client.log_medication(med_id, c.today())

        await run(go)

    @verify_domain_control(DOMAIN)
    async def log_oral_care(call: ServiceCall) -> None:
        await run(
            lambda c: c.client.log_oral_care(c.today(), call.data[ATTR_CARE_TYPE])
        )

    @verify_domain_control(DOMAIN)
    async def log_weight(call: ServiceCall) -> None:
        await run(
            lambda c: c.client.log_weight(c.today(), call.data[ATTR_WEIGHT_KG])
        )

    @verify_domain_control(DOMAIN)
    async def log_mood(call: ServiceCall) -> None:
        await run(
            lambda c: c.client.log_mood(
                c.today(), call.data[ATTR_MOOD_VALUE], call.data.get(ATTR_NOTES)
            )
        )

    @verify_domain_control(DOMAIN)
    async def start_fast(call: ServiceCall) -> None:
        hours = call.data.get(ATTR_HOURS)
        fasting_type = call.data.get(
            ATTR_FASTING_TYPE, "16:8" if hours is None else "Custom Fast"
        )
        await run(lambda c: c.client.start_fast(fasting_type, hours))

    @verify_domain_control(DOMAIN)
    async def end_fast(call: ServiceCall) -> None:
        await run(lambda c: c.client.end_fast())

    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_WATER,
        log_water,
        schema=vol.Schema(
            {vol.Required(ATTR_AMOUNT_ML): vol.All(vol.Coerce(float), vol.Range(min=1))}
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_DRINK,
        log_drink,
        schema=vol.Schema(
            {
                vol.Required(ATTR_CONTAINER): _validate_container,
                vol.Optional(ATTR_DRINKS, default=1): _validate_drinks,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_MEDICATION,
        log_medication,
        schema=vol.Schema(
            {
                vol.Required(ATTR_MEDICATION): cv.string,
                vol.Optional(ATTR_ONCE_PER_DAY, default=False): cv.boolean,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_ORAL_CARE,
        log_oral_care,
        schema=vol.Schema(
            {vol.Optional(ATTR_CARE_TYPE, default="brushing"): cv.string}
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_WEIGHT,
        log_weight,
        schema=vol.Schema(
            {
                vol.Required(ATTR_WEIGHT_KG): vol.All(
                    vol.Coerce(float), vol.Range(min=1, max=700)
                )
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_LOG_MOOD,
        log_mood,
        schema=vol.Schema(
            {
                vol.Required(ATTR_MOOD_VALUE): vol.All(
                    vol.Coerce(int), vol.Range(min=10, max=100)
                ),
                vol.Optional(ATTR_NOTES): cv.string,
            }
        ),
    )
    hass.services.async_register(
        DOMAIN,
        SERVICE_START_FAST,
        start_fast,
        schema=vol.Schema(
            {
                vol.Optional(ATTR_FASTING_TYPE): cv.string,
                vol.Optional(ATTR_HOURS): vol.All(
                    vol.Coerce(float), vol.Range(min=1, max=72)
                ),
            }
        ),
    )
    hass.services.async_register(DOMAIN, SERVICE_END_FAST, end_fast)
